from base64 import b64decode
from io import BytesIO
from json import dumps, loads
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm
from fastapi.testclient import TestClient
from lxml import etree
from wind_platform.main import create_app
from wind_platform.services.energy_kmz import match_points, read_points
from wind_platform.services.energy_results import (
    ENERGY_PARSE_VERSION,
    EnergyConfig,
    energy_result,
    format_turbine_display_id,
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


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("16", "F16"),
        ("１６．０", "F16"),
        ("16#", "F16"),
        ("#16", "F16"),
        ("16号", "F16"),
        ("22-备选", "F22"),
        ("22备选", "F22"),
        ("22（备选）", "F22"),
        ("05", "F05"),
        ("1", "F1"),
        ("A12", "A12"),
        ("F12", "F12"),
        ("f12", "F12"),
        ("t22-备选", "t22"),
        ("t22备选", "t22"),
        ("t22（备选）", "t22"),
        ("T22_备用", "T22"),
        ("22候选", "F22"),
        ("t22(正选)", "t22"),
        ("WTG16", "WTG16"),
        ("1-1", "1-1"),
        ("北区1", "北区1"),
    ],
)
def test_turbine_display_id(raw, expected):
    assert format_turbine_display_id(raw) == expected


@pytest.mark.parametrize("name", ["t22-备选", "t22备选", "t22（备选）"])
def test_backup_labels_in_workbook_and_kml(name):
    raw = (
        f"{HEADER}\n16,12000,5,A,220,109.5,24.1,5\n{name},10000,5,A,220,109.51,24.1,5\n"
    ).encode()
    parsed = parse_energy(raw)
    primary, backup = parsed["turbines"]
    assert (primary["default_status"], backup["default_status"]) == ("primary", "backup")
    assert backup["id"] == name
    result = energy_result(parsed, 100, EnergyConfig())
    assert [row["id"] for row in result["primary"]] == ["16"]
    assert [row["id"] for row in result["backup"]] == [name]
    override = energy_result(parsed, 100, EnergyConfig(primary_ids=[name]))
    assert [row["id"] for row in override["primary"]] == [name]

    kml = (
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark>'
        f"<name>{name}</name><Point><coordinates>0,0</coordinates></Point>"
        "</Placemark></kml>"
    ).encode()
    points = read_points(kml)
    assert points[0]["status"] == "backup"
    assert match_points(points, [{**backup, "id": "22"}])["statuses"] == {"22": "backup"}


def test_word_export_uses_detected_groups_and_display_ids_without_explicit_config(tmp_path):
    turbine_ids = ["16", "A12", "F12", "22-备选", "t22-备选", "t22备选", "t22（备选）"]
    energy = xlsx(
        "Energy",
        [
            {"A": "序号", "B": "尾流后理论年发电量(MWh)", "C": "单机容量(MW)"},
            *[
                {"A": name, "B": str(12000 - index * 100), "C": "5"}
                for index, name in enumerate(turbine_ids)
            ],
        ],
    )
    client = TestClient(create_app(tmp_path))
    response = client.post(
        f"{BASE}/templates/mesoscale/1.3.7/export",
        files={"data": ("wind.txt", RAW), "energy": ("energy.xlsx", energy)},
        data={"density": "1.2"},
    )
    assert response.status_code == 200, response.text[:500]
    doc = Document(BytesIO(response.content))
    table = next(t for t in doc.tables if t.rows[0].cells[0].text == "风机编号")
    ids = [row.cells[0].text.replace("\u200b", "") for row in table.rows]
    assert ids == ["风机编号", "F16", "A12", "F12", "平均值", "求和", "F22", "t22", "t22", "t22"]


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
    assert table.alignment == WD_TABLE_ALIGNMENT.CENTER
    assert table._tbl.xpath("./w:tblPr/w:tblW/@w:w | ./w:tblPr/w:tblW/@w:type") == ["5000", "pct"]
    assert table._tbl.xpath("./w:tblPr/w:tblLayout/@w:type") == ["autofit"]
    assert set(table._tbl.xpath(".//w:tcW/@w:type")) == {"auto"}
    assert set(table._tbl.xpath(".//w:tcW/@w:w")) == {"0"}
    caption = next(p for p in doc.paragraphs if p.text == "表2.3-1 各风机年发电量估算表")
    assert caption.alignment == WD_ALIGN_PARAGRAPH.CENTER
    assert all(r.font.size.pt == 10.5 and r.bold for r in caption.runs if r.text)
    assert len(table.columns) == (13 if limited else 12)
    assert [r.cells[0].text for r in table.rows] == ["风机编号", "F2", "F1", "平均值", "求和", "F3"]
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
    assert not table.rows[0]._tr.xpath(".//w:noWrap")
    for row in table.rows[1:]:
        for cell in row.cells:
            assert (cell._tc.tcPr.find(qn("w:noWrap")) is not None) == bool(cell.text)
    assert table.rows[4].cells[8].text == "15400.00"
    if limited:
        assert f"考虑{percent}%限电" in table.rows[0].cells[9].text
        assert table.rows[4].cells[9].text == expected_total
        if percent == 0:
            assert all(row.cells[8].text == row.cells[9].text for row in table.rows[1:])
            assert table.rows[3].cells[10].text == "1368.89"
    paragraphs = "\n".join(p.text for p in doc.paragraphs)
    installation = next(p for p in doc.paragraphs if "本期规划建设" in p.text)
    assert installation.text.endswith(
        "本期规划建设11.25MW，采用1台叶轮直径220m、单机容量为5.0MW和"
        "1台叶轮直径221m、单机容量为6.25MW的风力发电机，共计2台。"
    )
    assert {r.text for r in installation.runs if str(r.font.color.rgb) == "008000"} == {
        "11.25",
        "1",
        "220",
        "5.0",
        "221",
        "6.25",
        "2",
    }
    assert all(
        r.font.highlight_color is None
        for r in installation.runs
        if str(r.font.color.rgb) == "008000"
    )
    assert f"年上网电量为{float(expected_total) / 10:.2f}万kWh" in paragraphs
    plans = [p for p in doc.paragraphs if p.text.startswith("本项目风力发电机组布置方案为")]
    assert [p.text for p in plans] == [
        "本项目风力发电机组布置方案为1台5.0MW和1台6.25MW风力发电机组方案，规划装机容量为11.25MW。",
        "本项目风力发电机组布置方案为1台5.0MW和1台6.25MW风力发电机组方案，风电场规划装机容量为11.25MW。"
        "本项目风电场风机布置示意图见下图。",
    ]
    theory = next(p for p in doc.paragraphs if "正选风机的尾流后理论年发电量合计" in p.text)
    assert theory.text == (
        "本风电场2台正选风机的尾流后理论年发电量合计为2200.00万kWh，"
        "平均单机尾流后理论年发电量为1100.00万kWh。"
    )
    summary = next(
        p for p in doc.paragraphs if p.text.startswith("在上述尾流后理论年发电量的基础上")
    )
    assert summary._p.getnext() is caption._p
    assert summary._p.pPr.sectPr is doc.sections[5]._sectPr
    landscape = doc.sections[6]
    assert landscape.orientation == WD_ORIENT.LANDSCAPE
    assert landscape.left_margin.twips == landscape.right_margin.twips == Cm(2.25).twips
    assert table._tbl.getnext().xpath("./w:pPr/w:sectPr") == [landscape._sectPr]
    correction = f"，并考虑{percent}%限电损失后" if limited else ""
    hours = float(expected_total) / 11.25
    hours_label = "年等效满负荷利用小时数" if limited else "年装机满发利用小时"
    assert summary.text == (
        f"在上述尾流后理论年发电量的基础上，综合修正系数取70.00%{correction}，"
        f"估算本风电场年上网电量为{float(expected_total) / 10:.2f}万kWh，"
        f"{hours_label}为{hours:.2f}h，容量系数为{hours / 8760:.3f}。"
        "各风机发电量估算结果见表2.3-1。"
    )
    assert "【理论发电量汇总】" not in paragraphs
    wording = summary.runs[0]
    assert str(wording.font.color.rgb) == "000000"
    assert wording._r.xpath("./w:rPr/w:rFonts/@w:cs") == ["Times New Roman"]
    for paragraph, number in (
        (summary, "70.00"),
        (theory, "2"),
        (theory, "2200.00"),
        (theory, "1100.00"),
        *((p, "1台5.0MW和1台6.25MW风力发电机组方案") for p in plans),
        (installation, "11.25"),
    ):
        run = next(r for r in paragraph.runs if r.text == number)
        assert str(run.font.color.rgb) == "008000"
        assert run.font.highlight_color is None
        assert run.font.size.pt == 12
        assert run.font.name == "Times New Roman"
        assert run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert "机组发电量样例表需替换为实际数据" not in review["yellow"]


def test_word_turbine_table_wraps_long_ids_without_splitting_numeric_cells(tmp_path):
    turbine_id = "WTG" + "W" * 120
    energy = CSV.replace(b"1,10000", f"{turbine_id},10000".encode())
    client = TestClient(create_app(tmp_path))
    response = client.post(
        f"{BASE}/templates/mesoscale/1.3.7/export",
        files={"data": ("wind.txt", RAW), "energy": ("energy.csv", energy)},
        data={"density": "1.2", "energy_config": '{"consider_curtailment":true}'},
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    table = next(t for t in doc.tables if t.rows[0].cells[0].text == "风机编号")
    row = next(r for r in table.rows if r.cells[0].text.replace("\u200b", "") == turbine_id)
    assert row.cells[0]._tc.xpath("./w:tcPr/w:tcW/@w:type") == ["pct"]
    assert "\u200b" in row.cells[0].text
    assert row.cells[0]._tc.tcPr.find(qn("w:noWrap")) is None
    assert all(
        cell._tc.tcPr.find(qn("w:noWrap")) is not None for cell in row.cells[1:] if cell.text
    )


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


def test_cgcs2000_saved_upload_populates_single_model_report(tmp_path):
    client = TestClient(create_app(tmp_path))
    workbook = xlsx(
        "Result Grid",
        [
            {
                "A": "风机名称",
                "B": "经度 (°)",
                "C": "纬度 (°)",
                "D": "功率(kw)",
                "E": "尾流后发电量 (MWh/y)",
                "F": "叶轮直径(m)",
            },
            {"A": "F01", "B": "121.8", "C": "31.3", "D": "5000", "E": "12000", "F": "220"},
            {"A": "F02", "B": "121.9", "C": "31.3", "D": "5000", "E": "10000", "F": "220"},
        ],
    )
    upload = client.post(
        f"{BASE}/mesoscale/energy/parse", files={"file": ("energy.xlsx", workbook)}
    )
    assert upload.status_code == 200, upload.text
    saved = upload.json()
    assert saved["coordinate_system"] == "CGCS2000_3deg"
    response = client.post(
        f"{BASE}/templates/mesoscale/1.3.7/export",
        files={"data": ("wind.txt", RAW)},
        data={"density": "1.2", "energy_id": saved["id"]},
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    lines = [p.text for p in doc.paragraphs]
    assert any("本期规划建设10MW，采用2台叶轮直径220m、单机容量为5.0MW" in s for s in lines)
    assert sum("2台5.0MW风力发电机组方案" in s and "装机容量为10MW" in s for s in lines) == 2
    assert any("尾流后理论年发电量合计为2200.00万kWh" in s for s in lines)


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
