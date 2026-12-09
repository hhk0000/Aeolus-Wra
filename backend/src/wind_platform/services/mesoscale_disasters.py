"""Regional screening and report wording for the mesoscale weather section."""

from dataclasses import dataclass

from wind_platform.services.pressure_location import (
    PROVINCE_DEFAULTS,
    compact_place,
    pressure_lookup,
    project_location,
    province_name,
    station_elevation,
    without_province,
)

LOW_TEMP = "low_temp"
THUNDERSTORM = "thunderstorm"
ICING = "icing"
SANDSTORM = "sandstorm"
TYPHOON_SALT = "typhoon_salt"
RAINSTORM = "rainstorm"
HIGH_ALTITUDE = "high_altitude"
TIERS = ("standard", "low", "severe_low")

TEMPERATE = "温带季风气候"
CONTINENTAL = "温带大陆性气候"
SUBTROPICAL = "亚热带季风气候"
SOUTHERN = "亚热带至热带季风气候"
PLATEAU = "高原山地气候"


@dataclass(frozen=True)
class Climate:
    climate_type: str
    temp_tier: str
    hazards: tuple[str, ...]


@dataclass(frozen=True)
class DisasterSection:
    display_region: str
    climate_type: str
    temp_tier: str
    hazards: tuple[str, ...]
    high_temp_attention: bool
    paragraphs: tuple[str, ...]

    @property
    def matched(self) -> bool:
        return bool(self.display_region)


NORTHEAST = Climate(TEMPERATE, "severe_low", (LOW_TEMP, ICING, THUNDERSTORM))
NORTH = Climate(TEMPERATE, "low", (LOW_TEMP, THUNDERSTORM, RAINSTORM))
NORTHWEST = Climate(CONTINENTAL, "low", (LOW_TEMP, SANDSTORM, THUNDERSTORM, ICING))
HIGH_PLATEAU = Climate(PLATEAU, "severe_low", (LOW_TEMP, HIGH_ALTITUDE, THUNDERSTORM, ICING))
EAST_COAST = Climate(SUBTROPICAL, "standard", (THUNDERSTORM, RAINSTORM, TYPHOON_SALT, LOW_TEMP))
SOUTHEAST_COAST = Climate(SUBTROPICAL, "standard", (TYPHOON_SALT, THUNDERSTORM, RAINSTORM))
SOUTH_COAST = Climate(SOUTHERN, "standard", (TYPHOON_SALT, THUNDERSTORM, RAINSTORM))
SOUTH_INLAND = Climate(SUBTROPICAL, "standard", (THUNDERSTORM, RAINSTORM, ICING, LOW_TEMP))
SOUTHWEST = Climate(SUBTROPICAL, "standard", (THUNDERSTORM, RAINSTORM, ICING))
WESTERN_MOUNTAINS = Climate(PLATEAU, "low", (HIGH_ALTITUDE, LOW_TEMP, ICING, THUNDERSTORM))
SHAANXI = Climate("温带季风与大陆性过渡气候", "low", (LOW_TEMP, THUNDERSTORM, RAINSTORM))
PROVINCE_CLIMATES = {
    "黑龙江": NORTHEAST,
    "吉林": NORTHEAST,
    "辽宁": Climate(TEMPERATE, "low", (LOW_TEMP, THUNDERSTORM, ICING, RAINSTORM)),
    "内蒙古": Climate(CONTINENTAL, "low", (LOW_TEMP, ICING, THUNDERSTORM, SANDSTORM)),
    "北京": NORTH,
    "天津": NORTH,
    "河北": NORTH,
    "山西": NORTH,
    "陕西": SHAANXI,
    "甘肃": NORTHWEST,
    "宁夏": NORTHWEST,
    "新疆": Climate(CONTINENTAL, "low", (LOW_TEMP, SANDSTORM, ICING, THUNDERSTORM)),
    "青海": HIGH_PLATEAU,
    "西藏": HIGH_PLATEAU,
    "山东": Climate(TEMPERATE, "low", (THUNDERSTORM, RAINSTORM, LOW_TEMP)),
    "上海": EAST_COAST,
    "江苏": EAST_COAST,
    "浙江": SOUTHEAST_COAST,
    "福建": SOUTHEAST_COAST,
    "河南": Climate(TEMPERATE, "low", (THUNDERSTORM, RAINSTORM, LOW_TEMP)),
    "安徽": Climate("温带与亚热带季风过渡气候", "low", (THUNDERSTORM, RAINSTORM, LOW_TEMP)),
    "湖北": SOUTH_INLAND,
    "湖南": SOUTH_INLAND,
    "江西": SOUTH_INLAND,
    "广东": SOUTH_COAST,
    "广西": SOUTH_COAST,
    "海南": SOUTH_COAST,
    "四川": SOUTHWEST,
    "云南": SOUTHWEST,
    "重庆": Climate(SUBTROPICAL, "standard", (ICING, THUNDERSTORM, RAINSTORM)),
    "贵州": Climate(SUBTROPICAL, "standard", (ICING, THUNDERSTORM, RAINSTORM)),
}

MONGOLIA_EAST = (
    "呼伦贝尔 兴安 通辽 赤峰 海拉尔 满洲里 额尔古纳 额右旗 牙克石 突泉 扎兰屯 鄂伦春 "
    "新巴尔虎 科右 乌兰浩特 阿尔山 扎鲁特 巴林 林西 开鲁 敖汉"
)
XINJIANG_NORTH_EAST = (
    "乌鲁木齐 昌吉 伊犁 伊宁 塔城 阿勒泰 博尔塔拉 克拉玛依 哈密 吐鲁番 阿拉山口 昭苏 达坂城"
)
XINJIANG_SOUTH = (
    "喀什 和田 阿克苏 巴音郭楞 克孜勒苏 库尔勒 库车 乌恰 阿合奇 皮山 民丰 安德河 于田 巴音布鲁克"
)
INLAND_COASTAL_PROVINCES = {
    "江苏": "徐州 宿迁 淮安 淮阴 盱眙",
    "浙江": "丽水 衢州 金华 湖州 龙泉",
    "福建": "南平 三明 龙岩 邵武 崇安 浦城 建阳 建瓯 泰宁 永安 长汀 上杭",
    "广东": "韶关 清远 河源 梅州 云浮 南雄 连县 连州 佛冈 连平 梅县 五华 罗定",
    "广西": "桂林 柳州 贺州 河池 百色 来宾 崇左 南宁 贵港 梧州 玉林 蒙山 贺山 靖西 桂平 龙舟",
}
COASTAL_LOCALITIES = {
    "辽宁": "大连 丹东 营口 锦州 盘锦 葫芦岛 瓦房店 新金 庄河 绥中 兴城 盖州 盖县",
    "山东": "青岛 烟台 威海 日照 东营 滨州 荣成 龙口 莱阳 海阳 羊角沟",
}
SOUTHERN_PROVINCES = {
    "上海",
    "江苏",
    "浙江",
    "福建",
    "安徽",
    "湖北",
    "湖南",
    "江西",
    "广东",
    "广西",
    "海南",
    "四川",
    "云南",
    "重庆",
    "贵州",
}
FALLBACK = Climate("", "standard", (LOW_TEMP, THUNDERSTORM, ICING, RAINSTORM))

FALLBACK_INTRO = (
    "结合我国陆上风电场常见气象环境特征，影响风电场建设与风电机组运行的主要气象灾害通常包括"
    "低温、雷暴、凝冻覆冰及暴雨等强对流天气，具体主导灾害类型需结合场址所在区域气候特征进一步核实。"
)
CLOSING = (
    "鉴于本阶段尚未收集到参证气象站长序列实测气象资料，场址极端最低及最高气温、年均雷暴日数、"
    "最大日降水量、覆冰厚度及台风特征等具体统计指标，建议下阶段结合参证气象站与场区测风塔实测资料"
    "进一步分析核实，并在风机招标阶段由风电机组厂家对机组环境适应性及防护等级进行最终复核。"
)
TEMPERATURE_LIMITS = (
    "依据《风力发电机组 设计要求》（GB/T 18451.1—2022），标准等级风电机组"
    "正常运行环境温度范围为-10℃～+40℃，极端生存温度范围至少为-20℃～+50℃。"
)
HOT_WEATHER = (
    "夏季高温可能接近或超过+40℃正常运行温度上限，建议复核发电机、变流器等设备的高温降容"
    "特性及冷却散热裕度。"
)
TEMPERATURE_ADVICE = {
    "standard": (
        "本阶段可优先比选常温型风电机组，并结合下阶段实测气象资料复核场址低温适应性，"
        "重点关注高海拔机位的低温运行及停机后启动条件。"
    ),
    "low": (
        "低温会增大润滑油黏度，影响轴承和齿轮箱润滑，并对结构件冲击韧性提出更高要求。"
        "建议按《低温型风力发电机组》（GB/T 29543—2013）优先比选低温型机组，"
        "并由厂家结合实测资料复核。"
    ),
    "severe_low": (
        "严寒易触发机组停机保护，影响润滑和液压系统运行，并增加关键结构件脆断风险。"
        "建议按《低温型风力发电机组》（GB/T 29543—2013）及上述设计要求的寒冷气候条款，"
        "选用适应严寒环境的低温型机组，由厂家复核冲击韧性、润滑油和电气柜加热保温配置。"
    ),
}
HAZARD_TITLES = {
    LOW_TEMP: "低温危害",
    THUNDERSTORM: "雷暴危害",
    ICING: "凝冻、大雪与冰雹",
    SANDSTORM: "沙尘暴危害",
    TYPHOON_SALT: "台风与盐雾腐蚀",
    RAINSTORM: "暴雨与次生灾害",
    HIGH_ALTITUDE: "高海拔低气压与强紫外线",
}
INTRO_HAZARD_NAMES = {
    LOW_TEMP: "低温",
    THUNDERSTORM: "雷暴",
    ICING: "凝冻冰雪",
    SANDSTORM: "沙尘暴",
    TYPHOON_SALT: "台风与盐雾",
    RAINSTORM: "暴雨",
    HIGH_ALTITUDE: "高海拔低气压与强紫外线",
}
HAZARD_TEXT = {
    THUNDERSTORM: (
        "风电机组及集电线路多布设于空旷地带，机组等高耸构筑物易遭受雷击。直击雷可损坏叶片、"
        "发电机绝缘及控制元件，感应过电压可导致线路跳闸、通信中断或保护装置异常。建议在设计阶段"
        "落实叶片接闪、塔架及升压站接地与防雷电侵入波措施，施工与运维期间避开雷暴时段，并定期"
        "检验和维护防雷设施。"
    ),
    ICING: (
        "大雪和覆冰会增加叶片与塔架附加荷载。叶片覆冰改变气动外形，可能造成效率下降、叶轮失衡"
        "或停机，冰雹撞击也会损伤叶片前缘。建议结合机位高程、地形与冰区划分评估覆冰风险，在"
        "选型及设计中考虑覆冰折减与防除冰措施，运行期加强前缘防护检查，统筹低能见度下的巡检安全。"
    ),
    SANDSTORM: (
        "沙尘暴伴随的强风可能触发机组保护停机。沙粒长期冲刷叶片前缘会使涂层磨损、气动性能下降，"
        "粉尘进入机舱还会降低电气设备和散热系统可靠性。建议在选型和设计中配置耐风沙磨损的"
        "叶片前缘防护，加强机舱过滤及密封，并在招标阶段由机组厂家结合场址风沙条件复核防护配置。"
    ),
    TYPHOON_SALT: (
        "沿海影响区的台风及热带气旋可能带来极端阵风和快速风向变化，增加机组极限载荷。沿海高湿、"
        "高盐雾还会加速塔架、外壳、紧固件及电气设备腐蚀。建议结合区域台风路径与50年一遇极大"
        "风速成果复核机组抗台风能力，并依据场址腐蚀环境等级确定整机、塔架及升压站设备的防护方案。"
    ),
    RAINSTORM: (
        "汛期强降雨可能引发滑坡、泥石流、水土流失等次生灾害，威胁机组基础、检修道路及集电线路"
        "杆塔安全。低洼区域还可能发生升压站设备区积水和电缆沟渍涝。建议依据场址地形、地质及"
        "汇水条件，合理布置边坡防护、截排水沟与防洪排涝设施，确保设备区、道路及电缆沟排水通畅。"
    ),
    HIGH_ALTITUDE: (
        "较高海拔地区空气稀薄、气压偏低且紫外辐射较强，可能降低发电机、变流器及变压器散热和外绝缘"
        "性能，并加速叶片涂层、电缆护套与密封材料老化。建议结合各机位高程复核设备降容、散热裕度"
        "及外绝缘修正，落实耐紫外老化防护，并由设备厂家确认高海拔适应性。"
    ),
}


def has_locality(place, names):
    return place.startswith(tuple(names.split()))


def regional_climate(province, place, elevation):
    climate = PROVINCE_CLIMATES.get(province, FALLBACK)
    climate_type, tier, hazards = climate.climate_type, climate.temp_tier, climate.hazards
    high_temp = province == "重庆"
    mountain = elevation is not None and elevation >= 1000
    if province == "内蒙古":
        if has_locality(place, MONGOLIA_EAST):
            tier, hazards = "severe_low", NORTHEAST.hazards
        elif elevation is not None and elevation >= 1500:
            tier = "severe_low"
    elif (province == "河北" and has_locality(place, "张家口 承德 蔚县 怀来 丰宁 围场")) or (
        province == "山西" and has_locality(place, "大同 朔州")
    ):
        hazards += (ICING, SANDSTORM)
    elif province == "陕西" and has_locality(place, "榆林 延安 吴旗 横山 绥德 洛川"):
        hazards = (LOW_TEMP, THUNDERSTORM, SANDSTORM)
    elif province == "新疆":
        if has_locality(place, XINJIANG_NORTH_EAST):
            high_temp = has_locality(place, "吐鲁番")
            tier = "low" if high_temp and (elevation is None or elevation < 1500) else "severe_low"
        elif has_locality(place, XINJIANG_SOUTH):
            hazards = (LOW_TEMP, SANDSTORM, THUNDERSTORM)
            high_temp = elevation is None or elevation < 1800
    elif (
        province == "四川"
        and has_locality(
            place, "阿坝 甘孜 凉山 石渠 若尔盖 康定 九龙 越西 昭觉 雷波 盐源 西昌 会理"
        )
    ) or (province == "云南" and has_locality(place, "迪庆 怒江 丽江 德钦 贡山 中甸 维西 泸水")):
        climate_type, hazards = WESTERN_MOUNTAINS.climate_type, WESTERN_MOUNTAINS.hazards
        tier = "severe_low" if elevation is not None and elevation >= 2500 else "low"
    elif province == "安徽":
        if has_locality(place, "阜阳 亳州 淮北 宿州 宿县 蚌埠 淮南 砀山"):
            climate_type = TEMPERATE
        elif has_locality(place, "合肥 巢湖 六安 霍山 安庆 铜陵 池州 黄山 宣城 宁国 芜湖 马鞍山"):
            climate_type, tier, hazards = SUBTROPICAL, "standard", SOUTH_INLAND.hazards
    elif has_locality(place, INLAND_COASTAL_PROVINCES.get(province, "")):
        if province == "江苏" or (province in {"广西", "广东"} and not mountain):
            hazards = (THUNDERSTORM, RAINSTORM, LOW_TEMP)
        else:
            hazards = SOUTH_INLAND.hazards
    elif has_locality(place, COASTAL_LOCALITIES.get(province, "")):
        hazards += (TYPHOON_SALT,)
    return Climate(climate_type, tier, hazards), high_temp


def resolve_region(project, station):
    province = compact_place(station.get("province") or "")
    province = next((key for key in PROVINCE_DEFAULTS if province in (key, province_name(key))), "")
    if province in PROVINCE_CLIMATES:
        station_name = station.get("name") or ""
        elevation = station.get("elevation")
        if elevation is None:
            elevation = station_elevation(province, station_name)
        requested = without_province(compact_place(station.get("requested_place") or ""), province)
        if requested:
            location = project_location(requested, province=province) or {}
            if place := location.get("name"):
                return province, place, elevation
        name = "" if station.get("level") == "province" else compact_place(station_name)
        return province, without_province(name, province), elevation
    requested_raw = (station.get("requested_place") or "").strip()
    if requested_raw and requested_raw != "手动填写":
        matched_station, _ = pressure_lookup(requested_raw)
        if matched_station and matched_station.get("province") in PROVINCE_CLIMATES:
            return resolve_region(
                project,
                {**matched_station, "requested_place": requested_raw},
            )
        location = project_location(requested_raw) or {}
        if location.get("province") in PROVINCE_CLIMATES:
            return location["province"], location["name"], location.get("elevation")
    location = project_location(project) or {}
    if location.get("province") in PROVINCE_CLIMATES:
        return location["province"], location["name"], location.get("elevation")
    return "", "", None


def generate_disaster_paragraphs(
    project,
    *,
    pressure_station=None,
    elevation_m=None,
    min_temperature_c=None,
    max_temperature_c=None,
):
    province, place, station_elevation = resolve_region(project, pressure_station or {})
    elevation = elevation_m if elevation_m is not None else station_elevation
    climate, high_temp = regional_climate(province, place, elevation)
    tier, hazards = climate.temp_tier, dict.fromkeys(climate.hazards)

    if elevation is not None and elevation >= 1800:
        hazards[HIGH_ALTITUDE] = None
        tier = "low" if tier == "standard" else tier
    if elevation is not None and elevation >= 1000 and province in SOUTHERN_PROVINCES:
        hazards[ICING] = None
    if min_temperature_c is not None and min_temperature_c <= -20:
        temperature_tier = "severe_low" if min_temperature_c <= -30 else "low"
        tier = max(tier, temperature_tier, key=TIERS.index)
    high_temp = high_temp or (max_temperature_c is not None and max_temperature_c >= 40)
    if high_temp or tier != "standard":
        hazards[LOW_TEMP] = None
    if len(hazards) > 5:
        # Give the temperature and high-altitude overlays room in the coastal profile.
        hazards.pop(RAINSTORM, None)

    display_region = province_name(province) + place if province else ""
    titles = {**HAZARD_TITLES, LOW_TEMP: "高低温危害" if high_temp else HAZARD_TITLES[LOW_TEMP]}
    intro_labels = [
        "高低温" if hazard == LOW_TEMP and high_temp else INTRO_HAZARD_NAMES[hazard]
        for hazard in hazards
    ]
    names = (
        f"{'、'.join(intro_labels[:-1])}及{intro_labels[-1]}"
        if len(intro_labels) > 1
        else intro_labels[0]
    )
    intro = (
        f"本项目位于{display_region}，场址区域气候属于{climate.climate_type}。"
        f"结合区域气候特征及场址海拔条件，影响本风电场建设与风电机组运行的主要气象灾害为{names}。"
        if display_region
        else FALLBACK_INTRO
    )
    advice = TEMPERATURE_ADVICE[tier]
    if not display_region and tier == "standard":
        advice = (
            "本阶段应结合场址实测气象资料确定适用的机组温度范围，复核低温润滑、启动及防护配置。"
        )
    temperature_text = TEMPERATURE_LIMITS + advice + (HOT_WEATHER if high_temp else "")
    wording = {**HAZARD_TEXT, LOW_TEMP: temperature_text}
    paragraphs = tuple(
        f"（{number}）{titles[hazard]}：{wording[hazard]}"
        for number, hazard in enumerate(hazards, start=1)
    )
    return DisasterSection(
        display_region,
        climate.climate_type,
        tier,
        tuple(hazards),
        high_temp,
        (intro, *paragraphs, CLOSING),
    )
