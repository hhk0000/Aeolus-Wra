"""Index the approved chapter 2 working copy without exporting its sample text."""

import csv
import sys
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn

# Zero-based paragraph offsets in the converted source. Never use on edited drafts.
STARTS = {
    0: "excluded",
    30: "2",
    31: "2.1",
    42: "2.2",
    56: "2.2.3",
    64: "2.2.4",
    70: "2.3",
    124: "2.4",
    138: "2.5",
    166: "2.5.3",
    268: "2.6",
    312: "2.6.3",
    477: "2.7",
    521: "2.8",
    523: "2.8.1",
    541: "2.8.2",
    548: "2.9",
    593: "2.10",
    675: "2.11",
    753: "2.12",
    765: "2.13",
    775: "2.14",
}


def inventory(source):
    doc = Document(source)
    paragraphs = doc.paragraphs
    if len(paragraphs) != 791 or len(doc.tables) != 74:
        raise ValueError("母版结构变化，需重新核对分段")
    for i, key in STARTS.items():
        if i >= 268 and not paragraphs[i].text.strip().startswith(key):
            raise ValueError(f"母版段落偏移 {i}")
    section = "excluded"
    p, t = -1, 0
    for node in doc.element.body:
        if node.tag == qn("w:p"):
            p += 1
            section = STARTS.get(p, section)
            label = f"P{p:03}"
            info = paragraphs[p].style.name
        elif node.tag == qn("w:tbl"):
            t += 1
            label = f"T{t:02}"
            info = f"{len(node.tr_lst)}x{len(node.tblGrid.gridCol_lst)}"
        else:
            continue
        images = node.xpath(".//*[local-name()='imagedata']")
        objects = node.xpath(".//*[local-name()='OLEObject']")
        yield (
            section,
            label,
            info,
            len(images),
            ",".join(o.get("ProgID", "") for o in objects),
        )


if __name__ == "__main__":
    rows = list(inventory(sys.argv[1]))
    with Path(sys.argv[2]).open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(
            ["母版分段", "对象", "段落样式或表格行列", "图像引用含预览", "嵌入对象"]
        )
        writer.writerows(rows)
    print(
        len(rows),
        sum(row[3] for row in rows),
        sum(len(row[4].split(",")) for row in rows if row[4]),
    )
