"""Pair and regress wind series for a common observation window."""

from collections import defaultdict
from datetime import UTC, datetime
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field

from wind_platform.core import calculations as calc
from wind_platform.core.ingestion import parse_timestamp
from wind_platform.core.standards import ENGINE_VERSION
from wind_platform.services.timeseries import (
    aggregate_complete_hours,
    channel,
    epochs,
    read_series,
    slice_epoch_period,
    values,
)


class CorrelationOptions(BaseModel):
    target_id: str
    reference_id: str
    target_channel: str
    reference_channel: str
    direction_id: str | None = None
    direction_channel: str | None = None
    start: str
    end: str
    timezone: str = "Asia/Shanghai"
    sectors: int = Field(default=16, ge=1, le=36)
    aggregation: Literal["hourly", "native"] = "hourly"
    through_origin: bool = False


def channel_series(data, c, start, end, aggregation):
    axis = epochs(data)
    _, _, selection = slice_epoch_period(data, axis, start, end)
    stamps, v = axis[selection], values(c, selection)
    if aggregation == "hourly":
        stamps, arrays = aggregate_complete_hours(
            stamps,
            [v],
            data["options"]["interval_minutes"],
            data["options"]["timezone"],
            {0} if c["quantity"] == "direction" else set(),
        )
        v = arrays[0]
    elif aggregation != "native":
        raise calc.CalculationError("相关性聚合方式无效。")
    return {
        datetime.fromtimestamp(int(t), UTC): value
        for t, value in zip(stamps, v, strict=True)
        if np.isfinite(value)
    }


def correlation_data(store, config):
    target = read_series(store, config.target_id, {config.target_channel})
    reference = read_series(store, config.reference_id, {config.reference_channel})
    if (
        config.aggregation == "native"
        and target["options"]["interval_minutes"] != reference["options"]["interval_minutes"]
    ):
        raise calc.CalculationError("原始步长不同，请选择完整小时对齐。")
    a = parse_timestamp(config.start, config.timezone, "auto").isoformat()
    b = parse_timestamp(config.end, config.timezone, "auto").isoformat()
    x = channel_series(
        reference,
        channel(reference, config.reference_channel, "speed", "mean"),
        a,
        b,
        config.aggregation,
    )
    y = channel_series(
        target, channel(target, config.target_channel, "speed", "mean"), a, b, config.aggregation
    )
    common = sorted(x.keys() & y.keys())
    d = None
    if config.sectors > 1:
        if not config.direction_id:
            raise calc.CalculationError("分扇区相关性需明确风向数据源和通道。")
        direction = read_series(store, config.direction_id, {config.direction_channel})
        d = channel_series(
            direction,
            channel(direction, config.direction_channel, "direction", "mean"),
            a,
            b,
            config.aggregation,
        )
        common = sorted(set(common) & d.keys())
    rows = []
    grouped = defaultdict(list)
    indices = (
        calc.sector_indices([d[t] for t in common], config.sectors)
        if d is not None
        else np.zeros(len(common), dtype=int)
    )
    for t, sector in zip(common, indices, strict=True):
        grouped[sector].append(t)
    for sector in range(config.sectors):
        stamps = grouped[sector]
        xs, ys = [x[t] for t in stamps], [y[t] for t in stamps]
        row = {
            "sector": sector,
            "label": calc.COMPASS[sector]
            if config.sectors == 16
            else f"{sector * 360 / config.sectors:g}°"
            if config.sectors > 1
            else "整体",
            "count": len(stamps),
        }
        try:
            row.update(calc.regression(xs, ys, config.through_origin))
            row["sufficient_samples"] = len(stamps) >= 30
        except calc.CalculationError as exc:
            row["reason"] = str(exc)
        # Deterministic display thinning; fit always uses all paired samples.
        stride = max(1, math_ceil(len(stamps) / 1200))
        row["points"] = [[float(x[t]), float(y[t])] for t in stamps[::stride]]
        rows.append(row)
    return rows, {
        "paired_count": len(common),
        "target_count": len(y),
        "reference_count": len(x),
        "aggregation": config.aggregation,
        "note": "回归使用所有同期样本；单幅显示最多1200点；R²为1-SSE/SST，过原点时不等于r²。",
    }


def math_ceil(value):
    return int(np.ceil(value))


def run_correlation(store, config):
    rows, summary = correlation_data(store, config)
    return store.put(
        "runs",
        {
            "kind": "correlation",
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "config": config.model_dump(),
            "outputs": {
                "correlation": {
                    "title": "同期相关性散点图",
                    "method": "correlation",
                    "status": "ready",
                    "rows": rows,
                    "summary": summary,
                }
            },
        },
    )
