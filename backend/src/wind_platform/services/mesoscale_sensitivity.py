"""Calculate the three energy loss scenarios and update the Word sensitivity table."""

from collections.abc import Mapping, Sequence
from copy import deepcopy
from math import prod

from docx.shared import RGBColor

from wind_platform.core.calculations import CalculationError
from wind_platform.services.approved_assessment_template import style_inserted_numbers

CHANGES = (0, 1, -1)
GREEN = RGBColor.from_string("008000")


def energy_totals(losses):
    return tuple(100 * prod((100 - (loss + change)) / 100 for loss in losses) for change in CHANGES)


def _percent(value):
    return f"{value:.2f}%"


def _green_value(run, value):
    run.text = value
    run.font.color.rgb = GREEN
    run.font.highlight_color = None
    for shade in run._r.xpath("./w:rPr/w:shd"):
        shade.getparent().remove(shade)
    style_inserted_numbers(run)


def _fill_value(cell, value):
    runs = [run for paragraph in cell.paragraphs for run in paragraph.runs if run.text]
    run = runs[0] if runs else cell.paragraphs[0].add_run()
    for extra in runs[1:]:
        extra.text = ""
    _green_value(run, value)


def fill_sensitivity_table(doc, standard: Mapping[str, float], custom: Sequence, totals):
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
        _fill_value(row.cells[0], item["name"])
        fill_row(row, item["loss"])

    for index, value in zip((2, 3, 5), totals, strict=True):
        _fill_value(total_cells[index], _percent(value))
    impact = " ~ ".join(_percent((value / totals[0] - 1) * 100) for value in totals[1:])
    _fill_value(range_cells[-1], impact)
    for paragraph in range_cells[0].paragraphs:
        for run in paragraph.runs:
            if run.text == "【不确定因素影响范围】":
                _green_value(run, impact)
