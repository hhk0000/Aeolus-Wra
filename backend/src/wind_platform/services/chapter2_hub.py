"""Read single-mast hub tables from one result snapshot. Use the matching series for T58."""

from dataclasses import dataclass
from datetime import datetime
from math import isfinite

from wind_platform.core.calculations import COMPASS, CalculationError
from wind_platform.services.chapter2_frequency import Above25, read_hub_series, template_frequencies
from wind_platform.services.chapter2_selection import ChapterSelection
from wind_platform.services.timeseries import shift_year


@dataclass(frozen=True)
class HubTables:
    height: float
    direction_height: float | None
    monthly: tuple
    hourly: tuple
    frequency: tuple
    above25: Above25
    rose: tuple
    missing: tuple[str, ...]


def _unique(rows, field):
    index = {}
    for row in rows:
        key = row[field]
        if key in index:
            raise CalculationError("轮毂成果存在重复通道或时段，请核对来源。")
        index[key] = row
    return index


def bind_hub(plan: ChapterSelection, run, *, store, channel, height, direction_height=None):
    source = run.get("sources", {}).get("result", {})
    config = run["config"]
    if (
        plan.scenario not in ("A1", "B1")
        or run.get("kind") != "analysis"
        or source.get("stage") != "result"
        or not source.get("id")
        or source["id"] != config.get("result_id")
        or (source.get("tower_id"),) != plan.analysis
        or config.get("aggregation") != "10min"
    ):
        raise CalculationError("单塔轮毂表需要代表塔对应的十分钟结果快照。")
    if not channel or not isfinite(height) or height <= 0:
        raise CalculationError("请指定轮毂风速通道及高度。")
    missing = []
    windows = set()

    def pick(rows, name):
        return [r for r in rows if r["channel"] == name and r["height"] == height]

    def pair(row, fields, location):
        result = tuple(row.get(k) for k in fields)
        if any(x is None for x in result):
            missing.append(location)
        if any(x is not None and not isfinite(x) for x in result):
            raise CalculationError("轮毂表数值无效。")
        return result

    def stats(key, periods, table):
        output = run["outputs"].get(key, {})
        rows, annual = {}, {}
        if output.get("status") == "ready":
            summary = output["summary"]
            start, end = (datetime.fromisoformat(summary[k]) for k in ("start", "end_exclusive"))
            if summary["step_minutes"] != 10 or shift_year(start, 1) != end:
                raise CalculationError("轮毂代表年表需要完整一年的十分钟统计时段。")
            windows.add((start, end))
            rows = _unique(pick(output["rows"], channel), "period")
            channels = pick(summary["channels"], channel)
            if not rows or len(channels) != 1:
                raise CalculationError("轮毂风速通道或高度与成果不匹配。")
            annual = channels[0]
        fields = ("mean_speed", "power_density")
        values = [pair(rows.get(str(i), {}), fields, f"{table}/{i}") for i in periods]
        if key == "monthly":
            values.append(pair(annual, fields, "T56/全年"))
        return tuple(values)

    monthly = stats("monthly", range(1, 13), "T56")
    hourly = stats("hourly", range(24), "T57")
    if len(windows) > 1:
        raise CalculationError("轮毂表统计时段不一致。")
    speed = read_hub_series(store, run, channel, height)
    frequency, above25 = template_frequencies(speed)
    if above25.count:
        missing.append("T58/超过25m/s单独复核")
    if any(e is None for _, e in frequency):
        missing.append("T58/风能频率")
    rose = run["outputs"].get("annual-rose", {})
    by_label = {}
    if rose.get("status") == "ready" and rose["summary"]["sectors"] == 16:
        if direction_height is None:
            direction_height = rose["summary"]["direction_height"]
        if not direction_height or not isfinite(direction_height) or direction_height < 0:
            raise CalculationError("缺少有效风向高度。")
        name = (
            f"{channel} / WD-{direction_height:g}m"
            if config.get("rose_all_directions")
            else channel
        )
        by_label = _unique(
            [
                r
                for r in pick(rose["rows"], name)
                if r["month"] == 0 and r["direction_height"] == direction_height
            ],
            "label",
        )
        if set(by_label) != set(COMPASS):
            raise CalculationError("全年风向成果与选择的风向高度或扇区不符。")
    else:
        direction_height = None
    values = tuple(
        pair(by_label.get(label, {}), ("frequency", "energy_frequency"), f"T59/T60/{label}")
        for label in COMPASS
    )
    return HubTables(
        height, direction_height, monthly, hourly, frequency, above25, values, tuple(missing)
    )
