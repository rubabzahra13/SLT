/**
 * Real .xlsx (OOXML) builder — valid package Excel opens without repair.
 * Uses STORED ZIP entries (no compression lib) for a tiny, CPU-light package.
 */

import { buildZipStore, utf8Bytes } from "@/lib/zip-store";

export const EXCEL_BRAND = {
  signature: "1F8FB3",
  blue: "52C8EE",
  orange: "F07840",
  ink: "0F1419",
  inkSecondary: "5C6570",
  softBlue: "E8F7FC",
  zebra: "FAFBFC",
  white: "FFFFFF",
  success: "059669",
} as const;

export type ExcelColumnDef = {
  key: string;
  label: string;
  widthChars?: number;
  money?: boolean;
};

export type ExcelSheetOptions = {
  sheetName: string;
  /** Omit for a bare table: header on row 1, no banner rows. */
  title?: string;
  subtitle?: string;
  metaLine?: string;
  columns: ExcelColumnDef[];
  rows: Record<string, string | number | null | undefined>[];
};

export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Strip control chars Excel rejects inside shared strings. */
function sanitizeText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\u00B7/g, "·"); // keep middle dot; ensure UTF-8 path
}

function displayCell(
  value: string | number | null | undefined
): string {
  const text = String(value ?? "").trim();
  if (!text || text === "-" || text === "None") return "";
  return sanitizeText(text);
}

function colLetter(index: number): string {
  let n = index;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function inferWidthChars(
  column: ExcelColumnDef,
  rows: Record<string, string | number | null | undefined>[]
): number {
  if (column.widthChars) return column.widthChars;
  let max = column.label.length;
  for (const row of rows) {
    const len = displayCell(row[column.key]).length;
    if (len > max) max = len;
  }
  return Math.max(12, Math.min(42, max + 4));
}

/**
 * Style indexes in cellXfs. Index 0 MUST stay Normal/white — Excel uses it as
 * the sheet default for every empty cell (blue page bug if title fill is #0).
 */
const STYLE = {
  normal: 0,
  title: 1,
  subtitle: 2,
  colHeader: 3,
  colHeaderMoney: 4,
  data: 5,
  zebra: 6,
  program: 7,
  programZebra: 8,
  money: 9,
  moneyZebra: 10,
  total: 11,
  totalZebra: 12,
  meta: 13,
} as const;

function dataStyleId(column: ExcelColumnDef, rowIndex: number): number {
  const zebra = rowIndex % 2 === 1;
  if (column.key === "totalPayout") {
    return zebra ? STYLE.totalZebra : STYLE.total;
  }
  if (column.money) return zebra ? STYLE.moneyZebra : STYLE.money;
  if (column.key === "programName") {
    return zebra ? STYLE.programZebra : STYLE.program;
  }
  return zebra ? STYLE.zebra : STYLE.data;
}

class SharedStrings {
  private map = new Map<string, number>();
  private list: string[] = [];

  index(text: string): number {
    const existing = this.map.get(text);
    if (existing !== undefined) return existing;
    const idx = this.list.length;
    this.map.set(text, idx);
    this.list.push(text);
    return idx;
  }

  toXml(): string {
    const items = this.list
      .map((text) => {
        const escaped = escapeXml(text);
        const space = text !== text.trim() || text.includes("  ")
          ? ` xml:space="preserve"`
          : "";
        return `<si><t${space}>${escaped}</t></si>`;
      })
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.list.length}" uniqueCount="${this.list.length}">${items}</sst>`;
  }
}

function buildSheetXml(
  options: ExcelSheetOptions,
  shared: SharedStrings
): string {
  const { title, subtitle, metaLine, columns, rows } = options;
  const colCount = Math.max(columns.length, 1);
  const lastCol = colLetter(colCount - 1);
  const headerRow = title ? 4 : 1;
  const totalRows = rows.length + headerRow;

  const colsXml = columns
    .map((column, index) => {
      const width = inferWidthChars(column, rows);
      return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
    })
    .join("");

  const styledTextCell = (
    ref: string,
    styleId: number,
    text: string
  ): string => {
    const idx = shared.index(text);
    return `<c r="${ref}" s="${styleId}" t="s"><v>${idx}</v></c>`;
  };

  const styledEmptyCell = (ref: string, styleId: number): string =>
    `<c r="${ref}" s="${styleId}"/>`;

  const banner = (rowNum: number, styleId: number, text: string) => {
    const cells: string[] = [];
    for (let i = 0; i < colCount; i += 1) {
      const ref = `${colLetter(i)}${rowNum}`;
      cells.push(
        i === 0
          ? styledTextCell(ref, styleId, text || " ")
          : styledEmptyCell(ref, styleId)
      );
    }
    const ht = rowNum === 1 ? 28 : rowNum === 2 ? 22 : 18;
    return `<row r="${rowNum}" ht="${ht}" customHeight="1">${cells.join("")}</row>`;
  };

  const headerCells = columns
    .map((column, index) => {
      const styleId = column.money ? STYLE.colHeaderMoney : STYLE.colHeader;
      return styledTextCell(
        `${colLetter(index)}${headerRow}`,
        styleId,
        sanitizeText(column.label)
      );
    })
    .join("");

  const dataRowsXml = rows
    .map((row, rowIndex) => {
      const excelRow = rowIndex + headerRow + 1;
      const cells = columns
        .map((column, colIndex) => {
          const text = displayCell(row[column.key]);
          const styleId = dataStyleId(column, rowIndex);
          const ref = `${colLetter(colIndex)}${excelRow}`;
          // Never emit empty shared-string cells — that corrupts workbooks.
          if (!text) return styledEmptyCell(ref, styleId);
          return styledTextCell(ref, styleId, text);
        })
        .join("");
      return `<row r="${excelRow}" ht="20" customHeight="1">${cells}</row>`;
    })
    .join("");

  // Element order matters for Excel (dimension before sheetViews).
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dimension ref="A1:${lastCol}${totalRows}"/>
  <sheetViews>
    <sheetView workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  <cols>${colsXml}</cols>
  <sheetData>
    ${
      title
        ? banner(1, STYLE.title, sanitizeText(title)) +
          banner(2, STYLE.subtitle, sanitizeText(subtitle?.trim() || " ")) +
          banner(3, STYLE.meta, sanitizeText(metaLine?.trim() || " "))
        : ""
    }
    <row r="${headerRow}" ht="22" customHeight="1">${headerCells}</row>
    ${dataRowsXml}
  </sheetData>
</worksheet>`;
}

function buildStylesXml(): string {
  const {
    signature,
    blue,
    ink,
    inkSecondary,
    softBlue,
    zebra,
    white,
    success,
  } = EXCEL_BRAND;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="7">
    <font><sz val="11"/><color rgb="FF${ink}"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="16"/><color rgb="FF${white}"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="12"/><color rgb="FF${ink}"/><name val="Calibri"/><family val="2"/></font>
    <font><sz val="10"/><color rgb="FF${inkSecondary}"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF${ink}"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FF${ink}"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FF${success}"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${signature}"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${blue}"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${softBlue}"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${zebra}"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF${white}"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="6" borderId="0" applyFill="1"/>
  </cellStyleXfs>
  <cellXfs count="14">
    <xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function buildWorkbookXml(sheetNames: string[]): string {
  const sheets = sheetNames
    .map(
      (name, i) =>
        `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join("\n    ");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews>
    <workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/>
  </bookViews>
  <sheets>
    ${sheets}
  </sheets>
</workbook>`;
}

function buildContentTypes(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_, i) =>
      `  <Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join("\n");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;
}

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

function buildWorkbookRels(sheetCount: number): string {
  const rel = (id: number, type: string, target: string) =>
    `  <Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = Array.from({ length: sheetCount }, (_, i) =>
    rel(i + 1, "worksheet", `worksheets/sheet${i + 1}.xml`)
  );
  rels.push(rel(sheetCount + 1, "styles", "styles.xml"));
  rels.push(rel(sheetCount + 2, "sharedStrings", "sharedStrings.xml"));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels.join("\n")}
</Relationships>`;
}

/** Build a real .xlsx file with one worksheet per entry. */
export function buildXlsxWorkbook(sheets: ExcelSheetOptions[]): Uint8Array {
  const shared = new SharedStrings();
  const sheetXml = sheets.map((sheet) => buildSheetXml(sheet, shared));
  const names = sheets.map(
    (sheet, i) => sheet.sheetName.slice(0, 31) || `Sheet${i + 1}`
  );
  return buildZipStore([
    {
      path: "[Content_Types].xml",
      data: utf8Bytes(buildContentTypes(sheets.length)),
    },
    { path: "_rels/.rels", data: utf8Bytes(ROOT_RELS) },
    { path: "xl/workbook.xml", data: utf8Bytes(buildWorkbookXml(names)) },
    {
      path: "xl/_rels/workbook.xml.rels",
      data: utf8Bytes(buildWorkbookRels(sheets.length)),
    },
    { path: "xl/styles.xml", data: utf8Bytes(buildStylesXml()) },
    { path: "xl/sharedStrings.xml", data: utf8Bytes(shared.toXml()) },
    ...sheetXml.map((xml, i) => ({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      data: utf8Bytes(xml),
    })),
  ]);
}

/** Single-sheet workbook. */
export function buildXlsx(options: ExcelSheetOptions): Uint8Array {
  return buildXlsxWorkbook([options]);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
