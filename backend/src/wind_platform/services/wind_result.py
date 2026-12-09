"""Statistics and chart outputs for the result-stage wind series."""

from datetime import datetime, timedelta

import numpy as np

from wind_platform.core import calculations as calc
from wind_platform.core.chart_methods import fit_weibull
from wind_platform.core.power_classes import power_class
from wind_platform.services.timeseries import (
    channel,
    group_statistics,
    period,
    speed_channels,
    times,
    values,
)


def add_result_outputs(result, config, rho, output, warnings):
    if not config.start or not config.end:
        raise calc.CalculationError("结果数据必须明确分析年起点和排他终点。")
    a, b, mask = period(result, config.start, config.end)
    if b - a < timedelta(days=365):
        warnings.append("分析时段不足一个完整年；当前仅为时段统计，不作为完整年风资源结论。")
    if a < datetime.fromisoformat(result["start"]) or b > datetime.fromisoformat(
        result["end_exclusive"]
    ):
        warnings.append("结果文件未覆盖分析年完整起止边界，请检查缺测与文件选择。")
    result_stamps = times(result, mask)
    selected = (
        [channel(result, id_, "speed", "mean") for id_ in config.result_channels]
        if config.result_channels
        else speed_channels(result)
    )
    if not selected:
        raise calc.CalculationError("结果文件没有平均风速通道。")
    series = [(c, values(c, mask)) for c in selected]
    direction = (
        channel(result, config.direction_channel, "direction", "mean")
        if config.direction_channel
        else None
    )
    step = result["options"]["interval_minutes"]
    d = values(direction, mask) if direction else None
    if step != 10:
        raise calc.CalculationError("可研 / 初设结果需要原始步长为10分钟的结果数据。")
    config_density = rho

    def require_rho():
        if config_density is None:
            raise calc.CalculationError("请确认有效的质控温压密度或输入有来源的固定密度。")
        return config_density

    def statistic_output(key_fn):
        density_ = require_rho()
        rows, summaries = [], []
        for c, v in series:
            rows.extend(
                dict(row, channel=c["name"], height=c["height"])
                for row in group_statistics(result_stamps, v, density_, step, key_fn)
            )
            if np.isfinite(v).any():
                statistics = calc.wind_statistics(v, density_, step)
                summaries.append(
                    dict(
                        channel=c["name"],
                        height=c["height"],
                        **statistics,
                        power_class_reference=power_class(
                            c["height"],
                            statistics["power_density"],
                        ),
                    )
                )
        if not rows:
            raise calc.CalculationError("所选时段的十分钟序列没有可用风速。")
        return {
            "rows": rows,
            "summary": {
                "channels": summaries,
                "density": density_,
                "step_minutes": step,
                "start": a.isoformat(),
                "end_exclusive": b.isoformat(),
            },
        }

    output(
        "monthly",
        "风速与风功率密度月变化",
        "wind-statistics",
        lambda: statistic_output(lambda t: t.month),
    )
    output(
        "hourly",
        "风速与风功率密度日变化",
        "wind-statistics",
        lambda: statistic_output(lambda t: t.hour),
    )
    output(
        "monthly-hourly",
        "各月日内变化",
        "wind-statistics",
        lambda: statistic_output(lambda t: f"{t.month:02d}-{t.hour:02d}"),
    )

    def frequency_output(fit=False):
        rows, summaries = [], []
        for c, v in series:
            freq = calc.frequencies(v)
            if fit:
                fitted = fit_weibull(v, config.weibull_method)
                freq = [dict(row, **fitted["rows"][i]) for i, row in enumerate(freq)]
                summaries.append(
                    {key: value for key, value in fitted.items() if key != "rows"}
                    | {"channel": c["name"]}
                )
            rows.extend(dict(row, channel=c["name"], height=c["height"]) for row in freq)
        return {"rows": rows, "summary": {"channels": summaries, "step_minutes": step}}

    output("frequency", "风速与风能频率", "frequency", frequency_output)
    output("weibull", "Weibull分布拟合", "weibull", lambda: frequency_output(True))

    def rose_output(monthly=False):
        if d is None:
            raise calc.CalculationError("请明确结果数据风向通道。")
        rows, summaries = [], []
        rose_series = [(c, v, d) for c, v in series]
        if config.rose_all_directions:
            rose_series = []
            for dc in result["channels"]:
                if dc["quantity"] != "direction" or dc["statistic"] != "mean":
                    continue
                dv = values(dc, mask)
                for c, v in series:
                    label = {
                        **c,
                        "name": f"{c['name']} / WD-{dc['height']:g}m",
                        "direction_height": dc["height"],
                    }
                    rose_series.append((label, v, dv))
        for c, v, direction_values in rose_series:
            for month in range(1, 13) if monthly else [0]:
                ids = [i for i, t in enumerate(result_stamps) if not month or t.month == month]
                if not ids:
                    continue
                try:
                    item = calc.rose(
                        v[ids], direction_values[ids], config.sectors, config.calm_threshold
                    )
                    rows.extend(
                        dict(
                            row,
                            channel=c["name"],
                            height=c["height"],
                            month=month,
                            direction_height=c.get("direction_height", direction["height"]),
                        )
                        for row in item["rows"]
                    )
                    summaries.append(
                        {key: value for key, value in item.items() if key != "rows"}
                        | {"channel": c["name"], "month": month}
                    )
                except calc.CalculationError:
                    if not monthly:
                        raise
        if not rows:
            raise calc.CalculationError("没有同期有效风速风向。")
        return {
            "rows": rows,
            "summary": {
                "channels": summaries,
                "sectors": config.sectors,
                "direction_height": direction["height"],
                "calm_threshold": config.calm_threshold,
            },
        }

    output("annual-rose", "全年风向与风能玫瑰", "rose", rose_output)
    output("monthly-rose", "各月风向与风能玫瑰", "rose", lambda: rose_output(True))
