"""Single-grid-point preliminary extreme wind methods."""

import re
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from math import isfinite, log, log1p, sqrt
from statistics import mean, stdev

from wind_platform.core.calculations import CalculationError, estimate_hub_air_density
from wind_platform.core.ingestion import decode_text, split_line

STANDARD_DENSITY = 1.225
DEFAULT_MULTIPLIER = 5.0
WIND_CLASS_REFERENCE_SPEEDS = (("III", 37.5), ("II", 42.5), ("I", 50.0))


def reference_wind_class(standard_speed):
    """Preliminary wind-speed screening against GB 51096–2015 Table 3.2.12."""
    if standard_speed is None:
        return None
    return next(
        (
            wind_class
            for wind_class, limit in WIND_CLASS_REFERENCE_SPEEDS
            if standard_speed <= limit
        ),
        None,
    )


def valid_pressure(value):
    return isfinite(value) and value > 0 and isfinite(2000 * value)


def pressure_stations(raw):
    content, _ = decode_text(raw)
    lines = [(i, line.strip()) for i, line in enumerate(content.splitlines(), 1) if line.strip()]
    if not lines:
        raise CalculationError("风压库没有站点。")
    first = lines[0][1]
    delimiter = "tab" if "\t" in first else "comma" if "," in first else "space"
    stations = []
    for number, line in lines:
        columns = split_line(line, delimiter)
        if delimiter == "space" and len(columns) > 4:
            columns = [" ".join(columns[:-3]), *columns[-3:]]
        try:
            name, longitude, latitude, pressure = (value.strip() for value in columns)
            if number == lines[0][0] and re.fullmatch(
                r"地点|站点(?:名称)?|地名|location|station(?: name)?", name, re.IGNORECASE
            ):
                if re.match(r"纬度|latitude|lat\b", longitude, re.IGNORECASE):
                    raise CalculationError("风压库第二列须为经度，第三列须为纬度。")
                continue
            lon, lat, value = float(longitude), float(latitude), float(pressure)
            if not name or not (-180 <= lon <= 180 and -90 <= lat <= 90):
                raise ValueError
            if not valid_pressure(value):
                raise ValueError
        except ValueError as exc:
            raise CalculationError(
                f"风压库第 {number} 行无效，须依次填写地点、经度、纬度、50年基本风压（kN/m²）。"
            ) from exc
        stations.append({"name": name, "lon": lon, "lat": lat, "pressure": value})
    if not stations:
        raise CalculationError("风压库没有站点。")
    return stations


FIVE_DAY_C1 = 1.187907
FIVE_DAY_C2 = 0.555403


class ThunderstormUnavailable(CalculationError):
    pass


def five_day_thunderstorm(records, year, height, *, speed_factor=1.0, period=None):
    """Apply the report's equations (1-7) and (1-8) to 73 five-day maxima."""
    start, end = period or (datetime(year, 1, 1), datetime(year + 1, 1, 1))
    if period is not None:
        offset = timedelta(minutes=(min(records).minute - start.minute) % 60)
        start += offset
        end += offset
    sample_size = 73
    steps_per_block = 5 * 24
    step = timedelta(hours=1)
    maxima = []
    for block in range(sample_size):
        speeds = []
        for index in range(steps_per_block):
            timestamp = start + (block * steps_per_block + index) * step
            sample = records.get(timestamp)
            if sample is None or not isfinite(sample[0]):
                raise ThunderstormUnavailable(
                    f"五日雷暴法需要连续有效的 1 h 风速，{timestamp:%Y-%m-%d %H:%M} 缺测。"
                )
            speeds.append(sample[0])
        maximum = max(speeds) * speed_factor
        if not isfinite(maximum):
            raise CalculationError("五日最大风速外推结果无效，请检查风切变指数。")
        maxima.append(maximum)
    if (end - start).days == 366:
        # Equation (1-7) uses 73 groups. Require the full leap year's coverage.
        for index in range(steps_per_block // 5):
            timestamp = start + timedelta(days=365) + index * step
            sample = records.get(timestamp)
            if sample is None or not isfinite(sample[0]):
                raise ThunderstormUnavailable(
                    f"五日雷暴法需要完整年度资料，{timestamp:%Y-%m-%d %H:%M} 缺测。"
                )
    mu, sigma = mean(maxima), stdev(maxima)
    if sigma <= 0:
        raise ThunderstormUnavailable("五日雷暴法的五日最大风速样本标准差为零，无法拟合。")
    alpha = FIVE_DAY_C1 / sigma
    if not isfinite(alpha) or alpha <= 0:
        raise CalculationError("五日雷暴法的 C₁ 过大或过小，请核对系数。")
    u = mu - FIVE_DAY_C2 / alpha
    site_speed = u - log(-log1p(-1 / (50 * sample_size))) / alpha
    if not isfinite(site_speed) or site_speed <= 0:
        raise CalculationError("五日雷暴法未得到有效风速，请核对样本与系数。")
    return {
        "year": year,
        "height": float(height),
        "sample_size": sample_size,
        "c1": FIVE_DAY_C1,
        "c2": FIVE_DAY_C2,
        "mean": mu,
        "stdev": sigma,
        "alpha": alpha,
        "u": u,
        "site_speed": site_speed,
    }


def extreme_wind(
    mean_speed,
    density,
    multiplier=DEFAULT_MULTIPLIER,
    station=None,
    thunderstorm=None,
    *,
    height=None,
    shear=None,
    density_base=None,
):
    try:
        mean_speed_used = float(Decimal(str(mean_speed)).quantize(Decimal("0.01"), ROUND_HALF_UP))
    except InvalidOperation as exc:
        raise CalculationError("平均风速超出有效计算范围。") from exc
    site_speed = mean_speed_used * multiplier
    multiplier_standard = site_speed * sqrt(density / STANDARD_DENSITY)
    if not isfinite(site_speed) or not isfinite(multiplier_standard):
        raise CalculationError("风速倍数过大，无法计算有效的风速。")
    pressure_standard = pressure_site = rho10 = v10 = None
    if station:
        if shear is None or not isfinite(shear):
            raise CalculationError("启用风压法计算时，请填写风切变指数。")
        if height is None or not isfinite(height) or height <= 0:
            raise CalculationError("风压法分析高度须为正数。")
        h_ref, rho_ref = density_base or (height, density)
        rho10 = estimate_hub_air_density(rho_ref, 10 - h_ref)
        if not 0 < rho10 < 3:
            raise CalculationError("10 m 空气密度须大于0且小于3 kg/m³。")
        v10 = sqrt(2000 * station["pressure"] / rho10)
        pressure_site = v10 * (height / 10) ** shear
        pressure_standard = pressure_site * sqrt(density / STANDARD_DENSITY)
        if not isfinite(pressure_standard):
            raise CalculationError("风压法计算超出有效范围。")
    candidates = {}
    standard_candidates = {}
    if pressure_standard is not None:
        candidates["风压法"] = pressure_site
        standard_candidates["风压法"] = pressure_standard
    candidates["平均风速倍数法"] = site_speed
    standard_candidates["平均风速倍数法"] = multiplier_standard
    if thunderstorm is not None:
        candidates["五日雷暴法"] = thunderstorm["site_speed"]
        standard_speed = thunderstorm["site_speed"] * sqrt(density / STANDARD_DENSITY)
        if not isfinite(standard_speed):
            raise CalculationError("五日雷暴法折算后的风速超出有效范围。")
        thunderstorm = {**thunderstorm, "standard_speed": standard_speed}
        standard_candidates["五日雷暴法"] = standard_speed
    adopted_method = max(candidates, key=candidates.get)
    adopted_site = candidates[adopted_method]
    adopted = standard_candidates[adopted_method]
    return {
        "station": station,
        "mean_speed": mean_speed,
        "mean_speed_used": mean_speed_used,
        "density": density,
        "multiplier": multiplier,
        "site_speed": site_speed,
        "multiplier_standard": multiplier_standard,
        "pressure_density_10": rho10,
        "pressure_speed_10": v10,
        "pressure_shear": shear if station else None,
        "pressure_standard": pressure_standard,
        "pressure_site": pressure_site,
        "thunderstorm": thunderstorm,
        "adopted_method": adopted_method,
        "adopted_site": adopted_site,
        "adopted": adopted,
        "wind_speed_class": reference_wind_class(adopted),
    }
