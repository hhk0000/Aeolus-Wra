"""Local Word report downloads. Uploaded templates and charts are request-scoped."""

import re
from base64 import b64encode
from datetime import datetime
from io import BytesIO
from json import dumps, loads
from urllib.parse import quote

from docx import Document
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from wind_platform.core.calculations import CalculationError
from wind_platform.services import (
    assessment_curves,
    assessment_extreme,
    mesoscale_report,
    pressure_location,
)
from wind_platform.services.approved_assessment_template import select_thunderstorm_section
from wind_platform.services.assessment_export_review import export_review
from wind_platform.services.energy_kmz import match_points, read_points
from wind_platform.services.energy_results import EnergyConfig, current_energy_parse, parse_energy
from wind_platform.services.report_catalog import catalog, release
from wind_platform.services.word_report import MAX_FIGURES, MIB, ReportManifest, build_report

router = APIRouter(tags=["reports"])
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def download_header(name: str) -> str:
    return f"attachment; filename*=UTF-8''{quote(name, safe='')}"


def linked_project(form, request):
    project_id = form.get("project_id")
    if project_id is None:
        return None
    if not isinstance(project_id, str):
        raise CalculationError("项目标识格式无效。")
    return request.app.state.project_archive.get(project_id)


@router.post("/reports/docx", response_class=Response, responses={200: {"content": {DOCX: {}}}})
async def export_word(request: Request):
    async with request.form(max_files=MAX_FIGURES + 1, max_fields=1, max_part_size=8 * MIB) as form:
        raw = form.get("manifest")
        if not isinstance(raw, str):
            raise CalculationError("请提供报告成果清单。")
        try:
            manifest = ReportManifest.model_validate_json(raw)
        except ValidationError as exc:
            raise CalculationError("报告清单格式无效，请检查运行编号、图表和表格维度。") from exc
        images = form.getlist("images")
        if any(not isinstance(i, UploadFile) for i in images):
            raise CalculationError("图表须上传为 PNG 文件。")
        if (
            len(images) > MAX_FIGURES
            or any(i.size > 6 * MIB for i in images)
            or sum(i.size for i in images) > 96 * MIB
        ):
            raise HTTPException(413, "单图上限 6 MB，图表合计上限 96 MB、256 张。")
        template = form.get("template")
        if template is not None:
            if not isinstance(template, UploadFile):
                raise CalculationError("模板应为 Word .docx 文件。")
            if template.size > 128 * MIB:
                raise HTTPException(413, "Word 模板上限 128 MB。")
        try:
            report = await run_in_threadpool(
                build_report,
                request.app.state.wind_store,
                manifest,
                [i.file for i in images],
                template.file if template is not None else None,
            )
        except CalculationError:
            raise
        except ValueError as exc:
            raise CalculationError("图表或文本包含 Word 无法识别的内容。") from exc
    await run_in_threadpool(
        request.app.state.project_archive.record_report,
        report,
        filename="wind-resource-report.docx",
        template="engineering/custom" if template is not None else "engineering/default",
        summary={},
        project_name=manifest.title,
        project_type="可研 / 初设",
    )
    return Response(
        report,
        media_type=DOCX,
        headers={"Content-Disposition": 'attachment; filename="wind-resource-report.docx"'},
    )


@router.get("/reports/templates")
def report_templates():
    return [
        {"id": key, "title": item["title"], "version": item["active"]}
        for key, item in catalog().items()
    ]


@router.get("/reports/templates/{key}/{version}/source")
def report_template_source(key: str, version: str):
    data, _ = release(key, version)
    settings = catalog().get(key, {}).get("releases", {}).get(version, {})
    if settings.get("renderer") == "mesoscale-updated-template":
        template = Document(BytesIO(data))
        select_thunderstorm_section(
            template, enabled=bool(settings.get("download_include_thunderstorm"))
        )
        output = BytesIO()
        template.save(output)
        data = output.getvalue()
    return Response(
        data,
        media_type=DOCX,
        headers={"Content-Disposition": 'attachment; filename="template.docx"'},
    )


def assessment_file_record(local, file_id, kind):
    record = local.get("assessment-files", file_id)
    if record["kind"] != kind:
        raise CalculationError("上传文件用途不匹配。")
    return record


def assessment_file(local, file_id, kind):
    return local.read_original(assessment_file_record(local, file_id, kind)["sha256"])


@router.post("/reports/assessment/files/{kind}")
async def upload_assessment_file(kind: str, request: Request):
    limits = {
        "curve": 4 * MIB,
        "source": 64 * MIB,
        "thunderstorm": 64 * MIB,
        "energy": 4 * MIB,
        "pressure": 4 * MIB,
    }
    if kind not in limits:
        raise CalculationError("资料类型无效。")
    async with request.form(max_files=1, max_fields=1) as form:
        project = await run_in_threadpool(linked_project, form, request)
        file = form.get("file")
        if not isinstance(file, UploadFile) or not file.size or file.size > limits[kind]:
            raise CalculationError(
                "请选择有效的资料，风速 TXT 不超过64 MB，机组表和风压库不超过4 MB。"
            )
        raw = await file.read()
        detail = {}
        if kind == "source":
            detail = await run_in_threadpool(
                mesoscale_report.assessment_source, raw, source_name=file.filename or ""
            )
        elif kind == "thunderstorm":
            detail = await run_in_threadpool(mesoscale_report.assessment_source, raw, True)
            if detail["interval_minutes"] != 60:
                raise CalculationError("五日雷暴法资料须为 1 h 步长。")
            if detail["coverage_error"] and not any(
                row["valid_count"] > 0 for row in detail["year_coverage"]
            ):
                raise CalculationError(detail["coverage_error"])
        elif kind == "curve":
            detail["tables"] = await run_in_threadpool(
                assessment_curves.parse_curves, raw, file.filename or ""
            )
        elif kind == "energy":
            detail = await run_in_threadpool(parse_energy, raw)
        elif kind == "pressure":
            detail = {
                "stations": await run_in_threadpool(assessment_extreme.pressure_stations, raw)
            }
        local = request.app.state.wind_store
        record = local.put(
            "assessment-files",
            {
                **detail,
                "kind": kind,
                "name": file.filename or "资料",
                "sha256": local.original(raw),
            },
        )
        if project is not None:
            await run_in_threadpool(
                request.app.state.project_archive.attach_file, project["id"], record
            )
        return record


@router.post("/reports/mesoscale/energy/parse")
async def upload_energy(request: Request):
    return await upload_assessment_file("energy", request)


@router.get("/reports/mesoscale/energy/{file_id}")
def saved_energy(file_id: str, request: Request):
    local = request.app.state.wind_store
    record = assessment_file_record(local, file_id, "energy")
    if current_energy_parse(record):
        return record
    # Reuse the original file and id under the append-only assessment store.
    return {**record, **parse_energy(local.read_original(record["sha256"]))}


@router.post("/reports/mesoscale/energy/kmz")
async def energy_kmz(request: Request):
    local = request.app.state.wind_store
    async with request.form(max_files=1, max_fields=3) as form:
        project = await run_in_threadpool(linked_project, form, request)
        file = form.get("file")
        saved_id = form.get("kmz_id")
        if isinstance(file, UploadFile) and file.size and file.size <= 4 * MIB:
            raw = await file.read()
            points = await run_in_threadpool(read_points, raw)
            kmz = local.put(
                "assessment-files",
                {
                    "kind": "energy-kmz",
                    "name": file.filename or "机位分组",
                    "points": points,
                    "sha256": local.original(raw),
                },
            )
        elif file is None and isinstance(saved_id, str) and saved_id:
            kmz = assessment_file_record(local, saved_id, "energy-kmz")
        else:
            raise CalculationError("请选择不超过 4 MB 的 KMZ 或 KML 文件。")
        energy_id = form.get("energy_id")
        if isinstance(energy_id, str) and energy_id:
            energy = await run_in_threadpool(saved_energy, energy_id, request)
            result = {
                **kmz,
                **await run_in_threadpool(match_points, kmz["points"], energy["turbines"]),
            }
        else:
            result = kmz
        if project is not None:
            await run_in_threadpool(
                request.app.state.project_archive.attach_file, project["id"], kmz
            )
        return result


class AssessmentLongTermOptions(BaseModel):
    period_start: str | None = Field(default=None, max_length=32)
    period_end: str | None = Field(default=None, max_length=32)


def _normalize_period(start: str | None, end: str | None) -> tuple[str | None, str | None]:
    s = start.strip() if isinstance(start, str) and start.strip() else None
    e = end.strip() if isinstance(end, str) and end.strip() else None
    return s, e


def _resolve_assessment_source(
    local, file_id: str, period_start: str | None = None, period_end: str | None = None
):
    record = local.get("assessment-files", file_id)
    if record["kind"] != "source":
        raise CalculationError("上传文件用途不匹配。")
    period_start, period_end = _normalize_period(period_start, period_end)
    if (
        period_start is None
        and period_end is None
        and record.get("calculation_version") == mesoscale_report.ASSESSMENT_CALCULATION_VERSION
        and (not record.get("rolling_window") or record.get("year_selection_enabled"))
        and {
            "density_by_year",
            "temperature_by_year",
            "window_years",
            "interval_minutes",
            "missing_speed_count",
            "year_coverage",
            "coordinates_source",
            "rolling_window",
        }
        <= record.keys()
    ):
        return record
    return {
        **{key: record[key] for key in ("id", "kind", "name", "sha256")},
        **mesoscale_report.assessment_source(
            local.read_original(record["sha256"]),
            source_name=record.get("name", ""),
            period_start_text=period_start,
            period_end_text=period_end,
        ),
    }


@router.get("/reports/assessment/files/source/{file_id}")
def get_assessment_source(
    file_id: str,
    request: Request,
    period_start: str | None = None,
    period_end: str | None = None,
):
    return _resolve_assessment_source(
        request.app.state.wind_store, file_id, period_start, period_end
    )


@router.post("/reports/assessment/files/source/{file_id}/long-term")
def calculate_assessment_long_term(
    file_id: str, options: AssessmentLongTermOptions, request: Request
):
    return _resolve_assessment_source(
        request.app.state.wind_store, file_id, options.period_start, options.period_end
    )


@router.get("/reports/assessment/files/{file_id}/download")
def download_assessment_file(file_id: str, request: Request):
    local = request.app.state.wind_store
    record = local.get("assessment-files", file_id)
    name = record.get("name") or "data.txt"
    return Response(
        local.read_original(record["sha256"]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": download_header(name)},
    )


@router.get("/reports/assessment/documents/{report_id}")
def download_assessment_report(report_id: str, request: Request):
    path = request.app.state.wind_store.assessment_report_path(report_id)
    return FileResponse(path, media_type=DOCX, headers={"Content-Disposition": "attachment"})


@router.get("/reports/assessment/files/pressure/{file_id}")
def get_pressure_library(file_id: str, request: Request):
    record = request.app.state.wind_store.get("assessment-files", file_id)
    if record["kind"] != "pressure":
        raise CalculationError("上传文件用途不匹配。")
    return record


@router.get("/reports/assessment/pressure-match")
def get_pressure_match(place: str = ""):
    station, provinces = pressure_location.pressure_lookup(place[:120])
    return {"station": station, "candidate_provinces": provinces}


@router.get("/reports/assessment/multiplier-recommendation/{source_id}")
def get_multiplier_recommendation(
    source_id: str,
    request: Request,
    analysis_year: int | None = None,
    period_start: str | None = None,
    period_end: str | None = None,
):
    local = request.app.state.wind_store
    raw = assessment_file(local, source_id, "source")
    s, e = _normalize_period(period_start, period_end)
    return mesoscale_report.recommend_extreme_multiplier(
        raw, analysis_year, period_start_text=s, period_end_text=e
    )


class ThunderstormOptions(BaseModel):
    source_id: str | None = None
    year: int | None = Field(default=None, ge=1, le=9998)


class ExtremeOptions(BaseModel):
    multiplier: float = Field(
        default=assessment_extreme.DEFAULT_MULTIPLIER, gt=0, allow_inf_nan=False
    )
    pressure_library_id: str | None = None
    pressure_station_index: int | None = Field(default=None, ge=0)
    place: str = Field(default="", max_length=120)
    pressure_override: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    thunderstorm: ThunderstormOptions | None = None

    def calculation_options(self, local):
        station = self.station(local)
        thunderstorm_raw = None
        if self.thunderstorm and self.thunderstorm.source_id:
            thunderstorm_raw = assessment_file(local, self.thunderstorm.source_id, "thunderstorm")
        return {
            "extreme_multiplier": self.multiplier,
            "pressure_station": station,
            "thunderstorm_options": self.thunderstorm,
            "thunderstorm_raw": thunderstorm_raw,
        }

    def station(self, local):
        station = (
            pressure_location.match_pressure(self.place)
            if self.place.strip()
            else self.legacy_station(local)
        )
        if station and self.place.strip():
            station = {**station, "requested_place": self.place.strip()}
        if self.pressure_override is None:
            return station
        if not assessment_extreme.valid_pressure(self.pressure_override):
            raise CalculationError("手填风压过大，无法换算参考风速。")
        return {
            **(station or {"name": self.place.strip() or "手动填写"}),
            "pressure": self.pressure_override,
            "manual": True,
            "matched_pressure": station["pressure"] if station else None,
        }

    def legacy_station(self, local):
        if self.pressure_station_index is None:
            return None
        if not self.pressure_library_id:
            raise CalculationError("请选择风压库。")
        record = local.get("assessment-files", self.pressure_library_id)
        if record["kind"] != "pressure":
            raise CalculationError("上传文件用途不匹配。")
        if self.pressure_station_index >= len(record["stations"]):
            raise CalculationError("所选风压站点不存在。")
        return {
            **record["stations"][self.pressure_station_index],
            "library": record["name"],
            "sha256": record["sha256"],
        }


class AssessmentHeights(BaseModel):
    hub_height_m: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    hub_density: float | None = Field(default=None, gt=0, lt=3, allow_inf_nan=False)
    density_reference_height_m: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    mean_temperature_c: float | None = Field(default=None, ge=-100, le=100)
    wind_shear_exponent: float | None = Field(default=None, allow_inf_nan=False)


class AssessmentOptions(AssessmentHeights):
    source_id: str
    density: float = Field(gt=0, lt=3)
    analysis_year: int | None = None
    period_start: str | None = Field(default=None, max_length=32)
    period_end: str | None = Field(default=None, max_length=32)
    extreme: ExtremeOptions = Field(default_factory=ExtremeOptions)


@router.post("/reports/assessment/runs")
def run_assessment(options: AssessmentOptions, request: Request):
    local = request.app.state.wind_store
    raw = assessment_file(local, options.source_id, "source")
    s, e = _normalize_period(options.period_start, options.period_end)
    normalized = options.model_copy(update={"period_start": s, "period_end": e})
    results = mesoscale_report.build(
        None,
        raw,
        normalized.density,
        "",
        analysis_year=normalized.analysis_year,
        hub_height_m=normalized.hub_height_m,
        hub_density=normalized.hub_density,
        density_reference_height_m=normalized.density_reference_height_m,
        mean_temperature_c=normalized.mean_temperature_c,
        wind_shear_exponent=normalized.wind_shear_exponent,
        period_start_text=s,
        period_end_text=e,
        **normalized.extreme.calculation_options(local),
    )
    saved = local.put(
        "assessment-runs", {**results, "calculation_options": normalized.model_dump()}
    )
    return {"id": saved["id"]}


@router.get("/reports/assessment/runs/{run_id}")
def get_assessment(run_id: str, request: Request):
    run = request.app.state.wind_store.get("assessment-runs", run_id)
    if run.get("calculation_version") != mesoscale_report.ASSESSMENT_CALCULATION_VERSION:
        raise HTTPException(status_code=409, detail="中尺度评估计算版本已更新，请重新计算。")
    return run


class CurveSelection(BaseModel):
    id: str
    table: int | None = Field(default=None, ge=0)
    diameter: float | None = Field(default=None, gt=0, lt=1000)
    rho: float | None = Field(default=None, gt=0, lt=3)
    capacity: float | None = Field(default=None, gt=0, lt=1000)
    cut_out: float | None = Field(default=None, gt=0, lt=200)
    binding: int | None = Field(default=None, gt=0)
    energy_id: str | None = None
    use_for_energy: bool | None = None
    size_confirmed: bool = False
    confirmed: bool = False


def resolve_curves(local, raw, energy_id):
    try:
        items = loads(raw)
        if not isinstance(items, list) or len(items) > 20:
            raise ValueError
        selections = [CurveSelection.model_validate(item) for item in items]
    except (ValueError, TypeError) as exc:
        raise CalculationError("请核对功率曲线配置。") from exc
    curves = []
    for item in selections:
        record = assessment_file_record(local, item.id, "curve")
        tables = record["tables"]
        if item.table is None or item.table >= len(tables):
            raise CalculationError("请明确选择功率曲线空气密度。")
        if item.energy_id != energy_id:
            raise CalculationError("发电量表已变更，请重新确认功率曲线关联。")
        curve = assessment_curves.calculate(tables[item.table], item.model_dump())
        curves.append(
            dict(
                curve,
                filename=record["name"],
                multi=len(tables) > 1,
                binding=item.binding,
                use_for_energy=item.use_for_energy,
                size_confirmed=item.size_confirmed,
                confirmed=item.confirmed,
            )
        )
    return curves


class CustomEnergyLoss(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    loss: float = Field(ge=0, lt=100, allow_inf_nan=False)


class EnergySensitivityOptions(BaseModel):
    standard: dict[str, float]
    custom: list[CustomEnergyLoss] = Field(default_factory=list)


@router.post("/reports/templates/{key}/{version}/export")
async def export_registered(key: str, version: str, request: Request):
    data, render = release(key, version)
    async with request.form(max_files=2, max_fields=64) as form:
        chart_colors = {}
        if key == "mesoscale" and form.get("chart_colors"):
            try:
                palette = loads(str(form["chart_colors"]))
            except ValueError:
                palette = {}
            if isinstance(palette, dict):
                chart_colors = {
                    name: color
                    for name, color in palette.items()
                    if name
                    in (
                        "windSpeed",
                        "windPower",
                        "windDirection",
                        "windEnergyRose",
                        "fitLine",
                        "meanLine",
                    )
                    and isinstance(color, str)
                    and re.fullmatch(r"#[0-9a-fA-F]{6}", color)
                }
        linked = await run_in_threadpool(linked_project, form, request)
        upload = form.get("data")
        source_id = form.get("source_id")
        local = request.app.state.wind_store
        if isinstance(source_id, str) and source_id and key == "mesoscale":
            source = assessment_file_record(local, source_id, "source")
            raw = local.read_original(source["sha256"])
            source_name = source.get("name", "")
        elif isinstance(upload, UploadFile) and upload.size is not None and upload.size <= 64 * MIB:
            raw = await upload.read()
            source_name = upload.filename or ""
        else:
            raise CalculationError("请选择不超过64 MB的中尺度TXT。")
        try:
            density = float(str(form.get("density", "")))
            factor = float(str(form.get("factor", "75")))
        except ValueError as exc:
            raise CalculationError("请填写有效的空气密度和综合修正系数。") from exc
        if not 0 < density < 3 or not 0 < factor <= 100:
            raise CalculationError("空气密度须在0至3之间，综合修正系数须大于0且不超过100%。")
        year_text = str(form.get("analysis_year", "")).strip()
        try:
            analysis_year = int(year_text) if year_text else None
        except ValueError as exc:
            raise CalculationError("分析年须为自然年年份。") from exc
        try:
            heights = AssessmentHeights.model_validate(
                {key: form.get(key) or None for key in AssessmentHeights.model_fields}
            )
        except ValidationError as exc:
            raise CalculationError(
                "请检查密度参考高度、轮毂高度、轮毂空气密度和风切变指数。"
            ) from exc
        sensitivity = None
        if sensitivity_json := form.get("energy_sensitivity"):
            try:
                sensitivity = EnergySensitivityOptions.model_validate_json(sensitivity_json)
            except ValidationError as exc:
                raise CalculationError("请检查发电量敏感性分析的折减项目。") from exc
        energy_config = None
        if config_json := form.get("energy_config"):
            try:
                energy_config = EnergyConfig.model_validate_json(config_json)
            except ValidationError as exc:
                raise CalculationError("请检查机位分组、机型容量及限电配置。") from exc
        energy = form.get("energy")
        if energy is not None and (
            not isinstance(energy, UploadFile) or energy.size is None or energy.size > 4 * MIB
        ):
            raise CalculationError("发电量表不得超过4 MB。")
        energy_id = form.get("energy_id")
        if isinstance(energy_id, str) and energy_id and key == "mesoscale":
            energy_bytes = assessment_file(local, energy_id, "energy")
        else:
            energy_bytes = await energy.read() if energy else None
        curves = (
            resolve_curves(local, str(form.get("turbine_curves", "[]")), energy_id)
            if key == "mesoscale"
            else []
        )
        location = {}
        for field, label, lo, hi in (
            ("lat", "纬度", -90, 90),
            ("lon", "经度", -180, 180),
            ("alt", "海拔高度", -500, 9000),
        ):
            value = str(form.get(field, "")).strip()
            if value:
                if field in {"lat", "lon"}:
                    value = value.rstrip("°").rstrip()
                try:
                    if not lo <= float(value) <= hi:
                        raise ValueError()
                except ValueError as exc:
                    raise CalculationError(f"{label}超出有效范围。") from exc
                location[label] = value
        try:
            extreme = ExtremeOptions.model_validate_json(str(form.get("extreme", "{}")))
        except ValidationError as exc:
            raise CalculationError("请检查风速倍数、风压和五日雷暴法选项。") from exc
        period_start, period_end = _normalize_period(
            form.get("period_start") if isinstance(form.get("period_start"), str) else None,
            form.get("period_end") if isinstance(form.get("period_end"), str) else None,
        )
        run_id = form.get("run_id")
        if isinstance(run_id, str) and run_id and key == "mesoscale":
            saved = local.get("assessment-runs", run_id)
            if saved.get("calculation_version") != mesoscale_report.ASSESSMENT_CALCULATION_VERSION:
                raise CalculationError("该成果由旧版计算生成，请重新分析后导出。")
            if not isinstance(source_id, str) or not source_id:
                raise CalculationError("请使用本次分析保存的中尺度资料导出。")
            current = AssessmentOptions(
                source_id=source_id,
                density=density,
                analysis_year=analysis_year,
                period_start=period_start,
                period_end=period_end,
                extreme=extreme,
                **heights.model_dump(),
            )
            saved_options = {
                "density_reference_height_m": None,
                "period_start": None,
                "period_end": None,
                **(saved.get("calculation_options") or {}),
            }
            if saved_options != current.model_dump():
                raise CalculationError("分析配置与当前结果不一致，请重新分析后导出。")
        project = str(form.get("project", "")).strip()
        if not project and linked is not None:
            project = linked["name"]
        project = project[:120]
        region = str(form.get("region", "")).strip()
        exported_at = datetime.now()
        summary = {}
        result = await run_in_threadpool(
            render,
            data,
            raw,
            density,
            project,
            factor,
            energy_bytes,
            location,
            source_name=source_name,
            analysis_year=analysis_year,
            weibull_method=str(form.get("weibull_method", "mle")),
            hub_height_m=heights.hub_height_m,
            hub_density=heights.hub_density,
            density_reference_height_m=heights.density_reference_height_m,
            energy_sensitivity=sensitivity.model_dump() if sensitivity is not None else None,
            energy_config=energy_config,
            mean_temperature_c=heights.mean_temperature_c,
            wind_shear_exponent=heights.wind_shear_exponent,
            period_start_text=period_start,
            period_end_text=period_end,
            exported_at=exported_at,
            report_summary=summary,
            **({"turbine_curves": curves} if curves else {}),
            **({"chart_colors": chart_colors} if chart_colors else {}),
            **extreme.calculation_options(local),
        )
    representative_year_needs_review = summary.pop("representative_year_needs_review", False)
    disaster_region_unmatched = summary.pop("disaster_region_unmatched", False)
    review_header = {}
    if key == "mesoscale" and request.query_params.get("review") == "1":
        review = await run_in_threadpool(
            export_review,
            result,
            representative_year_needs_review=representative_year_needs_review,
            disaster_region_unmatched=disaster_region_unmatched,
        )
        review["representative_year_needs_review"] = representative_year_needs_review
        review["disaster_region_unmatched"] = disaster_region_unmatched
        review_header["X-Assessment-Review"] = b64encode(
            dumps(review, ensure_ascii=False).encode()
        ).decode()
    safe_project = re.sub(r'[\x00-\x1f\x7f-\x9f<>:"/\\|?*]', "_", project)
    filename = f"{safe_project}风资源评估报告{exported_at.year}年{exported_at.month}月.docx"
    keep_legacy = linked is None and key == "mesoscale" and isinstance(run_id, str) and bool(run_id)
    report_id = await run_in_threadpool(
        request.app.state.project_archive.record_report,
        result,
        filename=filename,
        template=f"{key}/{version}",
        summary=summary,
        project_id=linked["id"] if linked is not None else None,
        project_name=project,
        project_type="风资源评估",
        region=region,
        keep_legacy=keep_legacy,
    )
    if linked is not None:
        review_header["X-Project-Id"] = linked["id"]
    if linked is not None or keep_legacy:
        review_header["X-Assessment-Report-Id"] = report_id
    return Response(
        result,
        media_type=DOCX,
        headers={
            "Content-Disposition": download_header(filename),
            "X-Report-Template": f"{key}/{version}",
            **review_header,
        },
    )
