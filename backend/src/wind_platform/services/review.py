"""Candidate flags only. Standards require a second judgement before invalidating data."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from itertools import combinations

import numpy as np
from pydantic import BaseModel

from wind_platform.core.standards import ENGINE_VERSION
from wind_platform.core.timezones import resolve_timezone
from wind_platform.services.timeseries import (
    aggregate,
    aggregate_complete_hours,
    fixed_offset_seconds,
)


class ReviewOptions(BaseModel):
    dataset_id: str
    sea_level_pressure_confirmed: bool = False


def review(store, config):
    data, axis, arrays = store.get_dataset_arrays(config.dataset_id)
    step = data["options"]["interval_minutes"]
    timezone = data["options"]["timezone"]
    zone = resolve_timezone(timezone)
    gaps = np.diff(axis)
    channels = [c for c in data["channels"] if c["statistic"] == "mean"]
    selected = [arrays[c["id"]] for c in channels]
    directions = {i for i, c in enumerate(channels) if c["quantity"] == "direction"}
    fixed = fixed_offset_seconds(timezone, int(axis.min())) if len(axis) else None
    if fixed is None or not (gaps > 0).all():
        stamps = [datetime.fromtimestamp(int(t), zone) for t in axis]
        local_hours, hourly_values = aggregate(stamps, selected, step, directions)
    else:
        hours, hourly_values = aggregate_complete_hours(axis, selected, step, timezone, directions)
        local_hours = None
    flags, counts = [], Counter()

    def flag(t, c, rule, value, reference):
        counts[rule] += 1
        # All flags are counted; UI response bounded to avoid unbounded browser tables.
        if len(flags) < 10000:
            flags.append(
                {
                    "timestamp": t,
                    "channel": c["name"],
                    "rule": rule,
                    "value": value,
                    "reference": reference,
                    "decision": "待人工复核",
                }
            )

    for c, v, hourly in zip(channels, selected, hourly_values, strict=True):
        quantity = c["quantity"]
        finite = np.isfinite(v)
        bounds = {"speed": (0, 75), "direction": (0, 360), "temperature": (-80, 60)}
        outside = np.zeros(len(v), dtype=bool)
        if quantity in bounds:
            low, high = bounds[quantity]
            outside = finite & ((v < low) | (v >= high))
        sea_level = quantity == "pressure" and config.sea_level_pressure_confirmed
        if sea_level:
            outside = finite & ((v <= 87000) | (v >= 110000))
        jumps = np.zeros(len(v), dtype=bool)
        if quantity == "speed":
            jumps[1:] = (gaps == 600) & finite[1:] & finite[:-1] & (np.abs(np.diff(v)) >= 20)
        for i in np.flatnonzero(outside | jumps):
            stamp = datetime.fromtimestamp(int(axis[i]), UTC).isoformat()
            if outside[i] and not sea_level:
                flag(
                    stamp,
                    c,
                    "GB37523表1范围候选",
                    float(v[i]),
                    str(bounds[quantity]),
                )
            if outside[i] and sea_level:
                flag(
                    stamp,
                    c,
                    "GB37523海平面气压候选",
                    float(v[i]),
                    "(87000,110000)Pa；须确认为海平面气压",
                )
            if jumps[i]:
                flag(
                    stamp,
                    c,
                    "GB37523表3风速突变候选",
                    float(v[i] - v[i - 1]),
                    "相邻10min差绝对值<20m/s",
                )

        if quantity in {"temperature", "pressure"} and len(hourly):
            lag, threshold = (1, 5) if quantity == "temperature" else (3, 1000)
            if local_hours is not None:
                lookup = dict(zip(local_hours, hourly, strict=True))
                delay = timedelta(hours=lag)
                old = np.array([lookup.get(t - delay, np.nan) for t in local_hours])
            else:
                previous = hours - lag * 3600
                lookup = np.minimum(hours.searchsorted(previous), len(hours) - 1)
                old = np.where(hours[lookup] == previous, hourly[lookup], np.nan)
            difference = hourly - old
            for i in np.flatnonzero(np.isfinite(difference) & (np.abs(difference) >= threshold)):
                stamp = (
                    local_hours[i]
                    if local_hours is not None
                    else datetime.fromtimestamp(int(hours[i]), zone)
                )
                flag(
                    stamp.isoformat(),
                    c,
                    "GB37523表3温压趋势候选",
                    float(difference[i]),
                    f"{lag}h差绝对值<{threshold} SI单位",
                )
        if quantity in {"speed", "direction"} and len(v):
            breaks = np.flatnonzero(~(finite[1:] & (v[1:] == v[:-1]) & (gaps == step * 60))) + 1
            starts = np.r_[0, breaks]
            duration = np.diff(np.r_[starts, len(v)]) * step
            for i in np.flatnonzero(finite[starts] & (duration >= 360)):
                start = starts[i]
                flag(
                    datetime.fromtimestamp(int(axis[start]), UTC).isoformat(),
                    c,
                    "NB31147连续不变候选",
                    float(v[start]),
                    f"持续{duration[i] / 60:g}h；风向须结合非静风条件判断",
                )

    speeds = [c for c in channels if c["quantity"] == "speed"]
    by_channel = {c["id"]: values for c, values in zip(channels, hourly_values, strict=True)}
    for low, high in combinations(sorted(speeds, key=lambda c: c["height"]), 2):
        if 0 < high["height"] - low["height"] <= 20 and low["height"] >= 10:
            threshold = 2 if low["height"] > 50 else 3 if high["height"] <= 50 else None
            if threshold:
                difference = by_channel[high["id"]] - by_channel[low["id"]]
                for i in np.flatnonzero(
                    np.isfinite(difference) & (np.abs(difference) >= threshold)
                ):
                    stamp = (
                        local_hours[i]
                        if local_hours is not None
                        else datetime.fromtimestamp(int(hours[i]), zone)
                    )
                    flag(
                        stamp.isoformat(),
                        high,
                        "GB37523表2层间风速候选",
                        float(difference[i]),
                        f"与{low['name']}小时均值差绝对值<{threshold}m/s",
                    )
    return store.put(
        "runs",
        {
            "kind": "review",
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "config": config.model_dump(),
            "outputs": {
                "qc-review": {
                    "title": "合理性审核候选",
                    "method": "qc-review",
                    "status": "ready",
                    "rows": flags,
                    "summary": {
                        "counts": dict(counts),
                        "total_flags": sum(counts.values()),
                        "display_limit": 10000,
                        "missing_time_slots": int(np.maximum(0, gaps // (step * 60) - 1).sum()),
                        "sea_level_pressure_check": config.sea_level_pressure_confirmed,
                        "notice": (
                            "仅标记，不删除、不修改、不宣告质控合格。"
                            "风向360在统计时归北，在原始范围审核中列为边界候选。"
                        ),
                    },
                }
            },
        },
    )
