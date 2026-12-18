"""Local development store. Originals and derived products are separate, append-only."""

import hashlib
import json
import os
import re
from collections import OrderedDict
from collections.abc import Collection
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from uuid import uuid4

import numpy as np

from wind_platform.core.calculations import CalculationError
from wind_platform.core.ingestion import dataset_summary
from wind_platform.core.standards import METHODS, STANDARDS


def atomic_write(path: Path, content: bytes) -> None:
    """Publish a complete file with a same-directory replacement."""
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            os.replace(temp, path)
        finally:
            stream.close()
            temp.unlink(missing_ok=True)


class LocalStore:
    def __init__(self, root: Path | None = None):
        # Only cache IDs, never the large arrays. Each store owns its index.
        self._imports: OrderedDict[tuple[str, str, str], str] = OrderedDict()
        self._import_lock = Lock()
        self._original_lock = Lock()
        configured = os.environ.get("AEOLUS_DATA_DIR")
        repository = Path(__file__).resolve().parents[4]
        default = (
            repository / "data/engine"
            if (repository / "backend").is_dir()
            else Path("data/engine").resolve()
        )
        self.root = Path(root) if root is not None else Path(configured) if configured else default

    def put(self, collection: str, data: dict, id_: str | None = None) -> dict:
        deterministic_run = collection == "runs" and id_ is not None
        id_ = id_ or uuid4().hex
        folder = self.root / collection
        folder.mkdir(parents=True, exist_ok=True)
        data = dict(data, id=id_)
        if collection == "runs":
            used = {output["method"] for output in data.get("outputs", {}).values()}
            data["methods"] = {m["id"]: m for m in METHODS if m["id"] in used}
            sources = {m["source"] for m in data["methods"].values()}
            data["standards"] = [s for s in STANDARDS if s["id"] in sources]
        if collection == "datasets" and {"timestamps", "channels"} <= data.keys():
            self._put_dataset(
                folder,
                id_,
                data,
                self._epochs(data["timestamps"]),
                {c["id"]: np.asarray(c["values"], dtype=np.float64) for c in data["channels"]},
            )
            return data
        path = folder / f"{id_}.json"
        if deterministic_run:
            self._publish_run(path, data)
        else:
            with path.open("x", encoding="utf-8") as stream:
                json.dump(data, stream, ensure_ascii=False, allow_nan=False)
        return data

    @staticmethod
    def _publish_run(path: Path, data: dict) -> None:
        """Make a complete snapshot visible once, even across store instances."""
        temp = path.with_name(f".{uuid4().hex}.tmp")
        try:
            with temp.open("x", encoding="utf-8") as stream:
                json.dump(data, stream, ensure_ascii=False, allow_nan=False)
            if os.name == "nt":
                temp.rename(path)  # Windows rename fails if the destination already exists.
            else:
                os.link(temp, path)
        finally:
            temp.unlink(missing_ok=True)

    @staticmethod
    def _epochs(timestamps: list[str]) -> np.ndarray:
        return np.fromiter(
            (int(datetime.fromisoformat(value).timestamp()) for value in timestamps),
            dtype=np.int64,
            count=len(timestamps),
        )

    def put_dataset_arrays(
        self, data: dict, epoch_seconds: np.ndarray, columns: dict[str, np.ndarray]
    ) -> dict:
        """Save a derived data set directly from standardized columns."""
        id_ = uuid4().hex
        folder = self.root / "datasets"
        folder.mkdir(parents=True, exist_ok=True)
        return self._put_dataset(folder, id_, dict(data, id=id_), epoch_seconds, columns)

    def _put_dataset(
        self,
        folder: Path,
        id_: str,
        data: dict,
        epoch_seconds: np.ndarray,
        columns: dict[str, np.ndarray],
    ) -> dict:
        metadata_path = folder / f"{id_}.json"
        if metadata_path.exists():
            raise FileExistsError(metadata_path)
        arrays = {"epoch_seconds": epoch_seconds}
        metadata = {
            key: value for key, value in data.items() if key not in {"channels", "timestamps"}
        }
        metadata.update(storage_format="npz-v1", channels=[])
        for channel in data["channels"]:
            array = columns[channel["id"]]
            arrays[f"ch_{channel['id']}"] = array
            metadata["channels"].append(
                {key: value for key, value in channel.items() if key != "values"}
                | {"valid_count": int(np.isfinite(array).sum())}
            )
        serialized = json.dumps(metadata, ensure_ascii=False, allow_nan=False)
        sidecar = folder / f"{id_}.npz"
        stream = sidecar.open("xb")
        try:
            with stream:
                np.savez(stream, **arrays)
            stream = metadata_path.open("x", encoding="utf-8")
            try:
                with stream:
                    stream.write(serialized)
            except BaseException:
                metadata_path.unlink(missing_ok=True)
                raise
        except BaseException:
            sidecar.unlink(missing_ok=True)
            raise
        metadata.pop("storage_format")
        return metadata

    def _record_path(self, collection: str, id_: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{32,64}", id_):
            raise CalculationError("无效的数据标识。")
        return self.root / collection / f"{id_}.json"

    def has(self, collection: str, id_: str) -> bool:
        return self._record_path(collection, id_).is_file()

    def _read_record(self, collection: str, id_: str) -> dict:
        try:
            return json.loads(self._record_path(collection, id_).read_text(encoding="utf-8"))
        except FileNotFoundError as exc:
            raise CalculationError("本地数据不存在，请重新导入。") from exc

    def get(self, collection: str, id_: str) -> dict:
        data = self._read_record(collection, id_)
        if collection != "datasets" or data.get("storage_format") != "npz-v1":
            return data
        epoch, arrays = self._read_dataset_sidecar(id_, data["channels"])
        data.pop("storage_format")
        data["timestamps"] = [datetime.fromtimestamp(int(t), UTC).isoformat() for t in epoch]
        for channel in data["channels"]:
            channel.pop("valid_count")
            array = arrays[channel["id"]]
            channel["values"] = np.where(np.isfinite(array), array, None).tolist()
        return data

    def get_dataset_meta(self, id_: str) -> dict:
        data = self._read_record("datasets", id_)
        return data if data.pop("storage_format", None) == "npz-v1" else dataset_summary(data)

    def _read_dataset_sidecar(
        self, id_: str, channels: list[dict], channel_ids: Collection[str] | None = None
    ) -> tuple[np.ndarray, dict[str, np.ndarray]]:
        with np.load(self.root / "datasets" / f"{id_}.npz", allow_pickle=False) as archive:
            return archive["epoch_seconds"], {
                channel["id"]: archive[f"ch_{channel['id']}"]
                for channel in channels
                if channel_ids is None or channel["id"] in channel_ids
            }

    def get_dataset_arrays(
        self, id_: str, channel_ids: Collection[str] | None = None
    ) -> tuple[dict, np.ndarray, dict[str, np.ndarray]]:
        data = self._read_record("datasets", id_)
        if data.pop("storage_format", None) == "npz-v1":
            epoch, arrays = self._read_dataset_sidecar(id_, data["channels"], channel_ids)
            return data, epoch, arrays
        return (
            dataset_summary(data),
            self._epochs(data["timestamps"]),
            {
                c["id"]: np.asarray(c["values"], dtype=np.float64)
                for c in data["channels"]
                if channel_ids is None or c["id"] in channel_ids
            },
        )

    def get_run_meta(self, id_: str) -> dict:
        return self._read_record("runs", id_)

    def cached_import(self, key: tuple[str, str, str]) -> str | None:
        with self._import_lock:
            if key not in self._imports:
                return None
            self._imports.move_to_end(key)
            return self._imports[key]

    def remember_import(self, key: tuple[str, str, str], dataset_id: str) -> None:
        with self._import_lock:
            self._imports[key] = dataset_id
            self._imports.move_to_end(key)
            if len(self._imports) > 128:
                self._imports.popitem(last=False)

    def original(self, content: bytes) -> str:
        with self._original_lock:
            return self._store_original(content)

    def _store_original(self, content: bytes) -> str:
        digest = hashlib.sha256(content).hexdigest()
        folder = self.root / "originals"
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{digest}.bin"
        try:
            with path.open("xb") as stream:
                stream.write(content)
        except FileExistsError:
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise CalculationError("原始文件哈希校验失败。") from None
        return digest

    def _original_path(self, digest: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise CalculationError("原始文件哈希无效。")
        return self.root / "originals" / f"{digest}.bin"

    def read_original(self, digest: str) -> bytes:
        content = self._original_path(digest).read_bytes()
        if hashlib.sha256(content).hexdigest() != digest:
            raise CalculationError("原始文件哈希校验失败。")
        return content

    def read_original_lines_head(
        self, digest: str, min_lines: int = 350, max_bytes: int = 524288
    ) -> bytes:
        path = self._original_path(digest)
        size = path.stat().st_size
        if size <= max_bytes:
            return self.read_original(digest)
        head = bytearray()
        lines = 0
        limit = min(size, 8 * 1024 * 1024)
        with path.open("rb") as stream:
            while len(head) < limit and (len(head) < 65536 or lines < min_lines):
                block = stream.read(min(65536, limit - len(head)))
                if not block:
                    break
                head.extend(block)
                lines += block.count(b"\n")
        if len(head) < size:
            return bytes(head[: head.rfind(b"\n") + 1])
        return bytes(head)

    def save_assessment_report(self, content: bytes) -> str:
        folder = self.root / "assessment-reports"
        folder.mkdir(parents=True, exist_ok=True)
        report_id = uuid4().hex
        with (folder / f"{report_id}.docx").open("xb") as stream:
            stream.write(content)
        return report_id

    def assessment_report_path(self, report_id: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{32}", report_id):
            raise CalculationError("无效的报告标识。")
        path = self.root / "assessment-reports" / f"{report_id}.docx"
        if not path.is_file():
            raise CalculationError("本地报告不存在。")
        return path
