from base64 import b64decode
from datetime import datetime, timedelta
from io import BytesIO
from json import dumps, loads
from math import exp, log, log1p, prod, sqrt
from pathlib import Path
from re import match, search
from statistics import mean, stdev
from urllib.parse import unquote
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.shared import Cm
from docx.text.run import Run
from fastapi.testclient import TestClient
from PIL import Image
from wind_platform.api import reports
from wind_platform.core.calculations import CalculationError
from wind_platform.main import create_app
from wind_platform.services import mesoscale_report, mesoscale_word_charts
from wind_platform.services.approved_assessment_template import is_green, validate_release
from wind_platform.services.assessment_export_review import export_review
from wind_platform.services.assessment_extreme import reference_wind_class
from wind_platform.services.assessment_power_grade import classify_power_density
from wind_platform.services.mesoscale_report import (
    assessment_source,
    hourly_records,
    source_coordinates,
)
from wind_platform.services.pressure_location import match_pressure
from wind_platform.services.report_catalog import RENDERERS, release


def assert_clean_assessment_wording(doc):
    paragraphs = doc.element.body.xpath(".//w:p")
    for paragraph in paragraphs:
        wording = "".join(paragraph.xpath(".//w:t/text()"))
        assert (
            search(
                r"人工|待人工|手填|手动|自动推荐|系统推荐|自动识别|自动生成|分析配置",
                wording,
            )
            is None
        ), wording


@pytest.mark.parametrize(
    ("peak", "step"),
    [(0, 10), (85, 10), (100, 10), (100.01, 20), (300, 30), (1000, 100), (1001, 110)],
)
def test_word_power_density_axis_uses_ten_steps_and_one_extra_grid(monkeypatch, peak, step):
    ticks = []

    def capture_label(_draw, _xy, text, _size, *, anchor="mm"):
        if anchor == "lm":
            ticks.append(int(text))

    monkeypatch.setattr(mesoscale_word_charts, "label", capture_label)
    image = Image.new("RGB", (900, 650), "white")
    mesoscale_word_charts.draw_cartesian(
        image,
        (100, 50, 800, 580),
        ["1", "2"],
        [("风速", [2, 3]), ("风功率密度", [0, peak])],
        "line",
        approved_layout=True,
    )
    assert ticks == [step * index for index in range(12)]


@pytest.fixture
def sparse_report_fixture(monkeypatch):
    """Keep the small layout/statistics fixtures independent of availability screening."""
    archive = Path(__file__).parent / "fixtures" / "mesoscale"
    legacy_settings = loads((archive / "catalog.json").read_text(encoding="utf-8"))["mesoscale"][
        "releases"
    ]

    def fixture_release(key, version):
        if key == "mesoscale" and version in legacy_settings:
            return (archive / f"{version}.docx").read_bytes(), RENDERERS[
                legacy_settings[version]["renderer"]
            ]
        return release(key, version)

    monkeypatch.setattr(reports, "release", fixture_release)
    actual_coverage = mesoscale_report.natural_year_coverage

    def coverage(records, interval):
        rows = actual_coverage(records, interval)
        for row in rows:
            year = row["year"]
            if (
                datetime(year, 1, 1) in records
                and datetime(year, 12, 31, 23, 60 - interval) in records
            ):
                row["valid_count"] = row["expected_count"]
        return rows

    monkeypatch.setattr(mesoscale_report, "natural_year_coverage", coverage)
    actual_interval = mesoscale_report.record_interval

    def interval(records):
        return 60 if all(stamp.minute == 0 for stamp in records) else actual_interval(records)

    monkeypatch.setattr(mesoscale_report, "record_interval", interval)


def test_assessment_library_exposes_only_updated_template(tmp_path):
    client = TestClient(create_app(tmp_path))
    base = "/api/v1/reports/templates"
    assert [item["version"] for item in client.get(base).json()] == ["1.3.8"]
    assert client.get(f"{base}/mesoscale/1.3.3/source").status_code == 422
    current = client.get(f"{base}/mesoscale/1.3.8/source")
    assert current.status_code == 200
    doc = Document(BytesIO(current.content))
    assert_clean_assessment_wording(doc)
    certificate = next(
        shape for shape in doc.inline_shapes if shape._inline.docPr.name == "编制单位资信证书"
    )
    assert certificate.width == 5040000
    assert certificate.width / certificate.height == pytest.approx(593 / 838)
    assert certificate._inline.graphic.graphicData.pic.spPr.xpath("./a:ln")[0].get("w") == "6350"
    assert "在此替换编制单位资信证书" not in "\n".join(p.text for p in doc.paragraphs)
    assert any("（3）五日雷暴法" == p.text for p in doc.paragraphs)
    assert any("5 天 1 h 平均风速" in p.text for p in doc.paragraphs)
    assert "威布尔形状参数 k" in "\n".join(p.text for p in doc.paragraphs)


def test_assessment_template_body_captions_recommendations_and_page_alignment():
    template, _ = release("mesoscale", "1.3.8")
    doc = Document(BytesIO(template))
    paragraphs = doc.paragraphs
    first_heading = next(i for i, p in enumerate(paragraphs) if p.style.name == "Heading 1")
    assert paragraphs[5].runs[0].font.size.pt != 12
    for p in paragraphs[first_heading:]:
        caption = p.style.name == "图表名称"
        if caption and p.text.strip():
            assert match(r"^[图表]\d+\.\d+-\d+ [^\s]", p.text)
        if caption or p.style.name in {"Normal", "内容"}:
            for r in p.runs:
                if r.text.strip():
                    assert r.font.name == "Times New Roman"
                    assert r._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
                    assert r.font.size.pt == (10.5 if caption else 12)
                    if caption:
                        assert r.bold is True

    start = next(i for i, p in enumerate(paragraphs) if p.text.strip() == "建议")
    assert paragraphs[start].text == "建议"
    assert any(p.style.name == "Heading 1" and p.text == "结论及建议" for p in paragraphs)
    conclusion = next(p for p in paragraphs if p.text.startswith("② 根据各时段"))
    for prefix in ("（3）轮毂高度", "① 根据风电场"):
        paragraph = next(p for p in paragraphs if p.text.startswith(prefix))
        assert paragraph.style.name == "内容"
        assert paragraph._p.pPr.xml == conclusion._p.pPr.xml
        assert all(r.font.size.pt == 12 and not r.bold for r in paragraph.runs if r.text)
    assert not any(p.text.startswith("根据通过检验的风电场风资源计算模型") for p in paragraphs)
    assert [p.text for p in paragraphs[start + 1 : start + 3]] == [
        "（1）补充实测测风数据并复核发电量",
        "鉴于目前尚未收集到参证气象站长序列实测资料及场区测风塔数据，建议下阶段尽快开展场区测风工作，"
        "待取得满一年的测风塔连续实测数据并结合参证气象站资料完成代表年订正后，"
        "对场区风能资源、机组安全等级进行全面复核。",
    ]
    landscape = doc.sections[6]
    assert landscape.left_margin.twips == landscape.right_margin.twips == Cm(2.25).twips
    assert landscape.top_margin.twips == 1418
    assert landscape.bottom_margin.twips == 1134
    assert landscape.header.paragraphs[0].paragraph_format.tab_stops[0].position.twips == 14286
    energy = doc.tables[-2]
    assert energy.alignment == WD_TABLE_ALIGNMENT.CENTER
    assert energy._tbl.xpath("./w:tblPr/w:tblW/@w:w | ./w:tblPr/w:tblW/@w:type") == ["5000", "pct"]
    assert energy._tbl.xpath("./w:tblPr/w:tblLayout/@w:type") == ["autofit"]
    assert set(energy._tbl.xpath(".//w:tcW/@w:type")) == {"auto"}
    assert sum(c.width.twips for c in energy.columns) == 14286
    title = next(p for p in paragraphs if p.text.startswith("表2.3-1 各风机年发电量估算表"))
    assert title.alignment == WD_ALIGN_PARAGRAPH.CENTER
    summary = next(p for p in paragraphs if p.text.startswith("在上述尾流后理论年发电量的基础上"))
    assert summary._p.getnext() is title._p
    assert summary._p.pPr.sectPr is doc.sections[5]._sectPr
    separator = energy._tbl.getnext()
    assert separator.xpath("./w:pPr/w:sectPr") == [landscape._sectPr]
    assert not separator.xpath(".//w:t | .//w:highlight")
    assert separator.xpath("./w:pPr/w:rPr/w:sz/@w:val") == ["2"]
    assert separator.xpath("./w:pPr/w:rPr/w:szCs/@w:val") == ["2"]
    (spacing,) = separator.xpath("./w:pPr/w:spacing")
    assert [
        spacing.get(qn(f"w:{attribute}")) for attribute in ("before", "after", "line", "lineRule")
    ] == [
        "0",
        "0",
        "20",
        "exact",
    ]
    sensitivity = doc.tables[-1]
    assert sensitivity._tbl.xpath("./w:tblPr/w:tblW/@w:w | ./w:tblPr/w:tblW/@w:type") == [
        "5000",
        "pct",
    ]
    assert sensitivity._tbl.xpath("./w:tblPr/w:tblLayout/@w:type") == ["autofit"]
    assert sensitivity.alignment == WD_TABLE_ALIGNMENT.CENTER
    assert sum(c.width.twips for c in sensitivity.columns) == 9353


def test_assessment_template_uses_reviewed_project_heading_and_sample_wording():
    template, _ = release("mesoscale", "1.3.8")
    doc = Document(BytesIO(template))
    paragraphs = doc.paragraphs
    heading = next(p for p in paragraphs if p.text == "项目概况及自然环境")
    assert heading.style.name == "Heading 3"
    preceding = paragraphs[paragraphs.index(heading) - 1]
    assert preceding.style.name == "Heading 2"
    assert preceding.text == "风电场所在地的自然环境概况"
    toc = next(p for p in paragraphs if p.text.startswith("1.2.1\t"))
    assert toc.text == "1.2.1\t项目概况及自然环境\t1"
    (anchor,) = toc._p.xpath("./w:hyperlink/@w:anchor")
    assert anchor in heading._p.xpath("./w:bookmarkStart/@w:name")
    for table in doc.tables[1:3]:
        assert [cell.text for cell in table.rows[0].cells[1:]] == [
            "平均风速（m/s）",
            "平均风功率密度（W/m²）",
        ]
    for prefix, wording in (
        ("场址自然环境及项目背景", "自然环境及项目背景"),
        ("地区气候概况", "地区气候概况"),
    ):
        p = next(p for p in paragraphs if p.text.startswith(prefix))
        assert wording in "".join(
            r.text for r in p.runs if r.font.highlight_color == WD_COLOR_INDEX.YELLOW
        )
    layout = next(p for p in paragraphs if p.text.startswith("根据第 1.5 节风资源分析结论"))
    rule = next(r for r in layout.runs if r.text.startswith("本阶段风机布置原则上"))
    assert rule.text == (
        "本阶段风机布置原则上沿主风能方向间距不小于5倍风轮直径，"
        "沿垂直于主风能方向间距不小于3倍风轮直径，"
        "结合场址地形与建设条件尽量加大机组间距、控制尾流影响。"
    )
    note = next(r for r in layout.runs if r.text.startswith("【注：若项目受机场限高"))
    assert note.text == (
        "【注：若项目受机场限高、生态红线、居民点等特殊限制条件影响，请结合实际核实并补充说明】"
    )
    assert layout.text.endswith(rule.text + note.text)
    for run, color in ((rule, "000000"), (note, "FF0000")):
        assert str(run.font.color.rgb) == color and run.font.highlight_color is None
        assert run.font.name == "Times New Roman" and run.font.size.pt == 12 and not run.bold
        assert run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
    assert layout.style.name == "内容"


def extreme_equation_images(doc):
    equation_labels = {f"(1-{number})" for number in range(1, 8)}
    images = {}
    for table in doc.tables:
        label = table.rows[0].cells[-1].text
        if label in equation_labels:
            assert label not in images
            (rid,) = table._tbl.xpath(".//*[local-name()='imagedata']/@r:id")
            images[label] = doc.part.related_parts[rid].blob
    return images


def test_assessment_extreme_template_keeps_equations_and_green_fields():
    template, _ = release("mesoscale", "1.3.8")
    validate_release(Document(BytesIO(template)), reviewed_layout=True)
    doc = Document(BytesIO(template))
    equations = extreme_equation_images(doc)
    assert set(equations) == {f"(1-{number})" for number in range(1, 8)}
    for data in equations.values():
        with Image.open(BytesIO(data)) as image:
            image.verify()
    paragraphs = doc.paragraphs
    for prefix, expected_fields in (
        (
            "【风压来源】",
            {
                "风压来源",
                "风压地区",
                "10m空气密度",
                "10m最大风速",
                "风切变指数",
                "分析高度",
                "基本风压",
                "风压法标准风速",
                "风压法场址风速",
            },
        ),
        ("按式（1-4）及式（1-5）计算", {"倍数法场址风速", "倍数法标准风速", "报告采用倍数"}),
        ("统计【五日雷暴分析年】", {"五日雷暴分析年", "分析高度"}),
        (
            "经统计，样本均值",
            {
                "样本均值",
                "样本标准差",
                "C₁",
                "C₂",
                "α",
                "u",
                "五日雷暴法场址风速",
                "五日雷暴法标准风速",
            },
        ),
        ("综合以上方法计算结果", {"场址最大风速", "标准空气密度下最大风速", "机组参考风速类别"}),
        (
            "⑥ 风电场【分析高度】",
            {"分析高度", "场址最大风速", "标准空气密度下最大风速", "机组参考风速类别"},
        ),
    ):
        paragraph = next(p for p in paragraphs if p.text.startswith(prefix))
        assert {r.text for r in paragraph.runs if is_green(r._r)} == {
            f"【{field}】" for field in expected_fields
        }
    assert not any("空气重度" in p.text for p in paragraphs)
    assert any("2000 wₚ" in p.text for p in paragraphs)
    assert any("按 73 个样本对应的系数取值" in p.text for p in paragraphs)


@pytest.mark.parametrize(("k", "expected"), [(1.49, 7), (1.5, 6), (1.8, 6), (1.81, 5)])
@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_recommends_multiplier_from_unrounded_k(tmp_path, monkeypatch, k, expected):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        b"2023-01-01 00:00\t4\t0\n2023-12-31 23:00\t6\t90\n"
    )
    source = client.post(
        "/api/v1/reports/assessment/files/source", files={"file": ("wind.txt", raw)}
    )
    assert source.status_code == 200
    monkeypatch.setattr(mesoscale_report, "fit_weibull", lambda _speed: {"k": k})
    response = client.get(
        f"/api/v1/reports/assessment/multiplier-recommendation/{source.json()['id']}"
    )
    assert response.json() == {"k": k, "multiplier": expected}


@pytest.mark.parametrize("step_minutes", [20, 30, 180, 1440])
def test_unsupported_nominal_interval_is_reported(step_minutes):
    first = datetime(2025, 1, 1)
    records = {first + timedelta(minutes=i * step_minutes): (5, 90) for i in range(4)}
    with pytest.raises(CalculationError, match=f"{step_minutes} 分钟"):
        mesoscale_report.record_interval(records)


def test_recent_ten_year_reference_and_signed_deviation():
    records = {}
    step = timedelta(hours=1)
    for year in range(2017, 2027):
        first = datetime(year, 1, 1)
        count = (datetime(year + 1, 1, 1) - first).days * 24
        speed = {2024: 7.9, 2025: 8.5}.get(year, 8.0)
        hours = range(8, count) if year == 2017 else range(count)
        for hour in hours:
            records[first + hour * step] = (speed, 90)
    records[datetime(2016, 12, 31, 23)] = (50, 90)
    records[datetime(2027, 1, 1)] = (50, 90)
    first = datetime(2028, 1, 1)
    for hour in range(366 * 24 - 440):
        records[first + hour * step] = (30, 90)
    coverage = mesoscale_report.natural_year_coverage(records, 60)
    assert coverage[1]["valid_count"] == 8760 - 8
    assert coverage[-1]["expected_count"] == 8784
    assert mesoscale_report.natural_window(coverage) == (2017, 2026)
    raw = ["Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]"]
    raw.extend(
        f"{stamp:%Y-%m-%d %H:%M}\t{speed}\t{direction}"
        for stamp, (speed, direction) in records.items()
    )
    raw = "\n".join(raw).encode()
    source = assessment_source(raw)
    assert source["window_years"] == 10 and source["year_selection_enabled"]
    assert source["year"] == 2017 and source["deviation"] < 0
    result = mesoscale_report.build(None, raw, 1.2, "", analysis_year=2024)
    assert result["analysis_start_year"] == result["analysis_end_year"] == 2024
    assert result["fields"]["相对偏差"].startswith("-")
    assert result["extreme"]["mean_speed"] == pytest.approx(7.9)


def test_short_reference_keeps_all_contiguous_eligible_years():
    cov_7 = [{"year": y, "valid_count": 8760, "dates_covered": True} for y in range(2020, 2027)]
    assert mesoscale_report.natural_window(cov_7) == (2020, 2026)

    cov_4 = [{"year": y, "valid_count": 8760, "dates_covered": True} for y in range(2023, 2027)]
    assert mesoscale_report.natural_window(cov_4) == (2023, 2026)

    step = timedelta(hours=1)
    records = {}
    for year, speed in (
        (2020, 9.0),
        (2021, 9.0),
        (2022, 6.0),
        (2023, 6.5),
        (2024, 7.0),
        (2025, 7.5),
        (2026, 8.0),
    ):
        first = datetime(year, 1, 1)
        count = (datetime(year + 1, 1, 1) - first).days * 24
        for hour in range(count):
            records[first + hour * step] = (speed, 90)
    raw = "\n".join(
        ["Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]"]
        + [f"{t:%Y-%m-%d %H:%M}\t{s}\t{d}" for t, (s, d) in records.items()]
    ).encode()
    source = assessment_source(raw)
    assert source["start_year"] == 2020 and source["end_year"] == 2026
    assert source["window_years"] == 7 and source["year_selection_enabled"] is True
    assert source["year"] == 2025
    result = mesoscale_report.build(None, raw, 1.2, "")
    assert result["analysis_start_year"] == result["analysis_end_year"] == 2025


def test_natural_twenty_year_window_uses_dates_with_fewer_than_95_percent_of_records():
    records = {
        stamp: (5, 90)
        for year in range(2007, 2027)
        for stamp in (datetime(year, 1, 1, 8), datetime(year, 12, 31, 22))
    }
    coverage = mesoscale_report.natural_year_coverage(records, 60)
    assert mesoscale_report.assessment_window(records, 60, coverage) == (2007, 2026, None)


@pytest.mark.parametrize("head_gap_hours", [0, 7])
def test_rolling_twenty_year_assessment_uses_latest_sample_end_to_end(tmp_path, head_gap_hours):
    client = TestClient(create_app(tmp_path))
    path = "/api/v1/reports/assessment"
    first, end = datetime(2000, 6, 1, 14), datetime(2020, 6, 1, 14)
    step = timedelta(hours=1)
    lines = ["Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]"]
    if head_gap_hours == 0:
        lines.append("2000-06-01 13:00\t50\t90")
    for index in range(head_gap_hours, (end - first).days * 24):
        if head_gap_hours and 24 <= index < 600:
            continue
        stamp = first + index * step
        year = stamp.year - (stamp < stamp.replace(month=6, day=1, hour=14))
        speed = 5 if year == 2000 else 4 if year % 2 else 6
        if stamp == end - step:
            speed = 9
        lines.append(f"{stamp:%Y-%m-%d %H:%M}\t{speed}\t90")
    upload = client.post(path + "/files/source", files={"file": ("wind.txt", "\n".join(lines))})
    assert upload.status_code == 200, upload.text
    uploaded = upload.json()
    source_id = uploaded["id"]
    if head_gap_hours:
        # An existing upload can still carry the earlier short-window result.
        stale = client.app.state.wind_store.put(
            "assessment-files",
            {**uploaded, "calculation_version": 6, "window_years": 19, "rolling_window": False},
        )
        source_id = stale["id"]
    ready = client.get(f"{path}/files/source/{source_id}")
    assert ready.status_code == 200, ready.text
    details = ready.json()
    assert details["rolling_window"] is True
    assert details["window_years"] == 20
    assert details["year_selection_enabled"] is True
    assert (details["window_start"], details["window_end"]) == (
        "2000-06-01T14:00",
        "2020-06-01T14:00",
    )
    assert details["annual"][0] == 5
    assert details["annual"][-1] == pytest.approx(4 + 5 / (366 * 24))
    options = {
        "source_id": source_id,
        "density": 1.2,
    }
    if head_gap_hours:
        options["analysis_year"] = 2019
        assert details["year"] == 2000
    chosen_year = options.get("analysis_year", details["year"])
    run = client.post(path + "/runs", json=options)
    assert run.status_code == 200, run.text
    run_id = run.json()["id"]
    result = client.get(f"{path}/runs/{run_id}").json()
    assert result["analysis_start_date"] == f"{chosen_year}-06-01T14:00"
    assert result["analysis_end_exclusive"] == f"{chosen_year + 1}-06-01T14:00"
    assert result["extreme"]["mean_speed"] == pytest.approx(details["annual"][chosen_year - 2000])
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export", data={**options, "run_id": run_id}
    )
    assert report.status_code == 200, report.text[:300]
    exported = Document(BytesIO(report.content))
    assert sum(s._inline.docPr.name == "编制单位资信证书" for s in exported.inline_shapes) == 1
    paragraphs = [p.text for p in exported.paragraphs]
    assert any("2000年06月01日 14:00—2020年06月01日 13:00" in p for p in paragraphs)
    assert any(
        f"选取{chosen_year}年06月01日 14:00—{chosen_year + 1}年06月01日 13:00" in p
        for p in paragraphs
    )
    assert not search(r"\d{4}-\d{2}-\d{2}", "\n".join(paragraphs))


def test_rolling_midnight_word_dates_and_thunderstorm_height_are_separated():
    first = datetime(2022, 11, 2)
    hours = (datetime(2023, 11, 2) - first).days * 24
    records = {datetime(year, 11, 2): 6 for year in range(2006, 2026)}
    records.update((first + timedelta(hours=i), 5 + i // 120 % 4) for i in range(hours))
    records[datetime(2026, 11, 1, 23)] = 6
    lines = ["Date/Time\tSpeed_125m [m/s]\tDirection_125m [Deg]"]
    lines.extend(f"{time:%Y-%m-%d %H:%M}\t{speed}\t90" for time, speed in sorted(records.items()))
    source = "\n".join(lines).encode()
    assert assessment_source(source)["window_start"] == "2006-11-02T00:00"
    template, render = release("mesoscale", "1.3.8")
    report = Document(BytesIO(render(template, source, 1.2, "", analysis_year=2022)))
    texts = [p.text for p in report.paragraphs]
    assert any("2006年11月02日—2026年11月01日" in text for text in texts)
    assert any(text.startswith("分析期为2022年11月02日—2023年11月01日。") for text in texts)
    assert any(
        text.startswith("统计2022年11月02日—2023年11月01日期间125m 高度每 5 天") for text in texts
    )
    assert not search(r"\d{4}-\d{2}-\d{2}", "\n".join(texts))


@pytest.mark.parametrize(
    ("speed", "expected"),
    [
        (37.5, "III"),
        (37.50001, "II"),
        (42.5, "II"),
        (42.50001, "I"),
        (50, "I"),
        (50.00001, None),
    ],
)
def test_reference_wind_class_boundaries(speed, expected):
    assert reference_wind_class(speed) == expected


@pytest.mark.parametrize(
    ("place", "level", "station", "pressure"),
    [
        ("河北省张家口市怀来县", "county", "怀来", 0.35),
        ("河北 · 张家口", "city", "张家口市", 0.55),
        ("河北省张家口市崇礼区", "city", "张家口市", 0.55),
        ("河北省", "province", "石家庄市", 0.35),
        ("重庆市奉节县", "county", "奉节", 0.35),
        ("吉林市", "city", "吉林市", 0.50),
        ("吉林省", "province", "长春市", 0.65),
    ],
)
def test_pressure_lookup_uses_supplied_station_table(place, level, station, pressure):
    result = match_pressure(place)
    assert (result["level"], result["name"], result["pressure"]) == (
        level,
        station,
        pressure,
    )
    assert "elevation" not in result


def test_pressure_lookup_leaves_unknown_place_empty():
    assert match_pressure("未知县") is None
    assert match_pressure("未知省张家口市") is None


@pytest.mark.usefixtures("sparse_report_fixture")
def test_versioned_mesoscale_download_and_export(tmp_path):
    client = TestClient(create_app(tmp_path))
    entry = client.get("/api/v1/reports/templates").json()[0]
    path = f"/api/v1/reports/templates/{entry['id']}/1.1.0"
    source = client.get(path + "/source")
    with ZipFile(BytesIO(source.content)) as package:
        assert not any("comments" in name.lower() for name in package.namelist())
    rows = ["Date & Time Stamp\tCH1Anem125m m/s\tCH2Vane125m Deg"]
    for y in range(2003, 2023):
        for month in range(1, 13):
            rows.append(f"{y}/{month:02}/01 00:00\t4\t0")
            rows.append(f"{y}/{month:02}/01 01:00\t6\t90")
        rows.append(f"{y}/12/31 22:00	4	0")
        rows.append(f"{y}/12/31 23:00	6	90")
    rows.append("2023/03/01 00:00\t99\t0")
    energy = "序号,尾流后理论年发电量(MWh),单机容量(MW)\nF01,10000,5"
    stations_url = "/api/v1/reports/assessment/files/pressure"
    stations = client.post(
        stations_url,
        files={
            "file": (
                "风压库.txt",
                "地点\t经度\t纬度\t风压\n繁峙县\t113.27\t39.19\t0.45".encode("gb18030"),
            )
        },
    )
    assert stations.status_code == 200
    library = stations.json()
    assert client.get(f"{stations_url}/{library['id']}").json()["stations"] == [
        {"name": "繁峙县", "lon": 113.27, "lat": 39.19, "pressure": 0.45}
    ]
    assert (
        client.post(
            stations_url,
            files={"file": ("无效.txt", "繁峙县,113.27,39.19,-0.45".encode())},
        ).status_code
        == 422
    )
    result = client.post(
        path + "/export",
        files={
            "data": ("a.txt", "\n".join(rows).encode()),
            "energy": ("a.csv", energy.encode()),
        },
        data={"density": "1.2", "project": "测试场址", "factor": "75"},
    )
    assert result.status_code == 200, result.text[:400]
    assert not any("风压法" in p.text for p in Document(BytesIO(result.content)).paragraphs)
    result = client.post(
        path + "/export",
        files={
            "data": ("a.txt", "\n".join(rows).encode()),
            "energy": ("a.csv", energy.encode()),
        },
        data={
            "density": "1.2",
            "project": "测试场址",
            "factor": "75",
            "wind_shear_exponent": 0.02,
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert result.status_code == 200, result.text[:500] if result.status_code != 200 else ""
    doc = Document(BytesIO(result.content))
    text = "".join(p.text for p in doc.paragraphs)
    assert "测试场址" in text and "【分析高度】" not in text
    assert entry["version"] == "1.3.8"
    assert "五日雷暴法" not in text and "取风压法" in text
    assert "24.74 m/s" in text
    assert doc.tables[0].rows[-1].cells[1].text == "5.00"
    assert doc.tables[1].rows[-1].cells[2].text == "84.00"
    assert doc.tables[6].rows[1].cells[9].text == "7500.00"
    formal = client.post(
        f"/api/v1/reports/templates/{entry['id']}/1.3.0/export",
        files={
            "data": ("a.txt", "\n".join(rows).encode()),
            "energy": ("a.csv", energy.encode()),
        },
        data={
            "density": "1.2",
            "project": "测试场址",
            "wind_shear_exponent": 0.02,
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert formal.status_code == 200
    formal_doc = Document(BytesIO(formal.content))
    assert len(formal_doc.inline_shapes) == 8
    assert formal_doc.tables[3].rows[1].cells[0].text == "0"
    assert any(s._inline.docPr.name == "风电机组布置示意图" for s in formal_doc.inline_shapes)
    turbine_table = next(
        table for table in formal_doc.tables if table.rows[0].cells[0].text == "序号"
    )
    original = Document(
        BytesIO(client.get(f"/api/v1/reports/templates/{entry['id']}/1.3.0/source").content)
    )
    assert [[cell.text for cell in row.cells] for row in turbine_table.rows] == [
        [cell.text for cell in row.cells] for row in original.tables[14].rows
    ]
    assert [[cell.text for cell in row.cells] for row in formal_doc.tables[-1].rows] == [
        [cell.text for cell in row.cells] for row in original.tables[15].rows
    ]
    net_value = turbine_table.rows[1].cells[9].paragraphs[0].runs[0]
    assert net_value.text == "15328.8"
    assert str(net_value.font.highlight_color) == "YELLOW (7)"
    assert (
        net_value._r.rPr.xml
        == original.tables[14].rows[1].cells[9].paragraphs[0].runs[0]._r.rPr.xml
    )
    old_heading = next(p for p in original.paragraphs if p.text == "风能资源")
    new_heading = next(p for p in formal_doc.paragraphs if p.text == "风能资源")
    assert new_heading._p.xml == old_heading._p.xml
    value = formal_doc.tables[1].rows[1].cells[1].paragraphs[0].runs[0]
    assert value.font.name == "Times New Roman"
    direction_text = next(p for p in formal_doc.paragraphs if "主要风向为" in p.text)
    assert all(
        str(run.font.color.rgb) != "008000"
        for run in direction_text.runs
        if "主要风向为" in run.text
    )
    approved_text = "\n".join(p.text for p in formal_doc.paragraphs)
    assert "年上网电量为750.00万kWh" in approved_text
    assert "【北纬31.34813571°】" in approved_text
    assert "【上海农投横沙新洲绿电直连项目】" in approved_text
    assert "【换图】" not in approved_text
    grade_paragraph = next(p for p in formal_doc.paragraphs if "风功率密度等级为" in p.text)
    assert any(run.text.strip() == "级" and run.bold is False for run in grade_paragraph.runs)
    assert "近20年平均风速为5.00" in approved_text
    assert "采用空气密度 1.200 kg/m³" in approved_text
    assert "风压法沿用风压参考值的原高度基准" not in approved_text
    assert "50 年一遇最大风速取 28.35 m/s" in approved_text
    assert "场址风速对应 IEC III 类及以上的机组" in approved_text
    for shape in formal_doc.inline_shapes:
        assert shape.width == 5040000
        picture = shape._inline.graphic.graphicData.pic
        assert picture.spPr.xpath("./a:ln")[0].get("w") == "6350"
        part = formal_doc.part.related_parts[picture.blipFill.blip.embed]
        with Image.open(BytesIO(part.blob)) as image:
            assert shape.width / shape.height == pytest.approx(image.width / image.height)
    assert all(s.width == 5040000 for s in doc.inline_shapes)
    assert len(doc.inline_shapes) == 11
    roses = {
        shape._inline.docPr.name: shape
        for shape in doc.inline_shapes
        if "玫瑰图" in shape._inline.docPr.name
    }
    assert set(roses) == {
        "风向频率玫瑰图",
        "风能频率玫瑰图",
        "20年风向频率玫瑰图",
        "各月风向频率玫瑰图",
        "各月风能频率玫瑰图",
    }
    for shape in roses.values():
        drawing = shape._inline.graphic.graphicData.pic
        assert drawing.xpath("./pic:spPr/a:ln")
        image_part = doc.part.related_parts[drawing.blipFill.blip.embed]
        with Image.open(BytesIO(image_part.blob)) as image:
            assert shape.height == round(shape.width * image.height / image.width)
        assert drawing.spPr.xfrm.ext.cy == shape.height
    saved = client.post(
        "/api/v1/reports/assessment/files/source",
        files={"file": ("greenwich.txt", "\n".join(rows).encode())},
    )
    assert saved.status_code == 200
    data = saved.json()
    assert (data["start_year"], data["end_year"], data["year"], data["height"]) == (
        2003,
        2022,
        2003,
        125,
    )
    assert data["coordinates"] == {}
    run = client.post(
        "/api/v1/reports/assessment/runs",
        json={"source_id": data["id"], "density": 1.2},
    )
    assert run.status_code == 200
    output = client.get("/api/v1/reports/assessment/runs/" + run.json()["id"]).json()
    assert output["year"] == data["year"]
    no_pressure = output["extreme"]
    assert no_pressure["adopted_method"] == "平均风速倍数法" and no_pressure["multiplier"] == 5
    assert no_pressure["adopted"] == no_pressure["multiplier_standard"]
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={"source_id": data["id"], "density": "1.2", "run_id": run.json()["id"]},
    )
    assert report.status_code == 200, report.text[:400]
    report_doc = Document(BytesIO(report.content))
    paragraphs = [p.text for p in report_doc.paragraphs]
    assert "（1）平均风速倍数法" in paragraphs
    assert not any("风压法" in p or "五日雷暴法" in p for p in paragraphs)
    assert (
        "本节采用平均风速倍数法估算场址 50 年一遇最大风速，"
        "并折算至标准空气密度（1.225 kg/m³）作为机组安全等级初判依据。"
    ) in paragraphs
    summary = next(p for p in paragraphs if p.startswith("根据平均风速倍数法计算结果，推荐"))
    assert "取各方法较大值" not in summary and "综合以上方法" not in summary
    assert f"最大风速取{no_pressure['adopted_site']:.2f}m/s" in summary
    assert f"标准空气密度下为{no_pressure['adopted']:.2f}m/s" in summary
    assert set(extreme_equation_images(report_doc)) == {"(1-1)", "(1-2)"}

    place = "河北省张家口市怀来县"
    lookup = client.get("/api/v1/reports/assessment/pressure-match", params={"place": place}).json()
    assert lookup["station"]["pressure"] == 0.35
    location_options = {
        "source_id": data["id"],
        "density": 1.2,
        "wind_shear_exponent": 0.02,
        "extreme": {"place": place},
    }
    location_run = client.post("/api/v1/reports/assessment/runs", json=location_options)
    location_result = client.get(
        "/api/v1/reports/assessment/runs/" + location_run.json()["id"]
    ).json()["extreme"]["station"]
    assert location_result["pressure"] == 0.35 and location_result["requested_place"] == place

    location_options["extreme"]["pressure_override"] = 0.60
    manual_run = client.post("/api/v1/reports/assessment/runs", json=location_options)
    manual = client.get("/api/v1/reports/assessment/runs/" + manual_run.json()["id"]).json()[
        "extreme"
    ]
    assert manual["station"]["matched_pressure"] == 0.35
    assert manual["station"]["manual"] and manual["adopted"] == pytest.approx(32.731324946)
    manual_word = client.post(
        path + "/export",
        data={**location_options, "extreme": dumps(location_options["extreme"])},
    )
    assert manual_word.status_code == 200
    manual_text = "\n".join(p.text for p in Document(BytesIO(manual_word.content)).paragraphs)
    assert "按工程给定基本风压取值。" in manual_text
    assert "河北怀来站的 0.35 kN/m²" in manual_text
    assert "32.73 m/s" in manual_text
    assert [len(table["rows"]) for table in output["tables"].values()] == [
        13,
        24,
        27,
        16,
        16,
    ]
    for index, table in enumerate(output["tables"].values(), 1):
        assert table["rows"] == [
            [cell.text for cell in row.cells] for row in doc.tables[index].rows[1:]
        ]
    assert [chart["plot"] for chart in output["charts"]] == [
        "monthly",
        "hourly",
        "frequency",
        "rose",
        "rose",
        "weibull",
    ]
    monthly, hourly, frequency, direction, energy, fit = output["charts"]
    assert monthly["rows"][0] == {"period": 1, "mean_speed": 5.0, "power_density": 84.0}
    assert len(hourly["rows"]) == 24 and hourly["rows"][2]["mean_speed"] is None
    assert frequency["fields"] == ["frequency", "energy_frequency"]
    assert direction["rows"][0]["degrees"] == 0
    assert energy["energy"] is True
    assert fit["fit"]["k"] > 0
    alternatives = output["weibull_charts"]
    assert set(alternatives) == {"least-squares", "moments", "energy"}
    for alternate in alternatives.values():
        assert alternate["fit"]["positive_count"] == fit["fit"]["positive_count"]
        assert [row["frequency"] for row in alternate["rows"]] == [
            row["frequency"] for row in fit["rows"]
        ]
    assert alternatives["moments"]["fit"]["k"] != pytest.approx(fit["fit"]["k"])
    assert all("image" not in chart for chart in output["charts"])
    extreme = {
        "pressure_library_id": library["id"],
        "pressure_station_index": 0,
        "multiplier": 5.1,
    }
    options = {
        "source_id": data["id"],
        "density": 1.2,
        "wind_shear_exponent": 0.02,
        "extreme": extreme,
    }
    selected_run = client.post("/api/v1/reports/assessment/runs", json=options)
    selected_result = client.get(
        "/api/v1/reports/assessment/runs/" + selected_run.json()["id"]
    ).json()["extreme"]
    assert selected_result["pressure_standard"] == pytest.approx(28.346158903)
    assert selected_result["pressure_site"] == pytest.approx(28.346158903 * (1.225 / 1.2) ** 0.5)
    assert selected_result["site_speed"] == 25.5
    assert selected_result["multiplier_standard"] == pytest.approx(25.5 * (1.2 / 1.225) ** 0.5)
    assert selected_result["adopted"] == pytest.approx(selected_result["pressure_standard"])
    options["extreme"] = {**extreme, "multiplier": 6}
    selected_run = client.post("/api/v1/reports/assessment/runs", json=options)
    selected_result = client.get(
        "/api/v1/reports/assessment/runs/" + selected_run.json()["id"]
    ).json()["extreme"]
    assert selected_result["adopted"] == selected_result["multiplier_standard"]
    archive_export = client.post(
        path + "/export",
        data={
            **options,
            "extreme": dumps(options["extreme"]),
            "weibull_method": "moments",
        },
    )
    assert archive_export.status_code == 200
    archive_doc = Document(BytesIO(archive_export.content))
    extracted = "\n".join(p.text for p in archive_doc.paragraphs)
    assert any(shape._inline.docPr.get("descr") == "矩估计" for shape in archive_doc.inline_shapes)
    assert "繁峙县" in extracted and "0.45 kN/m²" in extracted and "28.35 m/s" in extracted
    assert "等效参考风速为 28.64 m/s" in extracted
    assert "折算至标准空气密度后为 29.69 m/s" in extracted and "五日雷暴法" not in extracted
    registry = client.get("/api/v1/standards").json()
    transfer = next(m for m in registry["methods"] if m["id"] == "assessment-density-transfer")
    assert transfer["source"] == "GB51096" and "1.225" in transfer["formula"]

    assert (
        client.post(
            path + "/export",
            files={"data": ("short.txt", rows[0] + "\n" + rows[-1])},
            data={"density": "1.2", "extreme": dumps({"pressure_override": 0.45})},
        ).status_code
        == 422
    )


@pytest.mark.usefixtures("sparse_report_fixture")
def test_figure_review_template_binds_location_density_and_extreme_conclusion(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_125m [m/s]\tDirection_125m [Deg]\n"
        b"2025-01-01 00:00\t8\t90\n2025-01-01 01:00\t9\t90\n"
        b"2025-12-31 23:00\t10\t90\n"
    )
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.2/export",
        files={"data": ("wind.txt", raw)},
        data={
            "density": "1.2",
            "lat": "22",
            "lon": "111",
            "alt": "1111",
            "wind_shear_exponent": 0.02,
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert report.status_code == 200, report.text[:500]
    doc = Document(BytesIO(report.content))
    site = next(p for p in doc.paragraphs if p.text.startswith("中尺度数据点位坐标为"))
    assert {r.text for r in site.runs if str(r.font.color.rgb) == "008000"} == {"22", "111", "1111"}
    assert any(p.text == "中尺度数据125m高度处空气密度为1.200kg/m³。" for p in doc.paragraphs)
    summary = next(p for p in doc.paragraphs if p.text.startswith("（4）场址空气密度下"))
    assert "45.00 m/s" in summary.text and "44.54 m/s" in summary.text
    assert "IEC I 类及以上" in summary.text
    assert "IEC I 类及以上" in next(
        p.text for p in doc.paragraphs if p.text.startswith("综合以上方法计算结果")
    )
    assert any(s._inline.docPr.name == "数据选点和场区范围图" for s in doc.inline_shapes)
    for shape in doc.inline_shapes:
        assert shape.width == 5040000
        pic = shape._inline.graphic.graphicData.pic
        assert pic.spPr.xpath("./a:ln/@w") == ["6350"]
        assert pic.spPr.xpath("./a:ln/a:solidFill/a:srgbClr/@val") == ["000000"]
        part = doc.part.related_parts[pic.blipFill.blip.embed]
        with Image.open(BytesIO(part.blob)) as image:
            assert shape.height == round(shape.width * image.height / image.width)
    assert "【0.26】" not in "\n".join(p.text for p in doc.paragraphs)

    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.2/export",
        files={"data": ("wind.txt", raw)},
        data={
            "density": "1.2",
            "hub_height_m": "138",
            "wind_shear_exponent": "0.32",
            "hub_density": "1.198",
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert report.status_code == 200, report.text[:500]
    doc = Document(BytesIO(report.content))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "采用125 m 高度资料，外推至轮毂高度 138 m" in text
    assert "中尺度125m高度处空气密度为1.200kg/m³，138m轮毂高度处空气密度为1.198kg/m³。" in text
    assert "内138m 高度的平均风速" in text
    assert "中尺度数据138m 高度代表年年平均风速为9.29" in text
    assert "【0.26】" not in text
    assert (
        sum(
            run.text == "0.32" and str(run.font.color.rgb) == "008000"
            for para in doc.paragraphs
            for run in para.runs
        )
        == 2
    )

    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.3/export",
        files={"data": ("wind.txt", raw.replace(b"9\t90", b"9\t0").replace(b"10\t90", b"10\t180"))},
        data={
            "density": "1.2",
            "hub_height_m": "138",
            "wind_shear_exponent": "0.32",
            "hub_density": "1.198",
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert report.status_code == 200, report.text[:500]
    doc = Document(BytesIO(report.content))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "整层风切变指数为0.32" in text
    assert "（2）138m高度处空气密度为1.198kg/m³" in text
    assert "主风向为N、E，所列风向频率合计为66.67%" in text
    energy_share = 100 * (10**3 + 9**3) / (8**3 + 9**3 + 10**3)
    assert f"主风能方向为S、N，所列方向的风能频率合计为{energy_share:.2f}%" in text
    assert "（5）风电场138m高度处按当地空气密度估算" in text
    assert "S 类" in text
    assert "【结论主风" not in text
    assert "风功率密度等级及风能资源评价：2 级" in text


@pytest.mark.parametrize("year_count", [1, 2])
@pytest.mark.usefixtures("sparse_report_fixture")
def test_short_assessment_exports_only_the_actual_period(tmp_path, year_count):
    client = TestClient(create_app(tmp_path))
    start = 2022
    rows = ["Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tAir Density [kg/m^3]"]
    rows.append("2021-12-31 23:00\t99\t90\t2.0")
    for year in range(start, start + year_count):
        speed = 4 + (year - start) * 4
        density = 1.1 if year == start else 1.3
        rows.extend(
            [
                f"{year}-01-01 00:00\t{speed}\t90\t{density}",
                f"{year}-06-01 12:00\t{speed + 1}\t0\t",
                f"{year}-12-31 23:00\t{speed + 2}\t180\t{density if year == start else ''}",
            ]
        )
    rows.append(f"{start + year_count}-01-01 00:00\t99\t0\t2.0")
    raw = "\n".join(rows).encode()
    upload = client.post(
        "/api/v1/reports/assessment/files/source", files={"file": ("short.txt", raw)}
    ).json()
    assert upload["window_years"] == year_count
    expected_mean = 5 + 2 * (year_count - 1)
    assert upload["end_year"] == start + year_count - 1 and upload["mean_speed"] == expected_mean
    assert upload["density_period"] == pytest.approx(1.1 if year_count == 1 else 3.5 / 3)
    local = client.app.state.wind_store
    older = {**upload, "coverage_error": "资料未达到20年。"}
    older.pop("window_years")
    legacy = local.put("assessment-files", older)
    refreshed = client.get("/api/v1/reports/assessment/files/source/" + legacy["id"]).json()
    assert refreshed["window_years"] == year_count and refreshed["coverage_error"] is None
    options = {"source_id": upload["id"], "density": upload["density_period"]}
    runs_url = "/api/v1/reports/assessment/runs"
    run = client.post(runs_url, json=options)
    assert run.status_code == 200
    snapshot = client.get(runs_url + "/" + run.json()["id"]).json()
    assert snapshot["window_years"] == year_count
    assert snapshot["interval_minutes"] == 60
    assert len(snapshot["monthly_roses"]["frequency"]) == 12
    assert not snapshot["monthly_roses"]["frequency"][1]
    assert snapshot["analysis_start_year"] == start
    assert snapshot["analysis_end_year"] == upload["end_year"]
    month = snapshot["tables"]["风速和风功率密度月变化图"]
    assert month["rows"][0][1] == f"{expected_mean - 1:.2f}"
    assert month["rows"][-1][1] == f"{expected_mean:.2f}"
    if year_count == 2:
        assert month["rows"][-1][0] == "分析期平均"
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.1.0/export",
        data={
            **options,
            "wind_shear_exponent": 0.02,
            "extreme": dumps({"pressure_override": 0.45}),
        },
    )
    assert report.status_code == 200
    doc = Document(BytesIO(report.content))
    body = "\n".join(p.text for p in doc.paragraphs)
    assert f"共{year_count}个自然年" in body
    assert "长期代表性待补充资料后复核" in body and "近20年" not in body
    assert f"分析期为{start}年1月—{upload['end_year']}年12月" in body
    assert len(doc.tables[0].rows) == year_count + 2
    assert [c.text for c in doc.tables[0].rows[-1].cells] == [
        f"{year_count}年平均",
        f"{expected_mean:.2f}",
        "/",
        "/",
    ]


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_frequency_matches_excel_boundaries_in_preview_and_word(tmp_path):
    client = TestClient(create_app(tmp_path))
    speeds = [0, 0.5, 2.499, 2.5, 2.5, 2.501, 3, 4.5, 24.5, 24.501, 25, 25.5, 25.501, 32]
    records = [f"2023-01-01 {hour:02}:00\t{speed}\t90" for hour, speed in enumerate(speeds)]
    raw = "\n".join(
        [
            "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]",
            *records,
            "2023-12-31 22:00\tNA\t90",
            "2023-12-31 23:00\t32\t90",
        ]
    ).encode()
    speeds.append(32)
    path = "/api/v1/reports/assessment"
    source = client.post(path + "/files/source", files={"file": ("excel-bins.txt", raw)})
    assert source.status_code == 200, source.text
    options = {"source_id": source.json()["id"], "density": 1.108}
    saved = client.post(path + "/runs", json=options)
    assert saved.status_code == 200, saved.text
    run_id = saved.json()["id"]
    result = client.get(f"{path}/runs/{run_id}").json()
    assert result["calculation_version"] == mesoscale_report.ASSESSMENT_CALCULATION_VERSION

    speed_total = len(speeds)
    energy_total = sum(speed**3 for speed in speeds)
    chart = next(chart for chart in result["charts"] if chart["plot"] == "frequency")
    assert [row["bin"] for row in chart["rows"]] == list(range(26))
    table = result["tables"]["风速和风能频率图"]["rows"]
    for row in chart["rows"]:
        center = row["bin"]
        lower, upper = center - 0.5, center + 0.5
        count = sum(lower < speed <= upper for speed in speeds)
        weight = sum(speed**3 for speed in speeds if lower <= speed < upper)
        assert row["frequency"] == pytest.approx(100 * count / speed_total)
        assert row["energy_frequency"] == pytest.approx(100 * weight / energy_total)
        assert table[center] == [
            str(center),
            f"{count / speed_total:.2%}",
            f"{weight / energy_total:.2%}",
        ]

    interval_speed = sum(2.5 < speed <= 25.5 for speed in speeds) / speed_total
    interval_energy = sum(speed**3 for speed in speeds if 2.5 <= speed < 25.5) / energy_total
    assert table[-1] == ["3～25m/s之和", f"{interval_speed:.2%}", f"{interval_energy:.2%}"]
    assert result["fields"]["区间累计时数"] == "8"
    assert result["fields"]["风能频率最高区间"] == "25 m/s 档"
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={**options, "run_id": run_id},
    )
    assert report.status_code == 200, report.text[:400]
    doc = Document(BytesIO(report.content))
    assert [[cell.text for cell in row.cells] for row in doc.tables[3].rows[1:]] == table
    body = "\n".join(p.text for p in doc.paragraphs)
    assert f"3～25 m/s区间风速频率为{interval_speed:.2%}" in body
    assert f"处风速在3m/s～25m/s之间的出现频率占{interval_speed:.2%}" in body
    assert "区间年均有效时数为8h" in body
    assert "风能频率最高的风速区间为25 m/s 档" in body


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_density_reference_and_history_downloads(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        b"2023-01-01 00:00\t5\t90\n"
        b"2023-01-01 01:00\t6\t90\n"
        b"2023-12-31 23:00\t8\t90\n"
    )
    path = "/api/v1/reports/assessment"
    source = client.post(path + "/files/source", files={"file": ("\u4e2d\u5c3a\u5ea6.txt", raw)})
    assert source.status_code == 200, source.text
    source_id = source.json()["id"]
    download = client.get(f"{path}/files/{source_id}/download")
    assert download.content == raw
    assert "%E4%B8%AD%E5%B0%BA%E5%BA%A6.txt" in download.headers["Content-Disposition"]

    options = {
        "source_id": source_id,
        "density": 1.2,
        "density_reference_height_m": 50,
        "hub_height_m": 100,
    }
    run = client.post(path + "/runs", json=options)
    assert run.status_code == 200, run.text
    run_id = run.json()["id"]
    result = client.get(f"{path}/runs/{run_id}").json()
    expected = 1.2 * exp(-0.0001 * 50)
    assert result["density_adjustment"]["hub_density"] == pytest.approx(expected)
    assert result["density_adjustment"]["density_reference_height_m"] == 50
    assert "wind_shear" not in result["extreme"]
    assert result["extreme"]["density"] == pytest.approx(expected)

    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={**options, "run_id": run_id},
    )
    assert report.status_code == 200, report.text[:400]
    paragraphs = [p.text for p in Document(BytesIO(report.content)).paragraphs]
    assert (
        "中尺度50m高度处空气密度为1.200kg/m³，"
        f"推算得到100m轮毂高度处空气密度为{expected:.3f}kg/m³。"
    ) in paragraphs
    report_id = report.headers["X-Assessment-Report-Id"]
    archived = client.get(f"{path}/documents/{report_id}")
    assert archived.status_code == 200
    assert archived.content == report.content


@pytest.mark.usefixtures("sparse_report_fixture")
@pytest.mark.parametrize(
    ("wake_loss", "custom"),
    [
        (0, []),
        (1.25, [{"name": "高海拔结冰折减", "loss": 2.5}, {"name": "限电影响", "loss": 0}]),
    ],
    ids=["standard-only", "additional-losses"],
)
def test_energy_sensitivity_export_updates_table_and_report_text(tmp_path, wake_loss, custom):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        b"2023-01-01 00:00\t5\t90\n"
        b"2023-01-01 01:00\t6\t90\n"
        b"2023-12-31 23:00\t8\t90\n"
    )
    template_bytes, _ = release("mesoscale", "1.3.8")
    template = Document(BytesIO(template_bytes))
    sample = template.tables[-1]
    names = [row.cells[0].text for row in sample.rows[2:-2]]
    losses = [2.37, 5.25, 6, 1.8, 2.35, 4.4, wake_loss, 0, 5, 1.62]
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={
            "data": ("wind.txt", raw),
            "energy": (
                "发电量.csv",
                "序号,尾流后理论年发电量(MWh),单机容量(MW)\nF01,10000,5".encode(),
            ),
        },
        data={
            "density": 1.2,
            "energy_sensitivity": dumps(
                {"standard": dict(zip(names, losses, strict=True)), "custom": custom}
            ),
        },
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    table = doc.tables[-1]
    assert table._tbl.xpath("./w:tblPr/w:tblW/@w:w | ./w:tblPr/w:tblW/@w:type") == ["5000", "pct"]
    assert table._tbl.xpath("./w:tblPr/w:tblLayout/@w:type") == ["autofit"]
    assert table.alignment == WD_TABLE_ALIGNMENT.CENTER
    assert [[cell.text for cell in row.cells] for row in table.rows[:2]] == [
        [cell.text for cell in row.cells] for row in sample.rows[:2]
    ]
    for row, name, loss in zip(table.rows[2 : 2 + len(names)], names, losses, strict=True):
        assert row.cells[0].text == name
        expected = []
        for change in (0, 1, -1):
            expected.extend([f"{loss + change:.2f}%", f"{100 - loss - change:.2f}%"])
        assert [cell.text for cell in row.cells[1:]] == expected
    wake = table.rows[names.index("尾流折减修正") + 2].cells
    if not wake_loss:
        assert [cell.text for cell in wake[-2:]] == ["-1.00%", "101.00%"]
    added_rows = table.rows[2 + len(names) : -2]
    assert [[cell.text for cell in row.cells] for row in added_rows] == (
        [
            ["高海拔结冰折减", "2.50%", "97.50%", "3.50%", "96.50%", "1.50%", "98.50%"],
            ["限电影响", "0.00%", "100.00%", "1.00%", "99.00%", "-1.00%", "101.00%"],
        ]
        if custom
        else []
    )
    all_losses = losses + [item["loss"] for item in custom]
    totals = [100 * prod((100 - loss - shift) / 100 for loss in all_losses) for shift in (0, 1, -1)]
    assert [table.rows[-2].cells[i].text for i in (2, 3, 5)] == [
        f"{value:.2f}%" for value in totals
    ]
    impact = " ~ ".join(f"{(value / totals[0] - 1) * 100:.2f}%" for value in totals[1:])
    assert table.rows[-1].cells[-1].text == impact
    assert table.rows[-1].cells[0].text == "不确定因素影响能量损失的范围"
    assert "".join(table.rows[-1]._tr.xpath(".//w:t/text()")).count(impact) == 1
    value_cells = [
        *table.rows[2].cells[1:],
        *(cell for row in added_rows for cell in row.cells),
        table.rows[-1].cells[-1],
    ]
    assert all(
        str(run.font.color.rgb) == "008000" and run.font.highlight_color is None
        for cell in value_cells
        for paragraph in cell.paragraphs
        for run in paragraph.runs
        if run.text
    )
    paragraphs = list(doc.paragraphs)
    intro = next(
        i for i, p in enumerate(paragraphs) if p.text.startswith("根据各风机发电量估算表和采用")
    )
    head = next(i for i, p in enumerate(paragraphs) if p.text.startswith("（1）空气密度修正："))
    reductions = paragraphs[head:intro]
    assert len(reductions) == 11 + len(custom)
    for index, paragraph in enumerate(reductions, 1):
        assert paragraph.text.startswith(f"（{index}）")
        assert "自定义" not in paragraph.text and "手动" not in paragraph.text
    for index, field, ending in (
        (2, "2.37", "%考虑。"),
        (3, "94.75", "%。"),
        (4, "94", "%进行修正。"),
        (5, "1.8", "%考虑。"),
        (6, "2.35", "%折减。"),
        (7, "4.4", "%考虑。"),
        (9, "0", "%考虑。"),
        (10, "5", "%考虑。"),
        (11, "1.62", "%折减。"),
    ):
        paragraph = reductions[index - 1]
        assert paragraph.text.endswith(field + ending)
        run = next(r for r in paragraph.runs if r.text == field)
        assert is_green(run._r) and run.font.name == "Times New Roman"
    assert reductions[7].text == (
        "（8）尾流折减修正：结合场址机组排布及尾流影响，尾流折减按1.25%考虑。"
        if wake_loss
        else "（8）尾流折减修正：软件计算时已考虑了风机间的尾流影响，因此无需再对尾流进行折减。"
    )
    if custom:
        template_wake = next(
            p for p in template.paragraphs if p.text.startswith("（8）尾流折减修正：")
        )
        wake_number = next(r for r in reductions[7].runs if r.text == "1.25")
        assert is_green(wake_number._r)
        assert reductions[7].runs[0].font.size == template_wake.runs[0].font.size
        expected = [
            "（12）高海拔结冰折减：结合本工程实际情况，按2.5%折减。",
            "（13）限电影响：结合本工程实际情况，本阶段暂不计折减（按0%考虑）。",
        ]
        for p, item, text in zip(reductions[11:], custom, expected, strict=True):
            assert p.text == text
            assert p._p.pPr.xml == reductions[10]._p.pPr.xml
            green = {r.text for r in p.runs if is_green(r._r)}
            assert green == {item["name"], f"{item['loss']:g}"}
            name = next(r for r in p.runs if r.text == item["name"])
            assert name._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]
            assert all(r.font.size.pt == 12 and r.font.name == "Times New Roman" for r in p.runs)
    summary = paragraphs[intro + 1].text
    assert f"综合修正系数取{totals[0]:.2f}%" in summary
    assert f"年上网电量为{10 * totals[0]:.2f}万kWh" in summary
    body_range = next(
        p for p in paragraphs if p.text.startswith("发电量不确定因素的敏感性分析结果见下表")
    )
    assert body_range.text == f"发电量不确定因素的敏感性分析结果见下表。影响范围为 {impact}。"
    assert "".join(r.text for r in body_range.runs if is_green(r._r)).strip() == impact
    assert any(p.text == "表2.3-2 不确定因素对发电量影响分析" for p in paragraphs)
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert "发电量敏感性样例表需替换并复核" not in review["yellow"]


def test_sensitivity_table_wraps_a_long_uninterrupted_custom_name(tmp_path):
    client = TestClient(create_app(tmp_path))
    payload, _ = release("mesoscale", "1.3.8")
    template = Document(BytesIO(payload))
    factors = [row.cells[0].text for row in template.tables[-1].rows[2:-2]]
    name = "W" * 80
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        files={"data": ("wind.txt", assessment_word_source([(2025, 7)]))},
        data={
            "density": "1.2",
            "energy_sensitivity": dumps(
                {
                    "standard": dict.fromkeys(factors, 3),
                    "custom": [{"name": name, "loss": 2.5}],
                }
            ),
        },
    )
    assert response.status_code == 200, response.text[:400]
    report = Document(BytesIO(response.content))
    row = report.tables[-1].rows[-3]
    assert "\u200b" in row.cells[0].text
    assert row.cells[0].text.replace("\u200b", "") == name
    assert row.cells[1].text == "2.50%"
    assert any(p.text.startswith(f"（12）{name}：") for p in report.paragraphs)


def test_energy_sensitivity_report_without_configuration_keeps_examples(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = assessment_word_source([(2025, 7)])
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", raw)},
        data={"density": 1.2},
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    sample_bytes, _ = release("mesoscale", "1.3.8")
    sample_table = Document(BytesIO(sample_bytes)).tables[-1]
    assert [[cell.text for cell in row.cells] for row in doc.tables[-1].rows] == [
        [cell.text for cell in row.cells] for row in sample_table.rows
    ]
    paragraphs = doc.paragraphs
    installation = next(p for p in paragraphs if "本期规划建设" in p.text)
    plans = [p for p in paragraphs if p.text.startswith("本项目风力发电机组布置方案为")]
    theory = next(p for p in paragraphs if p.text.startswith("理论年发电量需结合"))
    assert (
        "本期规划建设【规划容量】MW，采用【规划台数】台单机容量为【单机容量】MW"
        in installation.text
    )
    assert len(plans) == 2
    assert all("【机组布置方案】" in p.text for p in plans)
    assert "【发电量模型、机型及功率曲线待补充】" in theory.text
    for p in (installation, *plans, theory):
        assert any(r.text and r.font.highlight_color == WD_COLOR_INDEX.YELLOW for r in p.runs)
    body_range = next(
        p for p in paragraphs if p.text.startswith("发电量不确定因素的敏感性分析结果见下表")
    )
    assert body_range.text.endswith("影响范围为【-7.4%~8.1%】。")
    assert any(r.text and r.font.highlight_color == WD_COLOR_INDEX.YELLOW for r in body_range.runs)
    caption = next(p for p in paragraphs if p.text.startswith("表2.3-2 不确定因素对发电量影响分析"))
    assert caption.text.endswith("【现有数据为原样稿示例】")
    assert any(r.text and r.font.highlight_color == WD_COLOR_INDEX.YELLOW for r in caption.runs)
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert "发电量敏感性样例表需替换并复核" in review["yellow"]
    head = next(i for i, p in enumerate(paragraphs) if p.text.startswith("（1）空气密度修正："))
    reductions = paragraphs[head : head + 11]
    assert all("【" not in p.text for p in reductions)
    assert reductions[1].text.endswith("能量损失按4.11%考虑。")
    assert reductions[2].text.endswith("风机的可利用率为96%。")
    assert reductions[-1].text.endswith("风资源不确定性按2%折减。")
    assert paragraphs[head + 11].text.startswith("根据各风机发电量估算表和采用")


@pytest.mark.usefixtures("sparse_report_fixture")
def test_ten_minute_assessment_uses_native_samples_and_real_hours(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        b"2023-01-01 00:00\t4\t0\n"
        b"2023-01-01 00:10\t5\t90\n"
        b"2023-01-01 00:20\t6\t90\n"
        b"2023-12-31 23:50\t8.024\t180\n"
    )
    source = client.post(
        "/api/v1/reports/assessment/files/source", files={"file": ("10min.txt", raw)}
    ).json()
    assert source["interval_minutes"] == 10 and source["window_years"] == 1
    options = {"source_id": source["id"], "density": 1.2}
    path = "/api/v1/reports/assessment/runs"
    saved = client.post(path, json=options)
    assert saved.status_code == 200
    output = client.get(path + "/" + saved.json()["id"]).json()
    assert output["fields"]["时间步长"] == "10 min"
    assert output["fields"]["区间累计时数"] == "0.67"
    assert output["extreme"]["mean_speed"] == pytest.approx(5.756)
    assert output["extreme"]["mean_speed_used"] == 5.76
    assert output["extreme"]["site_speed"] == pytest.approx(28.8)
    fit = next(chart["fit"] for chart in output["charts"] if chart["plot"] == "weibull")
    assert fit["positive_count"] == 4
    jan = output["monthly_roses"]
    assert jan["frequency"][0][4]["frequency"] == pytest.approx(200 / 3)
    assert jan["energy_frequency"][0][4]["energy_frequency"] == pytest.approx(
        100 * (5**3 + 6**3) / (4**3 + 5**3 + 6**3)
    )


@pytest.mark.usefixtures("sparse_report_fixture")
def test_selected_natural_year_is_shared_by_results_and_word(tmp_path):
    client = TestClient(create_app(tmp_path))
    rows = ["Date & Time Stamp\tCH1Anem125m m/s\tCH2Vane125m Deg"]
    for year in range(2003, 2023):
        speed = 8 if year == 2004 else 5
        rows.extend(f"{year}/{month:02}/01 00:00\t{speed}\t0" for month in range(1, 13))
        rows.append(f"{year}/12/31 23:00\t{speed}\t90")
    source = client.post(
        "/api/v1/reports/assessment/files/source",
        files={"file": ("greenwich.txt", "\n".join(rows).encode())},
    ).json()
    assert source["year"] == 2003
    options = {"source_id": source["id"], "density": 1.2, "analysis_year": 2004}
    run_url = "/api/v1/reports/assessment/runs"
    run = client.post(run_url, json=options)
    assert run.status_code == 200
    result = client.get(run_url + "/" + run.json()["id"]).json()
    assert result["year"] == 2004
    assert result["tables"]["风速和风功率密度月变化图"]["rows"][0][1] == "8.00"
    export_url = "/api/v1/reports/templates/mesoscale/1.0.0/export"
    export_options = {
        **options,
        "wind_shear_exponent": 0.02,
        "extreme": dumps({"pressure_override": 0.45}),
    }
    word = client.post(export_url, data=export_options)
    assert word.status_code == 200
    report = Document(BytesIO(word.content))
    assert report.tables[1].rows[1].cells[1].text == "8.00"
    assert "经综合比选确定" in "".join(p.text for p in report.paragraphs)
    assert_clean_assessment_wording(report)
    assert (
        client.post(export_url, data={**export_options, "run_id": run.json()["id"]}).status_code
        == 422
    )
    options["wind_shear_exponent"] = 0.02
    options["extreme"] = {"pressure_override": 0.45}
    matching_run = client.post(run_url, json=options)
    assert matching_run.status_code == 200
    assert (
        client.post(
            export_url, data={**export_options, "run_id": matching_run.json()["id"]}
        ).status_code
        == 200
    )
    options["analysis_year"] = 2023
    assert client.post(run_url, json=options).status_code == 422
    assert (
        client.post(
            export_url, data={**options, "extreme": dumps({"pressure_override": 0.45})}
        ).status_code
        == 422
    )


@pytest.mark.usefixtures("sparse_report_fixture")
def test_five_day_thunderstorm_automatically_uses_hourly_observations(tmp_path):
    client = TestClient(create_app(tmp_path))
    path = "/api/v1/reports/assessment"
    hourly = (
        "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        "2023-01-01 00:00\t4\t0\n2023-01-01 01:00\t6\t90\n2023-12-31 23:00\t5\t90\n"
    )
    source = client.post(path + "/files/source", files={"file": ("hourly.txt", hourly)}).json()
    options = {
        "source_id": source["id"],
        "density": 1.2,
        "wind_shear_exponent": 0.02,
        "extreme": {"pressure_override": 0.45},
    }
    incomplete = client.post(path + "/runs", json=options)
    assert incomplete.status_code == 200
    incomplete_id = incomplete.json()["id"]
    assert client.get(f"{path}/runs/{incomplete_id}").json()["extreme"]["thunderstorm"] is None

    beginning = datetime(2023, 1, 1)
    step = timedelta(hours=1)
    block_sizes = [17 + index % 12 for index in range(73)]
    measured = "\n".join(
        ["Date/Time\tSpeed_100m [m/s]"]
        + [
            f"{beginning + index * step:%Y-%m-%d %H:%M}\t{value}"
            for block, value in enumerate(block_sizes)
            for index in range(block * 120, (block + 1) * 120)
        ]
    )
    upload = client.post(
        path + "/files/thunderstorm", files={"file": ("hourly-storm.txt", measured)}
    )
    assert upload.status_code == 200, upload.text
    c1, c2 = 1.187907, 0.555403
    main = "\n".join(
        line + ("\tDirection_100m [Deg]" if index == 0 else "\t90")
        for index, line in enumerate(measured.splitlines())
    )
    main_upload = client.post(path + "/files/source", files={"file": ("hourly.txt", main)})
    assert main_upload.status_code == 200, main_upload.text
    automatic = client.post(path + "/runs", json={**options, "source_id": main_upload.json()["id"]})
    assert automatic.status_code == 200, automatic.text
    auto_extreme = client.get(f"{path}/runs/{automatic.json()['id']}").json()["extreme"]
    options["extreme"]["thunderstorm"] = {"source_id": upload.json()["id"]}
    response = client.post(path + "/runs", json=options)
    assert response.status_code == 200, response.text
    extreme = client.get(f"{path}/runs/{response.json()['id']}").json()["extreme"]
    alpha = c1 / stdev(block_sizes)
    site_speed = mean(block_sizes) - c2 / alpha - log(-log1p(-1 / (50 * 73))) / alpha
    assert extreme["thunderstorm"]["site_speed"] == pytest.approx(site_speed)
    assert extreme["thunderstorm"]["sample_size"] == 73
    assert (extreme["thunderstorm"]["c1"], extreme["thunderstorm"]["c2"]) == (c1, c2)
    assert auto_extreme["thunderstorm"] == extreme["thunderstorm"]
    assert extreme["adopted_method"] == "五日雷暴法"
    assert extreme["adopted"] == pytest.approx(site_speed * sqrt(1.2 / 1.225))
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.0/export",
        data={**options, "extreme": dumps(options["extreme"])},
    )
    assert report.status_code == 200
    short_doc = Document(BytesIO(report.content))
    paragraphs = [p.text for p in short_doc.paragraphs]
    assert "（3）五日雷暴法【勾选并完成计算时输出本小节】" in paragraphs
    assert not any("近20年" in paragraph for paragraph in paragraphs)
    assert not any(
        shape._inline.docPr.name == "近20年平均风速图" for shape in short_doc.inline_shapes
    )
    assert [[c.text for c in row.cells] for row in short_doc.tables[0].rows[1:]] == [
        ["2023", "5.00", "/", "/"],
        ["1年平均", "5.00", "/", "/"],
    ]
    assert any(
        f"50 年一遇最大风速取 {extreme['adopted']:.2f} m/s" in paragraph for paragraph in paragraphs
    )
    revised = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={**options, "extreme": dumps(options["extreme"])},
    )
    assert revised.status_code == 200, revised.text[:400]
    revised_doc = Document(BytesIO(revised.content))
    revised_text = [p.text for p in revised_doc.paragraphs]
    assert {"（1）风压法", "（2）平均风速倍数法", "（3）五日雷暴法"} <= set(revised_text)
    assert (
        "本节采用多种方法估算场址 50 年一遇最大风速，各方法结果统一换算至场址空气密度下进行比选，"
        "并折算至标准空气密度（1.225 kg/m³）作为机组安全等级初判依据。"
    ) in revised_text
    assert not any("【勾选并完成计算时输出本小节】" in text for text in revised_text)
    assert any("查询到【地区】50 年一遇基本风压为0.45kN/m²" in text for text in revised_text)
    assert any(
        text.startswith("平均风速倍数法根据轮毂高度年平均风速及威布尔形状参数 k")
        for text in revised_text
    )
    assert any("Vave 为轮毂高度年平均风速" in text for text in revised_text)
    assert any(text.startswith("按式（1-4）及式（1-5）计算") for text in revised_text)
    assert any("选取分析年度每 5 天 1 h 平均风速" in text for text in revised_text)
    assert any("采用极值Ⅰ型概率分布推求" in text for text in revised_text)
    assert any("C₁＝1.187907，C₂＝0.555403" in text for text in revised_text)
    summary = next(text for text in revised_text if text.startswith("综合以上方法计算结果"))
    assert "取各方法较大值" in summary
    assert f"最大风速取{extreme['adopted_site']:.2f}m/s" in summary
    assert f"标准空气密度下为{extreme['adopted']:.2f}m/s" in summary
    assert any(text.startswith("鉴于本阶段实测资料有限") for text in revised_text)
    conclusion = next(text for text in revised_text if text.startswith("⑥ 风电场100m 高度处"))
    assert f"按场址空气密度估算的 50 年一遇最大风速为{extreme['adopted_site']:.2f}m/s" in conclusion
    assert f"折算至标准空气密度后为{extreme['adopted']:.2f}m/s" in conclusion
    template, _ = release("mesoscale", "1.3.8")
    assert extreme_equation_images(revised_doc) == extreme_equation_images(
        Document(BytesIO(template))
    )

    without_pressure = {"thunderstorm": options["extreme"]["thunderstorm"], "place": "未知县"}
    no_pressure_run = client.post(path + "/runs", json={**options, "extreme": without_pressure})
    assert no_pressure_run.status_code == 200, no_pressure_run.text
    no_pressure_extreme = client.get(f"{path}/runs/{no_pressure_run.json()['id']}").json()[
        "extreme"
    ]
    assert no_pressure_extreme["adopted_method"] == "五日雷暴法"
    no_pressure_report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={**options, "extreme": dumps(without_pressure)},
    )
    assert no_pressure_report.status_code == 200, no_pressure_report.text[:400]
    no_pressure_doc = Document(BytesIO(no_pressure_report.content))
    assert any(p.text == "（2）五日雷暴法" for p in no_pressure_doc.paragraphs)
    assert all("风压法" not in p.text for p in no_pressure_doc.paragraphs)
    assert any(p.text.startswith("本节采用多种方法估算场址") for p in no_pressure_doc.paragraphs)
    assert any("取各方法较大值" in p.text for p in no_pressure_doc.paragraphs)
    assert set(extreme_equation_images(no_pressure_doc)) == {f"(1-{n})" for n in range(1, 5)}

    two_years = hourly + hourly[hourly.index("\n") + 1 :].replace("2023", "2022")
    source = client.post(path + "/files/source", files={"file": ("two-years.txt", two_years)})
    assert source.status_code == 200 and source.json()["window_years"] == 2
    options["source_id"] = source.json()["id"]
    response = client.post(path + "/runs", json=options)
    assert response.status_code == 200, response.text
    combined = client.get(f"{path}/runs/{response.json()['id']}").json()
    assert combined["analysis_start_year"] == 2022
    assert combined["analysis_end_year"] == combined["extreme"]["thunderstorm"]["year"] == 2023
    assert combined["fields"]["区间累计时数"] == "3"
    mismatch = client.post(
        path + "/files/source",
        files={"file": ("different-height.txt", hourly.replace("100m", "125m"))},
    )
    assert mismatch.status_code == 200
    options["source_id"] = mismatch.json()["id"]
    response = client.post(path + "/runs", json=options)
    assert response.status_code == 422
    assert "源风速层 125 m 一致" in response.json()["detail"]


@pytest.mark.parametrize(
    ("header", "data", "height"),
    [
        (
            b"Created 2026/11/13 00:15 by Windographer 4.0.2\r\n\r\n"
            b"Date/Time\tDirection_100m [\xb0]\tSpeed_100m [m/s]\t",
            b"2022-01-01 00:00\t231.304\t8.576",
            "100",
        ),
        (
            b"Date & Time Stamp\tCH1Anem125m m/s\tCH1SD\tCH1Max\tCH1Min\t"
            b"CH2Vane125m Deg\tCH2SD\tCH2Max\tCH2Min",
            b"2022/01/01 00:00\t8.576\t1\t12\t2\t231.304\t5\t250\t120",
            "125",
        ),
    ],
)
def test_hourly_report_recognizes_both_source_formats(header, data, height):
    detected_height, records = hourly_records(header + b"\n" + data)
    assert detected_height == height
    assert list(records.values()) == [(8.576, 231.304)]


@pytest.mark.parametrize("header_line", [5, 10, 11, 12, 13, 14])
def test_assessment_searches_only_first_thirteen_lines_for_header(tmp_path, header_line):
    preamble = ["Date created,2026-11-27", "Air Density = 1.078 kg/m^3"]
    raw = "\n".join(
        [
            *preamble,
            *([""] * (header_line - 1 - len(preamble))),
            "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]",
            "2025-01-01 00:00\t5\t90",
        ]
    ).encode()
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/assessment/files/source", files={"file": ("wind.txt", raw)}
    )
    if header_line == 14:
        assert response.status_code == 422
        assert "前 13 行未找到测风表头" in response.json()["detail"]
    else:
        assert response.status_code == 200, response.text
        assert response.json()["height"] == 100
        assert response.json()["density_constant"] == 1.078


def test_hourly_report_does_not_pair_different_heights():
    raw = b"Date/Time\tSpeed_100m [m/s]\tDirection_125m [Deg]\n2022-01-01 00:00\t4\t90"
    with pytest.raises(CalculationError, match="高度不同"):
        hourly_records(raw)


@pytest.mark.parametrize("height", [50, 100])
@pytest.mark.parametrize("separator", ["\t", "  "])
def test_assessment_reads_solarwind_direction_height_without_metre_suffix(
    tmp_path, height, separator
):
    raw = (
        "\n" * 10 + f"Date/time [UTC]\tSpeed_{height}m [m/s]\tDirection_{height} [degrees]\t"
        "Temperature_2m [degrees C]\tPressure_0m [kPa]\n"
        + separator.join(("2025-01-01T00:00:00", "5", "90", "10", "89.9"))
        + "\n"
        + separator.join(("2025-01-01T01:00:00", "6", "100", "11", "89.9"))
    ).encode()
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/assessment/files/source", files={"file": ("wind.txt", raw)}
    )
    assert response.status_code == 200, response.text
    assert response.json()["height"] == height
    assert list(hourly_records(raw)[1].values()) == [(5, 90), (6, 100)]
    mismatched = raw.replace(f"Direction_{height} [".encode(), b"Direction_125 [")
    with pytest.raises(CalculationError, match="高度不同"):
        hourly_records(mismatched)
    if separator == "  ":
        missing = raw.replace(b"  6  100", b"  100")
        with pytest.raises(CalculationError, match="第 13 行"):
            hourly_records(missing)


def test_assessment_recognizes_density_per_natural_year_without_requiring_valid_density_rows():
    raw = (
        "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tAir_Density_100m [kg/m³]\n"
        "2021-12-31 23:00\t4\t90\t1.08\n"
        "2022-01-01 00:00\t5\t95\t1.20\n"
        "2022-01-01 01:00\t6\t96\t1.24\n"
        "2022-01-01 02:00\t7\t97\t-999\n"
        "2022-01-01 03:00\t8\t98\t"
    ).encode()
    source = assessment_source(raw)
    assert source["density_by_year"] == {"2021": 1.08, "2022": pytest.approx(1.22)}
    assert source["density_constant"] is None
    assert source["last"] == "2022-01-01T03:00:00"


def test_assessment_uses_explicit_density_metadata_but_not_pressure_and_temperature():
    raw = (
        "Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tPressure_0m [kPa]"
        "\tTemperature_2m [°C]\n2022-01-01 00:00\t4\t90\t89.9\t4.1"
    ).encode()
    source = assessment_source(raw)
    assert source["density_by_year"] == {}
    assert source["density_constant"] is None
    assert assessment_source(b"Air Density = 1.078 kg/m^3\n" + raw)["density_constant"] == 1.078
    assert assessment_source("空气密度（kg/m³）：1.08\n".encode() + raw)["density_constant"] == 1.08


@pytest.mark.parametrize(
    ("preamble", "filename", "coordinates", "origin"),
    [
        (
            "Latitude: 31.75\nLongitude：93.00",
            "3_E106.50_N27.75_T20261019105602.txt",
            {"lat": 31.75, "lon": 93.0},
            "metadata",
        ),
        (
            "Latitude = N 27.75\nLongitude = 106.50° W",
            "",
            {"lat": 27.75, "lon": -106.5},
            "metadata",
        ),
        ("Latitude: 90.1", "3_S27.75_W106.50.txt", {"lat": -27.75, "lon": -106.5}, "filename"),
        ("Latitude: 31", "ERA5_T20261019105602_100m.txt", {}, None),
        ("", "E181_N27.75.txt", {}, None),
        ("", "E106.50_E27.75.txt", {}, None),
    ],
)
def test_assessment_coordinate_source_priority_and_bounds(preamble, filename, coordinates, origin):
    assert source_coordinates(preamble, filename) == (coordinates, origin)


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_coordinates_flow_through_upload_existing_source_and_word(tmp_path):
    app = create_app(tmp_path)
    client = TestClient(app)
    path = "/api/v1/reports/assessment/files/source"
    filename = "3_E106.50_N27.75_T20261019105602.txt"
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\n"
        b"2025-01-01 00:00\t4\t90\n2025-01-01 01:00\t6\t150\n2025-12-31 23:00\t5\t90"
    )
    upload = client.post(path, files={"file": (filename, raw)})
    assert upload.status_code == 200, upload.text
    store = app.state.wind_store
    older = store.put(
        "assessment-files", {"name": filename, "kind": "source", "sha256": store.original(raw)}
    )
    for source in (upload.json(), client.get(path + "/" + older["id"]).json()):
        assert source["coordinates"] == {"lat": 27.75, "lon": 106.5}
        assert source["coordinates_source"] == "filename"
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={"source_id": older["id"], "density": "1.2", "lon": "106.55"},
    )
    assert report.status_code == 200, report.text[:400]
    assert any(
        "中尺度数据点位坐标为27.75°、106.55°" in paragraph.text
        for paragraph in Document(BytesIO(report.content)).paragraphs
    )


def test_assessment_source_lookup_recognizes_density_in_older_upload(tmp_path):
    app = create_app(tmp_path)
    client = TestClient(app)
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tRho [kg/m3]\n"
        b"2022-01-01 00:00\t4\t90\t1.09"
    )
    store = app.state.wind_store
    saved = store.put(
        "assessment-files",
        {
            "kind": "source",
            "name": "legacy.txt",
            "sha256": store.original(raw),
        },
    )
    response = client.get("/api/v1/reports/assessment/files/source/" + saved["id"])
    assert response.status_code == 200
    assert response.json()["density_by_year"] == {"2022": 1.09}


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_uses_highest_populated_layer_for_grade_and_hub_density(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = (
        b"Date/Time\tSpeed_100m [m/s]\tDirection_100m [Deg]\tSpeed_120m [m/s]\t"
        b"Direction_120m [Deg]\tSpeed_125m [m/s]\tDirection_125m [Deg]\t"
        b"Air Density_120m [kg/m3]\tAir Temperature_120m [K]\n"
        b"2025-01-01 00:00\t4\t90\t7\t90\t\t\t1.211\t288.15\n"
        b"2025-01-01 01:00\t5\t90\t8\t90\t\t\t1.211\t288.15\n"
        b"2025-12-31 23:00\t6\t90\t9\t90\t\t\t1.211\t288.15\n"
    )
    path = "/api/v1/reports/assessment"
    response = client.post(path + "/files/source", files={"file": ("wind.txt", raw)})
    assert response.status_code == 200, response.text
    source = response.json()
    assert source["height"] == 120
    assert source["density_period"] == pytest.approx(1.211)
    assert source["temperature_period"] == pytest.approx(15)
    options = {"source_id": source["id"], "density": 1.211, "hub_height_m": 125}
    missing_shear = client.post(path + "/runs", json=options)
    assert missing_shear.status_code == 422 and "风切变指数" in missing_shear.json()["detail"]
    options["wind_shear_exponent"] = 0.2
    estimated_run = client.post(path + "/runs", json=options)
    assert estimated_run.status_code == 200, estimated_run.text
    estimated = client.get(f"{path}/runs/{estimated_run.json()['id']}").json()
    expected_density = 1.211 * exp(-0.0001 * (125 - 120))
    assert estimated["density_adjustment"]["density_source"] == "height_exponential"
    assert estimated["extreme"]["density"] == pytest.approx(expected_density)
    estimate_report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export",
        data={**options, "run_id": estimated_run.json()["id"]},
    )
    assert estimate_report.status_code == 200
    estimate_doc = Document(BytesIO(estimate_report.content))
    assert any(
        f"推算得到125m轮毂高度处空气密度为{expected_density:.3f}" in p.text
        for p in estimate_doc.paragraphs
    )
    options["hub_density"] = 1.18
    response = client.post(path + "/runs", json=options)
    assert response.status_code == 200, response.text
    output = client.get(f"{path}/runs/{response.json()['id']}").json()
    adjustment = output["density_adjustment"]
    assert adjustment["hub_density"] == pytest.approx(1.18)
    assert adjustment["density_source"] == "manual"
    assert output["extreme"]["density"] == adjustment["hub_density"]
    assert output["extreme"]["mean_speed"] == pytest.approx(8 * (125 / 120) ** 0.2)
    assert output["extreme"]["site_speed"] == pytest.approx(8.07 * 5)
    assert output["power_density_grade"]["height_m"] == 120
    assert output["power_density_grade"]["grade"] == "2"
    assert output["power_density_grade"]["power_density"] == pytest.approx(319.704)
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.2.0/export",
        data={**options, "extreme": dumps({"pressure_override": 0.45})},
    )
    assert report.status_code == 200
    paragraphs = [p.text for p in Document(BytesIO(report.content)).paragraphs]
    assert any("轮毂高度 125 m 处空气密度为 1.180 kg/m³" in p for p in paragraphs)
    assert any("场址风功率密度等级及风能资源评价：2 级。" == p for p in paragraphs)
    no_temperature = raw.replace(b"288.15", b"")
    source = client.post(
        path + "/files/source", files={"file": ("no-temp.txt", no_temperature)}
    ).json()
    options["source_id"] = source["id"]
    assert client.post(path + "/runs", json=options).status_code == 200


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_extrapolates_power_grade_to_120m_only_without_an_available_layer(tmp_path):
    client = TestClient(create_app(tmp_path))
    path = "/api/v1/reports/assessment"
    header = "Date/Time\tSpeed_150m [m/s]\tDirection_150m [Deg]"
    rows = ["2025-01-01 00:00\t9\t90", "2025-01-01 01:00\t10\t90", "2025-12-31 23:00\t11\t90"]

    def upload(lines):
        response = client.post(
            path + "/files/source", files={"file": ("wind.txt", "\n".join(lines))}
        )
        assert response.status_code == 200, response.text
        return response.json()["id"]

    def run(options):
        response = client.post(path + "/runs", json=options)
        assert response.status_code == 200, response.text
        run_id = response.json()["id"]
        return run_id, client.get(f"{path}/runs/{run_id}").json()

    source_id = upload([header, *rows])
    options = {"source_id": source_id, "density": 1.05, "hub_height_m": 150, "hub_density": 0.7}
    _, no_shear = run(options)
    assert no_shear["power_density_grade"]["manual_review"] is True

    options["wind_shear_exponent"] = 0.2
    run_id, result = run(options)
    grade = result["power_density_grade"]
    expected_density = 1.05 * exp(-0.0001 * (120 - 150))
    expected_factor = (120 / 150) ** 0.2
    expected_power = mean(0.5 * expected_density * (v * expected_factor) ** 3 for v in (9, 10, 11))
    assert grade["method"] == "height_extrapolation"
    assert grade["height_m"] == 120
    assert grade["mean_speed_m_s"] == pytest.approx(10 * expected_factor)
    assert grade["density_kg_m3"] == pytest.approx(expected_density)
    assert grade["power_density"] == pytest.approx(expected_power)
    assert grade["grade"] == "3"
    report = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export", data={**options, "run_id": run_id}
    )
    assert report.status_code == 200, report.text[:400]
    assert any(
        "风功率密度等级及风能资源评价：3 级" in p.text
        for p in Document(BytesIO(report.content)).paragraphs
    )

    lower_layer = "\tSpeed_120m [m/s]\tDirection_120m [Deg]\tAir Density_120m [kg/m3]"
    measured_source = upload([header + lower_layer, *(f"{row}\t8\t90\t1.2" for row in rows)])
    _, measured = run({**options, "source_id": measured_source})
    assert measured["power_density_grade"]["power_density"] == pytest.approx(0.5 * 1.2 * 8**3)
    assert "method" not in measured["power_density_grade"]

    _, lower_hub = run({**options, "hub_height_m": 110})
    assert lower_hub["power_density_grade"]["height_m"] == 110
    assert "method" not in lower_hub["power_density_grade"]


@pytest.mark.parametrize(
    ("height", "power_density", "grade"),
    [
        (100, 409.99, "2"),
        (100, 410, "3"),
        (110, 430, "3"),
        (120, 2750, "7"),
        (120, 2750.1, None),
        (125, 450, "3"),
        (160, 300, "2"),
        (9, 100, None),
    ],
)
def test_assessment_power_density_grade_boundaries(height, power_density, grade):
    assert classify_power_density(height, power_density)["grade"] == grade


def test_export_review_reflects_report_marks(tmp_path):
    client = TestClient(create_app(tmp_path))
    rows = ["Date/Time\tSpeed_125m [m/s]\tDirection_125m [Deg]"]
    for year in range(2000, 2010):
        stamp = datetime(year, 1, 1)
        while stamp.year == year:
            rows.append(f"{stamp:%Y-%m-%d %H:%M}\t{5 + stamp.hour % 3}\t90")
            stamp += timedelta(hours=1)
    source = client.post(
        "/api/v1/reports/assessment/files/source",
        files={"file": ("reference.txt", "\n".join(rows).encode())},
    ).json()
    options = {"source_id": source["id"], "density": 1.2, "hub_height_m": 125}
    run = client.post("/api/v1/reports/assessment/runs", json=options)
    assert run.status_code == 200
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        data={**options, "run_id": run.json()["id"], "lat": "27", "lon": "106", "alt": "1000"},
    )
    assert response.status_code == 200
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert len(review["red"]) == 1 and "风功率密度等级" in review["red"][0]
    assert review["representative_year_needs_review"] is True
    assert any("已满 5 年" in entry for entry in review["yellow"])
    assert not any("经纬度或海拔" in entry for entry in review["yellow"])
    doc = Document(BytesIO(response.content))
    assert any(run.font.highlight_color == 6 for p in doc.paragraphs for run in p.runs)
    assert_clean_assessment_wording(doc)
    stale = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        data={**options, "run_id": run.json()["id"], "analysis_year": 2009},
    )
    assert stale.status_code == 422 and "X-Assessment-Review" not in stale.headers


def assessment_word_source(year_speeds, height=100):
    rows = [f"Date/Time\tSpeed_{height}m [m/s]\tDirection_{height}m [Deg]"]
    for year, speed in year_speeds:
        rows.extend(
            (
                f"{year}-01-01 00:00\t{speed - 1}\t90",
                f"{year}-01-01 01:00\t{speed}\t90",
                f"{year}-12-31 23:00\t{speed + 1}\t90",
            )
        )
    return "\n".join(rows).encode()


@pytest.mark.usefixtures("sparse_report_fixture")
@pytest.mark.parametrize(
    ("years", "confirmed", "with_energy"),
    [(20, False, False), (20, False, True), (20, True, True), (3, False, False)],
    ids=["old-year", "old-year-with-energy", "confirmed-year", "combined-window"],
)
def test_assessment_export_keeps_review_workflow_out_of_word(
    tmp_path, years, confirmed, with_energy
):
    client = TestClient(create_app(tmp_path))
    current_year = datetime.now().year
    recommendation = current_year - 5
    start = current_year - years
    raw = assessment_word_source(
        (year, 7 if year == recommendation else 6 + 2 * (year % 2))
        for year in range(start, current_year)
    )
    if years == 20:
        assert assessment_source(raw)["year"] == recommendation
    files = {"data": ("wind.txt", raw)}
    form = {"density": "1.2"}
    if confirmed:
        form["analysis_year"] = str(recommendation)
    if with_energy:
        files["energy"] = (
            "energy.csv",
            (
                "序号,尾流后理论年发电量(MWh),单机容量(MW),机型,叶轮直径(m)\n1,10000,5,A,220\n"
            ).encode(),
        )
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files=files,
        data=form,
    )
    assert response.status_code == 200, response.text[:400]
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    needs_review = years == 20 and not confirmed
    assert review["representative_year_needs_review"] is needs_review
    assert any("已满 5 年" in entry for entry in review["yellow"]) is needs_review
    doc = Document(BytesIO(response.content))
    assert_clean_assessment_wording(doc)
    assert any(table.cell(0, 0).text == "风机编号" for table in doc.tables) is with_energy
    if years == 3:
        assert any(f"{start}年1月—{current_year - 1}年12月" in p.text for p in doc.paragraphs)


def test_assessment_template_orders_station_before_observations():
    template, _ = release("mesoscale", "1.3.8")
    doc = Document(BytesIO(template))
    paragraphs = doc.paragraphs
    texts = [p.text for p in paragraphs]
    station = texts.index("参考气象站情况")
    observations = texts.index("风电场风资源观测概况")
    analysis = texts.index("风能资源分析评价")
    assert texts[station:observations] == ["参考气象站情况", "本阶段暂未收集到相关气象站数据。"]
    assert texts[observations:analysis] == [
        "风电场风资源观测概况",
        "本项目场址区域位于【场址区域】，其地形地貌为【地形地貌】，海拔约为【场址海拔】m。"
        "场区中心坐标为东经【中心经度】°、北纬【中心纬度】°，场址南北长约【南北长度】km，"
        "东西宽约【东西宽度】km。本期规划建设【规划容量】MW，采用【规划台数】台单机容量为【单机容量】MW的风力发电机。",
        "本阶段暂未收集到场区测风塔实测资料，采用场址附近的中尺度数据开展初步风资源分析。"
        "根据【20年起止年月】的【分析高度】 m高度处的月平均风速资料统计，"
        "【20年统计起止年份】平均风速为【20年平均风速】 m/s，"
        "【10年统计起止年份】平均风速为【10年平均风速】 m/s。"
        "在资料完整的年份中，【偏差最小年份】年的平均风速与20年平均风速的偏差幅度最小。"
        "考虑到【偏差最小年份】年距本阶段较远，经比选，"
        "【代表年份】年的平均风速为【年平均风速】 m/s，"
        "相对20年平均风速的偏差幅度为【相对偏差】%。综合考虑年平均风速偏差和资料时效性，"
        "选取【代表年份】年1—12月作为本阶段风资源分析的代表年。"
        "本阶段分析结果仅供参考，待取得场区测风塔实测资料后，应复核代表年选取及风资源分析结果。",
        "表1.4-1 中尺度数据【分析高度】m高度近20年各年风速表",
        "",
        "",
        "图1.4-1 中尺度数据近20年平均风速图",
        "（1）中尺度数据采集",
        "本报告所采集中尺度数据资料包括：",
        "分析期为【分析期】。采用【源风速层高度】 m 高度资料，外推至轮毂高度 【分析高度】 m，"
        "时间步长为 【时间步长】。",
        "（2）中尺度数据采集位置",
        "中尺度数据点位坐标为【中尺度纬度】°、【中尺度经度】°，海拔高度为【中尺度点位海拔】 m。",
        "",
        "图1.4-2 数据选点和场区范围图 【样例图，需替换】",
    ]
    assert paragraphs[observations + 3]._p.getnext() is doc.tables[0]._tbl
    entries = [p for p in paragraphs if p.style.style_id == "TOC2"]
    station_entry = next(i for i, p in enumerate(entries) if p.text.startswith("1.3\t"))
    entries = entries[station_entry : station_entry + 2]
    assert [p.text.split("\t")[:2] for p in entries] == [
        ["1.3", "参考气象站情况"],
        ["1.4", "风电场风资源观测概况"],
    ]
    for entry, heading in zip(
        entries, (paragraphs[station], paragraphs[observations]), strict=True
    ):
        (anchor,) = entry._p.xpath("./w:hyperlink/@w:anchor")
        assert anchor in heading._p.xpath("./w:bookmarkStart/@w:name")
        assert f"PAGEREF {anchor} \\h" in entry._p.xpath(".//w:instrText/text()")


@pytest.mark.parametrize("years", [5, 20], ids=["short", "twenty-years"])
def test_assessment_export_uses_section_14_figure_and_table_numbers(years):
    template, render = release("mesoscale", "1.3.8")
    first_year = 2026 - years
    source = assessment_word_source((year, 6 + year % 3) for year in range(first_year, 2026))
    doc = Document(BytesIO(render(template, source, 1.2, "")))
    texts = [p.text for p in doc.paragraphs]
    assert texts.index("参考气象站情况") < texts.index("风电场风资源观测概况")
    assert any(t.startswith("表1.4-1 ") for t in texts)
    assert any(t.startswith("图1.4-2 数据选点和场区范围图") for t in texts)
    assert not any(t.startswith(("表1.3-1", "图1.3-2", "图1.3-3")) for t in texts)
    assert doc.tables[0].rows[1].cells[0].text == str(first_year)
    assert any(t.startswith("图1.4-1 中尺度数据近20年平均风速图") for t in texts) is (years == 20)
    pictures = [shape._inline.docPr.name for shape in doc.inline_shapes]
    assert ("近20年平均风速图" in pictures) is (years == 20)
    assert "数据选点和场区范围图" in pictures


def bookmarked_runs(root, number):
    (start,) = root.xpath(f".//w:bookmarkStart[@w:name='AeolusReviewField_{number}']")
    for element in start.itersiblings():
        if element.tag == qn("w:bookmarkEnd") and element.get(qn("w:id")) == start.get(qn("w:id")):
            break
        if element.tag == qn("w:r"):
            run = Run(element, None)
            if run.text:
                yield run


@pytest.mark.parametrize(
    ("project", "filename_project"),
    [
        ("海上风电工程评估2026", "海上风电工程评估2026"),
        ("", ""),
        ("风" * 39, "风" * 39),
        ("风场/一期", "风场_一期"),
    ],
    ids=["filled", "missing", "long", "filename-safe"],
)
def test_assessment_project_name_cover_and_headers(tmp_path, project, filename_project):
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", assessment_word_source([(2025, 7)]))},
        data={"density": 1.2, "project": project},
    )
    assert response.status_code == 200, response.text[:400]
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    bindings = {
        "word/document.xml": (131, 135, 138),
        **{f"word/header{i}.xml": (i + 178,) for i in range(3, 8)},
    }
    with ZipFile(BytesIO(response.content)) as package:
        styles = parse_xml(package.read("word/styles.xml"))
        for part, numbers in bindings.items():
            root = parse_xml(package.read(part))
            for number in numbers:
                runs = list(bookmarked_runs(root, number))
                text = "".join(run.text for run in runs)
                if project:
                    assert text == project
                    assert all(is_green(run._r) for run in runs)
                    assert all(run.font.name == "Times New Roman" for run in runs)
                    assert all(
                        run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"] for run in runs
                    )
                else:
                    assert text.startswith("【") and text.endswith("】") and "横沙" not in text
                    assert all(run.font.highlight_color == WD_COLOR_INDEX.YELLOW for run in runs)
            if part != "word/document.xml":
                paragraph = root.xpath("./w:p")[0]
                assert paragraph.xpath("./w:pPr/w:pBdr/w:bottom/@w:val") == ["single"]
                (tab,) = paragraph.xpath("./w:pPr/w:tabs/w:tab")
                expected = {
                    "word/header3.xml": "9355",
                    "word/header4.xml": "9353",
                    "word/header5.xml": "14286",
                    "word/header6.xml": "9353",
                    "word/header7.xml": "8900",
                }
                assert (tab.get(qn("w:val")), tab.get(qn("w:pos"))) == ("right", expected[part])
                (inline_tab,) = paragraph.xpath("./w:r/w:tab")
                (style_id,) = paragraph.xpath("./w:pPr/w:pStyle/@w:val")
                while style_id:
                    (style,) = styles.xpath(f"./w:style[@w:styleId='{style_id}']")
                    assert not style.xpath("./w:pPr/w:tabs/w:tab")
                    style_id = next(iter(style.xpath("./w:basedOn/@w:val")), None)
                should_wrap = len(project) == 39 and part != "word/header5.xml"
                assert len(inline_tab.getparent().xpath("./w:br")) == int(should_wrap)
                if should_wrap:
                    assert inline_tab.getprevious().tag == qn("w:br")
                assert paragraph.xpath("./w:r/w:t/text()")[-1] == "风资源评估报告"
    assert ("项目名称需补填" in review["yellow"]) is (not project)
    doc = Document(BytesIO(response.content))
    project_line = next(p for p in doc.paragraphs if p.text.startswith("本项目名称为"))
    yellow_fields = [
        r.text
        for r in project_line.runs
        if r.text and r.font.highlight_color == WD_COLOR_INDEX.YELLOW
    ]
    assert len(yellow_fields) == (2 if project else 3)
    assert yellow_fields[-2].startswith("【项目所在地")
    assert yellow_fields[-1] == "【项目类型】"
    bound_section = doc.sections[5]
    (right_stop,) = bound_section.header.paragraphs[0].paragraph_format.tab_stops
    assert right_stop.position == (
        bound_section.page_width
        - bound_section.left_margin
        - bound_section.right_margin
        - bound_section.gutter
    )
    example = next(p for p in doc.paragraphs if p.text.startswith("图1.2-1"))
    assert example.text == "图1.2-1 【项目位置】位置图"
    sample_name = next(r for r in example.runs if r.text == "【项目位置】")
    assert sample_name.font.highlight_color == WD_COLOR_INDEX.YELLOW
    now = datetime.now()
    disposition = response.headers["Content-Disposition"]
    prefix = "attachment; filename*=UTF-8''"
    assert disposition.startswith(prefix)
    assert unquote(disposition.removeprefix(prefix)) == (
        f"{filename_project}风资源评估报告{now.year}年{now.month}月.docx"
    )
    for number, label, expected in (
        (132, "编制单位：", "上海电力设计院有限公司"),
        (133, "资质证书：", "甲102024010681"),
        (134, "出版日期：", f"{now.year}年{now.month}月"),
    ):
        paragraph = next(p for p in doc.paragraphs if p.text.startswith(label))
        assert paragraph.text == label + expected
        runs = list(bookmarked_runs(doc.element, number))
        assert "".join(r.text for r in runs) == expected
        assert all(is_green(r._r) and r.font.name == "Times New Roman" for r in runs)


def test_assessment_entered_coordinates_are_green_with_one_degree_sign(tmp_path):
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", assessment_word_source([(2025, 7)]))},
        data={"density": 1.2, "lat": "31.25°", "lon": "-121.60°", "alt": "12.5"},
    )
    assert response.status_code == 200, response.text[:400]
    doc = Document(BytesIO(response.content))
    paragraph = next(p for p in doc.paragraphs if p.text.startswith("中尺度数据点位坐标为"))
    assert paragraph.text == "中尺度数据点位坐标为31.25°、-121.60°，海拔高度为12.5 m。"
    assert {r.text for r in paragraph.runs if is_green(r._r)} == {"31.25", "-121.60", "12.5"}
    assert not any(r.font.highlight_color for r in paragraph.runs if r.text)


@pytest.mark.parametrize(("speed", "safety_class"), [(7, "IEC III 类及以上"), (12, "IEC S 类")])
def test_assessment_extreme_conclusions_use_safety_class(speed, safety_class):
    template, render = release("mesoscale", "1.3.8")
    data = render(template, assessment_word_source([(2025, speed)]), 1.2, "")
    doc = Document(BytesIO(data))
    summary = next(
        p for p in doc.paragraphs if p.text.startswith("根据平均风速倍数法计算结果，推荐")
    )
    conclusion = next(p for p in doc.paragraphs if p.text.startswith("⑥ 风电场"))
    preceding = next(p for p in doc.paragraphs if p.text.startswith("⑤ "))
    requirement = (
        "按《风力发电场设计规范》（GB 51096—2015）中的相关要求，"
        f"应选择安全等级{safety_class}的风电机组"
    )
    assert summary.text.endswith(requirement + "。")
    assert conclusion.text.endswith(requirement + "，最终机型应由风机厂家复核确定。")
    assert conclusion.style.name == "内容"
    assert conclusion._p.pPr.xml == preceding._p.pPr.xml
    for paragraph in (summary, conclusion):
        run = next(r for r in paragraph.runs if r.text == safety_class)
        assert is_green(run._r) and run.font.name == "Times New Roman"
        assert run._r.xpath("./w:rPr/w:rFonts/@w:eastAsia") == ["宋体"]


@pytest.mark.parametrize(
    ("recommendation_age", "selected_offset", "wording"),
    [
        (8, None, "因此选取"),
        (8, 0, "因此选取"),
        (1, -1, "经综合比选，"),
        (8, 1, "综合考虑年平均风速偏差和资料时效性，"),
        (8, -1, "经综合比选，"),
    ],
    ids=["automatic-old", "confirmed-old", "recent", "selected-newer", "selected-earlier"],
)
def test_assessment_representative_year_report_wording(
    recommendation_age, selected_offset, wording
):
    current_year = datetime.now().year
    recommendation = current_year - recommendation_age
    raw = assessment_word_source(
        (year, 7 if year == recommendation else 6 + 2 * (year % 2))
        for year in range(current_year - 20, current_year)
    )
    assert assessment_source(raw)["year"] == recommendation
    selected = None if selected_offset is None else recommendation + selected_offset
    template, render = release("mesoscale", "1.3.8")
    report = Document(BytesIO(render(template, raw, 1.2, "", analysis_year=selected)))
    paragraph = next(p for p in report.paragraphs if "风资源分析的代表年" in p.text)
    assert wording in paragraph.text
    if selected_offset in (None, 0):
        year_run = next(run for run in paragraph.runs if run.text == str(recommendation))
        assert is_green(year_run._r) and year_run.font.highlight_color is None
    if selected_offset == -1:
        assert "综合考虑各年风速代表性，" in paragraph.text
        assert "资料时效性" not in paragraph.text
        assert "距本阶段较远" not in paragraph.text
    elif selected_offset == 1:
        assert f"考虑到{recommendation}年距本阶段较远，经比选，" in paragraph.text


@pytest.mark.parametrize(
    ("options", "expected", "numbers"),
    [
        ({}, "中尺度数据100m高度处空气密度为1.200kg/m³。", {"100", "1.200"}),
        (
            {"hub_height_m": 120, "wind_shear_exponent": 0.2},
            "中尺度100m高度处空气密度为1.200kg/m³，推算得到120m轮毂高度处空气密度为1.198kg/m³。",
            {"100", "1.200", "120", "1.198"},
        ),
        (
            {"hub_height_m": 120, "wind_shear_exponent": 0.2, "hub_density": 1.18},
            "中尺度100m高度处空气密度为1.200kg/m³，120m轮毂高度处空气密度为1.180kg/m³。",
            {"100", "1.200", "120", "1.180"},
        ),
        (
            {"density_reference_height_m": 90},
            "中尺度90m高度处空气密度为1.200kg/m³，推算得到100m轮毂高度处空气密度为1.199kg/m³。",
            {"90", "1.200", "100", "1.199"},
        ),
    ],
    ids=["same-height", "calculated", "specified", "separate-reference"],
)
def test_assessment_air_density_report_wording(options, expected, numbers):
    template, render = release("mesoscale", "1.3.8")
    raw = assessment_word_source([(2025, 7)])
    report = Document(BytesIO(render(template, raw, 1.2, "", **options)))
    paragraph = next(p for p in report.paragraphs if p.text == expected)
    assert {
        run.text
        for run in paragraph.runs
        if str(run.font.color.rgb) == "008000" and run.font.name == "Times New Roman"
    } == numbers
    analysis = next(p for p in report.paragraphs if p.text.startswith("分析期为"))
    assert ("外推至轮毂高度" in analysis.text) == (options.get("hub_height_m") == 120)
    if "density_reference_height_m" in options:
        assert analysis.text.endswith("采用100 m 高度资料，时间步长为 1 h。")


def test_assessment_same_height_report_fills_hub_height_without_shear():
    template, render = release("mesoscale", "1.3.8")
    report = Document(BytesIO(render(template, assessment_word_source([(2025, 7)]), 1.2, "")))
    for wording in (
        "本阶段轮毂高度暂定为100m，中尺度风速资料高度与轮毂高度一致，未进行风切变外推。",
        "（1）本阶段轮毂高度暂定为100m，中尺度风速资料高度与轮毂高度一致，未进行风切变外推。",
    ):
        paragraph = next(p for p in report.paragraphs if p.text == wording)
        height = next(run for run in paragraph.runs if run.text == "100")
        assert str(height.font.color.rgb) == "008000"
        assert height.font.name == "Times New Roman"


@pytest.mark.parametrize(
    ("extreme", "area", "multiplier_phrase"),
    [
        ({"place": "广西柳州"}, "广西柳州市", ""),
        ({"place": "广西柳州", "pressure_override": 0.42}, "广西柳州地区", ""),
        (
            {"place": "示例市示例区", "pressure_override": 0.42, "multiplier": 6},
            "示例市示例区",
            "本次经验系数取 6。",
        ),
        ({"place": "复核场址", "pressure_override": 0.42}, "复核场址地区", ""),
        ({"pressure_override": 0.42}, "【地区】", ""),
    ],
    ids=["matched-station", "manual-over-matched", "specified-area", "area-suffix", "area-missing"],
)
def test_assessment_pressure_area_and_multiplier_report_wording(
    tmp_path, extreme, area, multiplier_phrase
):
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", assessment_word_source([(2025, 7)]))},
        data={"density": "1.2", "wind_shear_exponent": 0.02, "extreme": dumps(extreme)},
    )
    assert response.status_code == 200, response.text[:400]
    report = Document(BytesIO(response.content))
    pressure = next(
        p for p in report.paragraphs if "查询到" in p.text and "50 年一遇基本风压为" in p.text
    )
    assert f"查询到{area}50 年一遇基本风压为" in pressure.text
    assert "匹配，采用风压库中的" not in pressure.text
    assert "手动填写" not in pressure.text
    area_run = next(run for run in pressure.runs if run.text == area)
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    review_label = "风压法所采用的基本风压地区需补填"
    if area == "【地区】":
        assert area_run.font.highlight_color == WD_COLOR_INDEX.YELLOW
        assert str(area_run.font.color.rgb) == "000000"
        assert review_label in review["yellow"]
    else:
        assert area_run.font.highlight_color is None
        assert str(area_run.font.color.rgb) == "008000"
        assert review_label not in review["yellow"]
    multiplier = next(
        p for p in report.paragraphs if p.text.startswith("按式（1-4）及式（1-5）计算")
    )
    assert "（采用倍数" not in multiplier.text
    if multiplier_phrase:
        assert multiplier.text.endswith(multiplier_phrase)
        end = [run for run in multiplier.runs if run.text][-3:]
        assert [run.text for run in end] == ["本次经验系数取 ", "6", "。"]
        assert [str(run.font.color.rgb) for run in end] == ["000000", "008000", "000000"]
    else:
        assert "经验系数取" not in multiplier.text


@pytest.mark.parametrize("spacing", ["", " "], ids=["legacy", "current"])
def test_export_review_matches_pressure_area_with_or_without_spacing(spacing):
    doc = Document()
    paragraph = doc.add_paragraph("查询到")
    paragraph.add_run("【地区】").font.highlight_color = WD_COLOR_INDEX.YELLOW
    paragraph.add_run(f"50{spacing}年一遇基本风压为0.42kN/m²")
    output = BytesIO()
    doc.save(output)
    assert export_review(output.getvalue())["yellow"] == ["风压法所采用的基本风压地区需补填"]


@pytest.mark.parametrize(
    ("height", "speed"), [(100, 31), (9, 7)], ids=["over-limit", "below-height"]
)
def test_assessment_unclassified_power_density_is_red_in_report(tmp_path, height, speed):
    client = TestClient(create_app(tmp_path))
    response = client.post(
        "/api/v1/reports/templates/mesoscale/1.3.8/export?review=1",
        files={"data": ("wind.txt", assessment_word_source([(2025, speed)], height))},
        data={"density": "1.2"},
    )
    assert response.status_code == 200, response.text[:400]
    report = Document(BytesIO(response.content))
    grade = next(
        p for p in report.paragraphs if p.text.startswith("场址风功率密度等级及风能资源评价")
    )
    assert "待复核" not in grade.text
    blank = next(run for run in grade.runs if run.text == "\u00a0" * 6)
    assert blank.font.highlight_color == WD_COLOR_INDEX.RED
    review = loads(b64decode(response.headers["X-Assessment-Review"]))
    assert any("风功率密度等级" in entry for entry in review["red"])
    if speed == 31:
        paragraphs = [p.text for p in report.paragraphs]
        assert any("风速频率最高的风速区间为—，风能频率最高的风速区间为—" in p for p in paragraphs)
        assert not any("无有效档" in p for p in paragraphs)


@pytest.mark.usefixtures("sparse_report_fixture")
def test_assessment_word_colors_are_request_scoped(tmp_path):
    client = TestClient(create_app(tmp_path))
    raw = assessment_word_source((year, 6 + year % 2) for year in range(2003, 2023))
    colors = {"windSpeed": "#123456", "windEnergyRose": "#876543", "windDirection": "#204060"}

    def export(options):
        response = client.post(
            "/api/v1/reports/templates/mesoscale/1.3.8/export",
            files={"data": ("wind.txt", raw)},
            data={"density": "1.2", **options},
        )
        assert response.status_code == 200
        doc = Document(BytesIO(response.content))
        pixels = set()
        with ZipFile(BytesIO(response.content)) as package:
            for shape in doc.inline_shapes:
                if shape._inline.docPr.name not in {
                    "风速和风功率密度月变化图",
                    "风向频率玫瑰图",
                    "风能频率玫瑰图",
                }:
                    continue
                rid = shape._inline.graphic.graphicData.pic.blipFill.blip.embed
                path = str(doc.part.related_parts[rid].partname).lstrip("/")
                if path.endswith(".png"):
                    with Image.open(BytesIO(package.read(path))) as image:
                        pixels.update(color for _, color in image.convert("RGB").getcolors(100000))
        return [cell.text for t in doc.tables for row in t.rows for cell in row.cells], pixels

    custom, selected = export({"chart_colors": dumps(colors)})
    original, defaults = export({})
    assert custom == original
    assert (79, 129, 189) in defaults
    for rgb in [(18, 52, 86), (135, 101, 67), (32, 64, 96)]:
        assert rgb in selected and rgb not in defaults
