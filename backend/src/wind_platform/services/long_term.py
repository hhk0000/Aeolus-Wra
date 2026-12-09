"""Long-term reference windows and their direction distributions."""

from datetime import UTC, datetime
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field

from wind_platform.core import calculations as calc
from wind_platform.core.ingestion import parse_timestamp
from wind_platform.core.standards import ENGINE_VERSION
from wind_platform.core.timezones import resolve_timezone
from wind_platform.services.timeseries import (
    channel,
    epochs,
    expected_count,
    local_month_hour,
    read_series,
    shift_year,
    slice_epoch_period,
    values,
)


class LongTermOptions(BaseModel):
    tower_name: str | None = Field(default=None, max_length=240)
    reference_id: str
    result_id: str
    speed_channel: str
    direction_channel: str | None = None
    start: str
    end: str
    timezone: str = "Asia/Shanghai"
    windows: list[int] = Field(default_factory=lambda: [30, 20, 10], min_length=1, max_length=6)
    direction_period: Literal["baseline", "concurrent"] = "baseline"


def monthly_reference_rows(data, speed, direction, mask, timezone):
    _, months, _ = local_month_hour(epochs(data)[mask], timezone)
    wind_speed, wind_direction = values(speed, mask), values(direction, mask)
    rows = []
    for month in range(1, 13):
        selection = months == month
        try:
            rose = calc.rose(wind_speed[selection], wind_direction[selection])
        except calc.CalculationError:
            continue
        rows.extend(dict(row, month=month) for row in rose["rows"])
    return rows


def reference_monthly_rose(store, id_, window):
    run = store.get_run_meta(id_)
    output = run.get("outputs", {}).get("reference-rose", {})
    if run["kind"] != "long-term" or not any(
        row["window"] == window for row in output.get("summary", {}).get("windows", [])
    ):
        raise calc.CalculationError("该长期风向窗口没有可用成果。")
    config = LongTermOptions.model_validate(run["config"])
    data = read_series(store, config.reference_id, {config.speed_channel, config.direction_channel})
    zone = resolve_timezone(config.timezone)
    a = parse_timestamp(config.start, config.timezone, "auto").astimezone(zone)
    b = parse_timestamp(config.end, config.timezone, "auto").astimezone(zone)
    _, _, mask = slice_epoch_period(
        data, epochs(data), shift_year(a, 1 - window).isoformat(), b.isoformat()
    )
    speed = channel(data, config.speed_channel, "speed", "mean")
    direction = channel(data, config.direction_channel, "direction", "mean")
    return monthly_reference_rows(data, speed, direction, mask, config.timezone)


def run_long_term(store, config):
    data = read_series(store, config.reference_id, {config.speed_channel, config.direction_channel})
    result = store.get_dataset_meta(config.result_id)
    axis = epochs(data)
    if data["stage"] != "reference" or result["stage"] != "result":
        raise calc.CalculationError("长期分析需要中尺度参考和结果阶段数据。")
    if any(not 1 <= n <= 100 for n in config.windows):
        raise calc.CalculationError("长期窗口须为1至100年。")
    if config.direction_period not in {"baseline", "concurrent"}:
        raise calc.CalculationError("风向统计范围无效。")
    a = parse_timestamp(config.start, config.timezone, "auto").astimezone(
        resolve_timezone(config.timezone)
    )
    b = parse_timestamp(config.end, config.timezone, "auto").astimezone(
        resolve_timezone(config.timezone)
    )
    if shift_year(a, 1) != b:
        raise calc.CalculationError(
            "周年统计需要一个完整周年起止；终点不含当天，2月29日周年按2月28日约定。"
        )
    if (
        datetime.fromisoformat(result["start"]) > a
        or datetime.fromisoformat(result["end_exclusive"]) < b
    ):
        _, result_axis, _ = store.get_dataset_arrays(config.result_id, set())
        _, _, result_mask = slice_epoch_period(result, result_axis, a.isoformat(), b.isoformat())
        required = 365 * 24 * 60 / result["options"]["interval_minutes"]
        if len(result_axis[result_mask]) < required:
            raise calc.CalculationError("所选结果文件不足365天数据量，请核对。")
    c = channel(data, config.speed_channel, "speed", "mean")
    rows, all_values = [], {}
    for offset in range(1 - max(config.windows), 1):
        lo, hi = shift_year(a, offset), shift_year(a, offset + 1)
        _, _, mask = slice_epoch_period(data, axis, lo.isoformat(), hi.isoformat())
        v = values(c, mask)
        valid = v[np.isfinite(v)]
        if (valid < 0).any():
            raise calc.CalculationError("参考数据存在负风速，请核对缺测标记。")
        expected = expected_count(lo, hi, data["options"]["interval_minutes"])
        all_values[offset] = valid
        rows.append(
            {
                "period": f"{lo:%Y-%m-%d} / {hi:%Y-%m-%d}",
                "offset": offset,
                "mean_speed": calc.finite_mean(valid),
                "count": len(valid),
                "expected": expected,
                "coverage_percent": len(valid) / expected * 100,
                "complete": len(valid) == expected,
                "concurrent": offset == 0,
            }
        )
    means = []
    for n in sorted(set(config.windows), reverse=True):
        selected = [row for row in rows if row["offset"] >= 1 - n]
        complete = all(row["complete"] for row in selected)
        v = np.concatenate([all_values[row["offset"]] for row in selected])
        means.append(
            {
                "years": n,
                "mean_speed": calc.finite_mean(v) if complete else None,
                "complete_years": sum(row["complete"] for row in selected),
                "reason": None if complete else f"不足{n}个完整周年，不绘制该均值线。",
            }
        )
    output = {
        "reference-years": {
            "title": "长期周年风速与同期对比",
            "method": "long-term",
            "status": "ready",
            "rows": rows,
            "summary": {
                "means": means,
                "timezone": config.timezone,
                "start": a.isoformat(),
                "end_exclusive": b.isoformat(),
                "note": (
                    "n年窗口含同期分析年及之前n-1年；均值按全部时间格加权。"
                    "缺失周年均值列为部分数据，不能冒充全年。"
                ),
            },
        }
    }
    if config.direction_channel:
        d = channel(data, config.direction_channel, "direction", "mean")
        rose_rows, rose_summary = [], []
        periods = (
            [1]
            if config.direction_period == "concurrent"
            else sorted(set(config.windows), reverse=True)
        )
        for n in periods:
            lo = shift_year(a, 1 - n)
            _, _, mask = slice_epoch_period(data, axis, lo.isoformat(), b.isoformat())
            try:
                rose = calc.rose(values(c, mask), values(d, mask))
                rose_rows.extend(dict(row, window=n) for row in rose["rows"])
                rose_summary.append({k: v for k, v in rose.items() if k != "rows"} | {"window": n})
            except calc.CalculationError:
                continue
        output["reference-rose"] = {
            "title": "长期累计风向与风能",
            "method": "rose",
            "status": "ready" if rose_rows else "unavailable",
            "reason": "没有有效风速风向配对。" if not rose_rows else None,
            "rows": rose_rows,
            "summary": {
                "windows": rose_summary,
                "note": "累计方向分布以实际可用配对为分母；完整度见周年表。",
            },
        }
    else:
        output["reference-rose"] = {
            "title": "长期累计风向",
            "method": "rose",
            "status": "unavailable",
            "reason": "尚未指定风向通道。",
        }
    return store.put(
        "runs",
        {
            "kind": "long-term",
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "config": config.model_dump(),
            "outputs": output,
        },
    )
