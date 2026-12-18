from datetime import datetime, timedelta
from io import BytesIO

import pytest
from docx import Document
from fastapi.testclient import TestClient
from wind_platform.main import create_app


def _make_hourly_txt(first: datetime, end_exclusive: datetime, speed_fn, *, density_fn=None) -> str:
    header = "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]"
    if density_fn is not None:
        header += "\tAir Density [kg/m^3]"
    lines = [header]
    step = timedelta(hours=1)
    stamp = first
    while stamp < end_exclusive:
        speed = speed_fn(stamp)
        row = f"{stamp:%Y-%m-%d %H:%M}\t{speed}\t90"
        if density_fn is not None:
            row += f"\t{density_fn(stamp)}"
        lines.append(row)
        stamp += step
    return "\n".join(lines)


def test_custom_rolling_period_updates_long_term_summary_and_reset(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/assessment"
    first, end = datetime(2006, 11, 2, 0), datetime(2026, 11, 2, 0)

    def speed_fn(stamp: datetime) -> float:
        anniv_year = stamp.year - (stamp < stamp.replace(month=11, day=2, hour=0))
        if 2008 <= anniv_year <= 2019:
            return 7.0 if anniv_year == 2015 else (6.0 if anniv_year % 2 == 0 else 8.0)
        return 12.0

    def density_fn(stamp: datetime) -> float:
        anniv_year = stamp.year - (stamp < stamp.replace(month=11, day=2, hour=0))
        return 1.15 if 2008 <= anniv_year <= 2019 else 1.25

    txt = _make_hourly_txt(first, end, speed_fn, density_fn=density_fn)
    uploaded = client.post(f"{base}/files/source", files={"file": ("era5_20y.txt", txt.encode())})
    assert uploaded.status_code == 200, uploaded.text
    source_id = uploaded.json()["id"]
    assert uploaded.json()["window_years"] == 20

    res = client.post(
        f"{base}/files/source/{source_id}/long-term",
        json={"period_start": "2008-11-02", "period_end": "2020-11-02"},
    )
    assert res.status_code == 200, res.text
    custom = res.json()
    assert custom["window_years"] == 12
    assert custom["rolling_window"] is True
    assert (custom["start_year"], custom["end_year"]) == (2008, 2019)
    assert (custom["window_start"], custom["window_end"]) == (
        "2008-11-02T00:00",
        "2020-11-02T00:00",
    )
    assert len(custom["annual"]) == 12
    assert custom["year"] == 2015
    assert custom["mean_speed"] == pytest.approx(83.0 / 12.0, abs=0.02)
    assert custom["density_period"] == pytest.approx(1.15, abs=1e-4)

    queried = client.get(
        f"{base}/files/source/{source_id}",
        params={"period_start": "2008-11-02", "period_end": "2020-11-02"},
    )
    assert queried.status_code == 200
    assert queried.json()["window_years"] == 12

    reset = client.post(f"{base}/files/source/{source_id}/long-term", json={})
    assert reset.status_code == 200
    assert reset.json()["window_years"] == 20
    assert reset.json()["start_year"] == 2006


def test_custom_period_flows_through_multiplier_run_and_word_export(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/assessment"
    first, end = datetime(2006, 11, 2, 0), datetime(2026, 11, 2, 0)

    def speed_fn(stamp: datetime) -> float:
        anniv_year = stamp.year - (stamp < stamp.replace(month=11, day=2, hour=0))
        base_v = 6.0 if 2008 <= anniv_year <= 2019 else 11.0
        return base_v + (stamp.hour % 3) * 0.5

    txt = _make_hourly_txt(first, end, speed_fn)
    source = client.post(f"{base}/files/source", files={"file": ("era5.txt", txt.encode())}).json()
    source_id = source["id"]

    rec = client.get(
        f"{base}/multiplier-recommendation/{source_id}",
        params={
            "analysis_year": 2010,
            "period_start": "2008-11-02",
            "period_end": "2020-11-02",
        },
    )
    assert rec.status_code == 200, rec.text
    assert rec.json()["multiplier"] is not None

    # Year 2006 is outside custom period [2008, 2019] -> must fail with 422
    bad_run = client.post(
        f"{base}/runs",
        json={
            "source_id": source_id,
            "density": 1.2,
            "analysis_year": 2006,
            "period_start": "2008-11-02",
            "period_end": "2020-11-02",
        },
    )
    assert bad_run.status_code == 422

    run = client.post(
        f"{base}/runs",
        json={
            "source_id": source_id,
            "density": 1.2,
            "analysis_year": 2010,
            "period_start": "2008-11-02",
            "period_end": "2020-11-02",
        },
    )
    assert run.status_code == 200, run.text
    run_id = run.json()["id"]
    result = client.get(f"{base}/runs/{run_id}").json()
    assert result["window_years"] == 12
    assert result["analysis_start_date"] == "2010-11-02T00:00"
    assert result["analysis_end_exclusive"] == "2011-11-02T00:00"

    templates = client.get("/api/v1/reports/templates").json()
    meso_ver = next(t["version"] for t in templates if t["id"] == "mesoscale")

    # Exporting with mismatched (default) period when run used custom period must fail
    mismatch = client.post(
        f"/api/v1/reports/templates/mesoscale/{meso_ver}/export",
        data={"source_id": source_id, "run_id": run_id, "density": "1.2", "analysis_year": "2010"},
    )
    assert mismatch.status_code == 422

    report = client.post(
        f"/api/v1/reports/templates/mesoscale/{meso_ver}/export",
        data={
            "source_id": source_id,
            "run_id": run_id,
            "density": "1.2",
            "analysis_year": "2010",
            "period_start": "2008-11-02",
            "period_end": "2020-11-02",
        },
    )
    assert report.status_code == 200, report.text[:300]
    doc = Document(BytesIO(report.content))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "2010年11月02日—2011年11月01日" in text
    assert "2006" not in "\n".join(c.text for r in doc.tables[0].rows for c in r.cells)
    assert [c.text for c in doc.tables[0].rows[1].cells][:2] == ["2008", "6.50"]
    assert [c.text for c in doc.tables[0].rows[-1].cells][0] == "12年平均"

    # Historical saved run without period_start/period_end keys in calculation_options still exports
    default_run = client.post(
        f"{base}/runs", json={"source_id": source_id, "density": 1.2, "analysis_year": 2010}
    ).json()
    store = client.app.state.wind_store
    legacy_record = store.get("assessment-runs", default_run["id"])
    legacy_record["calculation_options"].pop("period_start", None)
    legacy_record["calculation_options"].pop("period_end", None)
    legacy_saved = store.put("assessment-runs", legacy_record)
    legacy_export = client.post(
        f"/api/v1/reports/templates/mesoscale/{meso_ver}/export",
        data={
            "source_id": source_id,
            "run_id": legacy_saved["id"],
            "density": "1.2",
            "analysis_year": "2010",
        },
    )
    assert legacy_export.status_code == 200, legacy_export.text[:300]


def test_custom_period_leap_day_anniversary_boundaries(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/assessment"
    txt = _make_hourly_txt(
        datetime(2020, 2, 29, 0),
        datetime(2024, 3, 1, 0),
        lambda s: 6.0,
    )
    source_id = client.post(
        f"{base}/files/source", files={"file": ("leap.txt", txt.encode())}
    ).json()["id"]

    ok = client.post(
        f"{base}/files/source/{source_id}/long-term",
        json={"period_start": "2020-02-29", "period_end": "2024-02-29"},
    )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["window_years"] == 4
    assert body["year_periods"] == [
        ["2020-02-29T00:00", "2021-02-28T00:00"],
        ["2021-02-28T00:00", "2022-02-28T00:00"],
        ["2022-02-28T00:00", "2023-02-28T00:00"],
        ["2023-02-28T00:00", "2024-02-29T00:00"],
    ]

    bad = client.post(
        f"{base}/files/source/{source_id}/long-term",
        json={"period_start": "2020-02-29", "period_end": "2024-02-28"},
    )
    assert bad.status_code == 422


def test_custom_period_rejects_invalid_ranges(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/assessment"
    txt = _make_hourly_txt(
        datetime(2004, 1, 1, 0),
        datetime(2026, 1, 1, 0),
        lambda s: 6.0,
    )
    source_id = client.post(
        f"{base}/files/source", files={"file": ("22y.txt", txt.encode())}
    ).json()["id"]

    cases = [
        {"period_start": "2008-01-01"},
        {"period_end": "2020-01-01"},
        {"period_start": "2020-01-01", "period_end": "2008-01-01"},
        {"period_start": "2020-01-01", "period_end": "2020-01-01"},
        {"period_start": "2008-11-02", "period_end": "2020-06-01"},
        {"period_start": "2008-11-02", "period_end": "2009-05-02"},
        {"period_start": "2002-01-01", "period_end": "2012-01-01"},
        {"period_start": "2016-01-01", "period_end": "2027-01-01"},
        {"period_start": "2004-01-01", "period_end": "2025-01-01"},
    ]
    for payload in cases:
        res = client.post(f"{base}/files/source/{source_id}/long-term", json=payload)
        assert res.status_code == 422, f"Expected 422 for {payload}, got {res.status_code}"


def test_annual_monthly_variance_and_long_term_monthly(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/assessment"

    def speed_fn(stamp: datetime) -> float:
        if stamp.year == 2020:
            return 6.0
        return 5.0 if stamp.month <= 6 else 7.0

    txt = _make_hourly_txt(datetime(2020, 1, 1, 0), datetime(2022, 1, 1, 0), speed_fn)
    body = client.post(
        f"{base}/files/source", files={"file": ("variance.txt", txt.encode())}
    ).json()

    assert body["monthly_labels"] == [f"{m}月" for m in range(1, 13)]
    assert len(body["annual_monthly"]) == 2
    assert body["annual_monthly_variance"][0] == pytest.approx(0.0, abs=1e-9)
    assert body["annual_monthly_variance"][1] == pytest.approx(1.0, abs=1e-9)
    assert body["long_term_monthly"][0] == pytest.approx(5.5, abs=1e-6)
    assert body["long_term_monthly"][6] == pytest.approx(6.5, abs=1e-6)

    rolling = client.post(
        f"{base}/files/source/{body['id']}/long-term",
        json={"period_start": "2020-07-01", "period_end": "2021-07-01"},
    ).json()
    assert rolling["monthly_labels"][0] == "7月"
    assert rolling["monthly_labels"][-1] == "6月"
    assert rolling["annual_monthly_variance"][0] == pytest.approx(0.25, abs=1e-9)
