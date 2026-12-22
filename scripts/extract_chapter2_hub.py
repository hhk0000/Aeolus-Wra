"""Build a clean table-only fragment for layout tests from the indexed local copy."""

import sys
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

from docx import Document
from wind_platform.services.chapter2_hub_word import fill_hub_tables


def extract(source, target):
    if (
        sha256(source.read_bytes()).hexdigest()
        != "371751f15cbc6d1c4f4285834dbf7f01f89d51a07e5dae82ce6891baff653d3e"
    ):
        raise ValueError("母版版本不匹配，请重新核对索引。")
    original = Document(source)
    draft = Document()
    section = draft.sections[0]
    for key in (
        "page_height",
        "page_width",
        "top_margin",
        "bottom_margin",
        "left_margin",
        "right_margin",
    ):
        setattr(section, key, getattr(original.sections[0], key))
    draft.styles["Normal"].element.getparent().replace(
        draft.styles["Normal"].element, deepcopy(original.styles["Normal"].element)
    )
    captions = [552, 558, 569, 574, 582]
    for idx, table in zip(captions, original.tables[55:60], strict=True):
        src = original.paragraphs[idx]
        p = draft.add_paragraph()
        p._p.append(deepcopy(src._p.pPr))
        p.paragraph_format.page_break_before = bool(draft.tables)
        p.paragraph_format.keep_with_next = True
        # Carry only the visible caption, not old field codes and cached numbers.
        for text, run in (
            ("表", src.runs[0]),
            (src.text.split(maxsplit=1)[1].replace("100m", ""), src.runs[-1]),
        ):
            target_run = p.add_run()
            if run._r.rPr is not None:
                target_run._r.append(deepcopy(run._r.rPr))
            target_run.text = text
        draft.element.body.insert(-1, deepcopy(table._tbl))
    fill_hub_tables(draft.tables, None)
    draft.save(target)


if __name__ == "__main__":
    extract(Path(sys.argv[1]), Path(sys.argv[2]))
