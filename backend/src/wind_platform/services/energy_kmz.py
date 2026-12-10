"""Read labeled turbine placemarks and match them to the energy workbook."""

import math
import re
import unicodedata
from collections import defaultdict
from io import BytesIO
from zipfile import BadZipFile, ZipFile

from lxml import etree

from wind_platform.core.calculations import CalculationError

KEYWORDS = {"backup": ("备选", "备用", "候选"), "primary": ("正选", "拟选", "主选", "推荐")}


def group(name):
    return next((kind for kind, words in KEYWORDS.items() if any(w in name for w in words)), None)


def without_group_labels(name):
    for labels in KEYWORDS.values():
        for label in labels:
            name = name.replace(label, "")
    return name


def match_key(name):
    key = without_group_labels(unicodedata.normalize("NFKC", name).casefold())
    key = re.sub(r"\s+", "", key).strip("-_()[]")
    key = re.sub(r"^(?:wtg|f|t|#)+(?=\d)", "", key)
    return re.sub(r"(?<=\d)\.0+$", "", key)


def read_points(raw):
    try:
        if raw.startswith(b"PK"):
            with ZipFile(BytesIO(raw)) as archive:
                kml = [i for i in archive.infolist() if i.filename.lower().endswith(".kml")]
                if len(kml) > 32 or sum(i.file_size for i in kml) > 16 * 1024**2:
                    raise ValueError()
                content = [archive.read(i) for i in kml]
        else:
            content = [raw]
        result = []
        for part in content:
            doc = etree.fromstring(part, etree.XMLParser(resolve_entities=False, no_network=True))
            for mark in doc.iter("{*}Placemark"):
                point = mark.find(".//{*}Point/{*}coordinates")
                if point is None:
                    continue
                name = (mark.findtext("{*}name") or "").strip()
                status = group(name)
                for folder in mark.iterancestors("{*}Folder"):
                    status = status or group(folder.findtext("{*}name") or "")
                if status is None:
                    continue
                lon, lat = map(float, (point.text or "").split()[0].split(",")[:2])
                if not -180 <= lon <= 180 or not -90 <= lat <= 90 or len(result) >= 2000:
                    raise ValueError()
                result.append(
                    {"name": name or f"{lon:g}, {lat:g}", "status": status, "lon": lon, "lat": lat}
                )
    except (BadZipFile, KeyError, IndexError, ValueError, etree.XMLSyntaxError) as exc:
        raise CalculationError("无法读取 KMZ/KML 点位，请检查文件与经纬度。") from exc
    if not result:
        raise CalculationError("KMZ/KML 未找到带正选或备选标签的点位。")
    return result


def distance(a, b):
    lat_a, lat_b = math.radians(a["lat"]), math.radians(b["lat"])
    dl = math.radians(b["lon"] - a["lon"])
    h = (
        math.sin((lat_b - lat_a) / 2) ** 2
        + math.cos(lat_a) * math.cos(lat_b) * math.sin(dl / 2) ** 2
    )
    return 12_742_000 * math.asin(math.sqrt(min(1, h)))


def match_points(points, turbines):
    by_name = defaultdict(list)
    for row in turbines:
        by_name[match_key(row["id"])].append(row)
    hits = defaultdict(list)
    missing = []
    for point in points:
        exact = by_name.get(match_key(point["name"]), []) if match_key(point["name"]) else []
        candidate = exact[0] if len(exact) == 1 else None
        if candidate is None:
            nearby = [
                (distance(point, r), r["id"], r)
                for r in exact or turbines
                if r["lon"] is not None
                and r["lat"] is not None
                and -90 <= r["lat"] <= 90
                and -180 <= r["lon"] <= 180
            ]
            nearby.sort()
            if (
                nearby
                and nearby[0][0] <= 50
                and (len(nearby) == 1 or nearby[1][0] - nearby[0][0] > 0.01)
            ):
                candidate = nearby[0][2]
        if candidate is None:
            missing.append(point)
        else:
            hits[candidate["id"]].append(point)
    statuses = {}
    for key, matched in hits.items():
        labels = {point["status"] for point in matched}
        if len(labels) == 1:
            statuses[key] = labels.pop()
        else:
            missing.extend(matched)
    return {
        "statuses": statuses,
        "unmatched_ids": [r["id"] for r in turbines if r["id"] not in statuses],
        "missing_points": missing,
        "matched_primary": sum(s == "primary" for s in statuses.values()),
        "matched_backup": sum(s == "backup" for s in statuses.values()),
    }
