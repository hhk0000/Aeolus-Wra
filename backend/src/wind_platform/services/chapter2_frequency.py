"""T58 binds to original ten-minute result values, never to the chart's centered bins."""

from dataclasses import dataclass
from datetime import datetime

import numpy as np

from wind_platform.core.calculations import CalculationError
from wind_platform.services.timeseries import (
    period,
    read_series,
    shift_year,
    speed_channels,
    values,
)


def read_hub_series(store, run, name, height):
    source = run["sources"]["result"]
    config = run["config"]
    data = read_series(store, source["id"], set(config.get("result_channels", [])) or None)
    if (
        any(data.get(k) != source.get(k) for k in ("id", "tower_id", "sha256", "stage"))
        or data["options"]["interval_minutes"] != 10
    ):
        raise CalculationError("轮毂成果与原始结果资料不一致。")
    channels = [
        c
        for c in speed_channels(data)
        if c["name"] == name and c["height"] == height and "values" in c
    ]
    if len(channels) != 1:
        raise CalculationError("无法唯一确定轮毂风速通道。")
    start, end, mask = period(data, config["start"], config["end"])
    if (
        shift_year(start, 1) != end
        or start < datetime.fromisoformat(data["start"])
        or end > datetime.fromisoformat(data["end_exclusive"])
    ):
        raise CalculationError("结果资料未覆盖完整代表年边界。")
    for key in ("monthly", "hourly"):
        item = run["outputs"].get(key, {})
        if item.get("status") == "ready":
            bounds = tuple(
                datetime.fromisoformat(item["summary"][k]) for k in ("start", "end_exclusive")
            )
            if bounds != (start, end):
                raise CalculationError("结果时段与统计快照不一致。")
    return values(channels[0], mask)


@dataclass(frozen=True)
class Above25:
    count: int
    frequency: float
    energy_frequency: float | None


def template_frequencies(speed):
    v = np.asarray(speed, dtype=float)
    v = v[np.isfinite(v)]
    if not len(v) or (v < 0).any():
        raise CalculationError("轮毂频率需要非负有效风速。")
    # Boundaries 3 through 25 give 24 rows. Do not round observations before binning.
    indices = np.searchsorted(np.arange(3, 26), v, side="right")
    indices[v > 25] = 24
    counts = np.bincount(indices, minlength=25)
    energy = np.bincount(indices, weights=v**3, minlength=25)
    total = energy.sum()
    rows = tuple(
        (float(n / len(v) * 100), float(e / total * 100) if total else None)
        for n, e in zip(counts, energy, strict=True)
    )
    return rows[:24], Above25(int(counts[24]), *rows[24])
