"""Calculate the three energy loss scenarios and update the Word sensitivity table."""

import re
from collections.abc import Mapping, Sequence
from copy import deepcopy
from itertools import accumulate
from math import prod

from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import RGBColor

from wind_platform.core.calculations import CalculationError
from wind_platform.services.approved_assessment_template import (
    apply_typefaces,
    replace_wording,
    style_inserted_numbers,
)

CHANGES = (0, 1, -1)
GREEN = RGBColor.from_string("008000")
DEFAULT_STANDARD_LOSSES = {
    "外界影响停机": 4.11,
    "风机利用率": 4,
    "功率曲线修正": 4,
    "叶片污染影响": 2,
    "控制和湍流强度的影响": 3,
    "风电场内能量损耗": 3,
    "尾流折减修正": 0,
    "周边风场": 3,
    "其他因素": 3,
    "风资源不确定性折减": 2,
}


def energy_totals(losses):
    return tuple(100 * prod((100 - (loss + change)) / 100 for loss in losses) for change in CHANGES)


def _percent(value):
    return f"{value:.2f}%"


def _clear_review_mark(run):
    run.font.highlight_color = None
    for shade in run._r.xpath("./w:rPr/w:shd"):
        shade.getparent().remove(shade)


def _green_value(run, value):
    run.text = value
    run.font.color.rgb = GREEN
    _clear_review_mark(run)
    apply_typefaces(run._r)
    style_inserted_numbers(run)


def _fill_value(cell, value):
    runs = [run for paragraph in cell.paragraphs for run in paragraph.runs if run.text]
    run = runs[0] if runs else cell.paragraphs[0].add_run()
    for extra in runs[1:]:
        extra.text = ""
    _green_value(run, value)


def fit_sensitivity_table(table):
    (width,) = table._tbl.xpath("./w:tblPr/w:tblW")
    width.set(qn("w:w"), "5000")
    width.set(qn("w:type"), "pct")
    table.autofit = True
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    props = table._tbl.tblPr
    margins = props.find(qn("w:tblCellMar"))
    if margins is None:
        margins = OxmlElement("w:tblCellMar")
        props.insert_element_before(margins, "w:tblLook", "w:tblCaption", "w:tblDescription")
    # Word includes the default outer cell padding beyond the percentage width.
    for side in ("w:left", "w:right"):
        margin = margins.find(qn(side))
        if margin is None:
            margin = OxmlElement(side)
            margins.append(margin)
        margin.set(qn("w:w"), "0")
        margin.set(qn("w:type"), "dxa")
    edges = list(accumulate((column.width for column in table.columns), initial=0))
    percentages = [round(5000 * edge / edges[-1]) for edge in edges]
    for index, row in enumerate(table.rows):
        start = row.grid_cols_before
        for cell in row._tr.tc_lst:
            end = start + cell.grid_span
            props = cell.get_or_add_tcPr()
            cell_width = props.get_or_add_tcW()
            cell_width.set(qn("w:w"), str(percentages[end] - percentages[start]))
            cell_width.set(qn("w:type"), "pct")
            if index >= 2 and start and props.find(qn("w:noWrap")) is None:
                props.insert_element_before(
                    OxmlElement("w:noWrap"), "w:tcMar", "w:textDirection", "w:vAlign"
                )
            start = end


def fill_sensitivity_table(
    doc, standard: Mapping[str, float], custom: Sequence, totals, *, fit_to_window=False
):
    table = next(
        (
            table
            for table in doc.tables
            if len(table.rows[0].cells) == 7
            and [cell.text.strip() for cell in table.rows[0].cells[1::2]]
            == ["平均损失", "最大损失", "最小损失"]
        ),
        None,
    )
    if table is None or len(table.rows) < 5:
        raise CalculationError("报告模板缺少发电量敏感性分析表。")
    if fit_to_window:
        fit_sensitivity_table(table)
    data_rows = list(table.rows)[2:-2]
    total_cells, range_cells = table.rows[-2].cells, table.rows[-1].cells
    names = [row.cells[0].text.strip() for row in data_rows]
    if len(names) != len(standard) or set(names) != set(standard):
        raise CalculationError("报告模板中的发电量敏感性因素与当前配置不一致。")

    def fill_row(row, loss):
        numbers = []
        for change in CHANGES:
            scenario_loss = loss + change
            numbers.extend([_percent(scenario_loss), _percent(100 - scenario_loss)])
        for cell, value in zip(row.cells[1:], numbers, strict=True):
            _fill_value(cell, value)

    for row, name in zip(data_rows, names, strict=True):
        fill_row(row, standard[name])
    for item in custom:
        table.rows[-2]._tr.addprevious(deepcopy(data_rows[-1]._tr))
        row = table.rows[-3]
        name = item["name"]
        if fit_to_window:
            # Give uninterrupted Latin names wrap points without splitting the percentage columns.
            name = re.sub(
                r"[!-~]{17,}", lambda match: "\u200b".join(re.findall(r".{1,12}", match[0])), name
            )
        _fill_value(row.cells[0], name)
        fill_row(row, item["loss"])

    for index, value in zip((2, 3, 5), totals, strict=True):
        _fill_value(total_cells[index], _percent(value))
    for paragraph in total_cells[0].paragraphs:
        for run in paragraph.runs:
            _clear_review_mark(run)
    impact = " ~ ".join(_percent((value / totals[0] - 1) * 100) for value in totals[1:])
    _fill_value(range_cells[-1], impact)
    return impact


def fill_sensitivity_text(doc, standard, custom, impact):
    reductions = {
        "外界影响停机折减": standard["外界影响停机"],
        "风机可利用率": 100 - standard["风机利用率"],
        "功率曲线修正系数": 100 - standard["功率曲线修正"],
        "叶片污染折减": standard["叶片污染影响"],
        "控制和湍流折减": standard["控制和湍流强度的影响"],
        "场内损耗折减": standard["风电场内能量损耗"],
        "尾流折减": standard["尾流折减修正"],
        "周边风场折减": standard["周边风场"],
        "其他因素折减": standard["其他因素"],
        "风资源不确定性折减": standard["风资源不确定性折减"],
    }
    fields = {key: f"{value:.2f}".rstrip("0").rstrip(".") for key, value in reductions.items()}
    last_standard = None
    for paragraph in doc.paragraphs:
        text = paragraph.text
        if text.startswith("（8）尾流折减修正：") and standard["尾流折减修正"] > 0:
            style = deepcopy(paragraph.runs[0]._r.rPr)
            paragraph.clear()
            for wording, dynamic in (
                ("（8）尾流折减修正：结合场址机组排布及尾流影响，尾流折减按", False),
                (fields["尾流折减"], True),
                ("%考虑。", False),
            ):
                run = paragraph.add_run(wording)
                if style is not None:
                    run._r.insert(0, deepcopy(style))
                if dynamic:
                    _green_value(run, wording)
        if text.startswith("（11）风资源不确定性："):
            last_standard = paragraph
        if impact is not None and text.startswith("发电量不确定因素的敏感性分析结果见下表。"):
            sample = [run for run in paragraph.runs if run.text and run.font.highlight_color]
            if sample:
                _green_value(sample[0], f" {impact}")
                for run in sample[1:]:
                    run.text = ""
        if impact is not None and text.startswith("表2.3-2不确定因素对发电量影响分析"):
            title, marker, _ = text.partition("【现有数据为原样稿示例】")
            if marker:
                replace_wording(paragraph._p, text[len(title.rstrip()) :], "")

    if custom and last_standard is not None:
        following = last_standard._p.getnext()
        for index, item in enumerate(custom, 12):
            paragraph = doc.add_paragraph()
            following.addprevious(paragraph._p)
            if last_standard._p.pPr is not None:
                paragraph._p.insert(0, deepcopy(last_standard._p.pPr))
            paragraph.add_run(f"（{index}）")
            _green_value(paragraph.add_run(), item["name"])
            paragraph.add_run("：结合本工程实际情况，")
            if item["loss"] == 0:
                paragraph.add_run("本阶段暂不计折减（按")
                _green_value(paragraph.add_run(), "0")
                paragraph.add_run("%考虑）。")
            else:
                paragraph.add_run("按")
                value = f"{item['loss']:.2f}".rstrip("0").rstrip(".")
                _green_value(paragraph.add_run(), value)
                paragraph.add_run("%折减。")
    return fields
