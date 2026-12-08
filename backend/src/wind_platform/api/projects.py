"""Project lifecycle and report history."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import Response
from pydantic import AliasChoices, BaseModel, Field, StringConstraints, field_validator
from starlette.concurrency import run_in_threadpool

from wind_platform.api.reports import DOCX, download_header

router = APIRouter(tags=["projects"])

ProjectId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
ProjectLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
ProjectStatus = Literal["active", "archived"]
FileSlot = Literal["source", "energy", "kmz", "pressure", "thunderstorm"]
LegacyReportId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]


class ProjectCreate(BaseModel):
    id: ProjectId | None = None
    name: ProjectLabel
    type: ProjectLabel
    assessment_source: str | None = None
    region: str = ""


class ProjectFile(BaseModel):
    id: str
    name: str
    kind: str | None = None
    updated_at: str | None = None


class ProjectPatch(BaseModel):
    name: ProjectLabel | None = None
    type: ProjectLabel | None = None
    assessment_source: str | None = None
    region: str | None = None
    status: ProjectStatus | None = None
    touch_active: bool = False
    files: dict[FileSlot, ProjectFile | None] | None = None
    engineering_files: list[dict] | None = None


class LegacyProject(ProjectCreate):
    id: ProjectId = Field(validation_alias=AliasChoices("id", "project_id"))
    assessment_source: str | None = Field(
        default=None, validation_alias=AliasChoices("assessment_source", "assessmentSource")
    )
    status: ProjectStatus = "active"
    files: dict[FileSlot, ProjectFile | None] = Field(default_factory=dict)
    engineering_files: list[dict] = Field(default_factory=list)
    latest_report_id: LegacyReportId | None = None
    latest_report_filename: str | None = None

    @field_validator("id", mode="before")
    @classmethod
    def convert_browser_id(cls, value):
        return str(value) if type(value) is int else value


class ProjectMigration(BaseModel):
    projects: list[LegacyProject]


@router.get("/projects")
def list_projects(
    request: Request,
    status: Literal["active", "archived", "all"] = "all",
    project_type: Annotated[str | None, Query(alias="type")] = None,
    q: str = "",
):
    return request.app.state.project_archive.list_projects(
        status, project_type, q.strip().casefold()
    )


@router.post("/projects")
def create_project(body: ProjectCreate, request: Request):
    return request.app.state.project_archive.create(body.model_dump())


@router.post("/projects/sync-legacy")
def sync_legacy(body: ProjectMigration, request: Request):
    return request.app.state.project_archive.sync_legacy(
        [project.model_dump() for project in body.projects]
    )


@router.get("/projects/{project_id}")
def get_project(project_id: ProjectId, request: Request):
    return request.app.state.project_archive.get(project_id)


@router.patch("/projects/{project_id}")
def update_project(project_id: ProjectId, body: ProjectPatch, request: Request):
    changes = body.model_dump(exclude_unset=True, exclude_none=True, exclude={"touch_active"})
    if "assessment_source" in body.model_fields_set:
        changes["assessment_source"] = body.assessment_source
    if body.files is not None:
        changes["files"] = {
            slot: None if file is None else file.model_dump(exclude_none=True)
            for slot, file in body.files.items()
        }
    return request.app.state.project_archive.update(
        project_id, changes, touch_active=body.touch_active
    )


@router.delete("/projects/{project_id}")
async def delete_project(project_id: ProjectId, request: Request):
    await run_in_threadpool(request.app.state.project_archive.delete, project_id)
    return {"deleted": True, "id": project_id}


@router.get("/projects/{project_id}/report/latest")
def latest_report(project_id: ProjectId, request: Request):
    report, content = request.app.state.project_archive.latest_report(project_id)
    return Response(
        content,
        media_type=DOCX,
        headers={"Content-Disposition": download_header(report["filename"])},
    )


@router.get("/reports/history")
def report_history(
    request: Request,
    q: str = "",
    project_id: ProjectId | None = None,
    project_type: Annotated[str | None, Query(alias="type")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    return request.app.state.project_archive.report_history(
        q.strip().casefold(), project_id, project_type, limit, offset
    )


@router.delete("/reports/history/{history_id}")
async def delete_report_history(history_id: ProjectId, request: Request):
    await run_in_threadpool(request.app.state.project_archive.delete_report_history, history_id)
    return {"deleted": True, "id": history_id}
