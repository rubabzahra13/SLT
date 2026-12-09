"""Minimal branded .xlsx builder for payroll statements (no openpyxl)."""
from __future__ import annotations

import io
import zipfile
from typing import Any, Iterable
from xml.sax.saxutils import escape

COLUMNS = [
    ("completedDate", "Completed Date", False),
    ("programName", "Program Name", False),
    ("category", "Category", False),
    ("package", "Package Type", False),
    ("timeLimit", "Mix Length", False),
    ("voiceoverAddon", "Voiceover Add-On", True),
    ("voProducer", "VO Producer", False),
    ("originalProducer", "Original Producer", False),
    ("rushFee", "Rush Fee", True),
    ("danceExtraSongs", "Dance Extra Songs", False),
    ("danceExtraSongTime", "Dance Extra Song Time", False),
    ("producerRate", "My Compensation Rate", False),
    ("voiceoverPayout", "Voiceover Compensation", True),
    ("rushPayout", "Rush Compensation", True),
    ("miscellaneousAdjustment", "Misc Adjustment", True),
    ("danceExtraSongsPayout", "Dance Extra Songs Compensation", True),
    ("danceExtraSongTimePayout", "Dance Extra Song Time Compensation", True),
    ("totalPayout", "Total Payout", True),
]


def _col_letter(index: int) -> str:
    n = index
    out = ""
    while n >= 0:
        out = chr((n % 26) + 65) + out
        n = n // 26 - 1
    return out


def _cell(ref: str, text: str, style: int = 0) -> str:
    value = escape(str(text or ""))
    if not value:
        return f'<c r="{ref}" s="{style}"/>'
    return f'<c r="{ref}" s="{style}" t="inlineStr"><is><t>{value}</t></is></c>'


def build_payroll_xlsx(
    rows: Iterable[dict[str, Any]],
    *,
    producer_name: str,
    period_label: str,
) -> bytes:
    row_list = list(rows)
    total = sum(float(r.get("rawTotalPayout") or 0) for r in row_list)
    total_label = f"${total:,.0f}" if total == int(total) else f"${total:,.2f}"
    title = "Sounds Like That"
    subtitle = " · ".join(
        part for part in ("Payroll Statement", producer_name.strip(), period_label.strip()) if part
    )
    meta = f"{len(row_list)} line item{'s' if len(row_list) != 1 else ''} · Total {total_label}"
    last_col = _col_letter(len(COLUMNS) - 1)

    sheet_rows = [
        f'<row r="1" ht="28" customHeight="1">'
        + "".join(_cell(f"{_col_letter(i)}1", title if i == 0 else "", 1) for i in range(len(COLUMNS)))
        + "</row>",
        f'<row r="2" ht="22" customHeight="1">'
        + "".join(_cell(f"{_col_letter(i)}2", subtitle if i == 0 else "", 2) for i in range(len(COLUMNS)))
        + "</row>",
        f'<row r="3" ht="18" customHeight="1">'
        + "".join(_cell(f"{_col_letter(i)}3", meta if i == 0 else "", 3) for i in range(len(COLUMNS)))
        + "</row>",
        f'<row r="4" ht="22" customHeight="1">'
        + "".join(
            _cell(f"{_col_letter(i)}4", label, 5 if money else 4)
            for i, (_, label, money) in enumerate(COLUMNS)
        )
        + "</row>",
    ]
    for idx, row in enumerate(row_list):
        excel_row = idx + 5
        zebra = idx % 2 == 1
        cells = []
        for i, (key, _, money) in enumerate(COLUMNS):
            style = 7 if zebra else 6
            if key == "totalPayout":
                style = 9 if zebra else 8
            elif money:
                style = 7 if zebra else 6
            cells.append(_cell(f"{_col_letter(i)}{excel_row}", row.get(key) or "", style))
        sheet_rows.append(
            f'<row r="{excel_row}" ht="20" customHeight="1">{"".join(cells)}</row>'
        )

    sheet = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:{last_col}{max(len(row_list) + 4, 4)}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  <sheetData>{"".join(sheet_rows)}</sheetData>
</worksheet>"""

    styles = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="11"/><color rgb="FF0F1419"/><name val="Calibri"/></font>
    <font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF0F1419"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF059669"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F8FB3"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF52C8EE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F7FC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFAFBFC"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="0" fontId="3" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf>
  </cellXfs>
</styleSheet>"""

    workbook = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Payroll" sheetId="1" r:id="rId1"/></sheets>
</workbook>"""

    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"""

    root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""

    workbook_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", workbook)
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        zf.writestr("xl/styles.xml", styles)
        zf.writestr("xl/worksheets/sheet1.xml", sheet)
    return buf.getvalue()


def zip_files(entries: list[tuple[str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        used: set[str] = set()
        for name, data in entries:
            final = name
            n = 2
            while final.lower() in used:
                stem, dot, ext = name.rpartition(".")
                final = f"{stem}_{n}.{ext}" if dot else f"{name}_{n}"
                n += 1
            used.add(final.lower())
            zf.writestr(final, data)
    return buf.getvalue()
