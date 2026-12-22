"""Populate the five native single-mast hub tables without changing run formatting."""

from wind_platform.core.calculations import COMPASS, CalculationError
from wind_platform.services.chapter2_hub import HubTables


def _write(cell, text):
    runs = cell.paragraphs[0].runs
    if not runs or len(cell.paragraphs) != 1:
        raise CalculationError("单元格结构发生变化。")
    for index, run in enumerate(runs):
        run.text = text if index == 0 else ""


def _format(value, suffix=""):
    return "" if value is None else f"{value:.2f}{suffix}"


def fill_hub_fragment(document, data: HubTables, *, first_number: int):
    """Populate a clean standalone fragment, with numbering supplied by the caller."""
    captions = document.paragraphs
    if (
        len(captions) != 5
        or first_number < 1
        or any(len(p.runs) != 2 or p.runs[0].text != "表" for p in captions)
    ):
        raise CalculationError("轮毂表题注结构与空白母版不符。")
    fill_hub_tables(document.tables, data)
    for number, paragraph in enumerate(captions, first_number):
        paragraph.runs[0].text = f"表2-{number}  "
    title = captions[3].runs[1]
    title.text = title.text.replace("测风塔轮毂", f"测风塔{data.height:g}m轮毂")


def fill_hub_tables(tables, data: HubTables | None):
    """Use None only to remove the original examples from a working copy."""
    labels = [
        ["月份", *[f"{i}月" for i in range(1, 13)], "平均风速"],
        ["小时", *map(str, range(24))],
        ["风速", "<3m/s", *[f"{i}m/s" for i in range(3, 26)]],
        ["风向", "风向", *COMPASS],
        ["风向", "风向", *COMPASS],
    ]
    if len(tables) != 5:
        raise CalculationError("缺少单塔轮毂统计表。")
    for i, (table, expected) in enumerate(zip(tables, labels, strict=True)):
        rows = [r.cells for r in table.rows]
        if [r[0].text for r in rows] != expected or any(
            len(r) != (3 if i < 3 else 2) for r in rows
        ):
            raise CalculationError(f"T{56 + i} 表格结构与母版不符。")
        if i < 3:
            values = (
                (data.monthly, data.hourly, data.frequency)[i]
                if data
                else [(None, None)] * (len(rows) - 1)
            )
            for row, pair in zip(rows[1:], values, strict=True):
                for cell, value in zip(row[1:], pair, strict=True):
                    _write(cell, _format(value, "%" if i == 2 else ""))
        else:
            height = data.direction_height if data else None
            _write(rows[0][1], f"{height:g}m" if height else "")
            for j, row in enumerate(rows[2:]):
                _write(row[1], _format(data.rose[j][i - 3] if data else None, "%"))
