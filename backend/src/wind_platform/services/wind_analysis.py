"""Wind resource analysis and measured-data summaries."""

from collections import defaultdict
from datetime import UTC, datetime
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field

from wind_platform.core import calculations as calc
from wind_platform.core.standards import ENGINE_VERSION
from wind_platform.services.store import LocalStore
from wind_platform.services.timeseries import (
    aggregate_complete_hours,
    channel,
    epochs,
    expected_count,
    period,
    read_series,
    selected_channel,
    speed_channels,
    times,
    values,
)
from wind_platform.services.wind_result import add_result_outputs

RESULT_WIND_OUTPUTS = {
    "monthly",
    "hourly",
    "monthly-hourly",
    "frequency",
    "weibull",
    "annual-rose",
    "monthly-rose",
}


class AnalysisOptions(BaseModel):
    tower_name: str | None = Field(default=None, max_length=240)
    rose_all_directions: bool = False
    weibull_method: Literal["mle", "least-squares", "moments", "energy"] = "mle"
    annual_days: int = Field(default=365, ge=365, le=366)
    raw_id: str | None = None
    qc_id: str | None = None
    result_id: str | None = None
    start: str | None = None
    end: str | None = None
    observed_start: str | None = None
    observed_end: str | None = None
    qc_period: Literal["all", "analysis", "custom"] = "all"
    qc_start: str | None = None
    qc_end: str | None = None
    density_method: Literal["measured", "altitude", "manual"] = "measured"
    temperature_channel: str | None = None
    pressure_channel: str | None = None
    altitude_m: float | None = None
    manual_density: float | None = Field(default=None, gt=0, le=2)
    result_channels: list[str] = Field(default_factory=list)
    shear_channels: list[str] = Field(default_factory=list)
    turbulence_minimum_samples: int = Field(default=20, ge=1)
    aggregation: Literal["hourly", "10min"] = "hourly"
    sectors: int = Field(ge=1, le=36, default=16)
    calm_threshold: float = Field(ge=0, le=1, default=0.5)
    direction_channel: str | None = None


def run_analysis(store: LocalStore, config: AnalysisOptions) -> dict:
    if not any([config.raw_id, config.qc_id, config.result_id]):
        raise calc.CalculationError("至少选择一份已解析数据。")
    if config.aggregation not in {"hourly", "10min"} or config.qc_period not in {
        "all",
        "analysis",
        "custom",
    }:
        raise calc.CalculationError("统计步长或质控范围无效。")
    # Saved engineering runs can send their former aggregation back when recalculated.
    config = config.model_copy(update={"aggregation": "10min"})
    sources, warnings, outputs = {}, [], {}
    for stage, id_ in [("raw", config.raw_id), ("qc", config.qc_id), ("result", config.result_id)]:
        if id_:
            data = read_series(store, id_)
            if data["stage"] != stage:
                raise calc.CalculationError(f"{stage}分析不允许引用{data['stage']}阶段数据。")
            sources[stage] = data
    qc_start = qc_end = None
    if config.qc_period == "analysis":
        qc_start, qc_end = config.start, config.end
    elif config.qc_period == "custom":
        qc_start, qc_end = config.qc_start, config.qc_end
        if not qc_start or not qc_end or "qc" not in sources:
            raise calc.CalculationError("自定义统计需提供质控数据及完整起止时间。")
        _, _, selected = period(sources["qc"], qc_start, qc_end)
        if not selected.any():
            raise calc.CalculationError("自定义时段内没有质控记录。")
    towers = {d["tower_id"] for d in sources.values()}
    if len(towers) > 1:
        raise calc.CalculationError("一次风况分析只能使用同一测风塔的数据；跨塔请用相关性模块。")

    def output(id_, title, method, operation):
        try:
            outputs[id_] = {"title": title, "method": method, "status": "ready", **operation()}
        except calc.CalculationError as exc:
            outputs[id_] = {
                "title": title,
                "method": method,
                "status": "unavailable",
                "reason": str(exc),
            }

    raw, qc, result = sources.get("raw"), sources.get("qc"), sources.get("result")
    if raw:

        def raw_records():
            a, b, mask = period(raw, config.observed_start, config.observed_end)
            n = expected_count(a, b, raw["options"]["interval_minutes"])
            return {
                "rows": [
                    {
                        "channel": c["name"],
                        "height": c["height"],
                        "quantity": c["quantity"],
                        "record_count": int(mask.sum()),
                        "valid_count": int(np.isfinite(values(c, mask)).sum()),
                        "expected_count": n,
                    }
                    for c in raw["channels"]
                ],
                "summary": {
                    "start": a.isoformat(),
                    "end_exclusive": b.isoformat(),
                    "interval": raw["options"]["interval_minutes"],
                },
            }

        output("raw-records", "测风塔原始数据统计", "completeness", raw_records)
        if not config.observed_start or not config.observed_end:
            warnings.append(
                "原始观测边界取自文件首末记录，不能据此识别文件两端缺测；请填写计划观测起止。"
            )
    if raw and qc:

        def completeness():
            if raw["options"]["interval_minutes"] != qc["options"]["interval_minutes"]:
                raise calc.CalculationError("原始与质控步长不同，不能直接计算保留率。")
            a, b, raw_mask = period(raw, config.observed_start, config.observed_end)
            _, _, qc_mask = period(qc, a.isoformat(), b.isoformat())
            annual_mask = (
                period(qc, config.start, config.end)[2] if config.start and config.end else None
            )
            annual_expected = config.annual_days * 24 * 60 // qc["options"]["interval_minutes"]
            expected = expected_count(a, b, raw["options"]["interval_minutes"])
            if expected == 0:
                raise calc.CalculationError("没有应测时间格。")
            raw_times = set(epochs(raw)[raw_mask])
            qc_times = epochs(qc)[qc_mask]
            rows = []
            for c in qc["channels"]:
                matches = [
                    r
                    for r in raw["channels"]
                    if all(r[k] == c[k] for k in ["quantity", "statistic", "height", "arm"])
                ]
                if len(matches) != 1:
                    rows.append(
                        {
                            "channel": c["name"],
                            "height": c["height"],
                            "reason": "原始通道未唯一匹配，请确认要素/高度/支臂。",
                        }
                    )
                    continue
                r = matches[0]
                raw_count = int(raw_mask.sum())
                valid = qc_times[np.isfinite(values(c, qc_mask))]
                extra = sum(t not in raw_times for t in valid)
                if extra:
                    raise calc.CalculationError(
                        f"质控通道有{extra}条有效记录在原始文件中不存在，不应混入插补数据。"
                    )
                rows.append(
                    {
                        "channel": c["name"],
                        "height": c["height"],
                        "raw_records": raw_count,
                        "raw_valid": int(np.isfinite(values(r, raw_mask)).sum()),
                        "qc_valid": len(valid),
                        "annual_expected": annual_expected,
                        "annual_valid": int(np.isfinite(values(c, annual_mask)).sum())
                        if annual_mask is not None
                        else None,
                        "expected": expected,
                        "retention_percent": len(valid) / raw_count * 100 if raw_count else None,
                        "standard_completeness_percent": len(valid) / expected * 100,
                        "hourly_standard_completeness_percent": _hourly_completeness(
                            qc, c, qc_mask, a, b
                        ),
                        "meets_90_percent_at_selected_step": len(valid) / expected >= 0.9,
                    }
                )
            return {
                "rows": rows,
                "summary": {
                    "start": a.isoformat(),
                    "end_exclusive": b.isoformat(),
                    "note": (
                        "保留率与标准应测分母分别列示；GB18710的小时完整率另列，"
                        "避免把10min完整率当小时完整率。"
                    ),
                },
            }

        output("completeness", "完整率与质控保留率", "completeness", completeness)

    rho = None
    if config.density_method == "manual":
        rho = config.manual_density
        if rho is None:
            warnings.append("未填写固定空气密度，风功率密度与风能统计暂停。")
        else:
            outputs["density"] = {
                "title": "人工确认空气密度",
                "method": "density",
                "status": "ready",
                "rows": [{"period": "人工输入", "density": rho}],
                "summary": {"density": rho, "source": "人工输入，需另附来源"},
            }
    elif qc:

        def density_output():
            nonlocal rho
            _, _, mask = period(
                qc,
                qc_start,
                qc_end,
            )
            t = selected_channel(qc, config.temperature_channel, "temperature")
            pressure_channel = (
                selected_channel(qc, config.pressure_channel, "pressure")
                if config.density_method == "measured"
                else None
            )
            if config.density_method not in {"measured", "altitude"}:
                raise calc.CalculationError("请选择实测温压、海拔估算或人工密度。")
            temp = values(t, mask)
            p = values(pressure_channel, mask) if pressure_channel else None
            rho = calc.density(temp, p, config.altitude_m)
            stamps = times(qc, mask)
            rows = []
            for m in range(1, 13):
                ids = [i for i, stamp in enumerate(stamps) if stamp.month == m]
                if not ids:
                    continue
                try:
                    monthly = calc.density(
                        temp[ids], p[ids] if p is not None else None, config.altitude_m
                    )
                    rows.append(
                        {
                            "period": str(m),
                            "temperature_c": calc.finite_mean(temp[ids]),
                            "pressure_pa": calc.finite_mean(p[ids]) if p is not None else None,
                            "density": monthly,
                        }
                    )
                except calc.CalculationError:
                    rows.append({"period": str(m), "density": None})
            return {
                "rows": rows,
                "summary": {
                    "density": rho,
                    "kelvin_offset": 273,
                    "gas_constant": 287,
                    "method": config.density_method,
                    "altitude_m": config.altitude_m,
                    "temperature_height": t["height"],
                    "pressure_height": pressure_channel["height"] if pressure_channel else None,
                    "note": (
                        "密度对应温压仪所在高度；轮毂高度密度需另行核实。"
                        "年值由同期温压均值计算，不取12个月等权平均。"
                    ),
                },
            }

        output("density", "空气密度月变化", "density", density_output)
    if qc:
        _, _, mask = period(
            qc,
            qc_start,
            qc_end,
        )
        qc_stamps = times(qc, mask)

        def ti_output():
            if qc["options"]["interval_minutes"] != 10:
                raise calc.CalculationError("湍流要求10min均值与仪器10min标准差，当前步长不同。")
            rows, summaries, hourly_rows = [], [], []
            for c in speed_channels(qc):
                sd = [
                    s
                    for s in qc["channels"]
                    if s["quantity"] == "speed"
                    and s["statistic"] == "sd"
                    and s["height"] == c["height"]
                    and s["arm"] == c["arm"]
                ]
                if len(sd) != 1:
                    summaries.append(
                        {"channel": c["name"], "reason": "同高度同支臂标准差未唯一确认。"}
                    )
                    continue
                ti = calc.turbulence(
                    values(c, mask),
                    values(sd[0], mask),
                    minimum_samples=config.turbulence_minimum_samples,
                )
                v10, sd10 = values(c, mask), values(sd[0], mask)
                hourly_groups = defaultdict(list)
                for t, v_, sd_ in zip(qc_stamps, v10, sd10, strict=True):
                    if np.isfinite(v_) and v_ > 0 and np.isfinite(sd_) and sd_ >= 0:
                        hourly_groups[t.replace(minute=0, second=0, microsecond=0)].append(sd_ / v_)
                hourly_rows.extend(
                    {
                        "period": t.isoformat(),
                        "channel": c["name"],
                        "height": c["height"],
                        "count": len(samples),
                        "maximum_ti": float(max(samples)),
                        "complete_hour": len(samples) == 6,
                    }
                    for t, samples in hourly_groups.items()
                )
                rows.extend(dict(row, channel=c["name"], height=c["height"]) for row in ti["rows"])
                summaries.append(
                    {
                        "channel": c["name"],
                        "mean_ti": ti["mean_ti"],
                        "count": ti["count"],
                        "excluded": ti["excluded"],
                    }
                )
            if not rows:
                raise calc.CalculationError("没有可计算的均值/仪器标准差配对；请确认通道映射。")
            outputs["turbulence-hourly"] = {
                "title": "逐小时十分钟最大湍流",
                "method": "turbulence",
                "status": "ready",
                "rows": hourly_rows,
                "summary": {
                    "basis": (
                        "GB18710 5.4.6.2：小时内最大10min湍流为该小时代表值；"
                        "与风速段代表性湍流不同。"
                    )
                },
            }
            return {
                "rows": rows,
                "summary": {
                    "channels": summaries,
                    "ddof": 1,
                    "formula": "Icha=mean(I)+std(I)；Irep=mean(I)+1.28std(I)；std为I的样本标准差",
                    "minimum_samples": config.turbulence_minimum_samples,
                    "low_sample_notice": (
                        f"箱内少于{config.turbulence_minimum_samples}对样本时标注低样本，"
                        "不作自动机组等级判定。"
                    ),
                },
            }

        output("turbulence", "湍流强度与样本数", "turbulence", ti_output)

        def shear_output():
            selected = [channel(qc, id_, "speed", "mean") for id_ in config.shear_channels]
            if len(selected) < 2:
                raise calc.CalculationError("请至少选择两层实测风速用于切变。")
            if (
                not selected[0]["arm"].strip()
                or len({c["arm"].strip().casefold() for c in selected}) != 1
            ):
                raise calc.CalculationError(
                    "请确认所有切变传感器为相同安装方向，填写相同支臂标识。"
                )
            fit = calc.shear([c["height"] for c in selected], [values(c, mask) for c in selected])
            rows = [{"group": "综合高度对", **pair} for pair in fit["pairs"]]
            for title, getter in [("月", lambda t: t.month), ("时", lambda t: t.hour)]:
                for group in sorted({getter(t) for t in qc_stamps}):
                    ids = [i for i, t in enumerate(qc_stamps) if getter(t) == group]
                    try:
                        sub = calc.shear(
                            [c["height"] for c in selected],
                            [values(c, mask)[ids] for c in selected],
                        )
                        rows.append(
                            {
                                "group": f"{title}{group}",
                                "alpha": sub["alpha"],
                                "count": sub["count"],
                            }
                        )
                    except calc.CalculationError:
                        continue
            return {"rows": rows, "summary": fit}

        output("shear", "实测风切变与风廓线", "shear", shear_output)

    if result:
        add_result_outputs(result, config, rho, output, warnings)
    return store.put(
        "runs",
        {
            "kind": "analysis",
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "config": config.model_dump(),
            "sources": {
                k: {
                    key: value
                    for key, value in d.items()
                    if key in {"id", "file_id", "sha256", "stage", "tower_id", "filename"}
                }
                for k, d in sources.items()
            },
            "warnings": warnings,
            "outputs": outputs,
        },
    )


def _hourly_completeness(data, c, mask, a, b):
    if a.minute or b.minute:
        return None
    _, arrs = aggregate_complete_hours(
        epochs(data)[mask],
        [values(c, mask)],
        data["options"]["interval_minutes"],
        data["options"]["timezone"],
    )
    expected = (b - a).total_seconds() / 3600
    return float(np.isfinite(arrs[0]).sum() / expected * 100) if expected else None
