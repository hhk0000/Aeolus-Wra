"""Single-point mesoscale statistics and in-place v1 Word bindings."""

import math
import re
from calendar import isleap
from collections import Counter
from copy import deepcopy
from datetime import datetime, timedelta
from io import BytesIO
from itertools import pairwise

import numpy as np
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Emu, RGBColor
from docx.text.run import Run
from PIL import Image, ImageDraw, ImageFont

from wind_platform.core.calculations import (
    COMPASS,
    CalculationError,
    density_at_height,
    estimate_hub_air_density,
    rose,
    wind_statistics,
)
from wind_platform.core.chart_methods import fit_weibull
from wind_platform.core.ingestion import decode_text, preview, split_line
from wind_platform.services import approved_assessment_template, mesoscale_disasters
from wind_platform.services.assessment_extreme import (
    DEFAULT_MULTIPLIER,
    ThunderstormUnavailable,
    extreme_wind,
    five_day_thunderstorm,
)
from wind_platform.services.assessment_power_grade import HEIGHTS, classify_power_density
from wind_platform.services.mesoscale_sensitivity import (
    DEFAULT_STANDARD_LOSSES,
    energy_totals,
    fill_sensitivity_table,
    fill_sensitivity_text,
)
from wind_platform.services.mesoscale_word_charts import formal_figure, power_density_axis

ASSESSMENT_CALCULATION_VERSION = 12
MAX_ROLLING_START_GAP = timedelta(hours=8)

DENSITY_NAME = r"空气密度|(?:air[ _-]*)?density(?![a-z])|rho(?![a-z])|ρ"
DENSITY_UNIT = r"kg\s*(?:/\s*m\s*\^?[3³]|[· ]\s*m\s*(?:\^?-3|⁻³))"
MEASUREMENT_HEIGHT = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)\s*m(?![/A-Za-z\d²³])", re.I)
DIRECTION_DEGREES = re.compile(r"°|\bdeg(?:rees?)?\b", re.I)
SOLARWIND_DIRECTION = re.compile(r"\s*direction_(\d+(?:\.\d+)?)\s*\[\s*degrees?\s*\]\s*", re.I)
WEIBULL_METHOD_LABELS = {
    "mle": "二参数最大似然法（MLE）",
    "least-squares": "累计概率线性最小二乘",
    "moments": "矩估计",
    "energy": "均速与能量匹配",
}


def density_metadata(preamble):
    values = re.findall(
        rf"^\s*(?:{DENSITY_NAME})(?:\s*[（(\[]\s*{DENSITY_UNIT}\s*[）)\]])?"
        rf"\s*[:=：]\s*([0-9]+(?:\.[0-9]+)?)(?:\s*{DENSITY_UNIT})?\s*$",
        preamble,
        re.I | re.M,
    )
    return float(values[0]) if len(values) == 1 and 0 < float(values[0]) < 3 else None


def hourly_records(raw):
    height, records, _, _, _ = _read_hourly(raw)
    return height, records


def parse_wind_observation(text):
    if text.strip().casefold() in {"", "na", "n/a", "nan", "null", "--"}:
        return np.nan
    value = float(text)
    return np.nan if value in {-9999, -999.9, -999, 999, 999.9, 9999} else value


def _read_hourly(raw, source_details=False, speed_only=False, *, below_height=None):
    detected = preview(raw, wind_header_limit=13)
    ti = detected["detected"]["timestamp_column"]
    if detected["detected"]["time_column"] is not None:
        raise CalculationError("中尺度 TXT 须使用单列日期时间。")
    text, _ = decode_text(raw)
    header_line = detected["header_line"]
    delimiter = detected["delimiter"]
    lines = text.splitlines()
    data_lines = lines[header_line:]
    headers = detected["headers"]
    solarwind_header = False
    for channel in detected["suggestions"]:
        if channel["quantity"] == "direction" and channel["height"] is None:
            match = SOLARWIND_DIRECTION.fullmatch(headers[channel["index"]])
            if match:
                channel["height"] = float(match[1])
                solarwind_header = True
    first_data_line = next((line for line in data_lines if line.strip()), "")
    space_padded = solarwind_header and delimiter == "tab" and "\t" not in first_data_line

    def split_data_row(line):
        if space_padded:
            cells = re.split(r" {2,}", line.strip())
            if len(cells) != len(headers):
                raise ValueError("Space-padded row width differs from the header.")
            return cells
        return split_line(line, delimiter)

    columns = {}
    for quantity in ("speed",) if speed_only else ("speed", "direction"):
        candidates = [
            channel
            for channel in detected["suggestions"]
            if channel["quantity"] == quantity
            and channel["statistic"] == "mean"
            and channel["height"] is not None
            and (below_height is None or channel["height"] < below_height)
            and not channel["ambiguous"]
            and channel["index"] != ti
        ]
        if quantity == "direction" and "speed" in columns:
            has_directions = bool(candidates)
            candidates = [c for c in candidates if c["height"] == columns["speed"]["height"]]
            if has_directions and not candidates:
                raise CalculationError("风速与风向高度不同，最高风速层须有同高风向。")
        elif candidates:
            heights = {channel["height"] for channel in candidates}
            highest = max(heights)
            if len(heights) > 1:
                highest_recorded = None
                for line in data_lines:
                    try:
                        row = split_data_row(line)
                    except ValueError:
                        continue  # The record loop below reports the original row number.
                    for channel in candidates:
                        if highest_recorded is not None and channel["height"] <= highest_recorded:
                            continue
                        try:
                            value = parse_wind_observation(row[channel["index"]])
                        except (IndexError, ValueError):
                            continue
                        if math.isfinite(value) and value >= 0:
                            highest_recorded = channel["height"]
                    if highest_recorded == highest:
                        break
                if highest_recorded is not None:
                    highest = highest_recorded
            candidates = [c for c in candidates if c["height"] == highest]
        if len(candidates) != 1:
            raise CalculationError(
                "须在最高风速层识别到唯一的一列平均风速和同高风向。"
                "支持 Speed_100m / Direction_100m 或 Anem125m / Vane125m 等表头。"
            )
        columns[quantity] = candidates[0]
    speed = columns["speed"]
    height = speed["height"]
    vi = speed["index"]
    di = None if speed_only else columns["direction"]["index"]
    if not re.search(r"\bm\s*/\s*s\b", headers[vi], re.I) or (
        di is not None and not DIRECTION_DEGREES.search(headers[di])
    ):
        raise CalculationError("平均风速须为 m/s，风向须为度（°、Deg 或 degrees）。")
    preamble = "\n".join(lines[: header_line - 1]) if source_details else ""
    density_columns = (
        [
            i
            for i, label in enumerate(detected["headers"])
            if re.match(DENSITY_NAME, label.strip(), re.I) and re.search(DENSITY_UNIT, label, re.I)
        ]
        if source_details
        else []
    )
    at_layer, untagged = [], []
    for index in density_columns:
        layer = MEASUREMENT_HEIGHT.search(detected["headers"][index])
        if layer and float(layer[1]) == height:
            at_layer.append(index)
        elif not layer:
            untagged.append(index)
    density_columns = at_layer or (untagged if below_height is None else [])
    density_index = density_columns[0] if len(density_columns) == 1 else None
    temperatures = {}
    temperature_column = None
    temperature_kelvin = False
    if source_details:
        candidates = [
            c
            for c in detected["suggestions"]
            if c["quantity"] == "temperature"
            and c["statistic"] == "mean"
            and not c["ambiguous"]
            and re.search(
                r"(?:°|º|�)\s*[CK]\b|℃|(?:\[|\()\s*[CK]\s*(?:\]|\))|(?<=[_\s])[CK]$",
                detected["headers"][c["index"]],
                re.I,
            )
        ]
        preferred = [c for c in candidates if c["height"] == height] or candidates
        if len(preferred) == 1:
            temperature_column = preferred[0]["index"]
            temperature_kelvin = preferred[0]["unit"] == "K"
    densities = {}
    records = {}
    for n, line in enumerate(data_lines, header_line + 1):
        if not line.strip():
            continue
        try:
            row = split_data_row(line)
            dt = datetime.fromisoformat(row[ti].strip().replace("/", "-"))
            if dt in records or dt.minute % 10 or dt.second or dt.microsecond or dt.tzinfo:
                raise ValueError()
            v = parse_wind_observation(row[vi])
            d = parse_wind_observation(row[di]) if di is not None else np.nan
            if np.isinf(v) or np.isinf(d) or v < 0 or d < 0 or d > 360:
                raise ValueError()
            records[dt] = (v, d)
        except (IndexError, ValueError) as exc:
            raise CalculationError(f"第 {n} 行时间重复、偏离10分钟网格或数值无效。") from exc
        for index, bucket in ((density_index, densities), (temperature_column, temperatures)):
            if index is None or index >= len(row):
                continue
            try:
                value = float(row[index])
            except ValueError:
                continue
            if bucket is temperatures:
                value -= 273.15 if temperature_kelvin else 0
                if not -100 <= value <= 100:
                    continue
            elif not 0 < value < 3:
                continue
            bucket[dt] = value
    if not records:
        raise CalculationError("TXT 无数据。")
    return (
        f"{height:g}",
        records,
        preamble,
        densities,
        temperatures,
    )


def record_interval(records):
    stamps = sorted(records)
    if len(stamps) == 1:
        return 10 if stamps[0].minute else 60
    differences = Counter(
        int((after - before).total_seconds() // 60) for before, after in pairwise(stamps)
    )
    interval = min(differences, key=lambda step: (-differences[step], step))
    if interval == 10 or (interval == 60 and len({stamp.minute for stamp in stamps}) == 1):
        return interval
    raise CalculationError(
        f"资料的主要时间间隔为 {interval} 分钟，或时间标签不在同一采样网格。"
        "请使用 10 分钟或 1 小时资料。"
    )


def natural_year_coverage(records, interval_minutes):
    valid_counts = Counter(t.year for t, (speed, _) in records.items() if math.isfinite(speed))
    calendar_edges = {
        (t.year, t.month, t.day) for t in records if (t.month, t.day) in {(1, 1), (12, 31)}
    }
    return [
        {
            "year": year,
            "valid_count": valid_counts[year],
            "expected_count": (365 + isleap(year)) * 1440 // interval_minutes,
            "dates_covered": (year, 1, 1) in calendar_edges and (year, 12, 31) in calendar_edges,
        }
        for year in range(min(records).year, max(records).year + 1)
    ]


def period_start(year, boundary):
    if boundary is None:
        return datetime(year, 1, 1)
    try:
        return boundary.replace(year=year)
    except ValueError:
        return boundary.replace(year=year, day=28)


def period_year(stamp, boundary):
    if boundary is None:
        return stamp.year
    return stamp.year - (stamp < period_start(stamp.year, boundary))


def annual_observations(observations, boundary):
    buckets = {}
    for stamp, value in observations.items():
        year = period_year(stamp, boundary)
        total, count = buckets.get(year, (0.0, 0))
        buckets[year] = (total + value, count + 1)
    return buckets


def _annual_monthly_stats(records, start, end, boundary):
    start_month = boundary.month if boundary is not None else 1
    month_order = [((start_month - 1 + offset) % 12) + 1 for offset in range(12)]
    monthly_labels = [f"{month}月" for month in month_order]
    per_year_month: dict[tuple[int, int], list[float]] = {}
    overall_month: dict[int, list[float]] = {m: [0.0, 0] for m in month_order}

    for stamp, (speed, _) in records.items():
        if not math.isfinite(speed):
            continue
        year = period_year(stamp, boundary)
        if year < start or year > end:
            continue
        key = (year, stamp.month)
        bucket = per_year_month.get(key)
        if bucket is None:
            per_year_month[key] = [speed, 1]
        else:
            bucket[0] += speed
            bucket[1] += 1
        overall_month[stamp.month][0] += speed
        overall_month[stamp.month][1] += 1

    annual_monthly = []
    annual_monthly_variance = []
    for year in range(start, end + 1):
        row = []
        valid_means = []
        for month in month_order:
            bucket = per_year_month.get((year, month))
            if bucket and bucket[1] > 0:
                mean_val = bucket[0] / bucket[1]
                row.append(mean_val)
                valid_means.append(mean_val)
            else:
                row.append(None)
        annual_monthly.append(row)
        if valid_means:
            avg = sum(valid_means) / len(valid_means)
            variance = sum((v - avg) ** 2 for v in valid_means) / len(valid_means)
            annual_monthly_variance.append(variance)
        else:
            annual_monthly_variance.append(None)

    long_term_monthly = [
        (overall_month[month][0] / overall_month[month][1]) if overall_month[month][1] > 0 else None
        for month in month_order
    ]
    return monthly_labels, annual_monthly, annual_monthly_variance, long_term_monthly


def natural_window(coverage):
    complete_years = {
        row["year"] for row in coverage if row["dates_covered"] and row["valid_count"]
    }
    if not complete_years:
        return None
    for end in sorted(complete_years, reverse=True):
        if end >= 20 and all(year in complete_years for year in range(end - 19, end + 1)):
            return end - 19, end
    end = start = max(complete_years)
    while start - 1 in complete_years and end - start < 19:
        start -= 1
    return start, end


def assessment_window(records, interval, coverage):
    natural = natural_window(coverage)
    if natural and natural[1] - natural[0] == 19:
        return *natural, None
    boundary = max(records) + timedelta(minutes=interval)
    start, end = boundary.year - 20, boundary.year - 1
    # Local-time exports can omit the first eight hours of an otherwise 20-year series.
    if start < 1 or min(records) - period_start(start, boundary) > MAX_ROLLING_START_GAP:
        if natural is None:
            raise CalculationError("资料中没有覆盖 1 月 1 日至 12 月 31 日且有有效风速的自然年。")
        return *natural, None
    return start, end, boundary


def custom_assessment_window(records, interval, period_start_text, period_end_text):
    start_raw = (period_start_text or "").strip()
    end_raw = (period_end_text or "").strip()
    if not start_raw or not end_raw:
        raise CalculationError("请成对填写长期分析的起止日期。")
    try:
        lower = datetime.fromisoformat(start_raw)
        upper = datetime.fromisoformat(end_raw)
    except ValueError as exc:
        raise CalculationError("日期格式无效，请使用 YYYY-MM-DD。") from exc
    if lower.tzinfo is not None or upper.tzinfo is not None:
        raise CalculationError("日期请使用本地时间格式（YYYY-MM-DD）。")
    if upper <= lower:
        raise CalculationError("统计时期终点须晚于起点（采用左闭右开区间，终点当天不纳入统计）。")
    years = upper.year - lower.year
    if years < 1 or period_start(lower.year + years, lower) != upper:
        raise CalculationError(
            "请选择完整周年（按起点月日对齐；起点含当天、终点不含当天，2月29日在非闰年对齐至2月28日）。"
        )
    if years > 20:
        raise CalculationError(
            "中尺度评估与报告模板支持 1–20 个完整周年，请选择不超过 20 年的统计时期。"
        )
    first_record = min(records)
    last_exclusive = max(records) + timedelta(minutes=interval)
    if first_record - lower > MAX_ROLLING_START_GAP or upper > last_exclusive:
        raise CalculationError(
            f"所选时期超出资料覆盖范围（可用范围：{first_record:%Y-%m-%d %H:%M} 至 "
            f"{last_exclusive:%Y-%m-%d %H:%M}，终点不含）。"
        )
    is_natural = lower.month == 1 and lower.day == 1 and lower.hour == 0 and lower.minute == 0
    boundary = None if is_natural else lower
    return lower.year, lower.year + years - 1, boundary


def select_year(
    height,
    records,
    interval_minutes=None,
    coverage=None,
    *,
    custom_period: tuple[str | None, str | None] | None = None,
):
    interval_minutes = interval_minutes or record_interval(records)
    has_custom = custom_period is not None and any((item or "").strip() for item in custom_period)
    if has_custom:
        start, end, boundary = custom_assessment_window(
            records, interval_minutes, custom_period[0], custom_period[1]
        )
    else:
        if coverage is None:
            coverage = natural_year_coverage(records, interval_minutes)
        start, end, boundary = assessment_window(records, interval_minutes, coverage)
    lower, upper = period_start(start, boundary), period_start(end + 1, boundary)
    times = sorted(t for t in records if lower <= t < upper)
    if not times:
        raise CalculationError("所选统计时期内没有有效风速记录。")
    v, d = np.array([records[t] for t in times]).T
    years = np.array([period_year(t, boundary) for t in times])
    annual = []
    for y in range(start, end + 1):
        a = v[(years == y) & np.isfinite(v)]
        if not len(a):
            raise CalculationError(f"{y}年没有有效风速。")
        annual.append(float(a.mean()))
    avg = float(np.nanmean(v))
    if avg <= 0:
        raise CalculationError("资料期平均风速为零，无法选择分析年。")
    idx = int(np.argmin(np.abs(np.array(annual) - avg))) if len(annual) >= 5 else len(annual) - 1
    return height, times, v, d, years, start, annual, avg, start + idx, interval_minutes, boundary


def recommend_extreme_multiplier(
    raw,
    analysis_year=None,
    *,
    period_start_text: str | None = None,
    period_end_text: str | None = None,
):
    _, _, speed, _, years, start, annual, _, suggested_year, _, _ = select_year(
        *hourly_records(raw),
        custom_period=(period_start_text, period_end_text),
    )
    end = start + len(annual) - 1
    if analysis_year is not None and not start <= analysis_year <= end:
        raise CalculationError(f"分析年须在本次资料期（{start}–{end}年）内。")
    selected = suggested_year if analysis_year is None else analysis_year
    samples = speed if 1 < len(annual) < 5 else speed[years == selected]
    try:
        fit = fit_weibull(samples)
    except (CalculationError, ValueError):
        return {"k": None, "multiplier": None}
    k = float(fit["k"])
    return {"k": k, "multiplier": 5 if k > 1.8 else 6 if k >= 1.5 else 7}


def period_mean(buckets, start, end):
    totals = [value for year, value in buckets.items() if start <= year <= end]
    count = sum(n for _, n in totals)
    return sum(total for total, _ in totals) / count if count else None


def wind_speed_height_factor(source_height, target_height, exponent):
    try:
        factor = (target_height / source_height) ** exponent
    except (OverflowError, ZeroDivisionError) as exc:
        raise CalculationError("风速外推系数无效，请检查高度和风切变指数。") from exc
    if not math.isfinite(factor) or factor <= 0:
        raise CalculationError("风速外推系数无效，请检查高度和风切变指数。")
    return factor


def assessment_power_grade(
    raw,
    hub_height,
    hub_power,
    source_height,
    source_density,
    temperature,
    start,
    end,
    interval,
    boundary=None,
    *,
    source_speed,
    wind_shear_exponent,
):
    maximum_height = HEIGHTS[-1]
    if hub_height <= maximum_height:
        return classify_power_density(hub_height, hub_power)
    below = math.nextafter(maximum_height, math.inf)
    while below > HEIGHTS[0]:
        try:
            height, records, _, densities, temperatures = _read_hourly(
                raw, source_details=True, speed_only=True, below_height=below
            )
        except CalculationError:
            break
        height = float(height)
        if height >= below:
            break
        if boundary is not None:
            lower, upper = period_start(start, boundary), period_start(end + 1, boundary)
            counts = Counter(
                period_year(t, boundary)
                for t, (speed, _) in records.items()
                if lower <= t < upper and math.isfinite(speed)
            )
            coverage = [
                {
                    "year": year,
                    "valid_count": counts[year],
                    "expected_count": (
                        period_start(year + 1, boundary) - period_start(year, boundary)
                    ).days
                    * 1440
                    // interval,
                }
                for year in range(start, end + 1)
            ]
        else:
            coverage = natural_year_coverage(records, interval)
        eligible_years = {
            row["year"]
            for row in coverage
            if 100 * row["valid_count"] >= 95 * row["expected_count"]
        }
        if all(year in eligible_years for year in range(start, end + 1)):
            density = (
                source_density
                if height == source_height
                else period_mean(annual_observations(densities, boundary), start, end)
            )
            if density is None:
                reference_temperature = temperature
                if reference_temperature is None:
                    reference_temperature = period_mean(
                        annual_observations(temperatures, boundary), start, end
                    )
                if reference_temperature is not None:
                    density = density_at_height(
                        source_density, height - source_height, reference_temperature
                    )
            if density is not None and 0 < density < 3:
                speed = [
                    values[0]
                    for stamp, values in records.items()
                    if start <= period_year(stamp, boundary) <= end
                ]
                power = wind_statistics(speed, density, interval)["power_density"]
                return classify_power_density(height, power)
        below = height
    if (
        source_height > maximum_height
        and wind_shear_exponent is not None
        and math.isfinite(wind_shear_exponent)
    ):
        factor = wind_speed_height_factor(source_height, maximum_height, wind_shear_exponent)
        density = estimate_hub_air_density(source_density, maximum_height - source_height)
        if not 0 < density < 3:
            raise CalculationError("推算的 120 m 空气密度超出范围，请检查源层空气密度。")
        stats = wind_statistics(source_speed * factor, density, interval)
        return {
            **classify_power_density(maximum_height, stats["power_density"]),
            "method": "height_extrapolation",
            "source_height_m": source_height,
            "density_kg_m3": density,
            "mean_speed_m_s": stats["mean_speed"],
            "wind_shear_exponent": wind_shear_exponent,
        }
    return {
        "height_m": None,
        "power_density": None,
        "grade": None,
        "threshold_heights_m": [],
        "manual_review": True,
    }


def source_coordinates(preamble, filename=""):
    coordinates = {}
    for label, key, positive, negative in (
        ("Latitude", "lat", "N", "S"),
        ("Longitude", "lon", "E", "W"),
    ):
        match = re.search(
            rf"^[ \t]*{label}[ \t]*[:=：][ \t]*([{positive}{negative}])?[ \t]*"
            rf"([-+]?\d+(?:\.\d+)?)[ \t]*°?[ \t]*([{positive}{negative}])?[ \t]*$",
            preamble,
            re.I | re.M,
        )
        if match:
            value = float(match[2])
            limit = 90 if key == "lat" else 180
            if abs(value) <= limit:
                hemisphere = (match[1] or match[3] or "").upper()
                coordinates[key] = (
                    (-abs(value) if hemisphere == negative else abs(value)) if hemisphere else value
                )
    if len(coordinates) == 2:
        return coordinates, "metadata"

    basename = re.split(r"[/\\]", filename)[-1]
    matches = re.findall(
        r"(?<![A-Za-z0-9])([NSEW])(\d+(?:\.\d+)?)[_ -]+"
        r"([NSEW])(\d+(?:\.\d+)?)(?![A-Za-z0-9]|\.\d)",
        basename,
        re.I,
    )
    if len(matches) == 1:
        first, a, second, b = matches[0]
        coordinates = {}
        for hemisphere, token in ((first.upper(), a), (second.upper(), b)):
            key, limit = ("lat", 90) if hemisphere in "NS" else ("lon", 180)
            value = float(token)
            if value <= limit:
                coordinates[key] = -value if hemisphere in "SW" else value
        if len(coordinates) == 2:
            return coordinates, "filename"
    return {}, None


def assessment_source(
    raw,
    speed_only=False,
    *,
    source_name="",
    period_start_text: str | None = None,
    period_end_text: str | None = None,
):
    height, records, preamble, densities, temperatures = _read_hourly(
        raw,
        source_details=not speed_only,
        speed_only=speed_only,
    )
    coordinates, coordinates_source = source_coordinates(preamble, source_name)
    source = {
        "height": float(height),
        "first": min(records).isoformat(),
        "last": max(records).isoformat(),
        "coordinates": coordinates,
        "coordinates_source": coordinates_source,
        "density_constant": density_metadata(preamble),
        "interval_minutes": record_interval(records),
        "missing_speed_count": sum(not math.isfinite(v) for v, _ in records.values()),
        "missing_direction_count": (
            None if speed_only else sum(not math.isfinite(d) for _, d in records.values())
        ),
        "rolling_window": False,
        "calculation_version": ASSESSMENT_CALCULATION_VERSION,
    }
    source["year_coverage"] = natural_year_coverage(records, source["interval_minutes"])
    has_custom = bool((period_start_text or "").strip() or (period_end_text or "").strip())
    coverage_error = None
    try:
        selection = select_year(
            height,
            records,
            source["interval_minutes"],
            source["year_coverage"],
            custom_period=(period_start_text, period_end_text) if has_custom else None,
        )
    except CalculationError as exc:
        if has_custom:
            raise
        coverage_error = str(exc)
        selection = None
    boundary = selection[-1] if selection is not None else None
    densities = annual_observations(densities, boundary)
    temperatures = annual_observations(temperatures, boundary)
    source["density_by_year"] = {str(y): total / count for y, (total, count) in densities.items()}
    source["temperature_by_year"] = {
        str(y): total / count for y, (total, count) in temperatures.items()
    }
    if selection is None:
        return {**source, "window_years": 0, "coverage_error": coverage_error}
    _, _, _, _, _, start, annual, mean, year, _, _ = selection
    end = start + len(annual) - 1
    (
        monthly_labels,
        annual_monthly,
        annual_monthly_variance,
        long_term_monthly,
    ) = _annual_monthly_stats(records, start, end, boundary)
    return {
        **source,
        "start_year": start,
        "end_year": end,
        "window_years": len(annual),
        "window_start": period_start(start, boundary).isoformat(timespec="minutes"),
        "window_end": period_start(end + 1, boundary).isoformat(timespec="minutes"),
        "rolling_window": boundary is not None,
        "year_periods": [
            [period_start(y, boundary).isoformat(timespec="minutes") for y in (year, year + 1)]
            for year in range(start, end + 1)
        ]
        if boundary is not None
        else [],
        "year_selection_enabled": len(annual) >= 5,
        "density_period": period_mean(densities, start, end),
        "temperature_period": period_mean(temperatures, start, end),
        "coverage_error": None,
        "year": year,
        "mean_speed": mean,
        "annual": annual,
        "monthly_labels": monthly_labels,
        "annual_monthly": annual_monthly,
        "annual_monthly_variance": annual_monthly_variance,
        "long_term_monthly": long_term_monthly,
        "deviation": (annual[year - start] - mean) / mean * 100,
    }


def figure(title, labels, series, kind, *, fit_label=None, chart_colors=None):
    frequency_plot = kind in ("freq", "fit")
    frequency_top = (
        max(2, 2 * math.ceil(max(max(values) for _, values in series) / 2)) if frequency_plot else 0
    )
    chart_bottom = 95 + max(370, frequency_top // 2 * 24)
    im = Image.new("RGB", (1000, chart_bottom + 105), "white")
    draw = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("msyh.ttc", 20)
    except OSError:
        font = ImageFont.load_default(size=17)
    palette = chart_colors or {}
    primary = "windSpeed"
    if kind == "rose":
        primary = "windEnergyRose" if series[0][0] == "energy_frequency" else "windDirection"
    colors = [
        palette.get(primary, "#4F81BD"),
        palette.get({"fit": "fitLine", "annual": "meanLine"}.get(kind, "windPower"), "#C0504D"),
    ]
    draw.text((45, 12), title, font=font, fill="black")
    if fit_label:
        draw.text((920, 12), fit_label, font=font, fill="#52665b", anchor="rt")
    if kind == "rose":
        vals = series[0][1]
        angles = np.arange(16) * np.pi / 8

        def points(radius):
            return [
                (500 + radius[i] * np.sin(a), 290 - radius[i] * np.cos(a))
                for i, a in enumerate(angles)
            ]

        maximum = max(max(vals), 1)
        for step in range(1, 6):
            draw.polygon(points([step * 40] * 16), outline="#b0b0b0")
        for pos, label in zip(points([225] * 16), COMPASS, strict=True):
            draw.text(pos, label, anchor="mm", font=font, fill="black")
        draw.line(
            points(np.array(vals) * 200 / maximum) + points(np.array(vals) * 200 / maximum)[:1],
            fill=colors[0],
            width=4,
        )
        draw.text((20, 515), f"外圈 {maximum:.1f}%", font=font, fill="black")
    else:
        x = np.linspace(83, 902, len(labels))
        if frequency_plot:
            axis_title = Image.new("RGBA", (180, 26))
            ImageDraw.Draw(axis_title).text(
                (90, 13), "风速频率（%）", font=font, fill=colors[0], anchor="mm"
            )
            vertical_title = axis_title.transpose(Image.Transpose.ROTATE_90)
            im.paste(
                vertical_title,
                (2, (95 + chart_bottom - vertical_title.height) // 2),
                vertical_title,
            )
        for j, (name, values) in enumerate(series):
            values = np.array(values, dtype=float)
            limit = max(float(np.nanmax(values)) if np.isfinite(values).any() else 0, 1)
            if kind == "annual":
                limit = max(1, max(max(s[1]) for s in series))
            elif frequency_plot:
                limit = frequency_top
            draw.text((50 + j * 470, 45), name, font=font, fill=colors[j])
            if kind == "line" and j == 1:
                limit, step = power_density_axis(limit)
            else:
                step = 1 if kind in ("annual", "line") else 2 if frequency_plot else None
            if step:
                limit = math.ceil(limit / step) * step
                ticks = range(0, limit + step, step)
            else:
                ticks = np.linspace(0, limit, 6)
            for tick in ticks if not frequency_plot or j == 0 else ():
                y = chart_bottom - (chart_bottom - 95) * tick / limit
                if j == 0:
                    draw.line((70, y, 920, y), fill="#dddddd")
                draw.text(
                    (65 if j == 0 else 925, y),
                    f"{tick:g}" if step else f"{tick:.1f}",
                    anchor="rm" if j == 0 else "lm",
                    font=font,
                    fill=colors[j],
                )
            prev = None
            for xi, val in zip(x, values, strict=True):
                if not np.isfinite(val):
                    prev = None
                    continue
                yy = chart_bottom - (chart_bottom - 95) * val / limit
                if kind == "freq":
                    half_width = (x[1] - x[0]) * 0.18
                    offset = half_width * (-1.15 if j == 0 else 1.15)
                    if val > 0:
                        draw.rectangle(
                            (xi + offset - half_width, yy, xi + offset + half_width, chart_bottom),
                            fill=colors[j],
                        )
                elif kind in ("annual", "fit") and j == 0:
                    draw.rectangle((xi - 6, yy, xi + 6, chart_bottom), fill=colors[j])
                else:
                    if prev:
                        draw.line((*prev, xi, yy), fill=colors[j], width=4)
                    draw.ellipse((xi - 3, yy - 3, xi + 3, yy + 3), fill=colors[j])
                prev = (xi, yy)
        for i, xi in enumerate(x):
            if len(labels) < 18 or i % 2 == 0:
                draw.text(
                    (xi, chart_bottom + 15), str(labels[i]), anchor="mt", font=font, fill="black"
                )
    buf = BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def rose_points(field, values):
    return (
        [
            {"label": label, "degrees": i * 22.5, field: float(value)}
            for i, (label, value) in enumerate(zip(COMPASS, values, strict=True))
        ]
        if len(values)
        else []
    )


def monthly_rose_figure(months, field, chart_colors=None):
    cell_width, cell_height = 380, 320
    image = Image.new("RGB", (3 * cell_width, 4 * cell_height), "white")
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.truetype("msyh.ttc", 23)
    except OSError:
        font = ImageFont.load_default(size=19)
    for i, rows in enumerate(months):
        col, row = i % 3, i // 3
        x, y = col * cell_width, row * cell_height
        draw.rectangle((x, y, x + cell_width - 1, y + cell_height - 1), outline="#8f8f8f")
        draw.text((x + cell_width // 2, y + 16), f"{i + 1}月", anchor="mt", font=font, fill="black")
        if rows:
            values = [r[field] for r in rows]
            with Image.open(
                BytesIO(figure("", COMPASS, [(field, values)], "rose", chart_colors=chart_colors))
            ) as plot:
                panel = plot.crop((242, 48, 758, 530))
                panel.thumbnail((300, 266), Image.Resampling.LANCZOS)
                image.paste(panel, (x + (cell_width - panel.width) // 2, y + 38))
            draw.text(
                (x + 12, y + cell_height - 10),
                f"外圈 {max(max(values), 1):.1f}%",
                anchor="lb",
                font=font,
                fill="#52665b",
            )
        else:
            draw.text(
                (x + cell_width // 2, y + cell_height // 2),
                "有效资料不足",
                anchor="mm",
                font=font,
                fill="#52665b",
            )
    result = BytesIO()
    image.save(result, "PNG")
    return result


def assessment_charts(series, fit):
    plot_types = {"freq": "frequency", "fit": "weibull"}
    fields_by_kind = {
        "line": ["mean_speed", "power_density"],
        "freq": ["frequency", "energy_frequency"],
        "fit": ["frequency", "fitted_frequency"],
    }
    for title, labels, values, kind in series:
        if kind == "annual":
            continue
        if kind == "rose":
            field, data = values[0]
            yield {
                "title": title,
                "plot": "rose",
                "energy": field == "energy_frequency",
                "rows": rose_points(field, data),
            }
            continue
        plot = (
            ("monthly" if len(labels) == 12 else "hourly") if kind == "line" else plot_types[kind]
        )
        fields = fields_by_kind[kind]
        label_key = "period" if kind == "line" else "bin"
        rows = [
            {
                label_key: label,
                **{
                    field: float(points[i]) if np.isfinite(points[i]) else None
                    for field, (_, points) in zip(fields, values, strict=True)
                },
            }
            for i, label in enumerate(labels)
        ]
        yield {
            "title": title,
            "plot": plot,
            "fields": fields,
            "rows": rows,
            **(
                {"fit": {key: fit[key] for key in ("k", "c", "positive_count", "zero_fraction")}}
                if kind == "fit" and fit
                else {}
            ),
        }


def pressure_source_text(station):
    name = station["name"]
    province = station.get("province", "")
    if station.get("manual"):
        source = "按工程给定基本风压取值。"
        if station["matched_pressure"] is not None:
            source += f"风压库参考为{province}{name}站的 {station['matched_pressure']:g} kN/m²。"
    elif province:
        level = {"county": "区县", "city": "市级", "province": "省级参考站"}[station["level"]]
        source = f"按{level}匹配，采用风压库中的{province}{name}站。"
    else:
        source = (
            f"采用风压库《{station['library']}》的{name}站"
            f"（经度 {station['lon']:g}°，纬度 {station['lat']:g}°）。"
        )
    return source


def pressure_area_text(station):
    province = station.get("province", "").strip()
    name = station.get("name", "").strip()
    place = station.get("requested_place", "").strip()
    if station.get("manual") and place and place != "手动填写":
        area = place
    elif name and name != "手动填写":
        area = name if name.startswith(province) else province + name
    elif place and place != "手动填写":
        area = place
    else:
        return "【地区】"
    return area if area.endswith(("区", "县", "市", "省", "旗", "盟", "地区")) else f"{area}地区"


def pressure_result_text(station, speed, site_speed, density):
    if station is None:
        return "尚未取得基本风压，风压法结果待补。"
    source = pressure_source_text(station)
    return (
        f"{source}50 年一遇基本风压为 {station['pressure']:g} kN/m²，"
        f"标准空气密度参考风速为 {speed:.2f} m/s。场址空气密度 {density:.3f} kg/m³ 下"
        f"换算的等效参考风速为 {site_speed:.2f} m/s。"
    )


def disaster_section_elevation(preamble, location):
    elevation = (location or {}).get("海拔高度")
    if elevation is None:
        match = re.search(
            r"^[ \t]*(?:Ground[ \t]+Elevation|Elevation(?:_m)?|Altitude|海拔(?:高度)?)"
            r"[ \t]*(?:\([mM]\)|\[[mM]\]|（[mM]）)?[ \t]*[:=：][ \t]*"
            r"([-+]?\d+(?:\.\d+)?)[ \t]*(?:m|米)?[ \t]*\r?$",
            preamble,
            re.I | re.M,
        )
        if not match:
            return None
        elevation = match[1]
    value = float(elevation)
    return value if -500 <= value <= 9000 else None


def write_disaster_section(doc, texts):
    paragraphs = doc.paragraphs
    anchor = next(
        (
            body
            for title, body in pairwise(paragraphs)
            if title.style.name == "Heading 2" and title.text == "灾害性天气"
        ),
        None,
    )
    if (
        anchor is None
        or anchor.style.name != "内容"
        or anchor.text != mesoscale_disasters.FALLBACK_INTRO
    ):
        raise CalculationError("评估模板缺少 1.7 节灾害性天气正文锚点。")
    for index, text in enumerate(texts):
        paragraph = anchor.insert_paragraph_before()
        props = deepcopy(anchor._p.pPr)
        if index < len(texts) - 1 and props.sectPr is not None:
            props.remove(props.sectPr)
        paragraph._p.insert(0, props)
        run = paragraph.add_run(text)
        run.bold = False
        run.font.color.rgb = RGBColor(0, 0, 0)
    anchor._p.getparent().remove(anchor._p)


def build(
    template,
    raw,
    rho,
    project,
    factor=75.0,
    energy_file=None,
    location=None,
    analysis_year=None,
    *,
    source_name="",
    extreme_multiplier=DEFAULT_MULTIPLIER,
    pressure_station=None,
    weibull_method="mle",
    formal_layout=False,
    approved_layout=False,
    reviewed_layout=False,
    figure_review_layout=False,
    conclusion_layout=False,
    updated_template_layout=False,
    hub_height_m=None,
    hub_density=None,
    density_reference_height_m=None,
    energy_sensitivity=None,
    energy_config=None,
    mean_temperature_c=None,
    wind_shear_exponent=None,
    thunderstorm_options=None,
    thunderstorm_raw=None,
    period_start_text: str | None = None,
    period_end_text: str | None = None,
    exported_at=None,
    report_summary=None,
    chart_colors=None,
    turbine_curves=None,
):
    if weibull_method not in WEIBULL_METHOD_LABELS:
        raise CalculationError("请选择有效的威布尔拟合算法。")
    source_height, records, preamble, densities, temperatures = _read_hourly(
        raw,
        source_details=hub_height_m is not None or reviewed_layout,
    )
    height, times, v, d, years, start, annual, avg, recommended_year, interval_minutes, boundary = (
        select_year(
            source_height,
            records,
            custom_period=(period_start_text, period_end_text),
        )
    )
    window_years = len(annual)
    end = start + window_years - 1
    short_window = window_years < 20
    if analysis_year is not None and not start <= analysis_year <= end:
        raise CalculationError(f"分析年须在本次资料期（{start}–{end}年）内。")
    combined = 1 < window_years < 5
    if combined and analysis_year is not None:
        raise CalculationError("不足 5 个达标自然年的短期资料按合并方式分析。")
    year = recommended_year if analysis_year is None else analysis_year
    analysis_start = start if combined else year
    analysis_end = end if combined else year
    analysis_first = period_start(analysis_start, boundary)
    analysis_until = period_start(analysis_end + 1, boundary)

    def period_label(first_year, last_year):
        if boundary is None:
            return f"{first_year}年1月—{last_year}年12月"
        first = period_start(first_year, boundary)
        until = period_start(last_year + 1, boundary)
        if first.hour == first.minute == 0:
            last_day = until.date() - timedelta(days=1)
            return f"{first:%Y年%m月%d日}—{last_day:%Y年%m月%d日}"
        last = until - timedelta(minutes=interval_minutes)
        return f"{first:%Y年%m月%d日 %H:%M}—{last:%Y年%m月%d日 %H:%M}"

    hub_height = float(height) if hub_height_m is None else hub_height_m
    source_height_str = height
    source_density = rho
    density_height = (
        float(height) if density_reference_height_m is None else density_reference_height_m
    )
    if not math.isfinite(density_height) or density_height < 0:
        raise CalculationError("中尺度空气密度参考高度须大于或等于0 m。")
    mask = (years >= analysis_start) & (years <= analysis_end)
    source_speed = v[mask]
    if hub_density is not None:
        if not 0 < hub_density < 3:
            raise CalculationError("轮毂高度空气密度须大于0且小于3 kg/m³。")
        rho = hub_density
    elif hub_height != density_height:
        rho = estimate_hub_air_density(source_density, hub_height - density_height)
        if not 0 < rho < 3:
            raise CalculationError("推算的轮毂空气密度超出范围，请检查输入或手填轮毂空气密度。")
    density_shifted = hub_height != density_height
    density_adjustment = None
    temperature = mean_temperature_c
    speed_factor = 1.0
    if hub_height != float(height):
        if wind_shear_exponent is None or not math.isfinite(wind_shear_exponent):
            raise CalculationError("源风速层与轮毂高度不同，请手填风切变指数。")
        speed_factor = wind_speed_height_factor(float(height), hub_height, wind_shear_exponent)
        v = v * speed_factor
        annual = [val * speed_factor for val in annual]
        avg = avg * speed_factor
        height = f"{hub_height:g}"
    if hub_height != float(source_height_str) or density_shifted:
        density_adjustment = {
            "source_height_m": float(source_height_str),
            "density_reference_height_m": density_height,
            "hub_height_m": hub_height,
            "source_density": source_density,
            "hub_density": rho,
            "density_source": "manual" if hub_density is not None else "height_exponential",
        }
    a, b = v[mask], d[mask]
    stats = wind_statistics(a, rho, interval_minutes)
    if template is None or figure_review_layout:
        power_grade = assessment_power_grade(
            raw,
            hub_height,
            stats["power_density"],
            float(source_height_str),
            estimate_hub_air_density(source_density, float(source_height_str) - density_height),
            temperature,
            analysis_start,
            analysis_end,
            interval_minutes,
            boundary,
            source_speed=source_speed,
            wind_shear_exponent=wind_shear_exponent,
        )
    else:
        power_grade = classify_power_density(hub_height, stats["power_density"])
    thunderstorm = None
    storm_records = records if interval_minutes == 60 else None
    if thunderstorm_raw is not None:
        storm_height, storm_records, _, _, _ = _read_hourly(thunderstorm_raw, speed_only=True)
        if record_interval(storm_records) != 60:
            raise CalculationError("五日雷暴法需要 1 h 风速资料，请另传 1 h TXT。")
        if storm_height != source_height_str:
            raise CalculationError(
                f"五日雷暴法资料的最高有效风速层须与源风速层 {float(source_height_str):g} m 一致。"
            )
    if storm_records is not None:
        selected_storm_year = thunderstorm_options.year if thunderstorm_options else None
        if not combined:
            storm_years = (year,)
        elif selected_storm_year is None:
            storm_years = range(analysis_end, analysis_start - 1, -1)
        elif analysis_start <= selected_storm_year <= analysis_end:
            storm_years = (selected_storm_year,)
        else:
            raise CalculationError("五日雷暴法计算年须在本次分析期内。")
        for storm_year in storm_years:
            try:
                thunderstorm = five_day_thunderstorm(
                    storm_records,
                    storm_year,
                    hub_height,
                    speed_factor=speed_factor,
                    period=(
                        period_start(storm_year, boundary),
                        period_start(storm_year + 1, boundary),
                    ),
                )
            except ThunderstormUnavailable:
                continue
            break
    hub_mean_speed = stats["mean_speed"]
    if not math.isfinite(hub_mean_speed) or hub_mean_speed <= 0:
        raise CalculationError("轮毂平均风速无效，请检查高度和风切变指数。")
    extreme = extreme_wind(
        hub_mean_speed,
        rho,
        extreme_multiplier,
        pressure_station,
        thunderstorm,
        height=hub_height,
        shear=wind_shear_exponent,
        density_base=(density_height, source_density) if hub_density is None else (hub_height, rho),
    )
    if hub_height != float(source_height_str):
        extreme["wind_shear"] = {
            "source_height_m": float(source_height_str),
            "hub_height_m": hub_height,
            "source_mean_speed": stats["mean_speed"] / speed_factor,
            "exponent": wind_shear_exponent,
        }
    dates = [t for t in times if analysis_first <= t < analysis_until]

    def groups(keys, choices):
        result = []
        for x in choices:
            sub = a[(np.array(keys) == x) & np.isfinite(a)]
            result.append(
                (sub.mean(), (0.5 * rho * sub**3).mean()) if len(sub) else (np.nan, np.nan)
            )
        return np.array(result)

    month_numbers = np.array([t.month for t in dates])
    months = groups(month_numbers, range(1, 13))
    hours = groups([t.hour for t in dates], range(24))
    valid_speed = a[np.isfinite(a)]
    displayed_bins = range(26)
    bin_upper_edges = np.arange(len(displayed_bins)) + 0.5
    # The Excel plugin uses right-closed bins for counts and left-closed bins for energy.
    speed_bins = np.searchsorted(bin_upper_edges, valid_speed, side="left")
    energy_bins = np.searchsorted(bin_upper_edges, valid_speed, side="right")
    speed_counts = np.bincount(speed_bins, minlength=len(displayed_bins) + 1)
    energy_weights = np.bincount(
        energy_bins, weights=valid_speed**3, minlength=len(displayed_bins) + 1
    )
    total_energy = energy_weights.sum()
    if not total_energy:
        raise CalculationError("代表年风能为零。")
    # The yearly denominators include the overflow bin, which the plugin leaves off the table.
    speed_frequency = 100 * speed_counts / len(valid_speed)
    energy_frequency = 100 * energy_weights / total_energy
    reported_speed_frequency = speed_frequency[:-1]
    reported_energy_frequency = energy_frequency[:-1]
    effective_bins = slice(3, len(displayed_bins))

    def directions(speeds, dirs):
        if not np.isfinite(dirs).any():
            raise CalculationError("缺少有效风向。")
        # Direction counts use every valid direction; energy needs contemporaneous speed.
        counts = rose(np.ones_like(dirs), dirs, calm_threshold=0)["rows"]
        energy = rose(speeds, dirs, calm_threshold=0)["rows"]
        return [r["frequency"] for r in counts], [r["energy_frequency"] or 0 for r in energy]

    longdir, _ = directions(v, d)
    direction, energy = directions(a, b)
    monthly_roses = {"frequency": [], "energy_frequency": []}
    for month in range(1, 13):
        mask = month_numbers == month
        observed = b[mask]
        speeds = a[mask]
        paired = np.isfinite(speeds) & np.isfinite(observed)
        monthly_direction = (
            [
                r["frequency"]
                for r in rose(np.ones_like(observed), observed, calm_threshold=0)["rows"]
            ]
            if np.isfinite(observed).any()
            else []
        )
        monthly_energy = (
            [r["energy_frequency"] for r in rose(speeds, observed, calm_threshold=0)["rows"]]
            if (speeds[paired] > 0).any()
            else []
        )
        monthly_roses["frequency"].append(rose_points("frequency", monthly_direction))
        monthly_roses["energy_frequency"].append(rose_points("energy_frequency", monthly_energy))
    deviation = (annual[year - start] - avg) / avg

    def fmt(x):
        return f"{x:.2f}" if np.isfinite(x) else "—"

    if combined:
        selection_note = "合并资料期内全部达标自然年统计"
    elif window_years == 1:
        selection_note = "仅有一个达标自然年，直接采用"
    elif analysis_year is not None:
        selection_note = "经综合比选确定"
    elif abs(deviation) <= 0.02 + 1e-12:
        selection_note = "平风年中偏差最小"
    else:
        selection_note = "无平风年，取偏差最小年份"

    # The plugin counts hours using the same boundaries as the energy column.
    effective_count = np.count_nonzero(
        (energy_bins >= effective_bins.start) & (energy_bins < effective_bins.stop)
    )
    effective_hours = effective_count * interval_minutes / 60
    if combined:
        effective_hours /= window_years

    def peak_bin(frequency):
        center = int(np.argmax(frequency))
        return f"{center} m/s 档" if frequency[center] else "—"

    fields = {
        "分析高度": height,
        "源风速层高度": source_height_str,
        "时间步长": "1 h" if interval_minutes == 60 else "10 min",
        "代表年份": str(year),
        "20年起止年月": period_label(start, end) if not short_window else "资料不足",
        "20年平均风速": fmt(avg) if not short_window else "—",
        "10年平均风速": fmt(np.nanmean(v[years >= end - 9])) if window_years >= 10 else "—",
        "资料期": period_label(start, end),
        "资料期年数": str(window_years),
        "资料期平均风速": fmt(avg),
        "分析期": period_label(analysis_start, analysis_end),
        "相对偏差": fmt(deviation * 100),
        "代表年选取说明": selection_note,
        "轮毂高度空气密度": f"{rho:.3f}",
        "年平均风速": fmt(stats["mean_speed"]),
        "年平均风功率密度": fmt(stats["power_density"]),
        "大风月": f"{np.nanargmax(months[:, 0]) + 1}月",
        "小风月": f"{np.nanargmin(months[:, 0]) + 1}月",
        "区间累计时数": f"{effective_hours:.2f}".rstrip("0").rstrip("."),
        "区间风速频率": fmt(speed_frequency[effective_bins].sum()),
        "区间风能频率": fmt(energy_frequency[effective_bins].sum()),
        "风速频率最高区间": peak_bin(reported_speed_frequency),
        "风能频率最高区间": peak_bin(reported_energy_frequency),
        "主风向": COMPASS[np.argmax(direction)],
        "主风向频率": fmt(max(direction)),
        "主风能方向": COMPASS[np.argmax(energy)],
        "主风能频率": fmt(max(energy)),
    }
    if project:
        fields.update({"项目名称": project, "项目名称／XXX地区": project})
    for j, key in enumerate(("风速", "风功率密度")):
        fields[key + "最高时刻"] = f"{np.nanargmax(hours[:, j])}时"
        fields[key + "最低时刻"] = f"{np.nanargmin(hours[:, j])}时"
    try:
        fit = fit_weibull(a, weibull_method)
    except CalculationError:
        if weibull_method != "mle":
            raise
        fit = None
    except ValueError as exc:
        raise CalculationError("当前风速样本无法使用所选威布尔算法拟合。") from exc
    if fit:
        fields.update({"参数A": fmt(fit["c"]), "参数k": fmt(fit["k"])})
    series = [
        (
            "近20年平均风速图",
            range(start, end + 1),
            [("年均风速 m/s", annual), (f"{window_years}年均值 m/s", [avg] * window_years)],
            "annual",
        ),
        (
            "风速和风功率密度月变化图",
            range(1, 13),
            [("风速 m/s", months[:, 0]), ("风功率密度 W/m²", months[:, 1])],
            "line",
        ),
        (
            "风速和风功率密度日变化图",
            range(24),
            [("风速 m/s", hours[:, 0]), ("风功率密度 W/m²", hours[:, 1])],
            "line",
        ),
        (
            "风速和风能频率图",
            displayed_bins,
            [("风速频率 %", reported_speed_frequency), ("风能频率 %", reported_energy_frequency)],
            "freq",
        ),
        ("风向频率玫瑰图", COMPASS, [("frequency", direction)], "rose"),
        ("风能频率玫瑰图", COMPASS, [("energy_frequency", energy)], "rose"),
    ]

    def weibull_series(fitted):
        return (
            "威布尔分布图",
            range(len(speed_frequency)),
            [
                ("风速频率 %", speed_frequency),
                ("Weibull 拟合 %", [r["fitted_frequency"] for r in fitted["rows"]]),
            ],
            "fit",
        )

    if fit:
        series.append(weibull_series(fit))
    metrics = ["平均风速（m/s）", "平均风功率密度（W/m²）"]
    tables = {
        "风速和风功率密度月变化图": {
            "headers": ["月份", *metrics],
            "rows": [
                [f"{i}月", fmt(speed), fmt(power)] for i, (speed, power) in enumerate(months, 1)
            ]
            + [
                [
                    "分析期平均" if combined else "全年平均",
                    fields["年平均风速"],
                    fields["年平均风功率密度"],
                ]
            ],
            "summary_rows": 1,
        },
        "风速和风功率密度日变化图": {
            "headers": ["时段", *metrics],
            "rows": [[str(i), fmt(speed), fmt(power)] for i, (speed, power) in enumerate(hours)],
        },
        "风速和风能频率图": {
            "headers": ["风速区间", "风速分布频率", "风功率分布频率"],
            "rows": [
                [str(i), fmt(speed_frequency[i]) + "%", fmt(energy_frequency[i]) + "%"]
                for i in displayed_bins
            ]
            + [
                ["3～25m/s之和", fields["区间风速频率"] + "%", fields["区间风能频率"] + "%"],
            ],
            "summary_rows": 1,
        },
        "风向频率玫瑰图": {
            "headers": ["风向", "风向频率"],
            "rows": [
                [label, fmt(value) + "%"] for label, value in zip(COMPASS, direction, strict=True)
            ],
        },
        "风能频率玫瑰图": {
            "headers": ["风向", "风能频率"],
            "rows": [
                [label, fmt(value) + "%"] for label, value in zip(COMPASS, energy, strict=True)
            ],
        },
    }
    if template is None:
        weibull_charts = {}
        for method in WEIBULL_METHOD_LABELS:
            if method == weibull_method:
                continue
            try:
                alternative = fit_weibull(a, method)
            except ValueError:
                continue
            weibull_charts[method] = next(
                assessment_charts([weibull_series(alternative)], alternative)
            )
        return {
            "calculation_version": ASSESSMENT_CALCULATION_VERSION,
            "year": year,
            "height": float(height),
            "hub_height_m": hub_height,
            "density_adjustment": density_adjustment,
            "power_density_grade": power_grade,
            "window_years": window_years,
            "interval_minutes": interval_minutes,
            "monthly_roses": monthly_roses,
            "analysis_start_year": analysis_start,
            "analysis_end_year": analysis_end,
            "analysis_start_date": analysis_first.isoformat(timespec="minutes"),
            "analysis_end_exclusive": analysis_until.isoformat(timespec="minutes"),
            "fields": fields,
            "tables": tables,
            "charts": list(assessment_charts(series, fit)),
            "weibull_charts": weibull_charts,
            "extreme": extreme,
        }
    doc = Document(BytesIO(template))
    if approved_layout:
        chart_titles = {"威布尔分布图", *(item[0] for item in series)}
        approved_assessment_template.restore_chart_anchors(
            doc, chart_titles, sample_title=None if fit else "威布尔分布图"
        )
        if short_window:
            approved_assessment_template.remove_long_term_word_content(doc)

    def fill_cell(cell, value):
        if approved_layout:
            runs = [run for paragraph in cell.paragraphs for run in paragraph.runs if run.text]
            if (
                value is None
                or not runs
                or not all(approved_assessment_template.is_green(run._r) for run in runs)
            ):
                return
            runs[0].text = str(value)
            for extra in runs[1:]:
                extra.text = ""
            approved_assessment_template.style_inserted_numbers(runs[0])
            return
        runs = cell.paragraphs[0].runs
        run = runs[0] if runs else cell.paragraphs[0].add_run()
        run.text = str(value)
        for extra in runs[1:]:
            extra.text = ""

    def row(table, index, values):
        for cell, value in zip(doc.tables[table].rows[index].cells, values, strict=True):
            fill_cell(cell, value)

    for i in range(min(11, window_years)):
        j = i + 11
        row(
            0,
            i + 1,
            [
                start + i,
                fmt(annual[i]),
                start + j if j < window_years else "/",
                fmt(annual[j]) if j < window_years else "/",
            ],
        )
    if approved_layout and short_window:
        summary = doc.tables[0].rows[12].cells
        approved_assessment_template.replace_wording(
            summary[0]._tc, "20年平均", f"{window_years}年平均"
        )
        if window_years <= 10:
            approved_assessment_template.replace_wording(summary[2]._tc, "10年平均", "/")
    row(
        0,
        12,
        [
            f"{window_years}年平均",
            fmt(avg),
            "/" if window_years <= 10 else ("近10年平均" if short_window else "10年平均"),
            fields["10年平均风速"] if window_years > 10 else "/",
        ],
    )
    for unused in doc.tables[0].rows[min(11, window_years) + 1 : 12]:
        unused._tr.getparent().remove(unused._tr)
    for table_index, table in enumerate(tables.values(), 1):
        for row_index, values in enumerate(table["rows"], 1):
            row(table_index, row_index, values)
    shapes = {s._inline.docPr.name: s for s in doc.inline_shapes}

    replaced_rids = set()

    def bind_image(shape, png, *, preserve_ratio=False):
        replaced_rids.add(shape._inline.graphic.graphicData.pic.blipFill.blip.embed)
        rid, image = doc.part.get_or_add_image(BytesIO(png))
        shape._inline.graphic.graphicData.pic.blipFill.blip.embed = rid
        if preserve_ratio:
            shape.height = Emu(round(shape.width * image.px_height / image.px_width))

    for title, labels, ss, kind in series:
        if approved_layout and short_window and kind == "annual":
            continue
        caption = "资料期各年平均风速图" if kind == "annual" and short_window else title
        fit_label = WEIBULL_METHOD_LABELS[weibull_method] if kind == "fit" else None
        shape = shapes.get(title)
        if shape is None:
            raise CalculationError(f"评估模板缺少图位：{title}")
        if formal_layout:
            if kind == "line" and len(labels) == 12:
                labels = [f"{month}月" for month in labels]
            png = formal_figure(
                labels,
                ss,
                kind,
                ratio=shape.width / shape.height,
                chart_colors=chart_colors,
                compass=COMPASS,
                direction=direction,
                fit=fit,
                stats=stats,
                fit_label=None
                if figure_review_layout and kind == "fit"
                else "最大似然法"
                if approved_layout and kind == "fit" and weibull_method == "mle"
                else fit_label,
                approved_layout=approved_layout,
            )
            approved_assessment_template.format_report_picture(shape)
        else:
            png = figure(caption, labels, ss, kind, fit_label=fit_label, chart_colors=chart_colors)
        bind_image(
            shape,
            png,
            preserve_ratio=formal_layout or kind in ("rose", "freq", "fit"),
        )
        if approved_layout:
            picture_paragraph = shape._inline.xpath("ancestor::w:p[1]")[0]
            approved_assessment_template.clear_generated_chart_note(picture_paragraph.getnext())
        if fit_label:
            shapes[title]._inline.docPr.set("descr", fit_label)
    if not fit and not approved_layout:
        shape = shapes["威布尔分布图"]._inline
        replaced_rids.add(shape.graphic.graphicData.pic.blipFill.blip.embed)
        shape.getparent().remove(shape)
    if figure_review_layout and not fit:
        approved_assessment_template.format_report_picture(shapes["威布尔分布图"])
    for para in doc.paragraphs:
        if "在此插入" in para.text and "20" in para.text and "玫瑰图" in para.text:
            para.clear()
            new = deepcopy(shapes["风向频率玫瑰图"]._inline)
            new.docPr.id = doc.part.next_id
            new.docPr.name = f"{window_years}年风向频率玫瑰图"
            drawing = OxmlElement("w:drawing")
            para.add_run()._r.append(drawing)
            drawing.append(new)
            from docx.shape import InlineShape

            bind_image(
                InlineShape(new),
                figure(new.docPr.name, COMPASS, [("", longdir)], "rose", chart_colors=chart_colors),
                preserve_ratio=True,
            )
    supplemental_figures = (
        ("风能频率分布", "frequency", "各月风向频率玫瑰图"),
        ("威布尔分布", "energy_frequency", "各月风能频率玫瑰图"),
    )
    for heading, field, title in () if formal_layout else supplemental_figures:
        anchor = next((p for p in doc.paragraphs if p.text.strip() == heading), None)
        if anchor is None:
            continue
        picture = doc.add_paragraph()
        picture.alignment = WD_ALIGN_PARAGRAPH.CENTER
        picture.paragraph_format.keep_with_next = True
        shape = picture.add_run().add_picture(
            monthly_rose_figure(monthly_roses[field], field, chart_colors),
            width=shapes["风向频率玫瑰图"].width,
        )
        shape._inline.docPr.name = title
        border = shapes["风向频率玫瑰图"]._inline.graphic.graphicData.pic.spPr.xpath("./a:ln")
        if border:
            shape._inline.graphic.graphicData.pic.spPr.append(deepcopy(border[0]))
        caption = doc.add_paragraph(title, style="图表名称")
        anchor._p.addprevious(picture._p)
        anchor._p.addprevious(caption._p)
    from wind_platform.services.mesoscale_energy import energy_table

    standard = DEFAULT_STANDARD_LOSSES
    custom = ()
    impact = None
    if energy_sensitivity is not None:
        standard = energy_sensitivity["standard"]
        custom = energy_sensitivity["custom"]
        losses = [*standard.values(), *(item["loss"] for item in custom)]
        if not losses or any(not 0 <= loss < 100 for loss in losses):
            raise CalculationError("平均损失值须大于或等于0且小于100%。")
        totals = energy_totals(losses)
        factor = totals[0]
        if factor <= 0:
            raise CalculationError("发电量占理论电量的平均值须大于0。")
        impact = fill_sensitivity_table(
            doc, standard, custom, totals, fit_to_window=updated_template_layout
        )
    if updated_template_layout:
        fields.update(fill_sensitivity_text(doc, standard, custom, impact))
    factor_text = f"{factor:.2f}" if energy_sensitivity is not None else f"{factor:g}"
    if report_summary is not None:
        report_summary.update(
            analysis_year=None if combined else year,
            consider_curtailment=energy_config.consider_curtailment if energy_config else False,
            curtailment_percent=energy_config.curtailment_percent if energy_config else None,
            primary_count=0,
            capacity_mw=None,
            net_energy_mwh=None,
            equivalent_hours=None,
        )
    write_energy_details = bool(energy_file) and (
        updated_template_layout or energy_config is not None
    )
    if write_energy_details:
        from wind_platform.services.energy_results import EnergyConfig, energy_result, parse_energy
        from wind_platform.services.energy_word import write_body, write_table

        config = energy_config or EnergyConfig()
        energy_output = energy_result(parse_energy(energy_file), factor, config)
        if report_summary is not None:
            report_summary.update(
                consider_curtailment=config.consider_curtailment,
                curtailment_percent=config.curtailment_percent,
                primary_count=len(energy_output["primary"]),
                capacity_mw=energy_output["capacity"],
                net_energy_mwh=energy_output["final"],
                equivalent_hours=energy_output["hours"],
            )
        write_body(doc, energy_output, config, factor)
        write_table(doc, energy_output, config)
        if not updated_template_layout:
            fields["理论电量合计"] = f"{energy_output['energy']:.2f}"
            fields["单机理论电量均值"] = (
                f"{energy_output['energy'] / len(energy_output['primary']):.2f}"
            )
    else:
        fields.update(
            energy_table(
                None if approved_layout else doc.tables[6],
                energy_file,
                factor,
                fill_cell,
                report_summary=report_summary,
            )
        )
    if formal_layout and not updated_template_layout:
        fields["理论发电量汇总"] = (
            f"尾流后理论年发电量合计为 {fields['理论电量合计']} MWh，"
            f"单机平均为 {fields['单机理论电量均值']} MWh。"
            if "理论电量合计" in fields
            else ""
        )
    # Sensitivity methodology has not been approved; suppress the reference project's numbers.
    if not approved_layout and energy_sensitivity is None:
        for rr in doc.tables[7].rows[2:]:
            for cc in rr.cells:
                if re.search(r"\d", cc.text):
                    fill_cell(cc, "待复核")
    for para in doc.paragraphs:
        if "本阶段理论年发电量综合修正系数暂按" in para.text:
            for run in para.runs:
                if run.text == "75" and (
                    not approved_layout or approved_assessment_template.is_green(run._r)
                ):
                    run.text = factor_text
                    if approved_layout:
                        approved_assessment_template.style_inserted_numbers(run)
    fields["上传表，现有数据为版式示例"] = ""
    fields.update(location or {})
    reviewed_marks = {}
    now = exported_at or datetime.now()
    review_required = window_years >= 5 and now.year - recommended_year >= 5
    if report_summary is not None:
        report_summary["representative_year_needs_review"] = (
            analysis_year is None and review_required
        )
    if updated_template_layout:
        fields["出版日期"] = f"{now.year}年{now.month}月"
    if reviewed_layout:
        metadata, _ = source_coordinates(preamble, source_name)
        automatic_location = {"lat", "lon"} <= metadata.keys()
        for key, label in (("lat", "纬度"), ("lon", "经度")):
            value = (location or {}).get(label)
            if value is None and automatic_location:
                value = str(metadata[key])
            if value is not None:
                value = str(value).strip().rstrip("°").rstrip()
            name = f"中尺度{label}"
            fields[name] = value if value is not None else f"【{name}】"
            if updated_template_layout:
                reviewed_marks[name] = value is None
            else:
                reviewed_marks[name] = not automatic_location and (
                    not figure_review_layout or value is None
                )
        if "海拔高度" in fields:
            fields["中尺度点位海拔"] = fields["海拔高度"]
            reviewed_marks["中尺度点位海拔"] = not figure_review_layout
        metadata_density = period_mean(
            annual_observations(densities, boundary), analysis_start, analysis_end
        ) or density_metadata(preamble)
        fields.update(
            {
                "20年统计起止年份": period_label(start, end)
                if boundary is not None
                else f"{start}—{end}年",
                "10年统计起止年份": period_label(end - 9, end)
                if boundary is not None
                else f"{end - 9}—{end}年",
                "偏差最小年份": str(recommended_year),
                "分析高度空气密度": f"{source_density:.3f}",
                "空气密度参考高度": f"{density_height:g}",
                "轮毂高度": f"{hub_height:g}",
            }
        )
        reviewed_marks["分析高度空气密度"] = metadata_density is None or not math.isclose(
            metadata_density, source_density
        )
        reviewed_marks["轮毂高度"] = hub_height_m is not None
        if not short_window:
            reviewed_marks["代表年份"] = not updated_template_layout and analysis_year is not None
    if figure_review_layout:
        reviewed_marks["风切变指数"] = False
        if wind_shear_exponent is not None:
            fields["风切变指数"] = f"{wind_shear_exponent:g}"
    if conclusion_layout:
        limit = 3 if updated_template_layout else 2
        for name, frequency_field, values in (
            ("主风向", "主风向频率", direction),
            ("主风能方向", "主风能频率", energy),
        ):
            ranked = sorted(
                (i for i, value in enumerate(values) if value > 0),
                key=lambda i: -values[i],
            )[:limit]
            bearings = "、".join(COMPASS[i] for i in ranked)
            share = fmt(sum(values[i] for i in ranked))
            fields[f"结论{name}"] = bearings
            fields[f"结论{frequency_field}"] = share
            if updated_template_layout and ranked:
                fields.update({name: bearings, frequency_field: share})
    fields["换图"] = ""
    grade = power_grade["grade"]
    grade_needs_input = grade is None
    fields["风功率密度等级及评价待校审"] = "\u00a0" * 6 if grade_needs_input else f"{grade} 级"
    same_height_text = "本阶段轮毂高度暂定为【轮毂高度】m，中尺度风速资料高度与轮毂高度一致，" + (
        "常规风况分析未进行风切变外推；"
        "50 年一遇最大风速风压法高度换算采用风切变指数【风切变指数】。"
        if pressure_station
        else "未进行风切变外推。"
    )
    fields["风压法结果"] = pressure_result_text(
        pressure_station, extreme["pressure_standard"], extreme["pressure_site"], rho
    )
    fields["倍数法结果"] = (
        f"{fields['分析期'] if combined else f'{year} 年'}轮毂高度 {hub_height:g} m 的"
        f"{'平均风速' if combined else '年平均风速'}保留两位小数后为 "
        f"{extreme['mean_speed_used']:.2f} m/s，乘以 {extreme_multiplier:g}，"
        f"场址密度下估算风速为 {extreme['site_speed']:.2f} m/s。"
        f"场址空气密度取 {rho:.3f} kg/m³，折算至标准空气密度后为 "
        f"{extreme['multiplier_standard']:.2f} m/s。"
    )
    methods = ["平均风速倍数法"]
    if pressure_station:
        methods.insert(0, "风压法")
    if thunderstorm:
        methods.append("五日雷暴法")
    basis = (
        f"比较{'、'.join(methods[:-1])}和{methods[-1]}在场址空气密度下的估算结果，"
        if len(methods) > 1
        else ""
    )
    fields["前期风速判断"] = (
        f"{basis}取{extreme['adopted_method']}在场址空气密度下的 "
        f"{extreme['adopted_site']:.2f} m/s，"
        f"折算至标准空气密度后为 {extreme['adopted']:.2f} m/s，作为前期判断依据。"
    )
    if approved_layout:
        approved_assessment_template.select_thunderstorm_section(doc, thunderstorm is not None)
    if not pressure_station:
        approved_assessment_template.omit_pressure_section(
            doc, thunderstorm=thunderstorm is not None
        )
    if approved_layout:
        if pressure_station:
            fields.update(
                {
                    "10m空气密度": f"{extreme['pressure_density_10']:.3f}",
                    "10m最大风速": f"{extreme['pressure_speed_10']:.2f}",
                    "基本风压": f"{pressure_station['pressure']:g}",
                    "风压来源": (
                        pressure_source_text(pressure_station)
                        if pressure_station.get("manual") or not pressure_station.get("province")
                        else ""
                    ),
                    "风压法标准风速": f"{extreme['pressure_standard']:.2f}",
                    "风压法场址风速": f"{extreme['pressure_site']:.2f}",
                }
            )
            if updated_template_layout:
                area = pressure_area_text(pressure_station)
                fields["风压地区"] = area
                reviewed_marks["风压地区"] = area == "【地区】"
        fields.update(
            {
                "风功率密度等级": fields["风功率密度等级及评价待校审"],
                "场址空气密度": f"{rho:.3f}",
                "分析期平均风速": f"{extreme['mean_speed_used']:.2f}",
                "风速倍数": f"{extreme_multiplier:g}",
                "倍数法场址风速": f"{extreme['site_speed']:.2f}",
                "倍数法标准风速": f"{extreme['multiplier_standard']:.2f}",
                "标准空气密度下最大风速": f"{extreme['adopted']:.2f}",
                "勾选并完成计算时输出本小节": "",
            }
        )
        if figure_review_layout:
            wind_class = extreme["wind_speed_class"]
            fields.update(
                {
                    "场址最大风速": f"{extreme['adopted_site']:.2f}",
                    "机组参考风速类别": f"IEC {wind_class} 类及以上" if wind_class else "IEC S 类",
                }
            )
        if updated_template_layout:
            fields["综合修正系数"] = factor_text
            fields["报告采用倍数"] = (
                "" if math.isclose(extreme_multiplier, 5.0) else f"{extreme_multiplier:g}"
            )
        if short_window:
            for field in ("20年起止年月", "20年平均风速", "代表年份", "相对偏差", "代表年选取说明"):
                fields.pop(field, None)
        if window_years < 10:
            fields.pop("10年平均风速", None)
        if thunderstorm:
            fields.update(
                {
                    "五日雷暴分析年": (
                        period_label(thunderstorm["year"], thunderstorm["year"])
                        if boundary is not None
                        else str(thunderstorm["year"])
                    ),
                    "样本均值": f"{thunderstorm['mean']:.2f}",
                    "样本标准差": f"{thunderstorm['stdev']:.2f}",
                    "C₁": f"{thunderstorm['c1']:.6f}",
                    "C₂": f"{thunderstorm['c2']:.6f}",
                    "α": f"{thunderstorm['alpha']:.4f}",
                    "u": f"{thunderstorm['u']:.2f}",
                    "五日雷暴法场址风速": f"{thunderstorm['site_speed']:.2f}",
                    "五日雷暴法标准风速": f"{extreme['thunderstorm']['standard_speed']:.2f}",
                }
            )
        approved_assessment_template.restore_sample_fields(
            doc.paragraphs,
            fields,
            reviewed_layout=reviewed_layout,
            replace_highlighted_project=updated_template_layout,
        )
        for section in doc.sections:
            approved_assessment_template.restore_sample_fields(
                section.header.paragraphs,
                fields,
                reviewed_layout=reviewed_layout,
                replace_highlighted_project=updated_template_layout,
            )

    paragraphs = doc.paragraphs
    for para in paragraphs:
        if not approved_layout and para.text == "本节按标准空气密度口径比较两种方法的估算结果。":
            para.clear().add_run(
                "本节比较各启用方法在场址空气密度下的估算结果，再将最大值折算至标准空气密度。"
                if len(methods) > 1
                else "本节采用平均风速倍数法估算，并将结果折算至标准空气密度。"
            )
        if not approved_layout and thunderstorm and para.text.startswith("【前期风速判断】"):
            para.insert_paragraph_before(
                "（3）五日雷暴法" if pressure_station else "（2）五日雷暴法", style=para.style
            )
            para.insert_paragraph_before(
                f"采用 {thunderstorm['year']} 年 {thunderstorm['height']:g} m 高度的"
                " 1 h 平均风速资料，"
                f"取各五日时段的最大风速，得到 {thunderstorm['sample_size']} 个样本。"
                "极值Ⅰ型分布参数按 α＝C₁/σ、u＝μ−C₂/α 计算，"
                "50 年一遇最大风速按 V₅₀＝u−ln[ln(50×73/(50×73−1))]/α 计算。",
                style=para.style,
            )
            para.insert_paragraph_before(
                f"样本均值 μ＝{thunderstorm['mean']:.2f} m/s，"
                f"样本标准差 σ＝{thunderstorm['stdev']:.2f} m/s，"
                f"C₁＝{thunderstorm['c1']:.6f}，C₂＝{thunderstorm['c2']:.6f}，"
                f"α＝{thunderstorm['alpha']:.4f}，u＝{thunderstorm['u']:.2f} m/s。"
                f"场址空气密度下的估算风速为 {thunderstorm['site_speed']:.2f} m/s，"
                f"折算至标准空气密度后为 {extreme['thunderstorm']['standard_speed']:.2f} m/s。",
                style=para.style,
            )
            break

    def replace(para):
        runs = para.runs
        txt = "".join(r.text for r in runs)
        if not updated_template_layout and "风压法沿用风压参考值的原高度基准。" in txt:
            approved_assessment_template.replace_wording(
                para._p, "风压法沿用风压参考值的原高度基准。", ""
            )
            txt = para.text
        if not updated_template_layout:
            for old, wording in (
                ("本次分析配置采用的空气密度", "场址空气密度"),
                ("分析配置空气密度", "场址空气密度"),
                ("采用手填空气密度", "空气密度为"),
            ):
                if old in txt:
                    approved_assessment_template.replace_wording(para._p, old, wording)
                    txt = para.text
        if (
            updated_template_layout
            and txt.startswith(("（2）五日雷暴法", "（3）五日雷暴法"))
            and "【勾选并完成计算时输出本小节】" in txt
        ):
            approved_assessment_template.replace_wording(
                para._p, "【勾选并完成计算时输出本小节】", ""
            )
            return
        if (
            thunderstorm
            and "10 min" in txt
            and (txt.startswith("五日雷暴法") or "5 天 10 min" in txt)
        ):
            approved_assessment_template.replace_wording(para._p, "10 min", "1 h")
            txt = para.text
        if (
            updated_template_layout
            and hub_height == float(source_height_str)
            and txt.startswith("分析期为【分析期】")
        ):
            approved_assessment_template.replace_wording(
                para._p, "，外推至轮毂高度 【分析高度】 m", ""
            )
            txt = para.text
        if (
            updated_template_layout
            and hub_height == float(source_height_str)
            and txt.startswith("本次分析采用的风切变指数为")
        ):
            approved_assessment_template.replace_wording(
                para._p,
                txt,
                same_height_text,
            )
            txt = para.text
        if conclusion_layout and "结论主风" in txt:
            direction_field = "结论主风向" if "【结论主风向】" in txt else "结论主风能方向"
            if not fields[direction_field]:
                label = "有效风向频率" if direction_field == "结论主风向" else "有效风能方向频率"
                approved_assessment_template.replace_wording(
                    para._p, txt, f"{txt[0]} {label}资料不足。"
                )
                return
        if (
            conclusion_layout
            and txt.startswith("（1）中尺度数据的整层风切变指数为")
            and hub_height == float(source_height_str)
        ):
            approved_assessment_template.replace_wording(
                para._p,
                txt,
                "（1）" + same_height_text,
            )
            txt = para.text
        if reviewed_layout and "【20年统计起止年份】" in txt:
            approved_assessment_template.adjust_reviewed_year_wording(
                para,
                year == recommended_year,
                review_required,
                abs(deviation) <= 0.02 + 1e-12,
                selected_newer=year > recommended_year,
            )
            txt = para.text
        if "风压地区" in fields and "查询到50年一遇风压为" in txt:
            approved_assessment_template.replace_wording(
                para._p, "查询到50年一遇风压为", "查询到【风压地区】50年一遇基本风压为"
            )
            txt = para.text
        if boundary is not None and "【代表年份】年1—12月" in txt:
            approved_assessment_template.replace_wording(
                para._p, "【代表年份】年1—12月", "【分析期】"
            )
            txt = para.text
        if boundary is not None and "【五日雷暴分析年】年" in txt:
            approved_assessment_template.replace_wording(
                para._p, "【五日雷暴分析年】年", "【五日雷暴分析年】期间"
            )
            txt = para.text
        if (combined or figure_review_layout) and "区间累计时数为" in txt:
            approved_assessment_template.replace_wording(
                para._p, "区间累计时数为", "区间年均有效时数为"
            )
            txt = para.text
        if (
            approved_layout
            and "选取代表年份为" in txt
            and (short_window or (figure_review_layout and hub_height != float(source_height_str)))
        ):
            para.clear()
            parts = [
                ("分析期为", "分析期"),
                ("。采用", "源风速层高度" if figure_review_layout else "分析高度"),
            ]
            if figure_review_layout and hub_height != float(source_height_str):
                parts.extend(
                    [
                        (" m 高度资料，外推至轮毂高度 ", "分析高度"),
                        (" m，时间步长为 ", "时间步长"),
                    ]
                )
            else:
                parts.append((" m 高度风速、风向资料，时间步长为 ", "时间步长"))
            for label, field in parts:
                para.add_run(label)
                value = para.add_run(fields[field])
                value.font.color.rgb = RGBColor.from_string("008000")
                approved_assessment_template.style_inserted_numbers(value)
            para.add_run("。")
            return
        if figure_review_layout and "平均风速保留两位小数后乘以设定倍数" in txt:
            approved_assessment_template.replace_wording(
                para._p,
                "平均风速。平均风速保留两位小数后乘以设定倍数，",
                "平均风速进行计算。",
            )
            txt = para.text
        if figure_review_layout and "分析期平均风速保留两位小数后为" in txt:
            para.clear()
            for label, field in (
                ("根据上述式子计算得出，场址空气密度下的估算风速为", "倍数法场址风速"),
                ("m/s，折算至标准空气密度后为", "倍数法标准风速"),
            ):
                para.add_run(label)
                value = para.add_run(fields[field])
                value.font.color.rgb = RGBColor.from_string("008000")
                approved_assessment_template.style_inserted_numbers(value)
            para.add_run("m/s。")
            return
        if approved_layout and "【实际参与比选的方法】" in txt:
            approved_assessment_template.revise_extreme_conclusion(
                para,
                "【标准空气密度下最大风速】",
                extreme["wind_speed_class"],
                bind_class=figure_review_layout,
            )
            txt = para.text
        if figure_review_layout and "【分析高度空气密度】" in txt:
            para.clear()
            separate_density = density_shifted or (
                density_reference_height_m is not None and hub_density is not None
            )
            if separate_density:
                parts = [
                    ("中尺度", "空气密度参考高度"),
                    ("m高度处空气密度为", "分析高度空气密度"),
                    ("kg/m³，推算得到" if hub_density is None else "kg/m³，", "轮毂高度"),
                    ("m轮毂高度处空气密度为", "轮毂高度空气密度"),
                ]
            else:
                parts = [
                    ("中尺度数据", "空气密度参考高度"),
                    ("m高度处空气密度为", "轮毂高度空气密度"),
                ]
            for label, field in parts:
                para.add_run(label)
                value = para.add_run(fields[field])
                value.font.color.rgb = RGBColor.from_string("008000")
                approved_assessment_template.style_inserted_numbers(value)
            para.add_run("kg/m³。")
            return
        if figure_review_layout and "风切变指数为【0.26】" in txt:
            if wind_shear_exponent is None:
                prefix = "（1）" if txt.startswith("（1）") else ""
                approved_assessment_template.replace_wording(
                    para._p, txt, f"{prefix}本次采用与轮毂同高的风速资料。"
                )
                return
            approved_assessment_template.replace_wording(para._p, "【0.26】", "【风切变指数】")
            if txt.startswith("根据中尺度数据软件显示，"):
                approved_assessment_template.replace_wording(
                    para._p, "根据中尺度数据软件显示，本项目", "本次分析采用的"
                )
            txt = para.text
        if "【空气密度说明】" in txt or (
            "【100 m处空气密度】" in txt and "【轮毂高度空气密度】" in txt
        ):
            density_digits = 3
            if density_adjustment:
                density_method = "空气密度为" if hub_density is not None else "推算空气密度为"
                description = (
                    f"中尺度 {density_height:g} m 处"
                    f"采用空气密度 {source_density:.{density_digits}f} kg/m³。"
                    f"轮毂高度 {hub_height:g} m 处{density_method} {rho:.{density_digits}f} kg/m³。"
                )
            else:
                description = (
                    f"分析期资料风速层与轮毂高度均为 {height} m，"
                    f"采用空气密度 {rho:.{density_digits}f} kg/m³。"
                )
            if approved_layout:
                fields["空气密度说明"] = description
            else:
                para.clear().add_run(description)
                return
        if not approved_layout and short_window and "按年平均风速相对20年平均风速" in txt:
            para.clear().add_run(
                f"本次采用{fields['资料期']}的中尺度数据，共{window_years}个自然年。"
                f"{height} m 高度资料期平均风速为{fmt(avg)} m/s。"
                + (
                    f"近10年平均风速为{fields['10年平均风速']} m/s。"
                    if window_years >= 10
                    else "资料不足10年，仅列资料期均值。"
                )
                + f"分析期为{fields['分析期']}，{selection_note}。"
                "结果反映现有资料期风况，长期代表性待补充资料后复核。"
            )
            return
        if not approved_layout and short_window and "选取代表年份为" in txt:
            para.clear().add_run(
                f"分析期为{fields['分析期']}。采用{height} m 高度风速、风向资料，"
                f"时间步长为 {fields['时间步长']}。"
            )
            return
        hits = [
            (
                m,
                f"{hub_height:g}"
                if m[1] == "分析高度"
                and ("【五日雷暴分析年】" in txt or txt[: m.start()].endswith("轮毂高度"))
                else fields[m[1]],
            )
            for m in re.finditer(r"【([^】]+)】", txt)
            if m[1] in fields
        ]
        if short_window and not approved_layout:
            labels = {
                "近20年各年风速表": "资料期各年风速表",
                "近20年平均风速图": "资料期各年平均风速图",
                "20年风向频率玫瑰图": f"{window_years}年资料期风向频率玫瑰图",
                "代表年份": "分析年份",
                "代表年年平均": "分析期平均",
                "代表年": "分析期" if combined else "分析年",
                "全年": "分析期" if combined else "全年",
            }
            hits.extend(
                (m, labels[m[0]])
                for m in re.finditer(
                    r"【[^】]+】|" + "|".join(map(re.escape, labels)),
                    txt,
                )
                if m[0] in labels and m[0] != labels[m[0]]
            )
        for m, value in sorted(hits, key=lambda pair: pair[0].start(), reverse=True):
            runs = para.runs
            offsets = np.cumsum([0] + [len(r.text) for r in runs])
            left = next(i for i in range(len(runs)) if offsets[i] <= m.start() < offsets[i + 1])
            right = next(
                i for i in range(left, len(runs)) if offsets[i] < m.end() <= offsets[i + 1]
            )
            if (
                approved_layout
                and m[1] not in reviewed_marks
                and any(
                    run.text and not approved_assessment_template.is_green(run._r)
                    for run in runs[left : right + 1]
                )
            ):
                continue
            prefix = runs[left].text[: m.start() - offsets[left]]
            suffix = runs[right].text[m.end() - offsets[right] :]
            if approved_layout and suffix:
                trailing = Run(deepcopy(runs[right]._r), para)
                trailing.text = suffix
                runs[right]._r.addnext(trailing._r)
            for i in range(left + 1, right + 1):
                runs[i].text = ""
            bound = runs[left]
            if approved_layout:
                if prefix:
                    bound = Run(deepcopy(runs[left]._r), para)
                    runs[left]._r.addnext(bound._r)
                    runs[left].text = prefix
                bound.text = value
                if not m[0].startswith("【"):
                    continue
            else:
                bound.text = prefix + value + suffix
            bound.font.color.rgb = RGBColor.from_string("008000")
            bound.font.highlight_color = None
            if (
                reviewed_layout
                and reviewed_marks.get(m[1])
                and (
                    not updated_template_layout
                    or value == m[0]
                    or m[1] in {"中尺度纬度", "中尺度经度", "中尺度点位海拔", "风压地区"}
                )
            ):
                bound.font.color.rgb = RGBColor.from_string("000000")
                bound.font.highlight_color = WD_COLOR_INDEX.YELLOW
            if approved_layout and m[0] == "【风功率密度等级】":
                bound.font.bold = False
            if grade_needs_input and m[1] in {"风功率密度等级", "风功率密度等级及评价待校审"}:
                bound.font.highlight_color = WD_COLOR_INDEX.RED
            for shade in bound._r.xpath("./w:rPr/w:shd"):
                shade.getparent().remove(shade)
            if updated_template_layout and m[1] in {"风压地区", "机组参考风速类别"}:
                approved_assessment_template.apply_typefaces(bound._r)
            if m[0] == "【报告采用倍数】" and value:
                for text, insert in (
                    ("本次经验系数取 ", bound._r.addprevious),
                    ("。", bound._r.addnext),
                ):
                    wording = Run(deepcopy(bound._r), para)
                    wording.text = text
                    wording.font.color.rgb = RGBColor.from_string("000000")
                    insert(wording._r)
            if approved_layout and (updated_template_layout or not reviewed_marks.get(m[1])):
                approved_assessment_template.style_inserted_numbers(
                    bound, density_units=m[0] == "【空气密度说明】"
                )

    for para in doc.paragraphs:
        replace(para)
    for section in doc.sections:
        for para in section.header.paragraphs:
            replace(para)
    if approved_layout:
        approved_assessment_template.apply_formula_typefaces(doc.element.body)
    if updated_template_layout:
        analysis_temperatures = [
            value
            for stamp, value in temperatures.items()
            if analysis_first <= stamp < analysis_until
        ]
        disaster_section = mesoscale_disasters.generate_disaster_paragraphs(
            project,
            pressure_station=pressure_station,
            elevation_m=disaster_section_elevation(preamble, location),
            min_temperature_c=min(analysis_temperatures, default=None),
            max_temperature_c=max(analysis_temperatures, default=None),
        )
        write_disaster_section(doc, disaster_section.paragraphs)
        if report_summary is not None and not disaster_section.matched:
            report_summary["disaster_region_unmatched"] = True
        approved_assessment_template.format_body_text(doc)
    if turbine_curves:
        from wind_platform.services.curve_word import write_curves

        write_curves(
            doc,
            turbine_curves,
            energy_output["primary"] if write_energy_details else [],
            rho,
            hub_height,
        )
    if updated_template_layout and any(p.text == "2. 发电量计算" for p in doc.paragraphs):
        approved_assessment_template.refresh_contents(doc)
    doc.core_properties.comments = "前期中尺度评估 · mesoscale-v1"
    upd = OxmlElement("w:updateFields")
    current_rids = {
        s._inline.graphic.graphicData.pic.blipFill.blip.embed for s in doc.inline_shapes
    }
    for rid in replaced_rids - current_rids:
        doc.part.drop_rel(rid)
    upd.set(qn("w:val"), "true")
    doc.settings.element.append(upd)
    result = BytesIO()
    doc.save(result)
    return result.getvalue()
