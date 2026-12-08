"""Write the current assessment template's native turbine table and its summaries."""

import re
from collections import Counter
from copy import deepcopy

from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import RGBColor

from wind_platform.core.calculations import CalculationError
from wind_platform.services.approved_assessment_template import apply_typefaces, replace_wording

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
SUMMARY = "在上述尾流后理论年发电量的基础上，综合修正系数取"
LEGACY_SUMMARY = "本阶段理论年发电量综合修正系数暂按"
THEORY = "理论年发电量需结合经确认的发电量计算模型"
LAYOUT = "本项目风力发电机组布置方案为"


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
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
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
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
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


def write_parts(paragraph, parts, body_props, *, before=None):
    for part in parts:
        marked = isinstance(part, tuple)
        run = paragraph.add_run(part[0] if marked else part)
        if body_props is not None:
            run._r.insert(0, deepcopy(body_props))
        if marked:
            style(run)
        if before is not None:
            before.addprevious(run._r)


def marked(value):
    return (value,)


def capacity_label(capacity):
    text = f"{capacity:.2f}".rstrip("0")
    return text + "0" if text.endswith(".") else text


def write_summary(paragraph, result, config, factor):
    values = {
        "综合修正系数": f"{factor:.2f}",
        "年上网电量": f"{result['final'] / 10:.2f}",
        "年装机满发利用小时": decimal(result["hours"]),
        "容量系数": f"{result['hours'] / 8760:.3f}",
    }
    lead = "，估算本风电场年上网电量为"
    hours_title = "年装机满发利用小时"
    correction = [lead]
    if config.consider_curtailment:
        correction = [
            "，并考虑",
            marked(f"{config.curtailment_percent:g}"),
            "%限电损失后，估算本风电场年上网电量为",
        ]
        hours_title = "年等效满负荷利用小时数"
    if LEGACY_SUMMARY in paragraph.text:
        props = body_run_properties(paragraph)
        paragraph.clear()
        write_parts(
            paragraph,
            [
                SUMMARY,
                marked(values["综合修正系数"]),
                "%",
                *correction,
                marked(values["年上网电量"]),
                f"万kWh，{hours_title}为",
                marked(values["年装机满发利用小时"]),
                "h，容量系数为",
                marked(values["容量系数"]),
                "。各风机发电量估算结果见表2.3-1。",
            ],
            props,
        )
        return
    if config.consider_curtailment:
        anchor = next(run for run in paragraph.runs if run.text == lead)
        write_parts(paragraph, correction[:-1], body_run_properties(paragraph), before=anchor._r)
        anchor.text = correction[-1]
        replace_wording(paragraph._p, "年装机满发利用小时", hours_title)
    for field, value in values.items():
        replace_wording(paragraph._p, f"【{field}】", value)


def write_layout(paragraph, specs, total):
    counts = Counter()
    for (_, capacity), count in specs:
        counts[capacity] += count
    types = [f"{count}台{capacity_label(capacity)}MW" for capacity, count in sorted(counts.items())]
    plan = "和".join(("、".join(types[:-1]), types[-1])) if len(types) > 1 else types[0]
    samples = re.findall(r"【[^】]+】", paragraph.text)
    for sample, value in zip(samples, (plan + "风力发电机组方案", f"{total:g}"), strict=True):
        replace_wording(paragraph._p, sample, value)
        style(next(run for run in paragraph.runs if run.text == value))


def write_body(doc, result, config, factor):
    primary = result["primary"]
    if not primary:
        raise CalculationError("请至少纳入一台正选机组后再生成报告。")
    if result["capacity"] is None:
        raise CalculationError("请补填正选机型的单机容量后再生成报告。")
    specs = sorted(result["specs"].items(), key=lambda item: (item[0][1], item[0][0] or 0))
    for paragraph in doc.paragraphs:
        text = paragraph.text
        if text.startswith(SUMMARY) or LEGACY_SUMMARY in text:
            write_summary(paragraph, result, config, factor)
        elif text.startswith(THEORY):
            body_props = body_run_properties(paragraph)
            paragraph.clear()
            write_parts(
                paragraph,
                [
                    "利用风资源评估与微观选址计算软件，结合拟选风机功率曲线及机位布置方案，"
                    "计算得到本风电场",
                    marked(str(len(primary))),
                    "台风机在场址空气密度下的尾流后理论年发电量合计为",
                    marked(f"{result['energy'] / 10:.2f}"),
                    "万kWh，平均单机尾流后理论年发电量为",
                    marked(f"{result['energy'] / (10 * len(primary)):.2f}"),
                    "万kWh。",
                ],
                body_props,
            )
        elif text.startswith(LAYOUT) and len(re.findall(r"【[^】]+】", text)) == 2:
            write_layout(paragraph, specs, result["capacity"])
        elif "本期规划建设" in text and "风力发电机" in text:
            body_props = body_run_properties(paragraph)
            prefix = text.split("本期规划建设", 1)[0]
            parts = ["本期规划建设", marked(f"{result['capacity']:g}"), "MW，采用"]
            for i, ((diameter, capacity), count) in enumerate(specs):
                if i:
                    parts.append("和" if i == len(specs) - 1 else "、")
                parts += [marked(str(count)), "台"]
                if diameter is not None:
                    parts += ["叶轮直径", marked(f"{diameter:g}"), "m、"]
                parts += ["单机容量为", marked(capacity_label(capacity)), "MW"]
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
