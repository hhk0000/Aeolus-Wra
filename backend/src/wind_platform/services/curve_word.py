"""Native Word tables for preliminary turbine selection."""

from io import BytesIO
from math import ceil

from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.shared import Cm, Pt
from PIL import Image, ImageDraw, ImageFont

from wind_platform.services.assessment_curves import match_curves
from wind_platform.services.energy_word import write_cell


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
            summaries.append(
                f"{c['model']}（{c['capacity']:g} MW，风轮直径 {c['diameter']:g} m、"
                f"轮毂高度 {c['hub']} m，最大 Cp 为 {c['cp']:.3f}）"
            )
        for values in zip(labels, *columns, strict=True):
            add(t, values, parameter=True)
    paragraph(
        "注：本表机组安全等级为前期默认占位，非厂家认证结论，"
        "应结合第 1.6 节场址参考风速初判及厂家载荷复核确定。"
    )
    for index, c in enumerate(curves, 2):
        rows = c["rows"]
        pages = ceil(len(rows) / 32)
        size = ceil(len(rows) / pages)
        for offset in range(0, len(rows), size):
            title = paragraph(
                f"表 2.2-{index} {c['model']} 初选风电机组功率曲线" + ("（续）" if offset else "")
            )
            title.alignment = 1
            title.paragraph_format.page_break_before = True
            t = table([1.9, 2.2, 2, 1.6, 7.3])
            add(t, ["风速(m/s)", "功率(kW)", "推力系数Ct", "Cp", "功率及推力系数"], True)
            for speed, power, ct, cp in rows[offset : offset + size]:
                add(
                    t,
                    [
                        f"{speed:g}",
                        f"{power:.2f}",
                        "—" if ct is None else f"{ct:g}",
                        f"{cp:.3f}",
                        "",
                    ],
                )
            cell = t.cell(1, 4).merge(t.cell(-1, 4))
            cell.text = ""
            cell.vertical_alignment = 1
            p = cell.paragraphs[0]
            p.alignment = 1
            p.paragraph_format.line_spacing = 1.0
            p.add_run().add_picture(chart(c), width=Cm(6.7))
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
