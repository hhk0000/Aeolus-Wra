"""Rebind the editable Shanghai example without changing the approved Word file."""

import re
from copy import deepcopy
from io import BytesIO

from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Emu, Pt, RGBColor
from docx.text.run import Run
from PIL import Image, ImageOps

from wind_platform.core.calculations import CalculationError

PROJECT_HEADER_BOOKMARKS = {181, 182, 183, 184, 185}
PROJECT_NAME_BOOKMARKS = {131, 135, 138} | PROJECT_HEADER_BOOKMARKS
SAMPLE_FIELDS = {
    **dict.fromkeys({131, 135} | PROJECT_HEADER_BOOKMARKS, "项目名称／XXX地区"),
    **dict.fromkeys((138, 140), "项目名称"),
    155: "海拔高度",
    156: "经度",
    157: "纬度",
    159: "参数k",
    160: "参数A",
    177: "容量系数",
    178: "年装机满发利用小时",
    179: "年上网电量",
    180: "不确定因素影响范围",
}


def format_report_picture(shape):
    shape.height = Emu(round(Cm(14) * shape.height / shape.width))
    shape.width = Cm(14)
    extent = shape._inline.find(qn("wp:effectExtent"))
    if extent is None:
        extent = OxmlElement("wp:effectExtent")
        wp_extent = shape._inline.find(qn("wp:extent"))
        if wp_extent is not None:
            wp_extent.addnext(extent)
        else:
            shape._inline.insert(0, extent)
    for side in ("l", "t", "r", "b"):
        extent.set(side, "9525")
    properties = shape._inline.graphic.graphicData.pic.spPr
    for existing in properties.xpath("./a:ln"):
        properties.remove(existing)
    line = OxmlElement("a:ln")
    line.set("w", "6350")
    fill = OxmlElement("a:solidFill")
    color = OxmlElement("a:srgbClr")
    color.set("val", "000000")
    fill.append(color)
    line.append(fill)
    properties.append(line)


def is_green(run):
    props = run.find(qn("w:rPr"))
    if props is None:
        return False
    color = props.find(qn("w:color"))
    highlight = props.find(qn("w:highlight"))
    return (
        color is not None
        and color.get(qn("w:val")) in {"008000", "00B050"}
        and (highlight is None or highlight.get(qn("w:val")) == "none")
        and props.find(qn("w:shd")) is None
    )


def replace_wording(paragraph, old, new):
    nodes = list(paragraph.iter(qn("w:t")))
    text = "".join(node.text or "" for node in nodes)
    start = text.find(old)
    if start < 0:
        raise CalculationError(f"评估模板缺少文字锚点：{old}")
    end = start + len(old)
    offset = 0
    for node in nodes:
        value = node.text or ""
        next_offset = offset + len(value)
        if offset < end and next_offset > start:
            prefix = value[: max(0, start - offset)]
            suffix = value[max(0, end - offset) :]
            node.text = prefix + (new if offset <= start < next_offset else "") + suffix
        offset = next_offset


def remove_long_term_word_content(doc):
    for paragraph in doc.paragraphs:
        content = paragraph.text
        if (
            "按年平均风速相对20年平均风速" in content
            or "【20年统计起止年份】" in content
            or (
                content.startswith(("图1.3-2", "图1.4-1", "图1.4-2"))
                and "近20年平均风速图" in content
            )
        ):
            paragraph._p.getparent().remove(paragraph._p)
        elif "近20年各年风速表" in content:
            replace_wording(paragraph._p, "近20年各年风速表", "资料期各年风速表")
    for shape in doc.inline_shapes:
        if shape._inline.docPr.name == "近20年平均风速图":
            rid = shape._inline.graphic.graphicData.pic.blipFill.blip.embed
            paragraph = shape._inline.xpath("ancestor::w:p[1]")[0]
            paragraph.getparent().remove(paragraph)
            if rid not in doc.element.xpath(".//@r:id | .//@r:embed | .//@r:link"):
                doc.part.drop_rel(rid)
            return
    raise CalculationError("评估模板缺少图位：近20年平均风速图")


def adjust_reviewed_year_wording(paragraph, direct, review_required, is_flat, *, selected_newer):
    text = paragraph.text
    if direct:
        start = text.find("考虑到")
        end = text.find("选取【代表年份】年1—12月", start)
        if start < 0 or end < 0:
            raise CalculationError("评估模板缺少代表年选取段落锚点")
        replace_wording(paragraph._p, text[start:end], "因此")
        return
    if not (review_required and selected_newer):
        replace_wording(
            paragraph._p, "考虑到【偏差最小年份】年距本阶段较远，经比选，", "经综合比选，"
        )
        replace_wording(
            paragraph._p, "综合考虑年平均风速偏差和资料时效性，", "综合考虑各年风速代表性，"
        )
    if not is_flat and "，符合本项目平风年判定条件" in paragraph.text:
        replace_wording(paragraph._p, "，符合本项目平风年判定条件", "")


def restore_chart_anchors(doc, titles, *, sample_title=None):
    for paragraph in doc.paragraphs:
        for shape in paragraph._p.xpath(".//w:pict/*[local-name()='shape']"):
            title = shape.get("id")
            if title not in titles:
                continue
            style = shape.get("style", "")
            width = re.search(r"(?:^|;)width:([\d.]+)pt", style)
            height = re.search(r"(?:^|;)height:([\d.]+)pt", style)
            images = shape.xpath("./*[local-name()='imagedata']")
            if not width or not height or len(images) != 1:
                raise CalculationError(f"评估模板图位无效：{title}")
            rid = images[0].get(qn("r:id"))
            if rid not in doc.part.related_parts:
                raise CalculationError(f"评估模板图位缺少图片：{title}")
            image = BytesIO(doc.part.related_parts[rid].blob)
            if title == sample_title:
                with Image.open(image) as raw:
                    sample = ImageOps.expand(
                        raw.convert("RGB"), border=max(6, round(raw.width * 0.008)), fill="#FFEA65"
                    )
                image = BytesIO()
                sample.save(image, format="PNG")
                image.seek(0)
            picture = paragraph.add_run().add_picture(
                image,
                width=Pt(float(width[1])),
                height=Pt(float(height[1])),
            )
            picture._inline.docPr.name = title
            old = shape.getparent()
            old.getparent().remove(old)


def wrap_long_project_header(paragraph, project):
    (right_stop,) = paragraph.paragraph_format.tab_stops
    title = paragraph.runs[-1].text
    # Allow one 10.5-point character of room between the project and the title.
    width = (len(project) + len(title) + 1) * Pt(10.5)
    if width > right_stop.position:
        (tab,) = paragraph._p.xpath("./w:r/w:tab")
        if tab.getparent().find(qn("w:br")) is None:
            tab.addprevious(OxmlElement("w:br"))
            paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT


def restore_sample_fields(
    paragraphs, fields, *, reviewed_layout=False, replace_highlighted_project=False
):
    prefix = "AeolusReviewField_"
    for paragraph in paragraphs:
        for bookmark in paragraph._p.xpath("./w:bookmarkStart"):
            name = bookmark.get(qn("w:name"), "")
            if not name.startswith(prefix):
                continue
            number = name.removeprefix(prefix)
            if not re.fullmatch(r"[0-9]+", number):
                raise CalculationError(f"评估模板书签编号无效：{name}")
            number = int(number)
            if reviewed_layout and number in (155, 156, 157):
                continue
            if replace_highlighted_project and number == 140:
                continue
            field = SAMPLE_FIELDS.get(number)
            if field not in fields:
                continue
            start = paragraph._p.index(bookmark)
            end = next(
                (
                    element
                    for element in paragraph._p[start + 1 :]
                    if element.tag == qn("w:bookmarkEnd")
                    and element.get(qn("w:id")) == bookmark.get(qn("w:id"))
                ),
                None,
            )
            if end is None:
                raise CalculationError(f"评估模板书签缺少结束位置：{name}")
            text_nodes = [
                node
                for element in paragraph._p[start + 1 : paragraph._p.index(end)]
                for node in element.iter(qn("w:t"))
            ]
            if not text_nodes:
                continue
            if replace_highlighted_project and number in PROJECT_NAME_BOOKMARKS:
                run = Run(text_nodes[0].getparent(), paragraph)
                run.font.color.rgb = RGBColor.from_string("008000")
                run.font.highlight_color = None
                for shade in run._r.xpath("./w:rPr/w:shd"):
                    shade.getparent().remove(shade)
                apply_typefaces(run._r)
                if number in PROJECT_HEADER_BOOKMARKS:
                    wrap_long_project_header(paragraph, fields[field])
            elif not all(is_green(node.getparent()) for node in text_nodes):
                continue
            text_nodes[0].text = f"【{field}】"
            for node in text_nodes[1:]:
                node.text = ""


def select_thunderstorm_section(doc, enabled):
    children = list(doc.element.body)
    texts = ["".join(node.text or "" for node in child.iter(qn("w:t"))) for child in children]
    start = next((i for i, text in enumerate(texts) if text.startswith("（3）五日雷暴法")), None)
    if start is None:
        raise CalculationError("评估模板缺少章节：五日雷暴法")
    end = next(
        (
            i
            for i in range(start + 1, len(texts))
            if "【实际参与比选的方法】" in texts[i]
            or (texts[i].startswith("综合以上方法计算结果") and "【机组参考风速类别】" in texts[i])
        ),
        None,
    )
    if end is None:
        raise CalculationError("评估模板缺少字段：实际参与比选的方法")
    if not enabled:
        for child in children[start:end]:
            doc.element.body.remove(child)
    else:
        for child, text in zip(children[start:end], texts[start:end], strict=True):
            if "由分析配置按 73 个样本的查表值填写" in text:
                replace_wording(
                    child,
                    "由分析配置按 73 个样本的查表值填写",
                    "按 73 个样本对应的系数取值",
                )


def omit_pressure_section(doc, *, thunderstorm):
    body = doc.element.body
    children = list(body)
    texts = ["".join(node.text or "" for node in child.iter(qn("w:t"))) for child in children]
    start = next((i for i, text in enumerate(texts) if text.strip() == "（1）风压法"), None)
    end = next((i for i, text in enumerate(texts) if text.strip() == "（2）平均风速倍数法"), None)
    if start is None or end is None or end <= start:
        return
    for child in children[start:end]:
        body.remove(child)
    replace_wording(children[end], "（2）平均风速倍数法", "（1）平均风速倍数法")
    for child, text in zip(children[end:], texts[end:], strict=True):
        if text.strip() == "灾害性天气":
            break
        for number in range(4, 8):
            for _ in range(text.count(f"1-{number}）") + text.count(f"1-{number})")):
                replace_wording(child, f"1-{number}", f"1-{number - 3}")
    comparison_prefix = "综合以上方法计算结果，出于安全保守考虑，取各方法较大值，"
    for child, text in zip(children, texts, strict=True):
        if thunderstorm and text.startswith("（3）五日雷暴法"):
            replace_wording(child, "（3）五日雷暴法", "（2）五日雷暴法")
        if not thunderstorm:
            if text.startswith("本节采用多种方法估算场址"):
                replace_wording(
                    child,
                    text,
                    "本节采用平均风速倍数法估算场址 50 年一遇最大风速，"
                    "并折算至标准空气密度（1.225 kg/m³）作为机组安全等级初判依据。",
                )
            elif text.startswith("本节估算场址"):
                replace_wording(child, "各方法统一换算至场址空气密度后进行比较。", "")
            if comparison_prefix in text:
                replace_wording(child, comparison_prefix, "根据平均风速倍数法计算结果，")
            elif text.startswith("综合以上方法计算结果"):
                replace_wording(child, "综合以上方法计算结果", "根据平均风速倍数法计算结果")


def clear_generated_chart_note(caption):
    if caption is None or caption.tag != qn("w:p"):
        return
    nodes = list(caption.iter(qn("w:t")))
    joined = "".join(node.text or "" for node in nodes)
    note = re.search(r"[ \u3000]*【换图】[ \u3000]*$", joined)
    if note is None:
        return
    remaining = note.start()
    for node in nodes:
        value = node.text or ""
        node.text = value[:remaining]
        remaining = max(0, remaining - len(value))


def apply_typefaces(run):
    props = run.get_or_add_rPr()
    fonts = props.get_or_add_rFonts()
    fonts.attrib.clear()
    fonts.set(qn("w:eastAsia"), "宋体")
    for script in ("ascii", "hAnsi", "cs"):
        fonts.set(qn(f"w:{script}"), "Times New Roman")


def add_wrap_points(text, *, chunk_size=12):
    return re.sub(
        r"[!-~]{17,}",
        lambda match: "\u200b".join(
            match[0][start : start + chunk_size] for start in range(0, len(match[0]), chunk_size)
        ),
        text,
    )


def fit_table_to_window(table):
    props = table._tbl.tblPr
    (width,) = props.xpath("./w:tblW")
    width.set(qn("w:w"), "5000")
    width.set(qn("w:type"), "pct")
    props.get_or_add_tblLayout().set(qn("w:type"), "autofit")
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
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


def set_body_font(element, font, *, caption):
    apply_typefaces(element)
    font.size = Pt(10.5 if caption else 12)
    props = element.rPr
    complex_size = props.find(qn("w:szCs"))
    if complex_size is None:
        complex_size = OxmlElement("w:szCs")
        props.sz.addnext(complex_size)
    complex_size.set(qn("w:val"), props.sz.get(qn("w:val")))
    if caption:
        font.bold = True


def format_body_text(doc):
    caption_style = doc.styles["图表名称"]
    set_body_font(caption_style.element, caption_style.font, caption=True)
    in_body = False
    for paragraph in doc.paragraphs:
        style = paragraph.style.name
        if style == "Heading 1":
            in_body = True
        if style.startswith(("Heading ", "TOC")):
            continue
        caption = style == "图表名称" or re.match(r"^[图表]\s*\d+\.\d+[-‑]\d+", paragraph.text)
        if not caption and not (in_body and style in {"Normal", "内容"}):
            continue
        for element in paragraph._p.xpath(".//w:r[w:t or w:noBreakHyphen or w:softHyphen]"):
            set_body_font(element, Run(element, paragraph).font, caption=caption)


def style_inserted_numbers(run, *, density_units=False):
    unit = r"(?: kg/m³)?" if density_units else ""
    parts = re.split(rf"([-−+]?[0-9]+(?:[.,][0-9]+)*{unit})", run.text)
    if len(parts) == 1:
        return
    prototype = deepcopy(run._r)
    current = run
    run.text = parts[0]
    for index, part in enumerate(parts[1:], 1):
        if part:
            following = Run(deepcopy(prototype), run._parent)
            following.text = part
            current._r.addnext(following._r)
            current = following
            if index % 2:
                apply_typefaces(current._r)
    if not parts[0]:
        run._r.getparent().remove(run._r)


def apply_formula_typefaces(body):
    for table in body.xpath("./w:tbl"):
        if not any(
            re.fullmatch(r"[（(]1-[1-7][）)]", "".join(p.xpath(".//w:t/text()")).strip())
            for p in table.xpath(".//w:p")
        ):
            continue
        for run in table.iter(qn("w:r")):
            if not any(node.text for node in run.iter(qn("w:t"))):
                continue
            apply_typefaces(run)


EXTREME_CONCLUSION = " m/s。按《风力发电场设计规范》（GB 51096—2015）表 3.2.12 的参考风速初判，"


def revise_extreme_conclusion(paragraph, speed, wind_class, *, bind_class=False):
    runs = [run for run in paragraph.runs if run.text]
    green = next((run._r for run in runs if run.text == speed and is_green(run._r)), None)
    if green is None:
        raise CalculationError("评估模板缺少绿色字段：标准空气密度下最大风速")
    black = runs[0]._r
    screening = (
        f"场址风速对应 IEC {wind_class} 类及以上的机组。"
        if wind_class
        else "场址风速超过 I 类参考风速，应由设计者按 S 类确定参数。"
    )
    anchor = next(iter(paragraph._p.findall(qn("w:commentRangeEnd"))), None)
    runs_to_add = [
        (
            black,
            "综合以上方法计算结果，出于安全保守考虑，"
            "推荐风电场区范围内标准空气密度下的 50 年一遇最大风速取 ",
        ),
        (green, speed),
    ]
    if bind_class:
        runs_to_add.extend(
            [
                (black, EXTREME_CONCLUSION + "对应 "),
                (green, "【机组参考风速类别】"),
                (black, "。"),
            ]
        )
        if not wind_class:
            runs_to_add.append((black, "应由设计者确定 S 类参数。"))
    else:
        runs_to_add.append((black, EXTREME_CONCLUSION + screening))
    runs_to_add.append((black, "最终机型应结合轮毂高度处年平均风速和湍流强度，由厂家复核。"))
    for template, text in runs_to_add:
        new = Run(deepcopy(template), paragraph)
        new.text = text
        if anchor is None:
            paragraph._p.append(new._r)
        else:
            anchor.addprevious(new._r)
    for run in runs:
        paragraph._p.remove(run._r)


def validate_release(doc, *, reviewed_layout=False):
    titles = {
        "近20年平均风速图",
        "风速和风功率密度月变化图",
        "风速和风功率密度日变化图",
        "风速和风能频率图",
        "风向频率玫瑰图",
        "风能频率玫瑰图",
        "威布尔分布图",
    }
    restore_chart_anchors(doc, titles)
    missing = titles - {shape._inline.docPr.name for shape in doc.inline_shapes}
    if missing:
        raise CalculationError(f"评估模板缺少图位：{'、'.join(sorted(missing))}")
    fields = set(SAMPLE_FIELDS.values())
    restore_sample_fields(doc.paragraphs, fields, reviewed_layout=reviewed_layout)
    for section in doc.sections:
        restore_sample_fields(section.header.paragraphs, fields, reviewed_layout=reviewed_layout)
    select_thunderstorm_section(doc, enabled=True)
    summary = next((p for p in doc.paragraphs if "【实际参与比选的方法】" in p.text), None)
    if summary is not None:
        revise_extreme_conclusion(summary, "【标准空气密度下最大风速】", None)
    elif not any(
        p.text.startswith("综合以上方法计算结果")
        and {"【标准空气密度下最大风速】", "【机组参考风速类别】"}
        <= set(re.findall(r"【[^】]+】", p.text))
        for p in doc.paragraphs
    ):
        raise CalculationError("评估模板缺少极大风速结论段落")
    if reviewed_layout:
        body = "\n".join(p.text for p in doc.paragraphs)
        for field in (
            "20年统计起止年份",
            "10年统计起止年份",
            "偏差最小年份",
            "分析高度空气密度",
            "轮毂高度",
            "中尺度纬度",
            "中尺度经度",
            "中尺度点位海拔",
        ):
            if f"【{field}】" not in body:
                raise CalculationError(f"评估模板缺少字段：{field}")
    remove_long_term_word_content(doc)


def refresh_contents(doc):
    """Keep cached headings accurate until the reader refreshes page fields."""
    headings = [
        p for p in doc.paragraphs if p.style.name in ("Heading 1", "Heading 2", "Heading 3")
    ]
    entries = [p for p in doc.paragraphs if p.style.name in ("toc 1", "toc 2", "toc 3")]
    if not entries or not headings:
        return
    prototypes = {p.style.name: p._p for p in entries[1:]}
    counters = [0, 0, 0]
    for idx, h in enumerate(headings, 1):
        level = int(h.style.name[-1])
        counters[level - 1] += 1
        counters[level:] = [0] * (3 - level)
        if idx == 1:
            continue
        item = deepcopy(prototypes[f"toc {level}"])
        bookmark = f"AeolusContents{idx}"
        start = OxmlElement("w:bookmarkStart")
        start.set(qn("w:id"), str(60000 + idx))
        start.set(qn("w:name"), bookmark)
        end = OxmlElement("w:bookmarkEnd")
        end.set(qn("w:id"), str(60000 + idx))
        h._p.insert(1, start)
        h._p.append(end)
        link = item.xpath("./w:hyperlink")[0]
        link.set(qn("w:anchor"), bookmark)
        for instr in link.xpath(".//w:instrText"):
            if "PAGEREF" in instr.text:
                instr.text = f"PAGEREF {bookmark} \\h"
        nodes = link.xpath(".//w:t")
        nodes[0].text = ".".join(map(str, counters[:level]))
        nodes[1].text = h.text
        for node in nodes[2:-1]:
            node.text = ""
        nodes[-1].text = "—"
        entries[1]._p.addprevious(item)
    for old in entries[1:]:
        old._p.getparent().remove(old._p)
    for p in doc.paragraphs:
        if p.text in ("1. 风资源分析", "2. 发电量计算") or p.text.startswith(
            ("（1）补充实测", "（2）开展机型")
        ):
            p.paragraph_format.keep_with_next = True
