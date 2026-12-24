"""Regression cases for the 1.3.8 mesoscale report."""

import math
from io import BytesIO
from json import dumps
from pathlib import Path
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from wind_platform.core.calculations import CalculationError
from wind_platform.main import create_app
from wind_platform.services.assessment_curves import calculate, parse_curves
from wind_platform.services.assessment_extreme import extreme_wind
from wind_platform.services.report_catalog import release

BASE = "/api/v1/reports"
RAW = (
    b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
    b"2025-01-01 00:00\t6\t90\n2025-01-01 01:00\t7\t90\n2025-12-31 23:00\t8\t90"
)
ENERGY = """序号,H,尾流后理论年发电量(MWh),单机容量(MW),叶轮直径(m),机型
1,140,11000,5,200,DemoA
2,115,12500,5,200,DemoA
3,120,13400,6,220,DemoB
4-备选,150,12300,5,200,DemoA""".encode()


@pytest.mark.parametrize(
    ("base", "rho", "expected"),
    [((120, 1.165), 1.165 * math.exp(0.002), 31.880421), (None, 1.2, 31.443485)],
)
def test_pressure_density(base, rho, expected):
    result = extreme_wind(3, rho, 5, {"pressure": 0.3}, height=100, shear=0.15, density_base=base)
    assert result["pressure_density_10"] == pytest.approx(rho * math.exp(0.009))
    assert result["pressure_speed_10"] == pytest.approx(expected / 10**0.15)
    assert result["pressure_site"] == pytest.approx(expected)
    assert result["adopted_method"] == "风压法"
    assert result["adopted"] == pytest.approx(math.sqrt(600 / 1.225) * 10**0.15 * math.exp(-0.0045))


def test_shear_and_competing_methods():
    station = {"pressure": 0.3}
    with pytest.raises(CalculationError, match="风切变指数"):
        extreme_wind(8, 1.2, 5, station, height=100)
    for storm, method, speed in [
        (None, "平均风速倍数法", 40),
        ({"site_speed": 45}, "五日雷暴法", 45),
    ]:
        result = extreme_wind(8, 1.2, 5, station, storm, height=100, shear=0.15)
        assert result["adopted_method"] == method
        assert result["adopted"] == pytest.approx(speed * math.sqrt(1.2 / 1.225))


def wtg(model, diameter, power):
    rows = []
    for i in range(12, 93):
        speed = i / 4
        watts = round(min(power * 1e6, 6600 * speed**3))
        rows.append(
            f'<DataPoint WindSpeed="{speed}" PowerOutput="{watts}" '
            f'ThrustCoEfficient="{min(0.85, 7 / speed):.4f}"/>'
        )
    tables = "".join(
        f'<PerformanceTable AirDensity="{rho}">{"".join(rows)}</PerformanceTable>'
        for rho in (1.1674, 1.225)
    )
    return (
        f'<WindTurbineGenerator Description="{model}" RotorDiameter="{diameter}">'
        '<StartStopStrategy LowSpeedCutIn="3" HighSpeedCutOut="23"/>'
        f"{tables}</WindTurbineGenerator>"
    ).encode()


def test_wtg():
    tables = parse_curves(wtg("DemoA", 200, 5), "demo.wtg")
    assert len(tables) == 2
    c = calculate(tables[0], {})
    assert c["rows"][-1][1] == 5000
    assert c["cp"] == pytest.approx(
        max(1000 * p / (0.5 * 1.1674 * math.pi * 100**2 * s**3) for s, p, _ in tables[0]["points"])
    )


@pytest.mark.parametrize("data", ["0,0\n1,0", "1,1\n1,3", "-1,2\n2,1", "1,-1\n2,3", "1,3"])
def test_bad_points(data):
    with pytest.raises(CalculationError):
        parse_curves(("Wind,Power(kW)\n" + data).encode(), "test.csv")


def test_formats():
    for filename in ["test.xls", "test.csv"]:
        with pytest.raises(CalculationError, match="另存|单位"):
            parse_curves(b"Wind,Power\n1,2\n2,3", filename)
    table = parse_curves(
        "ρ=0.947\nR=110\n"
        "Wind(m/s),Power (MW)\n1,0\n3,'0.02'\n3,0.02\n12,5\n18,2.536\n20,0".encode(),
        "test.csv",
    )[0]
    c = calculate(table, {})
    assert (c["rho"], c["diameter"], c["cut_out"], c["rated"]) == (0.947, 220, 18, 12)
    assert len(c["rows"]) == 3 and len(c["notices"]) == 2


def sample(client, confirmed=False, with_energy=True):
    def upload(name, raw, kind="curve"):
        response = client.post(BASE + "/assessment/files/" + kind, files={"file": (name, raw)})
        assert response.status_code == 200, response.text[:300]
        return response.json()["id"]

    selections = []
    form = {
        "density": "1.167",
        "project": "示例风电场",
        "wind_shear_exponent": "0.15",
        "extreme": dumps({"pressure_override": 0.30, "place": "示例区"}),
    }
    if with_energy:
        form["energy_id"] = upload("energy.csv", ENERGY, "energy")
    for name, d, p, n in [("DemoB", 220, 6, 1), ("DemoA", 200, 5, 0)]:
        key = upload(name + ".wtg", wtg(name, d, p))
        selections.append(
            dict(id=key, table=n, energy_id=form.get("energy_id"), confirmed=confirmed)
        )
    form["turbine_curves"] = dumps(selections)
    response = client.post(
        BASE + "/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", RAW)},
        data=form,
    )
    assert response.status_code == 200, response.text[:350]
    return response.content


@pytest.mark.parametrize(("confirmed", "energy"), [(True, True), (False, True), (False, False)])
def test_curve_export(tmp_path, confirmed, energy):
    data = sample(TestClient(create_app(tmp_path)), confirmed, energy)
    doc = Document(BytesIO(data))
    text = "".join(p.text for p in doc.paragraphs)
    assert ("本阶段发电量估算暂采用" in text) == confirmed
    assert text.count("Cp 按曲线自身密度计算") == 1
    assert ("发电量计算结果待补" in text) == (not energy)
    table = next(t for t in doc.tables if t.cell(0, 0).text == "机型")
    if energy:
        assert table.cell(6, 2).text == "115／140"
        assert table.cell(2, 2).text == "2"
    assert table.cell(8, 1).text == "IEC S（暂定）"
    assert "第 1.5 节" in text and "1.8.1节" not in text
    assert ("本项目发电量计算的风机基本参数如下图表。" in text) == energy
    assert "非厂家认证结论" not in text
    assert text.count("初选风电机组功率曲线") == 2
    tables = [t for t in doc.tables if len(t.columns) == 8 and t.cell(0, 0).text.startswith("风速")]
    assert len(tables) == 2
    for t in tables:
        assert t.rows[0]._tr.xpath("./w:trPr/w:tblHeader")
        pairs = [r.cells for r in t.rows[1:]]
        assert [float(r[j].text) for j in (0, 4) for r in pairs if r[j].text] == [
            i / 4 for i in range(12, 93, 2)
        ]
    titles = [p for p in doc.paragraphs if "初选风电机组功率曲线" in p.text]
    assert all(len(p._p.getnext().xpath(".//w:drawing")) == 1 for p in titles)
    for raw in (data, release("mesoscale", "1.3.8")[0]):
        with ZipFile(BytesIO(raw)) as archive:
            assert not any("comments" in name for name in archive.namelist())
            for name in archive.namelist():
                if name.endswith(".xml"):
                    xml = archive.read(name).decode()
                    assert "横沙" not in xml and "31-XG10661" not in xml
                    assert 'w:highlight w:val="cyan"' not in xml
                    assert 'w:highlight w:val="blue"' not in xml


if __name__ == "__main__":
    target = Path.home() / "Aeolus138-proof"
    target.mkdir(exist_ok=True)
    (target / "multi.docx").write_bytes(sample(TestClient(create_app(target / "data")), True))


@pytest.mark.parametrize("pressure", [False, True])
@pytest.mark.parametrize("storm", [False, True])
def test_formula_switches(pressure, storm):
    from wind_platform.services.approved_assessment_template import (
        omit_pressure_section,
        select_thunderstorm_section,
    )

    doc = Document(BytesIO(release("mesoscale", "1.3.8")[0]))
    select_thunderstorm_section(doc, storm)
    if not pressure:
        omit_pressure_section(doc, thunderstorm=storm)
    labels = [
        t.rows[0].cells[-1].text for t in doc.tables if t.rows[0].cells[-1].text.startswith("(1-")
    ]
    assert labels == [f"(1-{i})" for i in range(1, 3 + 3 * pressure + 2 * storm)]
    text = "".join(p.text for p in doc.paragraphs)
    assert ("上述换算基于" in text) == pressure
    assert ("（3）五日雷暴法" in text or "（2）五日雷暴法" in text) == storm
    assert ("按式（1-4）及式（1-5）" if pressure else "按式（1-1）及式（1-2）") in text


def test_stale_binding_and_missing_shear(tmp_path):
    client = TestClient(create_app(tmp_path))
    upload = client.post(
        BASE + "/assessment/files/source", files={"file": ("sample.txt", RAW)}
    ).json()
    response = client.post(
        BASE + "/assessment/runs",
        json={
            "source_id": upload["id"],
            "density": 1.2,
            "extreme": {"pressure_override": 0.3},
        },
    )
    assert response.status_code == 422 and "风切变指数" in response.text
    response = client.post(
        BASE + "/templates/mesoscale/1.3.8/export",
        files={"data": ("sample.txt", RAW)},
        data={
            "density": "1.2",
            "turbine_curves": dumps(
                [
                    {
                        "id": client.post(
                            BASE + "/assessment/files/curve",
                            files={"file": ("demo.wtg", wtg("Demo", 220, 5))},
                        ).json()["id"],
                        "table": 0,
                        "energy_id": "old",
                    }
                ]
            ),
        },
    )
    assert response.status_code == 422 and "重新确认" in response.text


def test_xlsx_and_missing_parameters():
    from test_mesoscale_energy import xlsx

    raw = xlsx(
        "Curve",
        [
            {"A": "Wind(m/s)", "B": "Power (kW)", "C": "Ct"},
            {"A": "3", "B": "20.05", "C": "0.8515"},
            {"A": "11", "B": "5000"},
            {"A": "18", "B": "2536"},
            {"A": "19", "B": "0"},
        ],
    )
    table = parse_curves(raw, "Demo.xlsx")[0]
    assert table["rho"] is None and table["diameter"] is None
    with pytest.raises(CalculationError):
        calculate(table, {})
    result = calculate(table, {"diameter": 200, "rho": 0.947})
    assert result["cut_out"] == 18 and result["rows"][1][2] is None
    assert result["rows"][0][:3] == [3, 20.05, 0.8515]


def test_evidence_and_ambiguous_models():
    from wind_platform.services.assessment_curves import match_curves

    curve = dict(
        model="Demo",
        filename="D.wtg",
        diameter=200,
        capacity=5,
        multi=False,
        confirmed=False,
    )
    row = dict(original="Demo", index=1, diameter=200, capacity=5, curve_name="D.wtg", hub=140)
    assert match_curves([curve], [row], 120)
    assert not match_curves([curve], [dict(row, curve_name="Other")], 120)
    assert not match_curves([dict(curve, multi=True)], [row], 120)
    with pytest.raises(CalculationError, match="唯一"):
        match_curves([curve], [row, dict(row, index=2)], 120)
    with pytest.raises(CalculationError, match="重复"):
        match_curves([curve, curve], [row], 120)


def test_size_tolerance_and_manual_confirmation():
    from wind_platform.services.assessment_curves import match_curves

    c = dict(model="A", filename="A", diameter=200, capacity=5, multi=True, confirmed=False)
    r = dict(index=1, original="A", diameter=200.0000005, capacity=5.0000005)
    assert not match_curves([c.copy()], [r], 120)
    for key in ("diameter", "capacity"):
        row = dict(r, **{key: r[key] + 0.001})
        with pytest.raises(CalculationError, match="唯一"):
            match_curves([c.copy()], [row], 120)
        with pytest.raises(CalculationError, match="单独确认"):
            match_curves([dict(c, binding=1, confirmed=True)], [row], 120)
        assert not match_curves([dict(c, binding=1, size_confirmed=True)], [row], 120)


@pytest.mark.parametrize("speeds", [[3, 3.5, 4], [3, 4, 5], [3, 3.25, 3.75], [3, 3.25]])
def test_keep_original_curve_spacing(speeds):
    from wind_platform.services.curve_word import _display_rows

    rows = [(v, 100, None, 0.1) for v in speeds]
    assert _display_rows(rows) == rows


def test_display_spacing_preserves_original_curve():
    from wind_platform.services.curve_word import _display_rows

    rows = [(3.25 + i / 4, i, None, i / 20) for i in range(6)]
    assert _display_rows(rows) == [rows[0], rows[2], rows[4]]
    assert len(rows) == 6


def test_default_curve_use_and_display_only():
    from wind_platform.services.assessment_curves import match_curves

    c = dict(
        model="A",
        filename="A.wtg",
        capacity=5,
        diameter=200,
        multi=True,
        use_for_energy=True,
        confirmed=False,
    )
    row = dict(index=1, original="A", capacity=5, diameter=200, hub=120)
    assert match_curves([c.copy()], [row], 120)
    with pytest.raises(CalculationError, match="缺少对应"):
        match_curves([c.copy()], [row, dict(row, index=2, original="B")], 120)
    with pytest.raises(CalculationError, match="容量"):
        match_curves([dict(c, binding=1, size_confirmed=True)], [dict(row, capacity=6)], 120)
    with pytest.raises(CalculationError, match="不同曲线"):
        match_curves([c.copy()], [dict(row, curve_name="不同曲线")], 120)
    ref = dict(c, use_for_energy=False, capacity=7)
    assert not match_curves([ref], [row], 120)
    assert ref["count"] == "—"
    assert match_curves([ref, c.copy()], [row], 120)
