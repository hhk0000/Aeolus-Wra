"""Check precision, calendar semantics and the long-reference hot path."""

from datetime import UTC, datetime, timedelta
from time import perf_counter
from zoneinfo import ZoneInfo

import numpy as np
import pytest
from wind_platform.services.analysis import LongTermOptions, aggregate, run_long_term
from wind_platform.services.review import ReviewOptions, review
from wind_platform.services.store import LocalStore


def test_hourly_aggregation_matches_legacy_including_historical_dst():
    from wind_platform.services.timeseries import (
        aggregate_complete_hours,
        fixed_offset_seconds,
    )

    assert fixed_offset_seconds("Asia/Shanghai", 694223999) is None
    assert fixed_offset_seconds("Asia/Shanghai", 694224000) == 28800
    assert fixed_offset_seconds("Etc/GMT+3") == -10800
    zone = ZoneInfo("Asia/Shanghai")
    for year in (1989, 2024):
        start = datetime(year, 5, 1, tzinfo=UTC)
        stamps = [start + timedelta(minutes=m) for m in range(0, 240, 10) if m != 70]
        epochs = np.array([int(t.timestamp()) for t in stamps])
        v = np.arange(len(stamps), dtype=float)
        v[12] = np.nan
        d = np.array([355, 5] * 3 + [0] * 11 + [0, 180] * 3, dtype=float)
        old_hours, old_values = aggregate([t.astimezone(zone) for t in stamps], [v, d], 10, {1})
        hours, result = aggregate_complete_hours(epochs, [v, d], 10, zone.key, {1})
        assert hours.tolist() == [int(t.timestamp()) for t in old_hours]
        np.testing.assert_allclose(result, old_values, rtol=0, atol=1e-12)
        assert result[1][0] == pytest.approx(0, abs=1e-12)
        assert np.isnan(result[1][-1])


def test_slice_respects_micros_exclusive_end_and_unsorted_legacy_axis():
    from wind_platform.services.timeseries import boundary_epoch, slice_epoch_period

    meta = {
        "options": {"timezone": "UTC"},
        "start": "1970-01-01T00:00:00+00:00",
        "end_exclusive": "1970-01-01T00:00:05+00:00",
    }
    assert boundary_epoch("1969-12-31T23:59:59.500", "UTC") == 0
    bounds = ("1970-01-01T00:00:00.500", "1970-01-01T00:00:03")
    axis = np.arange(5)
    assert slice_epoch_period(meta, axis, *bounds)[2] == slice(1, 3)
    unsorted = np.array([4, 2, 1, 3, 0])
    np.testing.assert_equal(unsorted[slice_epoch_period(meta, unsorted, *bounds)[2]], [2, 1])


def test_long_reference_30_year_result_and_budget(tmp_path):
    store = LocalStore(tmp_path)
    first, last = datetime(1995, 1, 1, tzinfo=UTC), datetime(2025, 1, 1, tzinfo=UTC)
    axis = np.arange(int(first.timestamp()), int(last.timestamp()), 3600)
    stamps = [datetime.fromtimestamp(int(epoch), UTC).isoformat() for epoch in axis]
    channels = [
        {
            "id": "speed",
            "quantity": "speed",
            "statistic": "mean",
            "values": [6] * len(axis),
        },
        {
            "id": "dir",
            "quantity": "direction",
            "statistic": "mean",
            "values": [360] * len(axis),
        },
    ]
    reference = store.put(
        "datasets",
        {
            "stage": "reference",
            "options": {"timezone": "UTC", "interval_minutes": 60},
            "start": first.isoformat(),
            "end_exclusive": last.isoformat(),
            "timestamps": stamps,
            "channels": channels,
        },
    )
    recent = "2024-01-01T00:00:00+00:00"
    result = store.put(
        "datasets",
        {
            "stage": "result",
            "options": reference["options"],
            "start": recent,
            "end_exclusive": last.isoformat(),
            "timestamps": stamps[-8784:],
            "channels": [{**c, "values": c["values"][-8784:]} for c in channels],
        },
    )
    config = LongTermOptions(
        reference_id=reference["id"],
        result_id=result["id"],
        speed_channel="speed",
        direction_channel="dir",
        start=recent,
        end=last.isoformat(),
        timezone="UTC",
    )
    started = perf_counter()
    outputs = run_long_term(store, config)["outputs"]
    elapsed = perf_counter() - started
    print(f"30-year long-term analysis: {elapsed:.4f}s ({len(axis)} hourly records)")
    assert len(outputs["reference-years"]["rows"]) == 30
    assert sum(row["count"] for row in outputs["reference-years"]["rows"]) == len(axis)
    assert [row["mean_speed"] for row in outputs["reference-years"]["summary"]["means"]] == [6] * 3
    roses = outputs["reference-rose"]["rows"]
    assert [row["frequency"] for row in roses if row["sector"] == 0] == [100] * 3
    assert elapsed < 0.5


def test_review_preserves_candidate_order_and_values(tmp_path):
    store = LocalStore(tmp_path)
    start = datetime(2024, 1, 1, tzinfo=UTC)
    stamps = [(start + timedelta(minutes=10 * i)).isoformat() for i in range(48)]
    channels = [
        ("low", "speed", 60, [4] * 36 + [80] * 12),
        ("high", "speed", 80, [10] * 48),
        ("dir", "direction", 60, [360] * 48),
        ("temp", "temperature", 60, [10] * 6 + [16] * 42),
        ("pressure", "pressure", 60, [90_000] * 18 + [91_500] * 24 + [86_000] * 6),
    ]
    data = store.put(
        "datasets",
        {
            "options": {"timezone": "UTC", "interval_minutes": 10},
            "timestamps": stamps,
            "channels": [
                {
                    "id": name,
                    "name": name,
                    "quantity": quantity,
                    "height": height,
                    "statistic": "mean",
                    "values": values,
                }
                for name, quantity, height, values in channels
            ],
        },
    )
    output = review(store, ReviewOptions(dataset_id=data["id"], sea_level_pressure_confirmed=True))[
        "outputs"
    ]["qc-review"]
    bounds = "GB37523表1范围候选"
    step = "GB37523表3风速突变候选"
    repeated = "NB31147连续不变候选"
    trend = "GB37523表3温压趋势候选"
    slp = "GB37523海平面气压候选"
    layer = "GB37523表2层间风速候选"
    expected = [
        (36, "low", bounds, 80),
        (36, "low", step, 76),
        *((i, "low", bounds, 80) for i in range(37, 48)),
        (0, "low", repeated, 4),
        (0, "high", repeated, 10),
        *((i, "dir", bounds, 360) for i in range(48)),
        (0, "dir", repeated, 360),
        (6, "temp", trend, 6),
        *((i, "pressure", slp, 86000) for i in range(42, 48)),
        *((i, "pressure", trend, 1500) for i in (18, 24, 30)),
        (42, "pressure", trend, -5500),
        *((i, "high", layer, 6 if i < 36 else -70) for i in range(0, 48, 6)),
    ]
    assert [
        (stamps.index(row["timestamp"]), row["channel"], row["rule"], row["value"])
        for row in output["rows"]
    ] == expected
    assert output["summary"]["counts"] == {
        bounds: 60,
        step: 1,
        repeated: 3,
        trend: 5,
        slp: 6,
        layer: 8,
    }
    assert output["summary"]["total_flags"] == len(expected)
    assert output["summary"]["missing_time_slots"] == 0
