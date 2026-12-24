"""Native Word tables for preliminary turbine selection."""

from io import BytesIO
from math import ceil, isclose

from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.shared import Cm, Pt
from PIL import Image, ImageDraw, ImageFont

from wind_platform.services.assessment_curves import match_curves
from wind_platform.services.energy_word import write_cell


def _display_rows(rows):
    """Thin only uniform quarter-step tables, anchored at the first valid speed."""
    if len(rows) >= 3 and all(
        isclose(b[0] - a[0], 0.25, rel_tol=0, abs_tol=1e-6)
        for a, b in zip(rows[:-1], rows[1:], strict=True)
    ):
        return rows[::2]
    return rows


def chart(curve):
    image = Image.new("RGB", (1100, 850), "white")
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.truetype("times.ttf", 34)
    except OSError:
        font = ImageFont.load_default(size=31)
    red, blue = "#bd2828", "#145ea7"
    points = curve["points"]
    end = max(30, curve["cut_out"] + 5)
    power = max(p for _, p, _ in points) / 1000
    thrust = max([1] + [ct for _, _, ct in points if ct is not None])
    known = any(ct is not None for _, _, ct in points)
    draw.text((95, 20), "Power (MW)", font=font, fill=red)
    if known:
        draw.text((950, 20), "Ct", font=font, fill=blue)
    for k in range(6):
        y = 705 - 120 * k
        draw.line((120, y, 965, y), "#cccccc", 2)
        draw.text((107, y), f"{power * k / 5:.2f}", red, font=font, anchor="rm")
        if known:
            draw.text((980, y), f"{thrust * k / 5:.2f}", blue, font=font, anchor="lm")
    for k in range(7):
        draw.text(
            (120 + 845 * k / 6, 746),
            f"{end * k / 6:g}" if end % 6 == 0 else f"{end * k / 6:.1f}",
            "black",
            font=font,
            anchor="mm",
        )
    draw.text((540, 797), "Wind speed (m/s)", "black", font=font, anchor="mm")
    for index, scale, color in [(1, power * 1000, red), (2, thrust, blue)]:
        last = None
        for row in points:
            if row[0] > end:
                break
            if row[index] is None:
                last = None
                continue
            xy = (120 + 845 * row[0] / end, 705 - 600 * row[index] / scale)
            if last:
                draw.line([last, xy], color, 6)
            draw.circle(xy, 4, color)
            last = xy
    buf = BytesIO()
    image.save(buf, "PNG")
    buf.seek(0)
    return buf


def write_curves(doc, curves, primary, rho, hub_height):
    adopted = match_curves(curves, primary, hub_height)
    anchor = next(p for p in doc.paragraphs if p.text == "风电场风机布置")

    def paragraph(text):
        return anchor.insert_paragraph_before(text, "内容")

    def table(widths):
        t = doc.add_table(rows=0, cols=len(widths))
        t.style = "Table Grid"
        t.autofit = False
        for col, width in zip(t.columns, widths, strict=True):
            col.width = Cm(width)
        anchor._p.addprevious(t._tbl)
        return t

    def add(t, values, header=False, parameter=False):
        row = t.add_row()
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
        if header:
            row._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
        for j, (cell, value) in enumerate(zip(row.cells, values, strict=True)):
            pending = value in ("IEC S（暂定）", "待补")
            write_cell(
                cell,
                str(value),
                green=not (header or pending or (parameter and j == 0)),
                bold=header,
            )
            p = cell.paragraphs[0]
            p.alignment = 1
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.line_spacing = Pt(14)
            for run in p.runs:
                run.font.size = Pt(9)
                if pending:
                    run.font.highlight_color = WD_COLOR_INDEX.YELLOW

    anchor.insert_paragraph_before("风机参数", "Heading 3")
    paragraph(
        "本项目发电量计算的风机基本参数如下图表。"
        if primary and all(c.get("use_for_energy") is not False for c in curves)
        else "本项目初选风机基本参数如下图表。"
    )
    paragraph("表 2.2-1 初选风电机组主要参数").alignment = 1
    labels = [
        "单机容量（MW）",
        "台数",
        "叶片数",
        "Cp",
        "规划风轮直径（m）",
        "规划轮毂高度（m）",
        "切入／额定／切出风速（m/s）",
        "机组等级",
    ]
    summaries = []
    for start in range(0, len(curves), 3):
        group = curves[start : start + 3]
        t = table([5] + [10 / len(group)] * len(group))
        columns = []
        if len(curves) > 1:
            add(
                t,
                ["机型"] + [f"机型{n}（{c['model']}）" for n, c in enumerate(group, start + 1)],
                True,
            )
        for c in group:
            speeds = "／".join(f"{c[k]:g}" for k in ("cut_in", "rated", "cut_out"))
            columns.append(
                [
                    f"{c['capacity']:g}",
                    c["count"],
                    3,
                    f"{c['cp']:.3f}",
                    f"{c['diameter']:g}",
                    c["hub"],
                    speeds,
                    "IEC S（暂定）",
                ]
            )
            if c.get("use_for_energy") is not False:
                summaries.append(
                    f"{c['model']}（{c['capacity']:g} MW，风轮直径 {c['diameter']:g} m、"
                    f"轮毂高度 {c['hub']} m，最大 Cp 为 {c['cp']:.3f}）"
                )
        for values in zip(labels, *columns, strict=True):
            add(t, values, parameter=True)
    for index, c in enumerate(curves, 2):
        rows = _display_rows(c["rows"])
        title = paragraph(f"表 2.2-{index} {c['model']} 初选风电机组功率曲线")
        title.alignment = 1
        title.paragraph_format.keep_with_next = True
        picture = paragraph("")
        picture.alignment = 1
        picture.paragraph_format.keep_with_next = True
        picture.paragraph_format.line_spacing = 1.0
        picture.add_run().add_picture(chart(c), width=Cm(10))
        t = table([1.8, 2.2, 1.9, 1.6] * 2)
        add(t, ["风速\n(m/s)", "功率\n(kW)", "推力系数\nCt", "Cp"] * 2, True)
        t.rows[0].cells[0].paragraphs[0].paragraph_format.keep_with_next = True
        half = ceil(len(rows) / 2)
        for i in range(half):
            values = []
            for j in (i, i + half):
                if j >= len(rows):
                    values.extend([""] * 4)
                    continue
                speed, power, ct, cp = rows[j]
                values.extend(
                    [f"{speed:g}", f"{power:.2f}", "—" if ct is None else f"{ct:g}", f"{cp:.3f}"]
                )
            add(t, values)
        if round(c["rho"], 3) != round(rho, 3):
            paragraph(
                f"注：本功率曲线对应空气密度为 {c['rho']:.3f} kg/m³，与轮毂高度场址空气密度 "
                f"{rho:.3f} kg/m³ 不同；Cp 按曲线自身密度计算，未对曲线做空气密度折算。"
            )
    advice = next(p for p in doc.paragraphs if p.text.startswith("建议下阶段结合场址风资源条件"))
    lead = (
        "本阶段发电量估算暂采用" + "、".join(summaries) + "参考机型功率曲线。"
        if adopted
        else "本阶段初选机型参数见第 2.2.1 节。"
    )
    advice.insert_paragraph_before(lead, "内容")
