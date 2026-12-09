"""Match a project location against the supplied 50-year pressure station table."""

import re
import unicodedata
from collections import defaultdict
from functools import cache
from hashlib import sha256
from math import isfinite
from pathlib import Path

from wind_platform.services.assessment_extreme import valid_pressure

# The table lists stations rather than province-wide values. These station
# names are the explicit defaults for province-level lookups.
PROVINCE_DEFAULTS = {
    "北京": "北京市",
    "天津": "天津市",
    "上海": "上海市",
    "重庆": "重庆市",
    "河北": "石家庄市",
    "山西": "太原市",
    "内蒙古": "呼和浩特市",
    "辽宁": "沈阳市",
    "吉林": "长春市",
    "黑龙江": "哈尔滨市",
    "江苏": "南京市",
    "浙江": "杭州市",
    "安徽": "合肥市",
    "福建": "福州市",
    "江西": "南昌市",
    "山东": "济南市",
    "河南": "郑州市",
    "湖北": "武汉市",
    "湖南": "长沙市",
    "广东": "广州市",
    "广西": "南宁市",
    "海南": "海口市",
    "四川": "成都市",
    "贵州": "贵阳市",
    "云南": "昆明市",
    "西藏": "拉萨市",
    "陕西": "西安市",
    "甘肃": "兰州",
    "青海": "西宁",
    "宁夏": "银川",
    "新疆": "乌鲁木齐市",
    "台湾": "台北",
    "香港": "香港",
    "澳门": "澳门",
}
REGION_NAMES = {
    "内蒙古": "内蒙古自治区",
    "广西": "广西壮族自治区",
    "西藏": "西藏自治区",
    "宁夏": "宁夏回族自治区",
    "新疆": "新疆维吾尔自治区",
    "香港": "香港特别行政区",
    "澳门": "澳门特别行政区",
}
MUNICIPALITIES = {"北京", "天津", "上海", "重庆"}
SEPARATORS = r"[\s,、·/／;；>，]+"
CITY_SUFFIX = r"(?:自治州|地区|市|盟)"
PROJECT_SUFFIX = re.compile(
    r"(?:(?:蒙古族?|藏族|羌族|彝族|土家族|苗族|哈萨克族?|柯尔克孜|回族|壮族|傣族|白族|傈僳族)*"
    r"自治(?:州|县|旗)|地区|新区|市|县|区|旗|盟|州)"
)

# Current prefecture names supplement the station table for regional lookup only.
# The pressure table still determines all pressure matches and station elevations.
PROJECT_PREFECTURES = {
    "内蒙古": "呼伦贝尔市 兴安盟 乌海市 鄂尔多斯市 巴彦淖尔市 乌兰察布市 锡林郭勒盟 阿拉善盟",
    "辽宁": "盘锦市 葫芦岛市",
    "山西": "朔州市",
    "山东": "东营市 滨州市",
    "江苏": "宿迁市 淮安市 扬州市",
    "浙江": "湖州市 绍兴市 嘉兴市 台州市",
    "福建": "三明市 泉州市 莆田市 漳州市 宁德市",
    "安徽": "阜阳市 淮南市 淮北市 宿州市 宣城市 池州市 铜陵市 芜湖市 马鞍山市",
    "广东": (
        "韶关市 清远市 河源市 梅州市 云浮市 惠州市 江门市 珠海市 阳江市 "
        "中山市 揭阳市 潮州市 佛山市 肇庆市"
    ),
    "广西": "钦州市 防城港市 贺州市 河池市 来宾市 崇左市 贵港市",
    "四川": "阿坝州 甘孜州 凉山州",
    "云南": "迪庆州 怒江州",
    "新疆": "昌吉州 伊犁州 塔城地区 博尔塔拉州 巴音郭楞州 克孜勒苏州 喀什地区 和田地区 阿克苏市",
}


def locality_key(name):
    return re.sub(
        r"(?:(?:满族|蒙古族|回族|土家族|苗族|藏族|壮族|彝族)*自治(?:县|旗)|"
        r"自治州|地区|新区|市|县|区|旗|盟)$",
        "",
        name,
    )


@cache
def pressure_index():
    path = Path(__file__).with_name("pressure_stations.txt")
    raw = path.read_bytes()
    digest = sha256(raw).hexdigest()
    index = defaultdict(list)
    for line in raw.decode("utf-8-sig").splitlines():
        if not line.strip():
            continue
        province, name, altitude, value = (part.strip() for part in line.split(","))
        elevation = float(altitude)
        pressure = float(value)
        if not isfinite(elevation) or not valid_pressure(pressure):
            raise ValueError(f"Invalid built-in station data: {province}/{name}")
        index[locality_key(name)].append(
            {
                "province": province,
                "name": name,
                "elevation": elevation,
                "pressure": pressure,
                "library": path.name,
                "sha256": digest,
            }
        )
    return index


def candidates(index, name, province):
    choices = [
        item
        for item in index.get(locality_key(name), ())
        if province is None or item["province"] == province
    ]
    exact = [item for item in choices if item["name"] == name]
    return [
        {key: value for key, value in item.items() if key != "elevation"}
        for item in exact or choices
    ]


def station_elevation(province, name):
    return next(
        (
            item["elevation"]
            for item in pressure_index().get(locality_key(name), ())
            if item["province"] == province and item["name"] == name
        ),
        None,
    )


def match_pressure(place):
    station, _ = pressure_lookup(place)
    return station


def province_name(province):
    return REGION_NAMES.get(province, province + ("市" if province in MUNICIPALITIES else "省"))


def compact_place(place):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", place))


def without_province(place, province):
    formal = province_name(province)
    while (remainder := place.removeprefix(formal)) != place:
        place = remainder
    if place.startswith(province) and not PROJECT_SUFFIX.match(place, len(province)):
        return place[len(province) :]
    return place


@cache
def project_prefectures():
    names = defaultdict(list)
    for province, prefectures in PROJECT_PREFECTURES.items():
        for name in prefectures.split():
            key = locality_key(name).removesuffix("州")
            names[key].append({"province": province, "name": name})
    return names


def project_location(project, province=None):
    """Return a province and locality only when the project name supports that match."""
    text = compact_place(project)
    formal = {key for key in PROVINCE_DEFAULTS if province_name(key) in text}
    if len(formal) > 1 or (formal and province and province not in formal):
        return None
    province = province or next(iter(formal), None)
    if province is None:
        province = next(
            (
                key
                for key in PROVINCE_DEFAULTS
                if text.startswith(key) and not PROJECT_SUFFIX.match(text, len(key))
            ),
            None,
        )
    if province:
        text = without_province(text, province)
    elif re.match(r"^[\u4e00-\u9fff]{1,12}(?:省|自治区|特别行政区)", text):
        return None

    stations = pressure_index()
    prefectures = project_prefectures()
    hits = []
    for key in stations.keys() | prefectures.keys():
        start = text.find(key)
        if start < 0:
            continue
        end = start + len(key)
        suffix = PROJECT_SUFFIX.match(text, end)
        if not suffix and province is None and len(key) <= 2:
            continue
        locality = text[start : suffix.end()] if suffix else key
        choices = [*prefectures.get(key, ()), *stations.get(key, ())]
        # Distinguish e.g. 朝阳区 from a station expressly named 朝阳市.
        if suffix and all(
            item["name"][-1] != locality[-1] and locality_key(item["name"]) != item["name"]
            for item in choices
        ):
            continue
        hits.append((suffix is not None, len(key), -start, locality, choices))

    if province:
        compatible = [hit for hit in hits if any(s["province"] == province for s in hit[-1])]
        if not compatible and any(hit[0] for hit in hits):
            return None
        hits = compatible
    if not hits:
        return {"province": province, "name": ""} if province else None

    explicit = any(hit[0] for hit in hits)
    hits = [hit for hit in hits if hit[0] == explicit]
    if province is None:
        provinces = {choice["province"] for hit in hits for choice in hit[-1]}
        if len(provinces) != 1:
            return None
        province = provinces.pop()
    _, _, _, locality, choices = max(hits, key=lambda hit: hit[:3])
    choices = [item for item in choices if item["province"] == province]
    station = next((item for item in choices if "elevation" in item), {})
    return {
        "province": province,
        "name": locality if explicit else choices[0]["name"],
        "elevation": station.get("elevation"),
    }


def pressure_lookup(place):
    place = unicodedata.normalize("NFKC", place).strip()
    if not place:
        return None, []
    index = pressure_index()
    parts = re.split(SEPARATORS, place, maxsplit=2)
    province = None
    for key in sorted(PROVINCE_DEFAULTS, key=len, reverse=True):
        formal = province_name(key)
        # In particular, 吉林市 names the city. 吉林省 or a separated 吉林 names the province.
        prefix = next((alias for alias in (formal, key) if place.startswith(alias)), None)
        if prefix and not (
            prefix == key and place[len(key) :].startswith(("市", "州", "县", "区", "旗"))
        ):
            province = key
            place = re.sub("^" + SEPARATORS, "", place[len(prefix) :])
            parts = re.split(SEPARATORS, place, maxsplit=1) if place else []
            break
    if province is None and re.match(r"^[^ ,、·/，]{1,12}(?:省|自治区|特别行政区)", place):
        return None, []
    if len(parts) == 1:
        local = parts[0]
        exact_area = candidates(index, local, province)
        if len(exact_area) == 1:
            station = exact_area[0]
            is_city = re.search(CITY_SUFFIX + "$", local) or re.search(
                CITY_SUFFIX + "$", station["name"]
            )
            return {**station, "level": "city" if is_city else "county"}, []
        city_and_county = re.fullmatch(rf"(.+?{CITY_SUFFIX})(.+)", local)
        if city_and_county:
            parts = list(city_and_county.groups())

    city = parts[0] if len(parts) == 2 else None
    city_matches = candidates(index, city, province) if city else []
    if province is None and len(city_matches) == 1:
        province = city_matches[0]["province"]
    if parts:
        local = parts[-1]
        local_matches = candidates(index, local, province)
        if len(local_matches) == 1:
            return {**local_matches[0], "level": "county"}, []
        if len(city_matches) == 1:
            return {**city_matches[0], "level": "city"}, []
        provinces = sorted({station["province"] for station in local_matches})
        if len(provinces) > 1:
            return None, provinces
    if province:
        default = candidates(index, PROVINCE_DEFAULTS[province], province)
        if len(default) == 1:
            return {**default[0], "level": "province"}, []
    return None, []
