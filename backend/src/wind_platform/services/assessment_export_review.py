"""Build the export review from document marks and analysis flags."""

from io import BytesIO
from zipfile import ZipFile

from lxml import etree

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
LABELS = {
    "初选风电机组主要参数": "表 2.2-1 机组等级 IEC S（暂定）及待补参数请复核",
    "发电量计算结果待补": "第 3.1 节发电量计算结果待补",
    "数据点位坐标": "中尺度选点的经纬度或海拔需核对",
    "查询到【地区】": "风压法所采用的基本风压地区需补填",
    "风功率密度等级": "风功率密度等级缺少适用高度层或有效数据，需人工补全",
    "各风机年发电量估算表": "机组发电量样例表需替换为实际数据",
    "不确定因素对发电量影响分析": "发电量敏感性样例表需替换并复核",
    "数据选点和场区范围图": "中尺度选点和场区范围样例图需替换",
    "资信": "编制单位资信等级证明需替换",
    "卷册检索号": "封面标识与卷册检索号需核对",
}


def marked_colors(block):
    for run in block.iter(W + "r"):
        if not any(t.text for t in run.iter(W + "t")):
            continue
        props = run.find(W + "rPr")
        if props is None:
            continue
        for tag, attr in (("highlight", "val"), ("shd", "fill")):
            element = props.find(W + tag)
            if element is not None:
                color = element.get(W + attr, "").lower()
                if color in {"yellow", "ffff00"}:
                    yield "yellow"
                elif color in {"red", "ff0000"}:
                    yield "red"


def export_review(data, *, representative_year_needs_review=False, disaster_region_unmatched=False):
    groups = {"red": {}, "yellow": {}}
    with ZipFile(BytesIO(data)) as package:
        document = etree.fromstring(package.read("word/document.xml"))
    caption = ""
    for block in document.find(W + "body"):
        if block.tag == W + "tbl":
            label = caption or "表格内标记项需核对"
        elif block.tag == W + "p":
            label = "".join(t.text or "" for t in block.iter(W + "t")).strip()
            if label.startswith("表"):
                caption = label.split("【", 1)[0].strip()
            elif label:
                caption = ""
        else:
            continue
        if any(
            bookmark.get(W + "name") in {"AeolusReviewField_131", "AeolusReviewField_135"}
            for bookmark in block.findall(W + "bookmarkStart")
        ):
            display = "项目名称需补填"
        else:
            display = next((name for pattern, name in LABELS.items() if pattern in label), None)
        display = display or label.split("【", 1)[0].strip(" ：。") or label or "正文待补字段"
        for color in marked_colors(block):
            groups[color][display[:85]] = None
    if representative_year_needs_review:
        groups["yellow"]["自动推荐代表年距报告编制年份已满 5 年，需复核"] = None
    if disaster_region_unmatched:
        groups["yellow"]["1.7 节未识别到项目所在省市，已按通用灾害表述生成，请核实"] = None
    return {color: list(labels) for color, labels in groups.items()}
