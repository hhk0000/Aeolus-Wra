from base64 import b64decode
from io import BytesIO
from json import dumps, loads
from re import search

import pytest
from docx import Document
from fastapi.testclient import TestClient
from wind_platform.main import create_app
from wind_platform.services import pressure_location
from wind_platform.services.mesoscale_disasters import (
    CLOSING,
    FALLBACK_INTRO,
    PROVINCE_CLIMATES,
    generate_disaster_paragraphs,
)
from wind_platform.services.report_catalog import release

BASE = "/api/v1/reports/templates/mesoscale/1.3.8/export"
REVIEW_WARNING = "1.7 节未识别到项目所在省市，已按通用灾害表述生成，请核实"
REDLINE = r"人工|手填|手动|自动推荐|系统推荐|自动识别|自动生成|分析配置|自行修订|虫灾"
TEMPERATURE_HEADER = b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tTemperature_100m [C]\n"


@pytest.mark.parametrize(
    ("project", "altitude", "region", "tier", "hazards"),
    [
        (
            "内蒙古鄂尔多斯风电项目",
            1250,
            "内蒙古自治区鄂尔多斯市",
            "low",
            ("low_temp", "icing", "thunderstorm", "sandstorm"),
        ),
        (
            "内蒙古呼伦贝尔风电项目",
            None,
            "内蒙古自治区呼伦贝尔市",
            "severe_low",
            ("low_temp", "icing", "thunderstorm"),
        ),
        (
            "黑龙江哈尔滨风电项目",
            None,
            "黑龙江省哈尔滨市",
            "severe_low",
            ("low_temp", "icing", "thunderstorm"),
        ),
        (
            "河北沧州风电项目",
            None,
            "河北省沧州市",
            "low",
            ("low_temp", "thunderstorm", "rainstorm"),
        ),
        (
            "河北省张家口市风电项目",
            1300,
            "河北省张家口市",
            "low",
            ("low_temp", "thunderstorm", "rainstorm", "icing", "sandstorm"),
        ),
        (
            "广东阳江沿海风电项目",
            None,
            "广东省阳江市",
            "standard",
            ("typhoon_salt", "thunderstorm", "rainstorm"),
        ),
        (
            "广西柳州风电项目",
            500,
            "广西壮族自治区柳州市",
            "standard",
            ("thunderstorm", "rainstorm", "low_temp"),
        ),
        (
            "广西壮族自治区桂林市风电项目",
            1000,
            "广西壮族自治区桂林市",
            "standard",
            ("thunderstorm", "rainstorm", "icing", "low_temp"),
        ),
        (
            "广西防城港风电项目",
            None,
            "广西壮族自治区防城港市",
            "standard",
            ("typhoon_salt", "thunderstorm", "rainstorm"),
        ),
        (
            "四川省甘孜藏族自治州风电项目",
            3200,
            "四川省甘孜藏族自治州",
            "severe_low",
            ("high_altitude", "low_temp", "icing", "thunderstorm"),
        ),
        (
            "新疆维吾尔自治区伊犁哈萨克自治州风电项目",
            1200,
            "新疆维吾尔自治区伊犁哈萨克自治州",
            "severe_low",
            ("low_temp", "sandstorm", "icing", "thunderstorm"),
        ),
        (
            "新疆和田地区风电项目",
            1100,
            "新疆维吾尔自治区和田地区",
            "low",
            ("low_temp", "sandstorm", "thunderstorm"),
        ),
    ],
)
def test_disaster_region_uses_local_climate(project, altitude, region, tier, hazards):
    result = generate_disaster_paragraphs(project, elevation_m=altitude)
    assert result.matched
    assert result.display_region == region
    assert result.temp_tier == tier
    assert result.hazards == hazards
    assert result.climate_type in result.paragraphs[0]
    assert result.paragraphs[-1] == CLOSING


def test_disaster_province_defaults_and_hazard_limit():
    provinces = pressure_location.PROVINCE_DEFAULTS.keys() - {"台湾", "香港", "澳门"}
    assert PROVINCE_CLIMATES.keys() == provinces
    for province in provinces:
        for elevation in (None, 1000, 1500, 1800, 2500):
            result = generate_disaster_paragraphs(
                pressure_location.province_name(province),
                elevation_m=elevation,
                min_temperature_c=-30,
                max_temperature_c=40,
            )
            assert result.matched
            assert 3 <= len(result.hazards) == len(set(result.hazards)) <= 5
            assert "low_temp" in result.hazards
            assert result.high_temp_attention


def test_disaster_region_avoids_bare_names_and_province_conflicts(monkeypatch):
    for project in (
        "朝阳风电项目",
        "东山试验风场",
        "长安风电项目",
        "朝阳区风电项目",
        "无地名的风电项目",
        "广东省柳州市风电项目",
    ):
        assert not generate_disaster_paragraphs(project).matched

    index = dict(pressure_location.pressure_index())
    index["东山"] = [*index["东山"], {"name": "东山", "province": "江苏", "elevation": 20.0}]
    monkeypatch.setattr(pressure_location, "pressure_index", lambda: index)
    assert not generate_disaster_paragraphs("东山县风电项目").matched
    explicit = generate_disaster_paragraphs("福建省东山县风电项目")
    assert explicit.display_region == "福建省东山县"
    assert "typhoon_salt" in explicit.hazards


def test_disaster_station_region_and_point_elevation_take_precedence():
    station = pressure_location.match_pressure("内蒙古 鄂尔多斯")
    station = {**station, "requested_place": "内蒙古自治区， 内蒙古　鄂尔多斯市。"}
    result = generate_disaster_paragraphs("广东省阳江市风场", pressure_station=station)
    assert result.display_region == "内蒙古自治区鄂尔多斯市"
    assert result.temp_tier == "low"
    assert (
        generate_disaster_paragraphs(
            "广东省阳江市风场",
            pressure_station=station,
            elevation_m=1500,
        ).temp_tier
        == "severe_low"
    )

    station = pressure_location.match_pressure("四川甘孜")
    assert pressure_location.station_elevation("四川", station["name"]) == 3393.5
    inherited = generate_disaster_paragraphs("示例项目", pressure_station=station)
    assert inherited.temp_tier == "severe_low"
    assert "high_altitude" in inherited.hazards
    site = generate_disaster_paragraphs("示例项目", pressure_station=station, elevation_m=2200)
    assert site.temp_tier == "low"

    for place in ("柳州", "广西柳州"):
        manual = {"manual": True, "name": "手动填写", "requested_place": place, "pressure": 0.35}
        resolved = generate_disaster_paragraphs("鱼峰测试", pressure_station=manual)
        assert resolved.matched
        assert resolved.display_region == "广西壮族自治区柳州市"
        assert resolved.hazards == ("thunderstorm", "rainstorm", "low_temp")


@pytest.mark.parametrize(
    ("minimum", "elevation", "tier", "icing", "plateau"),
    [
        (-19.9, 999, "standard", False, False),
        (-20, 999, "low", False, False),
        (-30, 999, "severe_low", False, False),
        (None, 1000, "standard", True, False),
        (None, 1799, "standard", True, False),
        (None, 1800, "low", True, True),
    ],
)
def test_disaster_temperature_and_elevation_thresholds(minimum, elevation, tier, icing, plateau):
    result = generate_disaster_paragraphs(
        "广东省阳江市一期", elevation_m=elevation, min_temperature_c=minimum
    )
    assert result.temp_tier == tier
    assert ("icing" in result.hazards) is icing
    assert ("high_altitude" in result.hazards) is plateau
    text = "".join(result.paragraphs)
    assert ("GB/T 29543—2013" in text) is (tier != "standard")
    if tier != "standard":
        for wording in ("GB/T 18451.1—2022", "-10℃～+40℃", "-20℃～+50℃"):
            assert wording in text


def test_disaster_high_temperature_threshold_and_regional_profiles():
    for project in ("新疆吐鲁番市风场", "新疆阿克苏市风场", "重庆市风场"):
        result = generate_disaster_paragraphs(project)
        assert result.high_temp_attention
        assert any("高低温危害" in p and "高温降容" in p for p in result.paragraphs)
    mild = generate_disaster_paragraphs("广东省阳江市风场", max_temperature_c=39.9)
    assert not mild.high_temp_attention
    hot = generate_disaster_paragraphs("广东省阳江市风场", max_temperature_c=40)
    assert hot.high_temp_attention
    assert any("高低温危害" in p and "高温降容" in p for p in hot.paragraphs)


def disaster_body(doc):
    paragraphs = doc.paragraphs
    start = next(i for i, p in enumerate(paragraphs) if p.text == "灾害性天气")
    stop = next(
        i for i in range(start + 1, len(paragraphs)) if paragraphs[i].text == "风机布置和发电量计算"
    )
    assert paragraphs[start].style.name == "Heading 2"
    assert not paragraphs[start]._p.xpath(".//w:highlight")
    return paragraphs[start + 1 : stop]


def assert_no_redline(doc):
    for paragraph in doc.element.body.xpath(".//w:p"):
        text = "".join(paragraph.xpath(".//w:t/text()"))
        assert search(REDLINE, text) is None, text


def test_disaster_template_keeps_one_clean_anchor():
    data, _ = release("mesoscale", "1.3.8")
    doc = Document(BytesIO(data))
    (anchor,) = disaster_body(doc)
    assert anchor.text == FALLBACK_INTRO and anchor.style.name == "内容"
    assert_no_redline(doc)


@pytest.mark.parametrize("resolved", [False, True], ids=["fallback", "station-and-temperature"])
def test_disaster_word_and_export_review(tmp_path, resolved):
    form = {"density": "1.2", "project": "示例风场"}
    if resolved:
        form["wind_shear_exponent"] = "0.15"
        form["extreme"] = dumps({"place": "广西壮族自治区　柳州市"})
        raw = (
            b"Elevation [m]: 1800 m\n" + TEMPERATURE_HEADER + b"2023-01-01 00:00\t5\t90\t-31.4\n"
            b"2023-01-01 01:00\t6\t90\t40.9\n2023-12-31 23:00\t8\t90\t6.5\n"
        )
    else:
        raw = (
            TEMPERATURE_HEADER + b"2022-12-31 23:00\t5\t90\t-33.7\n2023-01-01 00:00\t5\t90\t15\n"
            b"2023-01-01 01:00\t6\t90\t30\n2023-12-31 23:00\t8\t90\t12\n"
            b"2024-01-01 00:00\t6\t90\t44.2\n"
        )
    client = TestClient(create_app(tmp_path))
    response = client.post(f"{BASE}?review=1", files={"data": ("wind.txt", raw)}, data=form)
    assert response.status_code == 200, response.text[:350]
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert review["disaster_region_unmatched"] is (not resolved)
    assert (REVIEW_WARNING in review["yellow"]) is (not resolved)
    doc = Document(BytesIO(response.content))
    paragraphs = disaster_body(doc)
    wording = "\n".join(p.text for p in paragraphs)
    if resolved:
        assert paragraphs[0].text.startswith("本项目位于广西壮族自治区柳州市")
        assert "适应严寒环境的低温型机组" in wording
        assert "高低温危害" in wording and "高温降容" in wording
        assert "高海拔低气压与强紫外线" in wording and "凝冻、大雪与冰雹" in wording
        assert "台风与盐雾腐蚀" not in wording
        assert "-31.4" not in wording and "40.9" not in wording
    else:
        assert paragraphs[0].text == FALLBACK_INTRO
        assert "GB/T 29543—2013" not in wording and "高温降容" not in wording
    assert paragraphs[-1].text == CLOSING
    assert REVIEW_WARNING not in wording
    assert_no_redline(doc)
    for number, paragraph in enumerate(paragraphs[1:-1], 1):
        assert paragraph.text.startswith(f"（{number}）")
    for paragraph in paragraphs:
        assert paragraph.style.name == "内容"
        assert paragraph._p.xpath("./w:pPr/w:ind/@w:firstLine") == ["480"]
        for run in paragraph.runs:
            assert run.font.size.pt == 12 and not run.bold
            assert run.font.name == "Times New Roman"
            assert run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
            assert str(run.font.color.rgb) == "000000"
            assert run.font.highlight_color is None
