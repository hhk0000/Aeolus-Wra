"""On-demand paired roses for the results workspace, without modifying the run."""

import numpy as np

from wind_platform.core import calculations as calc
from wind_platform.core.ingestion import parse_timestamp
from wind_platform.core.timezones import resolve_timezone
from wind_platform.services.timeseries import (
    channel,
    epochs,
    local_month_hour,
    period,
    read_series,
    shift_year,
    values,
)


def rose_periods(store, run_id, speed, direction, sectors, window):
    if sectors not in (8, 12, 16, 36):
        raise calc.CalculationError("请选择 8、12、16 或 36 个扇区。")
    run = store.get_run_meta(run_id)
    cfg = run["config"]
    reference = run["kind"] == "long-term"
    dataset = cfg.get("reference_id" if reference else "result_id")
    if not dataset or run["kind"] not in ("analysis", "long-term"):
        raise calc.CalculationError("该成果没有可用的风速与风向配对资料。")
    start, end = cfg["start"], cfg["end"]
    if reference:
        summary = run["outputs"]["reference-rose"]["summary"]
        if window not in [w["window"] for w in summary["windows"]]:
            raise calc.CalculationError("该长期统计窗口不可用。")
        zone = cfg["timezone"]
        a = parse_timestamp(start, zone, "auto").astimezone(resolve_timezone(zone))
        start = shift_year(a, 1 - window).isoformat()
        end = parse_timestamp(end, zone, "auto").isoformat()
    data = read_series(store, dataset, {speed, direction})
    _, _, mask = period(data, start, end)
    _, months, _ = local_month_hour(
        epochs(data)[mask], zone if reference else data["options"]["timezone"]
    )
    v = values(channel(data, speed, "speed", "mean"), mask)
    d = values(channel(data, direction, "direction", "mean"), mask)
    valid = np.isfinite(v) & np.isfinite(d)
    groups = {"year": slice(None)}
    groups.update({f"q{i}": (months - 1) // 3 == i - 1 for i in range(1, 5)})
    groups.update({f"m{i}": months == i for i in range(1, 13)})
    return {
        key: calc.rose(v[idx], d[idx], sectors, cfg.get("calm_threshold", 0.5))
        for key, idx in groups.items()
        if valid[idx].any()
    }
