"""Normalize vendor turbine exports and calculate report-ready energy results."""

import csv
import math
import re
import unicodedata
from collections import Counter
from io import StringIO
from statistics import mean

from pydantic import BaseModel, Field

from wind_platform.core.calculations import CalculationError
from wind_platform.services.energy_kmz import group, without_group_labels
from wind_platform.services.energy_workbook import workbook_sheets

ENERGY_PARSE_VERSION = 2
CGCS2000 = "CGCS2000_3deg"
COORDINATE_SYSTEMS = {CGCS2000, "source_projected", "mixed", "unavailable"}

# Fourth-order Krüger series for the CGCS2000 ellipsoid.
# https://proj.org/en/stable/operations/projections/tmerc.html#ellipsoidal-form
_F = 1 / 298.257222101
_E = math.sqrt(_F * (2 - _F))
_N = _F / (2 - _F)
_A = 6_378_137.0 / (1 + _N) * (1 + _N**2 / 4 + _N**4 / 64)
_ALPHA = (
    _N / 2 - 2 * _N**2 / 3 + 5 * _N**3 / 16 + 41 * _N**4 / 180,
    13 * _N**2 / 48 - 3 * _N**3 / 5 + 557 * _N**4 / 1440,
    61 * _N**3 / 240 - 103 * _N**4 / 140,
    49561 * _N**4 / 161280,
)

WT = (
    "标签",
    "X (m)",
    "Y (m)",
    "H (m)",
    "平均风速(米/秒)",
    "考虑尾流效应的平均风速（米/秒）",
    "考虑尾流效应的发电量(兆瓦时/年)",
    "尾流效应导致的平均折减率(%)",
    "叶轮直径（米）",
    "经度",
    "纬度",
)
GW = (
    "风机名称",
    "坐标x",
    "坐标y",
    "轮毂高度 (m)",
    "平均风速 (m/s)",
    "尾流后风速 (m/s)",
    "尾流后发电量 (MWh/y)",
    "尾流",
    "叶轮直径(m)",
    "经度 (°)",
    "纬度 (°)",
)
STANDARD = (
    "序号",
    "X",
    "Y",
    "H",
    "平均风速",
    "尾流后平均风速",
    "尾流后理论年发电量(MWh)",
    "尾流折减(%)",
    "叶轮直径(m)",
    "经度",
    "纬度",
)
FIELDS = ("id", "x", "y", "hub", "wind", "wake_wind", "energy", "wake", "diameter", "lon", "lat")
SOURCE_ERROR = (
    "发电量表须为 WT、格林威治 XLSX 或含唯一序号、尾流后理论年发电量(MWh)、单机容量(MW) 的兼容表。"
)


class ModelOverride(BaseModel):
    capacity: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    diameter: float | None = Field(default=None, gt=0, allow_inf_nan=False)


class EnergyConfig(BaseModel):
    consider_curtailment: bool = False
    curtailment_percent: float = Field(default=7, ge=0, le=99.99)
    primary_ids: list[str] | None = Field(default=None, max_length=1000)
    excluded_ids: list[str] = Field(default_factory=list, max_length=1000)
    model_overrides: dict[int, ModelOverride] = Field(default_factory=dict)


def heading(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).casefold()


def number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def positive(value):
    n = number(value)
    return n if n is not None and n > 0 else None


def turbine_id(value):
    value = value.strip()
    return re.sub(r"(?<=\d)\.0+$", "", value) if re.fullmatch(r"\d+(?:\.0+)?", value) else value


def format_turbine_display_id(raw_id):
    clean = without_group_labels(unicodedata.normalize("NFKC", raw_id))
    clean = re.sub(r"^[\s\-_()\[\]]+|[\s\-_()\[\]]+$", "", clean)
    numeric = re.fullmatch(r"[#号]*([0-9]+)(?:\.0+)?[#号]*", clean)
    if numeric:
        return "F" + numeric[1]
    return "F" + clean[1:] if re.fullmatch(r"f[0-9]+", clean) else clean


def find_table(rows, required):
    wanted = {heading(h) for h in required}
    for i, row in enumerate(rows):
        headers = [heading(h) for h in row]
        if wanted <= set(headers):
            return rows[:i], [dict(zip(headers, line, strict=False)) for line in rows[i + 1 :]]
    return None


def wt_capacity(model, version, diameter, energy, capacity_factor):
    if diameter is not None:
        pattern = rf"(?<!\d){round(diameter)}[-_/ ]+(\d{{1,2}}(?:\.\d+)?)"
        for value in (model, version):
            match = re.search(pattern, value)
            if match and (capacity := positive(match[1])) is not None:
                return capacity
    cf = positive(capacity_factor)
    if cf is not None and cf <= 1 and energy > 0:
        # WT capacity factors are stored as rounded fractions. Accept a unique
        # 0.05 MW nameplate whose rounded factor reproduces the reported value.
        precision = 0.0005
        low = energy / (8760 * (cf + precision))
        high = energy / (8760 * (cf - precision)) if cf > precision else math.inf
        step = math.ceil(low * 20)
        if step > 0 and step / 20 <= high < (step + 1) / 20:
            return step / 20
    return None


def model_name(index, diameter, capacity):
    base = f"WTG{index}"
    if diameter is None or capacity is None:
        return base
    power = f"{capacity:.2f}".rstrip("0")
    return f"{base}-{diameter:.0f}-{power + '0' if power.endswith('.') else power}"


def geographic_pair(lon, lat):
    if lon is not None and lat is not None and -180 <= lon <= 180 and -90 <= lat <= 90:
        return lon, lat
    return None


def geographical_projection(preamble):
    labels = ("geographic", "latitude/longitude", "longitude/latitude", "经纬度", "地理坐标")
    return any(word in heading(value) for row in preamble for value in row for word in labels)


def gauss_kruger(lon, lat, zone):
    phi = math.radians(lat)
    longitude = math.radians(lon - 3 * zone)
    # Project the conformal latitude onto the sphere, then rectify its scale.
    conformal_tan = math.sinh(math.asinh(math.tan(phi)) - _E * math.atanh(_E * math.sin(phi)))
    xi = math.atan2(conformal_tan, math.cos(longitude))
    eta = math.asinh(math.sin(longitude) / math.hypot(conformal_tan, math.cos(longitude)))
    north = xi
    east = eta
    for k, alpha in enumerate(_ALPHA, 1):
        north += alpha * math.sin(2 * k * xi) * math.cosh(2 * k * eta)
        east += alpha * math.cos(2 * k * xi) * math.sinh(2 * k * eta)
    return zone * 1_000_000 + 500_000 + _A * east, _A * north


def normalize_coordinates(turbines, declared_geographical):
    to_project = []
    longitudes = []
    original_grid = False
    for row in turbines:
        x, y = number(row["x"]), number(row["y"])
        degrees = geographic_pair(x, y)
        if degrees is None:
            paired = x is not None and y is not None
            # A complete, evidently metre-based pair takes precedence over metadata.
            clearly_projected = paired and max(abs(x), abs(y)) >= 100_000
            if not paired or (declared_geographical and not clearly_projected):
                degrees = geographic_pair(row["lon"], row["lat"])
                if degrees is None and declared_geographical:
                    row["x"] = row["y"] = ""
            else:
                original_grid = True
        if degrees is not None:
            to_project.append((row, degrees))
            longitudes.append(degrees[0])
        elif row["lon"] is not None and -180 <= row["lon"] <= 180:
            longitudes.append(row["lon"])

    if not to_project:
        return ("source_projected" if original_grid else "unavailable"), None
    zone = int((mean(longitudes) + 1.5) // 3)
    for row, (lon, lat) in to_project:
        x, y = gauss_kruger(lon, lat, zone)
        row["x"], row["y"] = f"{x:.3f}", f"{y:.3f}"
    return ("mixed" if original_grid else CGCS2000), zone


def current_energy_parse(record):
    system = record.get("coordinate_system")
    zone = record.get("coordinate_zone")
    return (
        record.get("parse_version") == ENERGY_PARSE_VERSION
        and system in COORDINATE_SYSTEMS
        and "coordinate_zone" in record
        and (type(zone) is int if system in (CGCS2000, "mixed") else zone is None)
        and bool(record.get("turbines"))
        and all(
            geographic_pair(number(row.get("x")), number(row.get("y"))) is None
            for row in record["turbines"]
        )
    )


def parse_energy(raw):
    source = "standard"
    table = None
    if raw.startswith(b"PK"):
        sheets = workbook_sheets(raw, ("平均", "Result Grid"))
        for kind, name, required in (
            ("wt", "平均", ("风机类型", WT[0], WT[6])),
            ("greenwich", "Result Grid", (GW[0], GW[6])),
        ):
            if (table := find_table(sheets.get(name, []), required)) is not None:
                source = kind
                break
        if table is None:
            table = find_table(
                next(iter(workbook_sheets(raw).values())),
                (STANDARD[0], STANDARD[6], "单机容量(MW)"),
            )
    else:
        try:
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("gb18030")
            delimiter = "\t" if "\t" in text.partition("\n")[0] else ","
            table = find_table(
                list(csv.reader(StringIO(text), delimiter=delimiter)),
                (STANDARD[0], STANDARD[6], "单机容量(MW)"),
            )
        except (UnicodeError, csv.Error) as exc:
            raise CalculationError(SOURCE_ERROR) from exc

    preamble, records = table or ([], [])
    keys = {"wt": WT, "greenwich": GW, "standard": STANDARD}[source]
    ids = set()
    model_keys = {}
    models = {}
    turbines = []
    for record in records:

        def get(label, record=record):
            return record.get(heading(label), "").strip()

        values = {field: get(header) for field, header in zip(FIELDS, keys, strict=True)}
        name = turbine_id(values["id"])
        energy = number(values["energy"])
        diameter = positive(values["diameter"])
        if source == "wt":
            model = get("风机类型")
            version = get("版本")
            if not model or energy is None:
                continue
            capacity = wt_capacity(model, version, diameter, energy, get("容量系数 (-)"))
            model_key = (model, version)
        elif source == "greenwich":
            if not name and energy is None:
                continue
            model = get("机型系列")
            kw = positive(get("功率(kw)")) or positive(get("额定功率(kW)"))
            capacity = kw / 1000 if kw else None
            model_key = (model, get("机型配置"), get("功率曲线"))
        else:
            if not any(record.values()):
                continue
            model = get("机型") or get("机型系列")
            capacity = positive(get("单机容量(MW)"))
            model_key = (model, diameter, capacity)
            if capacity is None:
                raise CalculationError(SOURCE_ERROR)
        if not name or name in ids or energy is None or energy < 0 or len(turbines) >= 1000:
            raise CalculationError(f"{SOURCE_ERROR} 请检查机位 {name or '（空）'}。")
        ids.add(name)
        index = model_keys.setdefault(model_key, len(model_keys) + 1)
        models.setdefault(
            index,
            {
                "index": index,
                "original": model,
                "name": model_name(index, diameter, capacity),
                "diameter": diameter,
                "capacity": capacity,
            },
        )
        wake = number(values["wake"])
        if source != "standard":
            # Excel exposes 15 significant digits for numeric coordinates.
            # Remove longer XML serialization tails without rounding ordinary inputs.
            for axis in ("x", "y"):
                text = values[axis]
                digits = text.removeprefix("-").replace(".", "").lstrip("0")
                if len(digits) > 15 and (coordinate := number(text)) is not None:
                    values[axis] = f"{coordinate:.15g}"
        turbines.append(
            {
                **values,
                "id": name,
                "original": model,
                "curve_name": get("功率曲线"),
                "default_status": group(name) or "primary",
                "index": index,
                "capacity": capacity,
                "diameter": diameter,
                "energy": energy,
                "wind": number(values["wind"]),
                "wake_wind": number(values["wake_wind"]),
                "lon": number(values["lon"]),
                "lat": number(values["lat"]),
                "wake": abs(wake) if wake is not None else None,
            }
        )
    if not turbines:
        raise CalculationError(SOURCE_ERROR)
    system, zone = normalize_coordinates(
        turbines, source == "greenwich" and geographical_projection(preamble)
    )
    return {
        "source": source,
        "turbines": turbines,
        "models": list(models.values()),
        "parse_version": ENERGY_PARSE_VERSION,
        "coordinate_system": system,
        "coordinate_zone": zone,
    }


def energy_result(parsed, factor, config):
    turbines = parsed["turbines"]
    ids = {row["id"] for row in turbines}
    excluded = set(config.excluded_ids)
    selected = (
        set(config.primary_ids)
        if config.primary_ids is not None
        else {
            row["id"]
            for row in turbines
            if (row.get("default_status") or group(row["id"])) != "backup"
        }
        - excluded
    )
    if not selected <= ids or not excluded <= ids or selected & excluded:
        raise CalculationError("机位分组与当前发电量表不一致，请重新确认分组。")
    rows = []
    for original in sorted(turbines, key=lambda r: -r["energy"]):
        if original["id"] in excluded:
            continue
        row = original.copy()
        override = config.model_overrides.get(row["index"])
        if override:
            row.update(override.model_dump(exclude_none=True))
        row["model"] = model_name(row["index"], row["diameter"], row["capacity"])
        row["primary"] = row["id"] in selected
        row["net"] = row["energy"] * (factor / 100)
        row["final"] = (
            row["net"] * (1 - config.curtailment_percent / 100)
            if config.consider_curtailment
            else row["net"]
        )
        row["hours"] = row["final"] / row["capacity"] if row["capacity"] else None
        rows.append(row)
    primary = [r for r in rows if r["primary"]]
    totals = {k: sum(r[k] for r in primary) for k in ("energy", "net", "final")}
    capacity = (
        sum(r["capacity"] for r in primary)
        if primary and all(r["capacity"] for r in primary)
        else None
    )
    wakes = [r["wake"] for r in primary if r["wake"] is not None]
    return {
        "primary": primary,
        "backup": [r for r in rows if not r["primary"]],
        **totals,
        "hours": totals["final"] / capacity if capacity else None,
        "wake": mean(wakes) if wakes else None,
        "capacity": capacity,
        "specs": Counter((r["diameter"], r["capacity"]) for r in primary),
    }
