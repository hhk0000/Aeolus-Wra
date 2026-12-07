"""Read selected worksheets from a bounded turbine XLSX archive."""

import csv
import posixpath
import re
from io import BytesIO, StringIO
from zipfile import BadZipFile, ZipFile

from lxml import etree

from wind_platform.core.calculations import CalculationError

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def workbook_sheets(raw, preferred=()):
    """Read named sheets in workbook order, falling back to the first sheet."""

    def xml(z, path):
        return etree.fromstring(
            z.read(path), parser=etree.XMLParser(resolve_entities=False, no_network=True)
        )

    try:
        with ZipFile(BytesIO(raw)) as z:
            if sum(i.file_size for i in z.infolist()) > 32 * 1024**2:
                raise ValueError()
            sheets = list(xml(z, "xl/workbook.xml").iter(NS + "sheet"))
            relationships = {
                e.get("Id"): e.get("Target") for e in xml(z, "xl/_rels/workbook.xml.rels")
            }
            targets = [s for s in sheets if s.get("name") in preferred] or [sheets[0]]
            shared = []
            if "xl/sharedStrings.xml" in z.namelist():
                shared = [
                    "".join(t.text or "" for t in s.iter(NS + "t"))
                    for s in xml(z, "xl/sharedStrings.xml").iter(NS + "si")
                ]
            output = {}
            for sheet in targets:
                target = relationships[sheet.get(REL + "id")]
                path = posixpath.normpath(posixpath.join("xl", target)).lstrip("/")
                rows = []
                for row in xml(z, path).iter(NS + "row"):
                    values = {}
                    for cell in row.findall(NS + "c"):
                        ref = re.fullmatch(r"([A-Z]{1,3})\d+", cell.get("r", ""))
                        if not ref:
                            raise ValueError()
                        col = 0
                        for letter in ref[1]:
                            col = col * 26 + ord(letter) - 64
                        if col > 256:
                            raise ValueError()
                        value = cell.findtext(NS + "v", "")
                        if cell.get("t") == "s":
                            value = shared[int(value)]
                        elif cell.get("t") == "inlineStr":
                            value = "".join(t.text or "" for t in cell.iter(NS + "t"))
                        values[col] = value
                    if any(values.values()):
                        rows.append([values.get(i, "") for i in range(1, max(values) + 1)])
                output[sheet.get("name")] = rows
            return output
    except (BadZipFile, KeyError, IndexError, ValueError, etree.XMLSyntaxError) as exc:
        raise CalculationError("无法读取机组发电量工作簿，请检查工作表的表头和数值。") from exc


def workbook_csv(raw):
    buffer = StringIO()
    csv.writer(buffer).writerows(next(iter(workbook_sheets(raw).values())))
    return buffer.getvalue()
