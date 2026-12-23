import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from wind_platform.main import create_app
from wind_platform.services import project_archive
from wind_platform.services.report_catalog import release
from wind_platform.services.store import LocalStore

PROJECTS = "/api/v1/projects"
REPORTS = "/api/v1/reports"
HISTORY = f"{REPORTS}/history"
EXPORT = f"{REPORTS}/templates/mesoscale/1.3.8/export"
SOURCE = (
    b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
    b"2023-01-01 00:00\t5\t90\n2023-01-01 01:00\t6\t90\n2023-12-31 23:00\t8\t90\n"
)
ENERGY = ("序号,尾流后理论年发电量(MWh),单机容量(MW)\n1,10000,5\n2,12000,6.25\n").encode()


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path)) as instance:
        yield instance


def create(client, project_id, name="山地风场", project_type="风资源评估", region="内蒙古"):
    response = client.post(
        PROJECTS,
        json={
            "id": project_id,
            "name": name,
            "region": region,
            "type": project_type,
            "assessment_source": "mesoscale",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def upload(client, endpoint, project_id, name, content):
    result = client.post(
        endpoint,
        files={"file": (name, content)},
        data={} if project_id is None else {"project_id": project_id},
    )
    assert result.status_code == 200, result.text
    return result.json()


def test_project_lifecycle_search_and_activity_sort(client, monkeypatch):
    start = datetime(2026, 12, 8, tzinfo=UTC)
    stamps = ((start + timedelta(seconds=step)).isoformat() for step in range(20))
    monkeypatch.setattr(project_archive, "_now", lambda: next(stamps))
    a = create(client, "proj-A", name="ERA 山地", region="河北")
    b = create(client, "proj-B", project_type="可研 / 初设")
    assert a["status"] == "active" and a["archived_at"] is None
    assert a["created_at"] == a["updated_at"] == a["last_active_at"]
    assert set(a["files"]) == {"source", "energy", "kmz", "pressure", "thunderstorm"}
    assert a["engineering_files"] == [] and a["latest_report"] is None
    assert [p["id"] for p in client.get(PROJECTS).json()] == ["proj-B", "proj-A"]

    archived = client.patch(f"{PROJECTS}/proj-A", json={"status": "archived"}).json()
    assert archived["archived_at"] == archived["updated_at"]
    assert archived["last_active_at"] == a["last_active_at"]
    assert [p["id"] for p in client.get(PROJECTS, params={"status": "active"}).json()] == ["proj-B"]
    by_region = client.get(
        PROJECTS, params={"status": "archived", "type": "风资源评估", "q": "河北"}
    ).json()
    assert by_region[0]["id"] == "proj-A" and by_region[0]["file_count"] == 0
    assert client.get(PROJECTS, params={"type": "可研 / 初设", "q": "era"}).json() == []

    restored = client.patch(f"{PROJECTS}/proj-A", json={"status": "active"}).json()
    assert restored["archived_at"] is None
    assert restored["last_active_at"] > b["last_active_at"]
    touched = client.patch(
        f"{PROJECTS}/proj-B",
        json={
            "touch_active": True,
            "engineering_files": [{"id": "mock-file", "name": "工程资料.txt"}],
        },
    ).json()
    assert touched["status"] == "active"
    listing = client.get(PROJECTS, params={"status": "all"}).json()
    assert [p["id"] for p in listing] == ["proj-B", "proj-A"]
    assert listing[0]["file_count"] == 1 and "files" not in listing[0]
    assert client.get(f"{PROJECTS}/proj-A").json() == restored
    assert client.get(f"{PROJECTS}/proj-B/report/latest").status_code == 404
    assert client.get(f"{PROJECTS}/missing").status_code == 404
    assert (
        client.post(
            PROJECTS, json={"id": "proj-A", "name": "重复", "type": "风资源评估"}
        ).status_code
        == 409
    )


def test_current_file_slots_replace_and_download_originals(client, tmp_path):
    create(client, "materials")
    source_api = f"{REPORTS}/assessment/files/source"
    source = upload(client, source_api, "materials", "风期资料.txt", SOURCE)
    energy = upload(client, f"{REPORTS}/mesoscale/energy/parse", "materials", "电量.csv", ENERGY)
    kmz_data = BytesIO()
    with ZipFile(kmz_data, "w") as packed:
        packed.writestr(
            "doc.kml",
            '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>'
            "<name>正选</name><Placemark><name>1</name>"
            "<Point><coordinates>109.5,24.1,0</coordinates></Point></Placemark>"
            "</Folder></Document></kml>",
        )
    kmz = upload(
        client, f"{REPORTS}/mesoscale/energy/kmz", "materials", "机位.kmz", kmz_data.getvalue()
    )
    detail = client.get(f"{PROJECTS}/materials").json()
    for slot, record, raw in (
        ("source", source, SOURCE),
        ("energy", energy, ENERGY),
        ("kmz", kmz, kmz_data.getvalue()),
    ):
        ref = detail["files"][slot]
        assert ref["id"] == record["id"] and ref["name"] == record["name"]
        assert ref["kind"] == record["kind"] and ref["updated_at"]
        response = client.get(f"{REPORTS}/assessment/files/{ref['id']}/download")
        assert response.content == raw
        assert unquote(response.headers["Content-Disposition"]).endswith(record["name"])
    source2 = upload(client, source_api, "materials", "补测.txt", SOURCE)
    assert source2["id"] != source["id"] and source2["sha256"] == source["sha256"]
    assert len(list((tmp_path / "originals").glob("*.bin"))) == 3
    newer = client.get(f"{PROJECTS}/materials").json()
    assert newer["files"]["source"]["id"] == source2["id"]
    assert newer["last_active_at"] > detail["last_active_at"]
    assert client.get(PROJECTS).json()[0]["file_count"] == 3
    cleared = client.patch(f"{PROJECTS}/materials", json={"files": {"energy": None}}).json()
    assert cleared["files"]["energy"] is None
    assert cleared["files"]["source"] == newer["files"]["source"]
    assert cleared["files"]["kmz"] == newer["files"]["kmz"]


def test_real_exports_keep_one_project_report_and_log_all_generations(client, tmp_path):
    create(client, "first", name="达拉特旗")
    create(client, "second", name="围场二期", region="河北", project_type="可研 / 初设")
    source = upload(client, f"{REPORTS}/assessment/files/source", None, "wind.txt", SOURCE)
    energy = upload(client, f"{REPORTS}/mesoscale/energy/parse", None, "energy.csv", ENERGY)
    run_options = {"source_id": source["id"], "density": 1.2, "analysis_year": 2023}
    run = client.post(f"{REPORTS}/assessment/runs", json=run_options)
    assert run.status_code == 200, run.text
    form = {
        **run_options,
        "run_id": run.json()["id"],
        "energy_id": energy["id"],
        "energy_config": json.dumps({"consider_curtailment": True, "curtailment_percent": 7}),
    }
    ids, reports = [], []
    folder = tmp_path / "projects" / "first"
    for factor in (65, 70, 75):
        response = client.post(EXPORT, data={**form, "project_id": "first", "factor": factor})
        assert response.status_code == 200, response.text[:500]
        assert response.headers["X-Project-Id"] == "first"
        ids.append(response.headers["X-Assessment-Report-Id"])
        reports.append(response.content)
        assert sorted(file.name for file in folder.iterdir()) == [
            "latest_report.docx",
            "project.json",
        ]
        assert (folder / "latest_report.docx").read_bytes() == response.content
    assert len(set(ids)) == 3 and len(set(reports)) == 3
    latest = client.get(f"{PROJECTS}/first/report/latest")
    assert latest.content == reports[-1]
    filename = unquote(latest.headers["Content-Disposition"]).split("''", 1)[1]
    assert filename.startswith("达拉特旗风资源评估报告") and filename.endswith(".docx")
    detail = client.get(f"{PROJECTS}/first").json()
    assert detail["latest_report"]["id"] == ids[-1]

    history = client.get(HISTORY, params={"project_id": "first"}).json()
    assert [record["id"] for record in history["items"]] == ids[::-1]
    assert history["total"] == 3
    for item in history["items"]:
        assert item["project_exists"] and item["latest_report_available"]
        assert item["project_name"] == "达拉特旗" and item["region"] == "内蒙古"
        assert item["project_type"] == "风资源评估" and item["filename"] == filename
    record = history["items"][0]
    assert record["summary"] == {
        "analysis_year": 2023,
        "consider_curtailment": True,
        "curtailment_percent": 7,
        "primary_count": 2,
        "capacity_mw": 11.25,
        "net_energy_mwh": pytest.approx(15345),
        "equivalent_hours": pytest.approx(1364),
    }
    assert detail["latest_report"]["summary"] == record["summary"]
    assert record["sha256"] == hashlib.sha256(latest.content).hexdigest()
    assert record["size_bytes"] == len(latest.content)
    assert detail["last_active_at"] == detail["updated_at"] == record["generated_at"]

    other = client.post(EXPORT, data={**form, "project_id": "second"})
    assert other.status_code == 200, other.text[:500]
    legacy = client.post(EXPORT, data={**form, "project": "不带项目编号", "region": "陕西"})
    assert legacy.status_code == 200, legacy.text[:500]
    assert "X-Project-Id" not in legacy.headers
    legacy_id = legacy.headers["X-Assessment-Report-Id"]
    assert client.get(f"{REPORTS}/assessment/documents/{legacy_id}").content == legacy.content
    assert sorted(file.stem for file in (tmp_path / "assessment-reports").glob("*.docx")) == [
        legacy_id
    ]
    all_items = client.get(HISTORY).json()
    assert all_items["total"] == 5
    assert all_items["items"][0]["id"] == legacy_id
    assert all_items["items"][0]["project_id"] is None
    assert not all_items["items"][0]["project_exists"]
    assert not all_items["items"][0]["latest_report_available"]
    assert all_items["items"][0]["project_name"] == "不带项目编号"
    assert all_items["items"][1]["project_id"] == "second"
    by_region = client.get(HISTORY, params={"q": "河北", "type": "可研 / 初设"}).json()
    assert by_region["total"] == 1 and by_region["items"][0]["project_id"] == "second"
    page = client.get(HISTORY, params={"q": "DOCX", "limit": 1, "offset": 1}).json()
    assert page["total"] == 5 and page["items"][0]["project_id"] == "second"
    assert client.get(HISTORY, params={"limit": 201}).status_code == 422
    lines = (tmp_path / "report_history.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 5
    stored = [json.loads(line) for line in lines]
    assert all("project_exists" not in entry for entry in stored)
    assert stored[2]["summary"]["equivalent_hours"] == pytest.approx(1364)


def record_sample(archive, project_id, content=b"example"):
    return archive.record_report(
        content,
        filename="example.docx",
        template="mesoscale/1.3.8",
        summary={},
        project_id=project_id,
    )


def test_atomic_replace_failure_preserves_previous_report(client, tmp_path, monkeypatch):
    create(client, "atomic")
    archive = client.app.state.project_archive
    old = record_sample(archive, "atomic", b"old")
    real_replace = os.replace

    def failed_replace(source, destination):
        if destination.name == "latest_report.docx":
            assert Path(source).parent == destination.parent
            assert Path(source).read_bytes() == b"new"
            assert Path(destination).read_bytes() == b"old"
            raise OSError("simulated replace failure")
        return real_replace(source, destination)

    with monkeypatch.context() as patch:
        patch.setattr(os, "replace", failed_replace)
        with pytest.raises(OSError, match="simulated"):
            record_sample(archive, "atomic", b"new")
    assert (tmp_path / "projects" / "atomic" / "latest_report.docx").read_bytes() == b"old"
    assert archive.get("atomic")["latest_report"]["id"] == old
    assert client.get(HISTORY).json()["total"] == 1

    with monkeypatch.context() as patch:

        def failed_append(_entry):
            raise OSError("simulated log failure")

        patch.setattr(archive, "_append_history", failed_append)
        with pytest.raises(OSError, match="simulated"):
            record_sample(archive, "atomic", b"new")
    assert archive.latest_report("atomic")[1] == b"old"
    assert archive.get("atomic")["latest_report"]["id"] == old
    assert client.get(HISTORY).json()["total"] == 1


def test_concurrent_exports_leave_matching_bytes_metadata_and_log(client):
    create(client, "parallel")
    archive = client.app.state.project_archive
    payloads = [f"report-{i}".encode() for i in range(6)]
    with ThreadPoolExecutor() as executor:
        ids = list(executor.map(lambda data: record_sample(archive, "parallel", data), payloads))
    report, content = archive.latest_report("parallel")
    assert content == dict(zip(ids, payloads, strict=True))[report["id"]]
    log = client.get(HISTORY).json()
    assert log["total"] == 6 and log["items"][0]["id"] == report["id"]
    assert {item["id"] for item in log["items"]} == set(ids)


def test_delete_project_preserves_originals_and_audit(client, tmp_path):
    create(client, "delete-me")
    source = upload(client, f"{REPORTS}/assessment/files/source", "delete-me", "source.txt", SOURCE)
    report_id = record_sample(client.app.state.project_archive, "delete-me")
    log = tmp_path / "report_history.jsonl"
    before = log.read_bytes()
    url = f"{PROJECTS}/delete-me"
    assert client.delete(f"{PROJECTS}/invalid!").status_code == 422
    assert client.get(url).status_code == 200
    deleted = client.delete(url)
    assert deleted.status_code == 200 and deleted.json() == {"deleted": True, "id": "delete-me"}
    assert not (tmp_path / "projects" / "delete-me").exists()
    assert (tmp_path / "originals" / f"{source['sha256']}.bin").read_bytes() == SOURCE
    assert log.read_bytes() == before
    assert client.get(f"{url}/report/latest").status_code == 404
    assert client.delete(url).status_code == 404
    assert client.get("/api/v1/settings/delete-password").status_code == 404
    item = client.get(HISTORY).json()["items"][0]
    assert item["id"] == report_id and item["project_name"] == "山地风场"
    assert not item["project_exists"] and not item["latest_report_available"]


def test_migration_idempotency_and_path_safety(client, tmp_path):
    url = f"{PROJECTS}/sync-legacy"
    old_report = b"old project report"
    local = LocalStore(tmp_path)
    old_id = local.save_assessment_report(old_report)
    old = {
        "id": 1700000000000,
        "name": "旧项目",
        "type": "风资源评估",
        "assessmentSource": "mesoscale",
        "status": "archived",
        "latest_report_id": old_id,
        "latest_report_filename": "历史报告.docx",
    }
    first = client.post(url, json={"projects": [old]})
    assert first.status_code == 200 and first.json() == {
        "created": ["1700000000000"],
        "skipped": [],
    }
    detail = client.get(f"{PROJECTS}/1700000000000").json()
    assert detail["assessment_source"] == "mesoscale"
    assert detail["archived_at"] and detail["latest_report"]["id"] == old_id
    response = client.get(f"{PROJECTS}/1700000000000/report/latest")
    assert response.content == old_report
    assert unquote(response.headers["Content-Disposition"]).endswith("历史报告.docx")
    assert local.assessment_report_path(old_id).read_bytes() == old_report
    old.update(name="不应覆盖", latest_report_id="0" * 32)
    second = client.post(url, json={"projects": [old]})
    assert second.json() == {"created": [], "skipped": ["1700000000000"]}
    assert client.get(f"{PROJECTS}/1700000000000").json() == detail
    assert client.get(HISTORY).json() == {"total": 0, "items": []}
    for value in ("../x", "a/b", "a\\b", ".", "a" * 65):
        malformed = {"id": value, "name": "路径检查", "type": "风资源评估"}
        assert client.post(PROJECTS, json=malformed).status_code == 422
        assert client.post(url, json={"projects": [malformed]}).status_code == 422
        assert client.get(HISTORY, params={"project_id": value}).status_code == 422
        rejected = client.post(
            f"{REPORTS}/assessment/files/source",
            data={"project_id": value},
            files={"file": ("wind.txt", SOURCE)},
        )
        assert rejected.status_code == 422
    assert not (tmp_path / "x").exists()


def test_delete_report_history_item(client):
    create(client, "hist-del")
    archive = client.app.state.project_archive
    first_id = record_sample(archive, "hist-del", b"v1")
    second_id = record_sample(archive, "hist-del", b"v2")

    before = client.get(HISTORY).json()
    assert before["total"] == 2
    assert [item["id"] for item in before["items"]] == [second_id, first_id]

    deleted = client.delete(f"{HISTORY}/{first_id}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": first_id}

    after = client.get(HISTORY).json()
    assert after["total"] == 1
    assert [item["id"] for item in after["items"]] == [second_id]

    assert client.delete(f"{HISTORY}/{first_id}").status_code == 404
    assert client.delete(f"{HISTORY}/../bad").status_code in (404, 422)


def test_assessment_export_full_multipart_form(client):
    create(client, "full")
    source = upload(client, f"{REPORTS}/assessment/files/source", None, "wind.txt", SOURCE)
    energy = upload(client, f"{REPORTS}/mesoscale/energy/parse", None, "energy.csv", ENERGY)
    options = dict(
        source_id=source["id"],
        density=1.2,
        analysis_year=2023,
        density_reference_height_m=100,
        hub_height_m=120,
        hub_density=1.198,
        wind_shear_exponent=0.14,
        period_start="2023-01-01",
        period_end="2024-01-01",
    )
    run = client.post(f"{REPORTS}/assessment/runs", json=options)
    assert run.status_code == 200, run.text
    template = Document(BytesIO(release("mesoscale", "1.3.8")[0]))
    losses = {row.cells[0].text: 2 for row in template.tables[-1].rows[2:-2]}
    fields = {
        **options,
        "run_id": run.json()["id"],
        "project_id": "full",
        "project": "Wind",
        "region": "North",
        "lat": 40,
        "lon": 110,
        "alt": 800,
        "factor": 75,
        "weibull_method": "moments",
        "extreme": "{}",
        "energy_id": energy["id"],
        "energy_config": json.dumps({"consider_curtailment": True}),
        "energy_sensitivity": json.dumps({"standard": losses}),
        "chart_colors": json.dumps({"windSpeed": "#123456"}),
    }
    assert len(fields) == 23
    # Exercise the multipart parser at the limit, including room for future options.
    fields.update({f"reserved_{i}": "1" for i in range(9)})
    response = client.post(EXPORT, files={k: (None, str(v)) for k, v in fields.items()})
    assert response.status_code == 200, response.text[:400]
    with ZipFile(BytesIO(response.content)) as doc:
        assert "word/document.xml" in doc.namelist()
