from base64 import b64decode
from io import BytesIO
from json import dumps, loads
from zipfile import ZipFile

import pytest
from docx import Document
from docx.oxml.ns import qn
from fastapi.testclient import TestClient
from lxml import etree
from wind_platform.main import create_app
from wind_platform.services.energy_results import (
    ENERGY_PARSE_VERSION,
    EnergyConfig,
    energy_result,
    parse_energy,
)

HEADER = "序号,尾流后理论年发电量(MWh),单机容量(MW),机型,叶轮直径(m),经度,纬度,尾流折减(%)"
CSV = (
    f"{HEADER}\n"
    "1,10000,5,A,220,109.5,24.1,5\n"
    "2,12000,6.25,B,221,109.51,24.1,10\n"
    "3,9000,5,C,220,109.52,24.1,12\n"
    "4,8000,5,A,220,109.53,24.1,15\n"
).encode()
KML = b"""<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Folder><name>&#27491;&#36873;</name>
  <Placemark><name>WTG1.0</name><Point><coordinates>0,0,0</coordinates></Point></Placemark>
</Folder>
<Folder><name>&#22791;&#36873;</name>
  <Placemark><name>position only</name>
    <Point><coordinates>109.5201,24.1</coordinates></Point></Placemark>
  <Placemark><name>missing</name><Point><coordinates>109.6000,24.1</coordinates></Point></Placemark>
</Folder>
</Document></kml>"""
RAW = (
    b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
    b"2023-01-01 00:00\t5\t90\n2023-01-01 01:00\t6\t90\n2023-12-31 23:00\t8\t90\n"
)
BASE = "/api/v1/reports"


def test_energy_model_names_and_capacity_weighting():
    parsed = parse_energy(CSV)
    assert [m["name"] for m in parsed["models"]] == [
        "WTG1-220-5.0",
        "WTG2-221-6.25",
        "WTG3-220-5.0",
    ]
    result = energy_result(parsed, 70, EnergyConfig(primary_ids=["1", "2"], excluded_ids=["4"]))
    assert [r["id"] for r in result["primary"]] == ["2", "1"]
    assert [r["id"] for r in result["backup"]] == ["3"]
    assert result["backup"][0]["net"] == pytest.approx(6300)
    assert result["capacity"] == 11.25
    assert result["hours"] == pytest.approx(15400 / 11.25)
    assert result["wake"] == 7.5


def test_kmz_first_and_location_fallback(tmp_path):
    client = TestClient(create_app(tmp_path))
    packed = BytesIO()
    with ZipFile(packed, "w") as archive:
        archive.writestr("doc.kml", KML)
    kmz = client.post(
        f"{BASE}/mesoscale/energy/kmz", files={"file": ("points.kmz", packed.getvalue())}
    )
    assert kmz.status_code == 200, kmz.text
    energy = client.post(f"{BASE}/mesoscale/energy/parse", files={"file": ("energy.csv", CSV)})
    assert energy.status_code == 200, energy.text
    assert len(energy.json()["turbines"]) == 4
    data = {"energy_id": energy.json()["id"], "kmz_id": kmz.json()["id"]}
    match = client.post(f"{BASE}/mesoscale/energy/kmz", data=data)
    assert match.status_code == 200, match.text
    result = match.json()
    assert result["statuses"] == {"1": "primary", "3": "backup"}
    assert result["unmatched_ids"] == ["2", "4"]
    assert [p["name"] for p in result["missing_points"]] == ["missing"]
    reopened = client.get(f"{BASE}/mesoscale/energy/{energy.json()['id']}")
    assert reopened.json()["turbines"] == energy.json()["turbines"]


@pytest.mark.parametrize(
    ("limited", "percent", "expected_total"),
    [(False, 7, "15400.00"), (True, 7, "14322.00"), (True, 0, "15400.00")],
)
def test_word_energy_report_uses_selected_points_and_repeating_headers(
    tmp_path, limited, percent, expected_total
):
    client = TestClient(create_app(tmp_path))
    response = client.post(
        f"{BASE}/templates/mesoscale/1.3.7/export?review=1",
        files={"data": ("wind.txt", RAW), "energy": ("energy.csv", CSV)},
        data={
            "density": "1.2",
            "factor": "70",
            "energy_config": dumps(
                {
                    "consider_curtailment": limited,
                    "curtailment_percent": percent,
                    "primary_ids": ["1", "2"],
                    "excluded_ids": ["4"],
                }
            ),
        },
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    table = next(t for t in doc.tables if t.rows[0].cells[0].text == "风机编号")
    assert len(table.columns) == (13 if limited else 12)
    assert [r.cells[0].text for r in table.rows] == ["风机编号", "2", "1", "平均值", "求和", "3"]
    assert table.rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None
    assert all(r._tr.trPr.find(qn("w:cantSplit")) is not None for r in table.rows[1:])
    assert table.rows[0].cells[-2].text == "尾流 (%)"
    assert all(
        str(run.font.color.rgb) == "000000" and run.font.highlight_color is None
        for cell in table.rows[0].cells
        for p in cell.paragraphs
        for run in p.runs
        if run.text
    )
    assert all(
        str(run.font.color.rgb) == "008000" and run.font.highlight_color is None
        for row in table.rows[1:]
        for cell in row.cells
        for p in cell.paragraphs
        for run in p.runs
        if run.text
    )
    assert [cell.text for cell in table.rows[1].cells[1:3]] == ["37348495.777", "2667169.067"]
    assert all(cell._tc.tcPr.find(qn("w:noWrap")) is not None for cell in table.rows[1].cells[1:3])
    assert table.rows[4].cells[8].text == "15400.00"
    if limited:
        assert f"考虑{percent}%限电" in table.rows[0].cells[9].text
        assert table.rows[4].cells[9].text == expected_total
        if percent == 0:
            assert all(row.cells[8].text == row.cells[9].text for row in table.rows[1:])
            assert table.rows[3].cells[10].text == "1368.89"
    paragraphs = "\n".join(p.text for p in doc.paragraphs)
    assert "本期规划建设11.25MW" in paragraphs
    assert "叶轮直径220m、单机容量为5.0MW" in paragraphs
    assert "叶轮直径221m、单机容量为6.25MW" in paragraphs
    assert f"年上网电量为{float(expected_total) / 10:.2f}万kWh" in paragraphs
    if limited:
        assert f"考虑{percent}%限电后" in paragraphs
    summary = next(p for p in doc.paragraphs if "本阶段理论年发电量综合修正系数" in p.text)
    theory = "尾流后理论年发电量合计为 22000.00 MWh，单机平均为 11000.00 MWh。"
    assert summary.text.startswith(theory + "本阶段")
    assert paragraphs.count(theory) == 1
    assert "【理论发电量汇总】" not in summary.text
    index = next(i for i, r in enumerate(summary.runs) if r.text.startswith("本阶段"))
    theory_runs = summary.runs[:index]
    assert "".join(r.text for r in theory_runs) == theory
    assert all(str(r.font.color.rgb) == "008000" for r in theory_runs if r.text)
    wording = summary.runs[index]
    assert str(wording.font.color.rgb) == "000000"
    assert wording._r.xpath("./w:rPr/w:rFonts/@w:cs") == ["Times New Roman"]
    for paragraph, number in (
        (summary, "70.00"),
        (next(p for p in doc.paragraphs if "本期规划建设" in p.text), "11.25"),
    ):
        run = next(r for r in paragraph.runs if r.text == number)
        assert str(run.font.color.rgb) == "008000"
        assert run.font.highlight_color is None
        assert run.font.name == "Times New Roman"
        assert run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert "机组发电量样例表需替换为实际数据" not in review["yellow"]


def xlsx(sheet, rows):
    """Small vendor-layout workbook, with no dependency on desktop workbooks."""
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    data = etree.Element("worksheet", nsmap={None: ns})
    data.tag = f"{{{ns}}}worksheet"
    body = etree.SubElement(data, f"{{{ns}}}sheetData")
    for i, row in enumerate(rows, 1):
        line = etree.SubElement(body, f"{{{ns}}}row")
        for col, value in row.items():
            cell = etree.SubElement(line, f"{{{ns}}}c", r=f"{col}{i}", t="inlineStr")
            item = etree.SubElement(cell, f"{{{ns}}}is")
            etree.SubElement(item, f"{{{ns}}}t").text = value
    package = BytesIO()
    with ZipFile(package, "w") as archive:
        archive.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{ns}" xmlns:r="http://schemas.openxmlformats.org/'
            'officeDocument/2006/relationships"><sheets>'
            f'<sheet name="{sheet}" r:id="id1"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships><Relationship Id="id1" '
            'Target="worksheets/sheet1.xml"/></Relationships>',
        )
        archive.writestr("xl/worksheets/sheet1.xml", etree.tostring(data))
    return package.getvalue()


def test_wide_greenwich_and_unknown_wt_capacity():
    wide = xlsx(
        "Result Grid",
        [
            {"A": "发电量计算方式"},
            {
                "A": "风机名称",
                "F": "机型系列",
                "Z": "功率(kw)",
                "AD": "尾流后发电量 (MWh/y)",
                "CE": "叶轮直径(m)",
            },
            {"A": "8.0", "F": "SE", "Z": "6250.0", "AD": "18000", "CE": "220"},
        ],
    )
    assert parse_energy(wide)["models"][0]["name"] == "WTG1-220-6.25"
    wt = xlsx(
        "平均",
        [
            {"A": "风机类型", "E": "标签", "S": "考虑尾流效应的发电量(兆瓦时/年)"},
            {"A": "X", "E": "T1", "S": "100"},
            {"E": "测风塔", "S": "-"},
        ],
    )
    parsed = parse_energy(wt)
    assert len(parsed["turbines"]) == 1
    assert parsed["models"][0]["name"] == "WTG1"
    assert parsed["turbines"][0]["capacity"] is None


@pytest.mark.parametrize("xy_source", ["degrees", "declared", "missing"])
def test_greenwich_coordinates_use_one_zone_across_109_5_degree_boundary(xy_source):
    headers = {
        "A": "风机名称",
        "O": "坐标x",
        "P": "坐标y",
        "Z": "功率(kw)",
        "AD": "尾流后发电量 (MWh/y)",
        "BO": "经度 (°)",
        "BP": "纬度 (°)",
    }
    preamble = [{"A": "占位"}]
    if xy_source == "declared":
        preamble = [{"A": "投影", "B": "Geographical(Latitude/Longitude)"}]

    def turbine(name, lon, lat):
        coords = {"O": lon, "P": lat}
        if xy_source == "declared":
            coords = {"O": "181", "P": "91"}
        if xy_source == "missing":
            coords = {}
        return {"A": name, "Z": "5000", "AD": "10000", "BO": lon, "BP": lat, **coords}

    parsed = parse_energy(
        xlsx(
            "Result Grid",
            [
                *preamble,
                headers,
                turbine("12", "109.498061", "24.131852"),
                turbine("18", "109.525527", "24.146675"),
            ],
        )
    )
    assert (parsed["coordinate_system"], parsed["coordinate_zone"]) == ("CGCS2000_3deg", 37)
    assert parsed["parse_version"] == ENERGY_PARSE_VERSION
    west, east = parsed["turbines"]
    assert (west["lon"], west["lat"]) == (109.498061, 24.131852)
    assert (east["lon"], east["lat"]) == (109.525527, 24.146675)
    # Reference values from the longitude series and numerical meridian integration.
    assert (west["x"], west["y"]) == ("37347319.429", "2670710.752")
    assert (east["x"], east["y"]) == ("37350129.206", "2672323.254")


def test_existing_wt_projected_coordinates_are_retained():
    raw = xlsx(
        "平均",
        [
            {
                "A": "风机类型",
                "D": "X (m)",
                "E": "标签",
                "F": "Y (m)",
                "G": "经度",
                "H": "纬度",
                "S": "考虑尾流效应的发电量(兆瓦时/年)",
            },
            {
                "A": "WTG-220-5.0",
                "D": "41394819.039",
                "E": "T1",
                "F": "3470053.501",
                "G": "122.5",
                "H": "31.35",
                "S": "10000",
            },
        ],
    )
    parsed = parse_energy(raw)
    row = parsed["turbines"][0]
    assert (parsed["coordinate_system"], parsed["coordinate_zone"]) == ("source_projected", None)
    assert (row["x"], row["y"], row["lon"], row["lat"]) == (
        "41394819.039",
        "3470053.501",
        122.5,
        31.35,
    )


@pytest.mark.parametrize("metadata_present", [False, True])
def test_saved_energy_reparses_legacy_coordinates(tmp_path, metadata_present):
    app = create_app(tmp_path)
    store = app.state.wind_store
    sha = store.original(CSV)
    old = {
        "kind": "energy",
        "name": "old.csv",
        "sha256": sha,
        "turbines": [{"id": "1", "x": "109.5", "y": "24.1", "lon": 109.5, "lat": 24.1}],
    }
    if metadata_present:
        old.update(
            parse_version=ENERGY_PARSE_VERSION,
            coordinate_system="CGCS2000_3deg",
            coordinate_zone=37,
        )
    record = store.put("assessment-files", old)
    response = TestClient(app).get(f"{BASE}/mesoscale/energy/{record['id']}")
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["id"] == record["id"] and result["sha256"] == sha
    assert (result["coordinate_system"], result["coordinate_zone"]) == ("CGCS2000_3deg", 37)
    assert len(result["turbines"]) == 4
    row = result["turbines"][0]
    assert (row["x"], row["y"], row["lon"], row["lat"]) == (
        "37347478.815",
        "2667179.905",
        109.5,
        24.1,
    )
    assert store.read_original(sha) == CSV
    assert store.get("assessment-files", record["id"]) == record
