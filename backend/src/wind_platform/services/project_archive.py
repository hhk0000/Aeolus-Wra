"""Project metadata, latest report, and the independent report generation log."""

import hashlib
import json
import os
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock
from uuid import uuid4

from wind_platform.core.calculations import CalculationError
from wind_platform.services.store import LocalStore, atomic_write

FILE_KINDS = {
    "source": "source",
    "energy": "energy",
    "kmz": "energy-kmz",
    "pressure": "pressure",
    "thunderstorm": "thunderstorm",
}
SLOTS = {kind: slot for slot, kind in FILE_KINDS.items()}


class ProjectNotFound(Exception):
    pass


class ProjectAlreadyExists(Exception):
    pass


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _json(data: dict) -> bytes:
    return json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")


class ProjectArchive:
    def __init__(self, local: LocalStore):
        self.local = local
        self._projects = local.root / "projects"
        self._history = local.root / "report_history.jsonl"
        self._lock = RLock()

    def _directory(self, project_id: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", project_id):
            raise CalculationError("项目标识格式无效。")
        base = self._projects.resolve()
        directory = base / project_id
        try:
            resolved = directory.resolve()
        except (OSError, RuntimeError) as exc:
            raise CalculationError("项目归档路径无效。") from exc
        if directory.is_reserved() or resolved != directory:
            raise CalculationError("项目归档路径无效。")
        return directory

    @staticmethod
    def _path(directory: Path, name: str) -> Path:
        path = directory / name
        if path.is_symlink():
            raise CalculationError("项目归档路径无效。")
        return path

    def _load(self, directory: Path) -> dict:
        try:
            return json.loads(self._path(directory, "project.json").read_bytes())
        except (FileNotFoundError, NotADirectoryError) as exc:
            raise ProjectNotFound("项目不存在。") from exc

    def _save(self, directory: Path, project: dict) -> None:
        atomic_write(self._path(directory, "project.json"), _json(project))

    def get(self, project_id: str) -> dict:
        with self._lock:
            return self._load(self._directory(project_id))

    @staticmethod
    def _files(files: dict, now: str) -> dict:
        return {
            slot: None
            if file is None
            else {
                **file,
                "kind": FILE_KINDS[slot],
                "updated_at": file.get("updated_at") or now,
            }
            for slot, file in files.items()
        }

    def _create(self, directory: Path, values: dict, report: bytes | None = None) -> dict:
        now = _now()
        status = values.get("status", "active")
        project = {
            **values,
            "id": directory.name,
            "status": status,
            "created_at": now,
            "updated_at": now,
            "last_active_at": now,
            "archived_at": now if status == "archived" else None,
            "files": dict.fromkeys(FILE_KINDS) | self._files(values.get("files", {}), now),
            "engineering_files": values.get("engineering_files", []),
            "latest_report": values.get("latest_report"),
        }
        directory.parent.mkdir(parents=True, exist_ok=True)
        try:
            directory.mkdir()
        except FileExistsError as exc:
            raise ProjectAlreadyExists("项目已存在。") from exc
        try:
            if report is not None:
                atomic_write(self._path(directory, "latest_report.docx"), report)
            self._save(directory, project)
        except Exception:
            (directory / "latest_report.docx").unlink(missing_ok=True)
            directory.rmdir()
            raise
        return project

    def create(self, values: dict) -> dict:
        with self._lock:
            project_id = values.get("id") or uuid4().hex
            return self._create(self._directory(project_id), values)

    def list_projects(self, status: str, project_type: str | None, q: str) -> list[dict]:
        with self._lock:
            matches = []
            for path in self._projects.glob("*/project.json"):
                try:
                    project = self._load(self._directory(path.parent.name))
                except (CalculationError, ProjectNotFound):
                    continue
                if status != "all" and project["status"] != status:
                    continue
                if project_type is not None and project["type"] != project_type:
                    continue
                if not any(q in project[key].casefold() for key in ("name", "region")):
                    continue
                file_count = sum(bool(file) for file in project["files"].values())
                file_count += len(project["engineering_files"])
                matches.append(
                    {
                        **{
                            key: value
                            for key, value in project.items()
                            if key not in ("files", "engineering_files")
                        },
                        "file_count": file_count,
                    }
                )
            return sorted(matches, key=lambda item: item["last_active_at"], reverse=True)

    def update(self, project_id: str, changes: dict, *, touch_active: bool = False) -> dict:
        with self._lock:
            directory = self._directory(project_id)
            project = self._load(directory)
            now = _now()
            if (status := changes.get("status")) != project["status"]:
                if status == "archived":
                    project["archived_at"] = now
                elif status == "active":
                    project["archived_at"] = None
                    touch_active = True
            if "files" in changes:
                changes = changes | {"files": project["files"] | self._files(changes["files"], now)}
            project.update(changes, updated_at=now)
            if touch_active:
                project["last_active_at"] = now
            self._save(directory, project)
            return project

    def attach_file(self, project_id: str, record: dict) -> None:
        slot = SLOTS[record["kind"]]
        file = {key: record[key] for key in ("id", "name", "kind")}
        self.update(project_id, {"files": {slot: file}}, touch_active=True)

    def delete(self, project_id: str) -> None:
        with self._lock:
            directory = self._directory(project_id)
            self._load(directory)
            shutil.rmtree(directory)

    def sync_legacy(self, projects: list[dict]) -> dict:
        with self._lock:
            directories = [self._directory(item["id"]) for item in projects]
            created, skipped = [], []
            for directory, values in zip(directories, projects, strict=True):
                if directory.exists():
                    skipped.append(values["id"])
                    continue
                metadata = values.copy()
                old_id = metadata.pop("latest_report_id", None)
                filename = metadata.pop("latest_report_filename", None)
                report = None
                if old_id:
                    try:
                        old = self.local.assessment_report_path(old_id)
                    except CalculationError:
                        pass
                    else:
                        report = old.read_bytes()
                        metadata["latest_report"] = {
                            "id": old_id,
                            "filename": filename or f"{metadata['name']}风资源评估报告.docx",
                            "template": None,
                            "generated_at": datetime.fromtimestamp(
                                old.stat().st_mtime, UTC
                            ).isoformat(),
                            "size_bytes": len(report),
                            "sha256": hashlib.sha256(report).hexdigest(),
                            "summary": {},
                        }
                self._create(directory, metadata, report)
                created.append(values["id"])
            return {"created": created, "skipped": skipped}

    def latest_report(self, project_id: str) -> tuple[dict, bytes]:
        with self._lock:
            directory = self._directory(project_id)
            project = self._load(directory)
            if not project["latest_report"]:
                raise ProjectNotFound("项目暂无归档报告。")
            try:
                content = self._path(directory, "latest_report.docx").read_bytes()
            except FileNotFoundError as exc:
                raise ProjectNotFound("项目暂无归档报告。") from exc
            return project["latest_report"], content

    def _append_history(self, entry: dict) -> None:
        line = _json(entry) + b"\n"
        self._history.parent.mkdir(parents=True, exist_ok=True)
        with self._history.open("a+b", buffering=0) as stream:
            stream.seek(0, os.SEEK_END)
            end = stream.tell()
            try:
                if stream.write(line) != len(line):
                    raise OSError("报告生成记录写入不完整。")
                os.fsync(stream.fileno())
            except OSError:
                stream.truncate(end)
                raise

    def record_report(
        self,
        content: bytes,
        *,
        filename: str,
        template: str,
        summary: dict,
        project_id: str | None = None,
        project_name: str = "",
        project_type: str = "",
        region: str = "",
        keep_legacy: bool = False,
    ) -> str:
        with self._lock:
            directory = self._directory(project_id) if project_id is not None else None
            project = self._load(directory) if directory is not None else None
            keep_legacy = directory is None and keep_legacy
            report_id = self.local.save_assessment_report(content) if keep_legacy else uuid4().hex
            now = _now()
            report = {
                "id": report_id,
                "filename": filename,
                "template": template,
                "generated_at": now,
                "size_bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
                "summary": summary,
            }
            entry = {
                **report,
                "project_id": project["id"] if project is not None else None,
                "project_name": project["name"] if project is not None else project_name,
                "project_type": project["type"] if project is not None else project_type,
                "region": (project["region"] or region) if project is not None else region,
            }
            if directory is None:
                try:
                    self._append_history(entry)
                except Exception:
                    if keep_legacy:
                        self.local.assessment_report_path(report_id).unlink()
                    raise
            else:
                self._replace_report(directory, project, report, entry, content)
            return report_id

    def _replace_report(self, directory, project, report, entry, content):
        path = self._path(directory, "latest_report.docx")
        try:
            previous = path.read_bytes()
        except FileNotFoundError:
            previous = None
        atomic_write(path, content)
        try:
            now = report["generated_at"]
            self._save(
                directory, dict(project, latest_report=report, last_active_at=now, updated_at=now)
            )
        except Exception:
            self._restore_report(path, previous)
            raise
        try:
            self._append_history(entry)
        except Exception:
            self._restore_report(path, previous)
            self._save(directory, project)
            raise

    @staticmethod
    def _restore_report(path: Path, previous: bytes | None) -> None:
        if previous is None:
            path.unlink()
        else:
            atomic_write(path, previous)

    def report_history(
        self, q: str, project_id: str | None, project_type: str | None, limit: int, offset: int
    ) -> dict:
        with self._lock:
            if project_id is not None:
                self._directory(project_id)
            entries = []
            try:
                with self._history.open(encoding="utf-8") as stream:
                    for line in stream:
                        if not line.endswith("\n"):
                            break
                        item = json.loads(line)
                        if project_id is not None and item["project_id"] != project_id:
                            continue
                        if project_type is not None and item["project_type"] != project_type:
                            continue
                        if any(
                            q in item[key].casefold()
                            for key in ("project_name", "region", "filename")
                        ):
                            entries.append(item)
            except FileNotFoundError:
                return {"total": 0, "items": []}
            # Newer writes come first if the timestamps are identical.
            entries.reverse()
            entries.sort(key=lambda item: item["generated_at"], reverse=True)
            items = entries[offset : offset + limit]
            for item in items:
                project_exists = False
                latest_available = False
                if item["project_id"] is not None:
                    try:
                        directory = self._directory(item["project_id"])
                        project_exists = directory.is_dir()
                        project = self._load(directory)
                        latest_available = (
                            bool(project["latest_report"])
                            and self._path(directory, "latest_report.docx").is_file()
                        )
                    except (CalculationError, ProjectNotFound):
                        pass
                item.update(project_exists=project_exists, latest_report_available=latest_available)
            return {"total": len(entries), "items": items}

    def delete_report_history(self, history_id: str) -> None:
        with self._lock:
            try:
                raw_lines = self._history.read_text(encoding="utf-8").splitlines(keepends=True)
            except FileNotFoundError as exc:
                raise ProjectNotFound("报告生成记录不存在。") from exc
            kept: list[str] = []
            removed = False
            for line in raw_lines:
                if not line.endswith("\n"):
                    break
                item = json.loads(line)
                if item.get("id") == history_id:
                    removed = True
                    continue
                kept.append(line)
            if not removed:
                raise ProjectNotFound("报告生成记录不存在。")
            atomic_write(self._history, "".join(kept).encode("utf-8"))
