"""Time axes, half-open selections and complete local-clock hours."""

import calendar
import re
from collections import defaultdict
from datetime import UTC, datetime

import numpy as np

from wind_platform.core import calculations as calc
from wind_platform.core.ingestion import parse_timestamp
from wind_platform.core.timezones import EXPLICIT_OFFSET
from wind_platform.core.timezones import resolve_timezone as resolve_timezone


def boundary(text, timezone):
    value = datetime.fromisoformat(text.replace("/", "-"))
    return (
        parse_timestamp(text, timezone, "auto") if value.tzinfo is None else value.astimezone(UTC)
    )


def _epoch_boundary(stamp):
    seconds = stamp.astimezone(UTC).replace(microsecond=0)
    return int(seconds.timestamp()) + bool(stamp.microsecond)


def boundary_epoch(text: str, timezone: str) -> int:
    """Return the first integer epoch second at or after this boundary."""
    return _epoch_boundary(boundary(text, timezone))


def slice_epoch_period(meta, epoch_seconds, start=None, end=None):
    zone = meta["options"]["timezone"]
    a = boundary(start, zone) if start else datetime.fromisoformat(meta["start"])
    b = boundary(end, zone) if end else datetime.fromisoformat(meta["end_exclusive"])
    if a >= b:
        raise calc.CalculationError("统计时段终点须晚于起点；采用左闭右开区间。")
    lo, hi = _epoch_boundary(a), _epoch_boundary(b)
    if (epoch_seconds[1:] > epoch_seconds[:-1]).all():
        left, right = epoch_seconds.searchsorted([lo, hi])
        return a, b, slice(left, right)
    return a, b, (epoch_seconds >= lo) & (epoch_seconds < hi)


def fixed_offset_seconds(timezone_name: str, min_epoch: int | None = None) -> int | None:
    if timezone_name == "UTC":
        return 0
    if timezone_name == "Asia/Shanghai" and min_epoch is not None and min_epoch >= 694224000:
        return 28800
    if EXPLICIT_OFFSET.fullmatch(timezone_name) or re.fullmatch(
        r"Etc/GMT(?:[+-][0-9]{1,2})?", timezone_name
    ):
        offset = resolve_timezone(timezone_name).utcoffset(None)
        return int(offset.total_seconds())
    return None


def read_series(store, id_, channel_ids=None):
    """Attach the selected arrays to their channel descriptors for service callers."""
    meta, epoch, columns = store.get_dataset_arrays(id_, channel_ids)
    for descriptor in meta["channels"]:
        if descriptor["id"] in columns:
            descriptor["values"] = columns[descriptor["id"]]
    return dict(meta, epoch_seconds=epoch)


def epochs(data):
    if "epoch_seconds" in data:
        return data["epoch_seconds"]
    return np.fromiter(
        (int(datetime.fromisoformat(t).timestamp()) for t in data["timestamps"]),
        dtype=np.int64,
        count=len(data["timestamps"]),
    )


def aggregate(stamps, arrays, interval, directions=None):
    """Original clock-hour grouping for irregular and DST-aware input."""
    _validate_hour_interval(interval)
    groups = defaultdict(list)
    for i, stamp in enumerate(stamps):
        groups[stamp.replace(minute=0, second=0, microsecond=0)].append(i)
    keys, outputs = [], [[] for _ in arrays]
    for key, ids in groups.items():
        keys.append(key)
        complete = (
            len(ids) == 60 // interval and len({stamps[i].minute for i in ids}) == 60 // interval
        )
        for index, (out, arr) in enumerate(zip(outputs, arrays, strict=True)):
            selected = arr[ids]
            if not complete or not np.isfinite(selected).all():
                out.append(np.nan)
            elif directions and index in directions:
                result = calc.circular_mean(selected)
                out.append(np.nan if result is None else result)
            else:
                out.append(float(selected.mean()))
    return keys, [np.array(v) for v in outputs]


def _validate_hour_interval(interval_minutes):
    if not 0 < interval_minutes <= 60 or 60 % interval_minutes:
        raise calc.CalculationError("小时聚合需要能够整除60分钟的原始步长。")


def _direction_means(grouped):
    if ((grouped < 0) | (grouped > 360)).any():
        raise calc.CalculationError("风向超出0至360度，不能自动折返异常值。")
    radians = np.radians(grouped)
    x, y = np.cos(radians).mean(axis=1), np.sin(radians).mean(axis=1)
    angles = np.degrees(np.arctan2(y, x)) % 360
    angles[360 - angles <= 360 * 1e-9] = 0
    angles[np.hypot(x, y) < 1e-10] = np.nan
    return angles


def aggregate_complete_hours(
    epoch_seconds, arrays, interval_minutes, timezone_name, direction_indices=None
):
    _validate_hour_interval(interval_minutes)
    if not len(epoch_seconds):
        return np.empty(0, dtype=np.int64), [np.empty(0) for _ in arrays]
    offset = fixed_offset_seconds(timezone_name, int(epoch_seconds.min()))
    if offset is None or not (epoch_seconds[1:] > epoch_seconds[:-1]).all():
        zone = resolve_timezone(timezone_name)
        stamps = [datetime.fromtimestamp(int(t), zone) for t in epoch_seconds]
        hours, values = aggregate(stamps, arrays, interval_minutes, direction_indices)
        return np.array([int(t.timestamp()) for t in hours], dtype=np.int64), values

    local = epoch_seconds + offset
    bins = local // 3600
    starts = np.r_[0, np.flatnonzero(np.diff(bins)) + 1]
    counts = np.diff(np.r_[starts, len(bins)])
    required = 60 // interval_minutes
    complete = np.flatnonzero(counts == required)
    indices = starts[complete, None] + np.arange(required)
    distinct = (np.diff((local[indices] % 3600) // 60, axis=1) != 0).all(axis=1)
    complete, indices = complete[distinct], indices[distinct]
    outputs = []
    for i, array in enumerate(arrays):
        grouped = array[indices]
        finite = np.isfinite(grouped).all(axis=1)
        valid = grouped[finite]
        result = np.full(len(starts), np.nan)
        result[complete[finite]] = (
            _direction_means(valid)
            if direction_indices and i in direction_indices
            else valid.mean(axis=1)
        )
        outputs.append(result)
    return bins[starts] * 3600 - offset, outputs


def local_month_hour(epoch_seconds, timezone_name):
    if not len(epoch_seconds):
        return tuple(np.empty(0, dtype=int) for _ in range(3))
    offset = fixed_offset_seconds(timezone_name, int(epoch_seconds.min()))
    if offset is None:
        zone = resolve_timezone(timezone_name)
        local = [datetime.fromtimestamp(int(t), zone) for t in epoch_seconds]
        return tuple(
            np.array([getattr(t, key) for t in local]) for key in ("year", "month", "hour")
        )
    local = epoch_seconds + offset
    dates = local.astype("datetime64[s]")
    months = dates.astype("datetime64[M]").astype(int)
    return months // 12 + 1970, months % 12 + 1, local // 3600 % 24


def period(data, start=None, end=None) -> tuple[datetime, datetime, np.ndarray]:
    if "epoch_seconds" in data:
        axis = data["epoch_seconds"]
        a, b, selection = slice_epoch_period(data, axis, start, end)
        if isinstance(selection, slice):
            mask = np.zeros(len(axis), dtype=bool)
            mask[selection] = True
            return a, b, mask
        return a, b, selection
    zone = data["options"]["timezone"]
    a = boundary(start, zone) if start else datetime.fromisoformat(data["start"])
    b = boundary(end, zone) if end else datetime.fromisoformat(data["end_exclusive"])
    if a >= b:
        raise calc.CalculationError("统计时段终点须晚于起点；采用左闭右开区间。")
    stamps = [datetime.fromisoformat(v) for v in data["timestamps"]]
    mask = np.array([a <= stamp < b for stamp in stamps], dtype=bool)
    return a, b, mask


def channel(data, id_: str | None, quantity=None, statistic=None) -> dict:
    found = [c for c in data["channels"] if c["id"] == id_]
    if not found:
        raise calc.CalculationError("请明确选择所需通道。")
    c = found[0]
    if quantity and c["quantity"] != quantity or statistic and c["statistic"] != statistic:
        raise calc.CalculationError("所选通道的要素或统计类型不适用。")
    return c


def speed_channels(data) -> list[dict]:
    return [c for c in data["channels"] if c["quantity"] == "speed" and c["statistic"] == "mean"]


def selected_channel(data, id_, quantity):
    if not id_:
        raise calc.CalculationError(f"请确认{quantity}通道。")
    return channel(data, id_, quantity, "mean")


def times(data, mask) -> list[datetime]:
    zone = resolve_timezone(data["options"]["timezone"])
    if "epoch_seconds" in data:
        return [datetime.fromtimestamp(int(t), zone) for t in data["epoch_seconds"][mask]]
    return [
        datetime.fromisoformat(t).astimezone(zone)
        for t, include in zip(data["timestamps"], mask, strict=True)
        if include
    ]


def values(c, mask):
    return calc.numbers(c["values"])[mask]


def expected_count(a, b, interval):
    value = (b - a).total_seconds() / (interval * 60)
    if not value.is_integer():
        raise calc.CalculationError("统计边界与时间步长不一致。")
    return int(value)


def group_statistics(stamps, v, rho, step, key_fn):
    grouped = defaultdict(list)
    for i, stamp in enumerate(stamps):
        grouped[key_fn(stamp)].append(i)
    rows = []
    for key in sorted(grouped):
        selected = v[grouped[key]]
        if np.isfinite(selected).any():
            rows.append({"period": str(key), **calc.wind_statistics(selected, rho, step)})
    return rows


def shift_year(stamp, year_offset):
    year = stamp.year + year_offset
    day = min(stamp.day, calendar.monthrange(year, stamp.month)[1])
    return stamp.replace(year=year, day=day)
