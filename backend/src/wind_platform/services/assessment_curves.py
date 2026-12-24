"""Read and validate manufacturer curves independently of site calculations."""

import csv
import math
import re
from io import StringIO
from pathlib import Path

from lxml import etree

from wind_platform.core.calculations import CalculationError
from wind_platform.core.ingestion import decode_text
from wind_platform.services.energy_workbook import workbook_sheets


def number(value):
    try:
        x = float(str(value).strip(" \t'\""))
        if not math.isfinite(x) or x < 0:
            raise ValueError
        return x
    except (ValueError, OverflowError) as exc:
        raise CalculationError("功率曲线含负值、空值或无效数字，请核对。") from exc


def normalize(rows):
    points = {}
    notices = []
    for speed, power, ct in rows:
        speed = number(speed)
        pair = number(power), None if ct in ("", None, "—", "-") else number(ct)
        if speed in points:
            if points[speed] != pair:
                raise CalculationError(f"{speed:g} m/s 有冲突的功率或 Ct，请核对。")
            notices.append("完全重复的风速行已去重。")
        if speed == 0 and pair[0] > 0:
            raise CalculationError("零风速对应正功率，请核对。")
        points[speed] = pair
    if sum(p > 0 for p, _ in points.values()) < 2 or len(points) > 2000:
        raise CalculationError("有效发电点须至少两个，总行数不得超过 2000。")
    if any(ct is None for _, ct in points.values()):
        notices.append("部分或全部 Ct 缺失，仅绘制已知值。")
    return dict(
        points=[[s, *points[s]] for s in sorted(points)], notices=list(dict.fromkeys(notices))
    )


def sheet(rows, name):
    meta = []
    for i, row in enumerate(rows):
        labels = [re.sub(r"\s+", "", str(x)).lower() for x in row]
        wind = next(
            (
                j
                for j, x in enumerate(labels)
                if re.fullmatch(r"(wind(speed)?|风速)([(（]m/s[)）])?", x)
            ),
            None,
        )
        power = next((j for j, x in enumerate(labels) if x.startswith(("power", "功率"))), None)
        if wind is None or power is None:
            meta.append(" ".join(map(str, row)))
            continue
        unit = labels[power]
        if "kw" not in unit and "mw" not in unit:
            raise CalculationError("功率单位不明确，请在列名注明 kW 或 MW。")
        ct = next(
            (
                j
                for j, x in enumerate(labels)
                if x in ("ct", "推力系数ct", "推力系数", "thrustcoefficient")
            ),
            None,
        )

        def cell(r, k):
            return str(r[k]).strip() if k is not None and k < len(r) else ""

        points = normalize(
            (cell(r, wind), number(cell(r, power)) * (1000 if "mw" in unit else 1), cell(r, ct))
            for r in rows[i + 1 :]
            if cell(r, wind) or cell(r, power)
        )
        text = " ".join(meta)

        def value(pattern, text=text):
            match = re.search(
                r"(?<![a-z])(?:"
                + pattern
                + r")\s*(?:[（(][^()）]*[）)])?\s*[:：=]?\s*(\d+(?:\.\d+)?)",
                text,
                re.I,
            )
            return number(match[1]) if match else None

        diameter = value("风轮直径|直径|rotordiameter|D")
        radius = value("风轮半径|半径|R")
        title = (
            meta[0].strip()
            if meta and not re.search("密度|ρ|rho|直径|半径|=|density", meta[0], re.I)
            else name
        )
        guess = re.search(r"(?:GWH|WTG-?)(\d{3})(?!\d)", title, re.I)
        return dict(
            points,
            model=title,
            diameter=diameter or (radius * 2 if radius else None),
            suggested_diameter=int(guess[1]) if guess else None,
            rho=value(r"ρ|rho|空气密度|air\s*density"),
            capacity=value(r"单机容量\s*[(（]MW[）)]"),
        )
    raise CalculationError("找不到风速或功率列，请核对表头。")


def parse_curves(raw, filename):
    path = Path(filename)
    ext = path.suffix.lower()
    if ext == ".xls" or raw.startswith(b"\xd0\xcf\x11\xe0"):
        raise CalculationError("不支持旧版 .xls，请另存为 .xlsx 或 .csv 后重新上传。")
    if ext == ".xlsx":
        return [sheet(rows, path.stem) for rows in workbook_sheets(raw).values()]
    if ext == ".csv":
        text = decode_text(raw)[0].lstrip("\ufeff")
        delimiter = max(",;\t", key=text.count)
        return [sheet(list(csv.reader(StringIO(text), delimiter=delimiter)), path.stem)]
    if ext != ".wtg":
        raise CalculationError("请选择 .wtg、.xlsx 或 .csv 文件。")
    try:
        root = etree.fromstring(raw, etree.XMLParser(resolve_entities=False, no_network=True))
    except etree.XMLSyntaxError as exc:
        raise CalculationError("无法读取 WTG 文件。") from exc

    def attr(tag, key):
        return next((x.get(key) for x in tag.iter() if x.get(key)), None)

    strategy = root.find("./{*}StartStopStrategy")
    defaults = strategy.attrib if strategy is not None else {}
    tables = []
    for table in root.iter("{*}PerformanceTable"):
        rows = normalize(
            (p.get("WindSpeed"), number(p.get("PowerOutput")) / 1000, p.get("ThrustCoEfficient"))
            for p in table.iter("{*}DataPoint")
        )
        tables.append(
            dict(
                rows,
                model=root.get("Description") or path.stem,
                diameter=number(root.get("RotorDiameter")),
                rho=number(table.get("AirDensity")),
                cut_in=attr(table, "LowSpeedCutIn") or defaults.get("LowSpeedCutIn"),
                cut_out=attr(table, "HighSpeedCutOut") or defaults.get("HighSpeedCutOut"),
                heights=[
                    x.get("Value") or x.text
                    for x in root.findall(".//{*}SuggestedHeights/{*}Height")
                ],
            )
        )
    if not tables:
        raise CalculationError("WTG 缺少性能表。")
    return tables


def calculate(table, options):
    diameter = number(table.get("diameter") or options.get("diameter"))
    rho = number(table.get("rho") or options.get("rho"))
    if not 0 < rho < 3 or not diameter:
        raise CalculationError("请核对功率曲线空气密度与风轮直径。")
    active = [p for p in table["points"] if p[1] > 0]
    peak = max(p[1] for p in active)
    low = number(options.get("cut_in") or table.get("cut_in") or active[0][0])
    high = number(options.get("cut_out") or table.get("cut_out") or active[-1][0])
    rated = number(options.get("rated") or next(s for s, p, _ in active if p >= peak * 0.995))
    capacity = number(options.get("capacity") or table.get("capacity") or round(peak / 1000, 2))
    if not low <= rated <= high or not capacity:
        raise CalculationError("请核对切入、额定、切出风速及容量。")
    rows = [
        [s, p, ct, 1000 * p / (0.5 * rho * math.pi * (diameter / 2) ** 2 * s**3)]
        for s, p, ct in active
        if low <= s <= high
    ]
    if len(rows) < 2:
        raise CalculationError("切入至切出区间内有效发电点不足两个。")
    return dict(
        table,
        rows=rows,
        rho=rho,
        diameter=diameter,
        capacity=capacity,
        cut_in=low,
        cut_out=high,
        rated=rated,
        cp=max(x[-1] for x in rows),
    )


def _same_size(row, curve):
    return all(
        row.get(key) is not None and math.isclose(row[key], curve[key], rel_tol=0, abs_tol=1e-6)
        for key in ("capacity", "diameter")
    )


def match_curves(curves, primary, hub_height):
    groups = {}
    for turbine in primary:
        groups.setdefault(turbine["index"], []).append(turbine)
    claimed = set()
    verified = True
    for curve in curves:
        if curve.get("use_for_energy") is False:
            curve["count"] = "—"
            curve["hub"] = "—"
            continue
        key = curve["model"].strip().casefold()
        identities = {
            key,
            curve["filename"].strip().casefold(),
            Path(curve["filename"]).stem.casefold(),
        }
        candidates = [
            idx
            for idx, rows in groups.items()
            if all(
                (
                    str(row.get("original") or "").strip().casefold() == key
                    or str(row.get("curve_name") or "").strip().casefold() in identities
                )
                and _same_size(row, curve)
                for row in rows
            )
        ]
        idx = curve.get("binding")
        if groups and not idx:
            if len(candidates) != 1:
                raise CalculationError(
                    f"{curve['model']} 无法唯一关联，请在数据资料中选择机型或改为仅展示。"
                )
            idx = candidates[0]
        if idx and (idx not in groups or idx in claimed):
            raise CalculationError("关联机型已失效或重复，请重新选择机型和密度。")
        rows = groups.get(idx, [])
        if (
            curve.get("binding")
            and not all(_same_size(row, curve) for row in rows)
            and not curve.get("use_for_energy")
            and not curve.get("size_confirmed")
        ):
            raise CalculationError(
                f"{curve['model']} 容量或叶轮直径不一致或缺失，请单独确认手动关联。"
            )
        if curve.get("use_for_energy") and rows:
            for row in rows:
                if not _same_size(row, curve):
                    raise CalculationError(
                        f"{curve['model']} 与发电量表机型 {idx} 的容量或直径不符，请核对。"
                    )
                name = str(row.get("curve_name") or "").strip().casefold()
                if name and name not in identities:
                    raise CalculationError(
                        f"{curve['model']} 与发电量表记录的曲线 {row['curve_name']} 不符，请核对。"
                    )
        heights = sorted({number(row["hub"]) for row in rows if row.get("hub")})
        curve["hub"] = "／".join(f"{h:g}" for h in heights) or f"{hub_height:g}"
        curve["count"] = len(rows) or "待补"
        if rows:
            claimed.add(idx)
            curve["capacity"] = rows[0]["capacity"] or curve["capacity"]
            verified &= (
                all(
                    str(row.get("curve_name") or "").strip().casefold() in identities
                    for row in rows
                )
                and not curve["multi"]
            )
    if groups and any(c.get("use_for_energy") for c in curves):
        missing = [
            str(rows[0].get("original") or idx)
            for idx, rows in groups.items()
            if idx not in claimed
        ]
        if missing:
            raise CalculationError("发电量表中以下正选机型缺少对应功率曲线：" + "、".join(missing))
        return True
    return (
        bool(groups)
        and claimed == set(groups)
        and (verified or all(c["confirmed"] for c in curves))
    )
