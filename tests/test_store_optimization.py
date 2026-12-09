"""Exercise dataset storage and historic-file compatibility."""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import numpy as np
import pytest
from fastapi.testclient import TestClient
from wind_platform.core.ingestion import dataset_summary
from wind_platform.main import create_app
from wind_platform.services.store import LocalStore

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def dataset():
    return {
        "timestamps": ["2024-01-01T00:00:00+00:00", "2024-01-01T01:00:00+00:00"],
        "channels": [
            {"id": "c0", "values": [2.5, None]},
            {"id": "c1", "values": [1, 3]},
        ],
        "row_count": 2,
        "stage": "qc",
    }


def test_columnar_roundtrip_and_selected_columns(tmp_path, dataset):
    store = LocalStore(tmp_path)
    saved = store.put("datasets", dataset)
    assert saved == dict(dataset, id=saved["id"])
    path = tmp_path / "datasets" / saved["id"]
    metadata = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
    assert metadata.pop("storage_format") == "npz-v1"
    assert metadata == dataset_summary(saved)
    assert path.with_suffix(".npz").is_file()
    assert store.has("datasets", saved["id"])
    assert store.get("datasets", saved["id"]) == saved
    assert store.get_dataset_meta(saved["id"]) == metadata
    meta, epochs, columns = store.get_dataset_arrays(saved["id"], {"c0"})
    assert meta == metadata
    assert epochs.dtype == np.int64
    assert epochs.tolist() == [1704067200, 1704070800]
    assert list(columns) == ["c0"]
    assert columns["c0"].dtype == np.float64
    np.testing.assert_equal(columns["c0"], [2.5, np.nan])
    with pytest.raises(FileExistsError):
        store.put("datasets", dataset, saved["id"])
    assert store.get("datasets", saved["id"]) == saved


def test_legacy_dataset_requires_no_migration(tmp_path, dataset):
    id_ = "a" * 32
    old = dict(dataset, id=id_)
    folder = tmp_path / "datasets"
    folder.mkdir()
    (folder / f"{id_}.json").write_text(json.dumps(old), encoding="utf-8")
    store = LocalStore(tmp_path)
    assert store.get("datasets", id_) == old
    assert store.get_dataset_meta(id_) == dataset_summary(old)
    _, epochs, columns = store.get_dataset_arrays(id_)
    assert epochs.tolist() == [1704067200, 1704070800]
    np.testing.assert_equal(columns["c0"], [2.5, np.nan])
    np.testing.assert_equal(columns["c1"], [1, 3])


def test_preview_large_utf8_file_with_custom_header_without_reading_original(tmp_path, monkeypatch):
    prefix = ["注释" * 14] * 379
    lines = prefix + ["日期,风速[°C]"] + ["2024-01-01 00:00,5"] * 36_000
    payload = "\n".join(lines).encode()
    assert len(payload) > 600_000
    with TestClient(create_app(tmp_path)) as client:
        uploaded = client.post(
            "/api/v1/files",
            files={"file": ("中文.csv", payload)},
            data={"stage": "qc", "tower_id": "mast"},
        )
        assert uploaded.status_code == 200, uploaded.text
        local = client.app.state.wind_store
        digest = uploaded.json()["sha256"]

        def full_read(_):
            pytest.fail("large preview must avoid a full read and hash")

        monkeypatch.setattr(local, "read_original", full_read)
        head = local.read_original_lines_head(digest, 690)
        assert len(head) < len(payload)
        assert head.endswith(b"\n")
        assert "日期,风速[°C]" in head.decode("utf-8")
        result = client.post(
            f"/api/v1/files/{uploaded.json()['id']}/preview",
            json={"header_line": 380, "delimiter": "comma"},
        )
        assert result.status_code == 200, result.text
        assert result.json()["line_count"] == len(lines)
        assert result.json()["headers"] == ["日期", "风速[°C]"]


def test_root_is_anchored_and_explicit_root_takes_precedence(tmp_path, monkeypatch):
    monkeypatch.chdir(ROOT / "backend")
    monkeypatch.delenv("AEOLUS_DATA_DIR", raising=False)
    assert LocalStore().root == ROOT / "data" / "engine"
    monkeypatch.setenv("AEOLUS_DATA_DIR", str(tmp_path / "env"))
    assert LocalStore().root == tmp_path / "env"
    assert LocalStore(tmp_path).root == tmp_path


def _wind_direction_run(store, angle):
    dataset = store.put(
        "datasets",
        {
            "stage": "qc",
            "tower_id": "mast",
            "filename": "mast.csv",
            "options": {"timezone": "UTC"},
            "start": "2024-01-01T00:00:00+00:00",
            "end_exclusive": "2024-01-01T00:10:00+00:00",
            "timestamps": ["2024-01-01T00:00:00+00:00"],
            "channels": [
                {
                    "id": "c0",
                    "quantity": "direction",
                    "statistic": "mean",
                    "height": 80,
                    "arm": "N",
                    "name": "Direction",
                    "values": [angle],
                }
            ],
        },
    )
    return store.put(
        "runs",
        {"kind": "analysis", "engine_version": 1, "config": {"qc_id": dataset["id"]}},
        "d" * 32,
    )["id"]


def test_measured_direction_reuses_snapshot_across_stores(tmp_path):
    from wind_platform.services.measured_direction import run_measured_direction

    first = LocalStore(tmp_path / "first")
    other = LocalStore(tmp_path / "other")
    analysis_id = _wind_direction_run(first, 360)
    assert _wind_direction_run(other, 180) == analysis_id
    result = run_measured_direction(first, analysis_id, 16)
    assert result == run_measured_direction(first, analysis_id, 16)
    assert result == run_measured_direction(LocalStore(first.root), analysis_id, 16)
    elsewhere = run_measured_direction(other, analysis_id, 16)
    assert result["id"] == elsewhere["id"]
    assert result["outputs"]["annual-rose"]["rows"][0]["count"] == 1
    assert elsewhere["outputs"]["annual-rose"]["rows"][8]["count"] == 1
    assert len(list((first.root / "runs").glob("*.json"))) == 2


def test_measured_direction_concurrent_publish_is_idempotent(tmp_path, monkeypatch):
    from wind_platform.services.measured_direction import run_measured_direction

    original = LocalStore.put
    analysis_id = _wind_direction_run(LocalStore(tmp_path), 360)
    gate = Barrier(2)

    def synchronized_put(self, collection, data, id_=None):
        if data["kind"] == "measured-direction":
            gate.wait(timeout=5)
        return original(self, collection, data, id_)

    monkeypatch.setattr(LocalStore, "put", synchronized_put)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = [
            pool.submit(run_measured_direction, LocalStore(tmp_path), analysis_id, 16)
            for _ in range(2)
        ]
        left, right = (task.result(timeout=10) for task in tasks)
    assert left == right
    assert len(list((tmp_path / "runs").glob("*.json"))) == 2
