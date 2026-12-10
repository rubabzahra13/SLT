/**
 * The one definition of a producer payroll statement: its columns, their order
 * and how a cell reads. The Send Statements table, the Excel download, the
 * emailed file, the email body and the previews all render from here.
 */

export const STATEMENT_COLUMNS = [
  { key: "coachName", label: "Coach Name", widthChars: 22 },
  { key: "programName", label: "Program Name", widthChars: 28 },
  { key: "package", label: "Package Type", widthChars: 18 },
  { key: "timeLimit", label: "Mix Length", widthChars: 12 },
  { key: "musicAffiliate", label: "Music Affiliate", widthChars: 30 },
  { key: "totalPayout", label: "Producer Payout", widthChars: 17, money: true },
  { key: "invoice", label: "Invoice Number", widthChars: 16 },
  { key: "mixStartDate", label: "Mix Start Date", widthChars: 16 },
  { key: "mixCompletedDate", label: "Mix Completed Date", widthChars: 20 },
  { key: "rushOrder", label: "Rush Order", widthChars: 14 },
  {
    key: "miscellaneousAdjustment",
    label: "Miscellaneous Adjustments",
    widthChars: 26,
    money: true,
  },
  { key: "rushFee", label: "Rush Fee", widthChars: 12, money: true },
] as const;

export type StatementColumnKey = (typeof STATEMENT_COLUMNS)[number]["key"];

/** Cell text shared by every statement surface. Placeholders read as blank. */
export function statementCellText(
  row: Partial<Record<StatementColumnKey, unknown>>,
  key: StatementColumnKey
): string {
  const text = String(row[key] ?? "").trim();
  return !text || text === "-" || text === "None" ? "" : text;
}

/** Voiceovers have their own sheet and fields; they never use mix columns. */
export const VOICEOVER_COLUMNS = [
  { key: "voProducer", label: "VO Producer", widthChars: 22 },
  { key: "originalProducer", label: "Original Producer", widthChars: 22 },
  { key: "programName", label: "School / Program Name", widthChars: 32 },
  { key: "category", label: "Category", widthChars: 28 },
  { key: "amount", label: "Amount", widthChars: 12, money: true },
  { key: "addedAtDate", label: "Added At Date", widthChars: 16 },
] as const;

export type VoiceoverStatementFields = Record<
  (typeof VOICEOVER_COLUMNS)[number]["key"],
  string
>;

export type StatementSectionColumn = {
  key: string;
  label: string;
  widthChars?: number;
  money?: boolean;
};

/** One table of a statement: a worksheet, an email table, an on-screen table. */
export type StatementSection = {
  id: "mixes" | "voiceovers";
  /** Also the worksheet name, e.g. "Voiceovers (2)". */
  title: string;
  columns: StatementSectionColumn[];
  /** Display-ready text per column key. */
  rows: Record<string, string>[];
  rowIds: string[];
};

type StatementLine = Partial<Record<StatementColumnKey, unknown>> & {
  recId: string;
  voiceover?: VoiceoverStatementFields;
};

/**
 * Split statement lines into mix orders and voiceovers. Empty sections are left
 * out; a statement with nothing at all keeps an empty mix table.
 */
export function statementSections(
  lines: readonly StatementLine[]
): StatementSection[] {
  const mixes = lines.filter((line) => !line.voiceover);
  const voiceovers = lines.filter((line) => line.voiceover);
  const sections: StatementSection[] = [];
  if (mixes.length > 0 || voiceovers.length === 0) {
    sections.push({
      id: "mixes",
      title: `Mix Orders (${mixes.length})`,
      columns: [...STATEMENT_COLUMNS],
      rows: mixes.map((line) =>
        Object.fromEntries(
          STATEMENT_COLUMNS.map((c) => [c.key, statementCellText(line, c.key)])
        )
      ),
      rowIds: mixes.map((line) => line.recId),
    });
  }
  if (voiceovers.length > 0) {
    sections.push({
      id: "voiceovers",
      title: `Voiceovers (${voiceovers.length})`,
      columns: [...VOICEOVER_COLUMNS],
      rows: voiceovers.map((line) => ({ ...line.voiceover! })),
      rowIds: voiceovers.map((line) => line.recId),
    });
  }
  return sections;
}
