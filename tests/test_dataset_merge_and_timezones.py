"""Test lossless segmented imports and fixed-offset clock semantics."""

from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
from fastapi.testclient import TestClient
from wind_platform.core.ingestion import ParseOptions, parse_dataset, preview
from wind_platform.main import create_app
from wind_platform.services.timeseries import aggregate_complete_hours, fixed_offset_seconds

CHANNELS = [
    {"index": 1, "quantity": "speed", "height": 80, "unit": "m/s", "arm": "N"},
    {"index": 2, "quantity": "speed", "statistic": "sd", "height": 80, "unit": "m/s", "arm": "N"},
]


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path)) as http:
        yield http


@pytest.mark.parametrize(
    ("declaration", "zone", "offset"),
    [
        ("UTC+05:30", "UTC+05:30", 19800),
        ("GMT-4", "UTC-04:00", -14400),
        ("Etc/GMT-7", "Etc/GMT-7", 25200),
    ],
)
def test_declared_fixed_timezone_and_hour_alignment(declaration, zone, offset):
    content = (
        f"Time Zone: {declaration}\nDate,WS,SD\n2024-01-01 00:00,4,1\n2024-01-01 01:00,8,2\n"
    ).encode()
    assert preview(content)["detected"]["timezone"] == zone
    data = parse_dataset(
        content,
        ParseOptions(
            header_line=2,
            data_line=3,
            delimiter="comma",
            timezone=zone,
            interval_minutes=60,
            channels=CHANNELS,
        ),
    )
    start = int(datetime(2024, 1, 1, tzinfo=UTC).timestamp()) - offset
    assert data["start"] == datetime.fromtimestamp(start, UTC).isoformat()
    assert fixed_offset_seconds(zone) == offset
    epochs = np.array([start, start + 3600], dtype=np.int64)
    hours, means = aggregate_complete_hours(epochs, [np.array([4.0, 8.0])], 60, zone)
    np.testing.assert_equal(hours, epochs)
    np.testing.assert_equal(means, [[4, 8]])


def test_timestamp_offset_auto_detection_and_ambiguous_clock_rejection(client):
    aware = b"Date,WS,SD\n2024-01-01T00:00:00+05:30,4,1\n2024-01-01T01:00:00+05:30,8,2\n"
    assert preview(aware)["detected"]["timezone"] == "UTC+05:30"
    ambiguous = b"Date,WS,SD\n1989-09-17T01:10:00,4,1\n"
    uploaded = client.post(
        "/api/v1/files",
        data={"tower_id": "mast", "stage": "qc"},
        files={"file": ("ambiguous.csv", ambiguous)},
    ).json()
    for zone, reason in (("Asia/Shanghai", "夏令时"), ("UTC+05:60", "时区")):
        response = client.post(
            f"/api/v1/files/{uploaded['id']}/parse",
            json={"timezone": zone, "delimiter": "comma", "channels": CHANNELS},
        )
        assert response.status_code == 422
        assert reason in response.json()["detail"]


def _import(client, rows, *, stage="qc", tower="mast", step=10, zone="UTC", channels=None):
    text = ("Date,WS,SD\n" + "\n".join(rows) + "\n").encode()
    uploaded = client.post(
        "/api/v1/files",
        data={"tower_id": tower, "stage": stage},
        files={"file": ("wind.csv", text)},
    )
    assert uploaded.status_code == 200, uploaded.text
    result = client.post(
        f"/api/v1/files/{uploaded.json()['id']}/parse",
        json={
            "timezone": zone,
            "delimiter": "comma",
            "channels": channels or CHANNELS,
            "interval_minutes": step,
        },
    )
    assert result.status_code == 200, result.text
    return result.json()["id"]


def _merge(client, ids, policy="identical-only"):
    return client.post(
        "/api/v1/datasets/merge", json={"dataset_ids": ids, "overlap_policy": policy}
    )


def test_two_half_years_match_full_year_analysis(client, tmp_path):
    start = datetime(2023, 1, 1)
    rows = [
        f"{start + timedelta(minutes=10 * i):%Y-%m-%d %H:%M},{4 + i % 9},{1 + i % 4}"
        for i in range(365 * 24 * 6)
    ]
    split = 181 * 24 * 6
    early, late = _import(client, rows[:split]), _import(client, rows[split:])
    whole = _import(client, rows)
    response = _merge(client, [late, early])
    assert response.status_code == 200, response.text
    merged = response.json()
    assert merged["row_count"] == len(rows)
    assert merged["derived_from"] == [late, early]
    assert merged["transformation"]["operation"] == "merge"
    assert (tmp_path / "datasets" / f"{merged['id']}.npz").is_file()
    assert client.get(f"/api/v1/datasets/{merged['id']}").json() == merged

    def analyze(id_):
        response = client.post("/api/v1/analysis", json={"qc_id": id_})
        assert response.status_code == 200, response.text
        return response.json()["outputs"]

    assert analyze(merged["id"]) == analyze(whole)


def test_overlap_requires_identical_values_and_preserves_gaps(client):
    earlier = _import(client, ["2024-01-01 00:00,4,1", "2024-01-01 00:10,5,"])
    later = _import(client, ["2024-01-01 00:10,5,", "2024-01-01 00:30,7,1"])
    local = client.app.state.wind_store
    before = [local.get("datasets", id_) for id_ in (earlier, later)]
    response = _merge(client, [earlier, later])
    assert response.status_code == 200, response.text
    data = local.get("datasets", response.json()["id"])
    assert data["timestamps"] == [
        "2024-01-01T00:00:00+00:00",
        "2024-01-01T00:10:00+00:00",
        "2024-01-01T00:30:00+00:00",
    ]
    assert data["channels"][1]["values"] == [1, None, 1]
    assert [local.get("datasets", id_) for id_ in (earlier, later)] == before
    error = _merge(client, [earlier, later], "error")
    assert error.status_code == 422
    assert "重叠" in error.json()["detail"]


@pytest.mark.parametrize(
    ("options", "time", "speed", "reason"),
    [
        ({"tower": "second"}, "00:10", "4", "同一测风塔"),
        ({"stage": "raw"}, "00:10", "4", "数据阶段"),
        ({"step": 30}, "00:30", "4", "采样步长"),
        ({"zone": "UTC-04:00"}, "00:10", "4", "时区"),
        ({"channels": [{**CHANNELS[0], "height": 90}, CHANNELS[1]]}, "00:10", "4", "通道"),
        ({}, "00:00", "5", "2024-01-01T00:00:00+00:00"),
        ({"step": 7}, "00:07", "4", "采样步长"),
    ],
)
def test_merge_422_reasons(client, options, time, speed, reason):
    earlier = _import(client, ["2024-01-01 00:00,4,1"])
    later = _import(client, [f"2024-01-01 {time},{speed},1"], **options)
    response = _merge(client, [earlier, later])
    assert response.status_code == 422
    assert reason in response.json()["detail"]


def test_merge_rejects_off_grid_periods(client):
    earlier = _import(client, ["2024-01-01 00:00,4,1"], step=7)
    later = _import(client, ["2024-01-01 01:00,4,1"], step=7)
    response = _merge(client, [earlier, later])
    assert response.status_code == 422
    assert "网格" in response.json()["detail"]
