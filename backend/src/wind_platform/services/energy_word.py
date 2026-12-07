"""Write the current assessment template's native turbine table and its summaries."""

import re
from copy import deepcopy

from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import RGBColor

from wind_platform.core.calculations import CalculationError
from wind_platform.services.approved_assessment_template import apply_typefaces

BASE_HEADERS = (
    "风机编号",
    "X",
    "Y",
    "轮毂高度 (m)",
    "机型系列",
    "平均风速 (m/s)",
    "尾流后风速 (m/s)",
    "尾流后发电量 (MWh/y)",
    "年上网电量 (MWh/y)",
)
CAPTION = "表2.3-1各风机年发电量估算表"
SUMMARY = "本阶段理论年发电量综合修正系数暂按"


def decimal(value):
    return "" if value is None else f"{value:.2f}"


def clean_height(value):
    return re.sub(r"\.0+$", "", value)


def style(run, *, green=True):
    run.font.color.rgb = RGBColor.from_string("008000" if green else "000000")
    run.font.highlight_color = None
    apply_typefaces(run._r)
    for node in run._r.xpath("./w:rPr/w:shd"):
        node.getparent().remove(node)


def write_cell(cell, value, *, bold=False, green=True):
    paragraph = cell.paragraphs[0]
    prototype = next((r for r in paragraph.runs if r.text), None)
    props = deepcopy(prototype._r.rPr) if prototype is not None else None
    for node in cell._tc.xpath("./w:tcPr/w:shd"):
        node.getparent().remove(node)
    for extra in cell.paragraphs[1:]:
        extra._p.getparent().remove(extra._p)
    paragraph.clear()
    if value:
        run = paragraph.add_run(value)
        if props is not None:
            run._r.insert(0, props)
        style(run, green=green)
        if bold:
            run.bold = True


def turbine_lines(result, limited):
    def detail(r, group):
        values = [
            r["id"],
            r["x"],
            r["y"],
            clean_height(r["hub"]),
            r["model"],
            decimal(r["wind"]),
            decimal(r["wake_wind"]),
            decimal(r["energy"]),
            decimal(r["net"]),
        ]
        if limited:
            values.append(decimal(r["final"]))
        return values + [decimal(r["hours"]), decimal(r["wake"]), group]

    hours_col = 10 if limited else 9
    avg = [""] * (hours_col + 3)
    avg[0], avg[hours_col], avg[hours_col + 1] = (
        "平均值",
        decimal(result["hours"]),
        decimal(result["wake"]),
    )
    total = [""] * len(avg)
    total[0], total[7], total[8] = "求和", decimal(result["energy"]), decimal(result["net"])
    if limited:
        total[9] = decimal(result["final"])
    return [
        *(detail(r, "正选") for r in result["primary"]),
        avg,
        total,
        *(detail(r, "备选") for r in result["backup"]),
    ]


def write_table(doc, result, config):
    def is_turbine_table(table):
        head = [cell.text.strip() for cell in table.rows[0].cells]
        return head[0] in ("序号", "风机编号") and "备注" in head and any("尾流" in h for h in head)

    table = next((t for t in doc.tables if t.rows and is_turbine_table(t)), None)
    if table is None:
        raise CalculationError("Word 模板缺少表 2.3-1 的机组发电量表。")
    limited = config.consider_curtailment
    percent = f"{config.curtailment_percent:g}"
    hours_title = "限电后等效满负荷小时数(h)" if limited else "年等效满负荷小时数(h)"
    headers = [*BASE_HEADERS]
    if limited:
        headers.append(f"考虑{percent}%限电后的年上网电量(MWh/y)")
    headers.extend((hours_title, "尾流 (%)", "备注"))
    prototype = deepcopy(table.rows[1]._tr)
    for row in list(table.rows)[1:]:
        table._tbl.remove(row._tr)
    lines = turbine_lines(result, limited)
    for _ in lines:
        table._tbl.append(deepcopy(prototype))
    widths = [0.87, 1.76, 1.64, 0.95, 1.42, 1.02, 1.10, 1.24, 1.22]
    if limited:
        widths.append(1.5)
    widths.extend((1.24, 0.96, 0.72))
    total_width = sum(column.width for column in table.columns)
    if len(table.columns) > len(headers):
        table._tbl.tblGrid.remove(table._tbl.tblGrid.gridCol_lst[3])
        for row in table.rows:
            row._tr.remove(row._tr.tc_lst[3])
    table.autofit = False
    rows = [headers, *lines]
    for index, width in enumerate(widths):
        col_width = round(total_width * width / sum(widths))
        table.columns[index].width = col_width
        for row in table.rows:
            row.cells[index].width = col_width
    for index, (row, values) in enumerate(zip(table.rows, rows, strict=True)):
        props = row._tr.get_or_add_trPr()
        if index:
            for height in props.findall(qn("w:trHeight")):
                props.remove(height)
        tag = "w:tblHeader" if index == 0 else "w:cantSplit"
        if props.find(qn(tag)) is None:
            props.append(OxmlElement(tag))
        for col, (cell, value) in enumerate(zip(row.cells, values, strict=True)):
            write_cell(
                cell,
                value,
                bold=index == 0 or values[0] in ("平均值", "求和"),
                green=index > 0,
            )
            if index and col in (1, 2) and value:
                properties = cell._tc.get_or_add_tcPr()
                if properties.find(qn("w:noWrap")) is None:
                    properties.insert_element_before(
                        OxmlElement("w:noWrap"), "w:tcMar", "w:textDirection", "w:vAlign"
                    )
    for p in doc.paragraphs:
        if p.text.startswith(CAPTION):
            for run in p.runs:
                run.text = run.text.split("【", 1)[0].rstrip() if "【" in run.text else run.text
            first = p.runs[0] if p.runs else p.add_run()
            first.text = CAPTION
            first.font.highlight_color = None
            for run in p.runs[1:]:
                run.text = ""


def body_run_properties(paragraph):
    return next(
        (
            run._r.rPr
            for run in paragraph.runs
            if run.text.strip()
            and run._r.rPr is not None
            and run.font.highlight_color is None
            and run.font.color.rgb in (None, RGBColor(0, 0, 0))
            and not run._r.xpath("./w:rPr/w:shd")
        ),
        None,
    )


def write_parts(paragraph, parts, body_props):
    for part in parts:
        marked = isinstance(part, tuple)
        run = paragraph.add_run(part[0] if marked else part)
        if body_props is not None:
            run._r.insert(0, deepcopy(body_props))
        if marked:
            style(run)


def write_body(doc, result, config, factor):
    def marked(value):
        return (value,)

    primary = result["primary"]
    if not primary:
        raise CalculationError("请至少纳入一台正选机组后再生成报告。")
    if result["capacity"] is None:
        raise CalculationError("请补填正选机型的单机容量后再生成报告。")
    for paragraph in doc.paragraphs:
        text = paragraph.text
        if SUMMARY in text:
            body_props = body_run_properties(paragraph)
            paragraph.clear()
            parts = [marked("【理论发电量汇总】"), SUMMARY, marked(f"{factor:.2f}"), "%采用，"]
            if config.consider_curtailment:
                parts += ["考虑", marked(f"{config.curtailment_percent:g}"), "%限电后，"]
            hours_title = (
                "年等效满负荷利用小时数" if config.consider_curtailment else "年装机满发利用小时"
            )
            parts += [
                "年上网电量为",
                marked(f"{result['final'] / 10:.2f}"),
                f"万kWh，{hours_title}为",
                marked(decimal(result["hours"])),
                "h，容量系数为",
                marked(f"{result['hours'] / 8760:.3f}"),
                "。各风机发电量估算结果见表2.3-1。",
            ]
            write_parts(paragraph, parts, body_props)
        elif "本期规划建设" in text and "风力发电机" in text:
            body_props = body_run_properties(paragraph)
            prefix = text.split("本期规划建设", 1)[0]
            specs = sorted(result["specs"].items(), key=lambda item: (item[0][1], item[0][0] or 0))
            parts = ["本期规划建设", marked(f"{result['capacity']:g}"), "MW，采用"]
            for i, ((diameter, capacity), count) in enumerate(specs):
                if i:
                    parts.append("和" if i == len(specs) - 1 else "、")
                parts += [marked(str(count)), "台"]
                if diameter is not None:
                    parts += ["叶轮直径", marked(f"{diameter:.0f}"), "m、"]
                cap = f"{capacity:.2f}".rstrip("0")
                parts += ["单机容量为", marked(cap + "0" if cap.endswith(".") else cap), "MW"]
            parts.append("的风力发电机")
            if len(specs) > 1:
                parts += ["，共计", marked(str(len(primary))), "台"]
            parts.append("。")
            # Keep all existing runs before the installation suffix, including site-review marks.
            remaining = len(prefix)
            for run in paragraph.runs:
                keep = run.text[:remaining]
                remaining -= len(keep)
                if keep != run.text:
                    run.text = keep
            write_parts(paragraph, parts, body_props)
