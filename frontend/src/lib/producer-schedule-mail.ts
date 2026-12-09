import { formatDisplayDate } from "@/lib/dates";
import { todayIso } from "@/lib/date-filters";
import {
  buildXlsx,
  bytesToBase64,
  type ExcelColumnDef,
} from "@/lib/excel-xlsx";
import {
  PRODUCER_SCHEDULE_COLUMNS,
  type ProducerFacingScheduleRow,
} from "@/lib/export-csv";
import type { Producer } from "@/types";
import {
  applyEmailTemplate,
  DEFAULT_EMAIL_TEMPLATES,
  type EmailTemplateCopy,
} from "@/lib/email-templates";

export type ScheduleMailDraft = {
  to: string;
  toName: string;
  subject: string;
  greeting: string;
  intro: string;
  footer: string;
  signature: string;
  attachmentFilename: string;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function htmlMultiline(value: string): string {
  return escapeHtml(value).replace(/\n/g, "<br />");
}

function cellValue(row: ProducerFacingScheduleRow, key: string): string {
  const value = row[key];
  const text = String(value ?? "").trim();
  if (!text || text === "-" || text === "None") return "";
  return text;
}

function scheduleExcelColumns(): ExcelColumnDef[] {
  return PRODUCER_SCHEDULE_COLUMNS.map((column) => ({
    key: column.key,
    label: column.label,
    widthChars:
      column.key === "programName"
        ? 28
        : column.key === "mixStartDate" || column.key === "mixEndDate"
          ? 14
          : column.key === "package"
            ? 16
            : column.key === "timeLimit"
              ? 12
              : Math.max(14, Math.min(26, column.label.length + 3)),
  }));
}

export function scheduleAttachmentFilename(producerName: string): string {
  return `Schedule_${producerName.replace(/\s+/g, "_")}_${todayIso()}.xlsx`;
}

export function buildScheduleMailDraft(
  producer: Producer,
  mixCount: number,
  categoryLabel?: string,
  template: EmailTemplateCopy = DEFAULT_EMAIL_TEMPLATES.producer_schedule
): ScheduleMailDraft {
  const firstName = producer.name.split(" ")[0] || producer.name;
  const scope = categoryLabel ? ` for ${categoryLabel}` : "";
  const mixLabel = `${mixCount} ongoing mix${mixCount === 1 ? "" : "es"}`;
  const todayLabel = formatDisplayDate(todayIso());
  const vars = {
    firstName,
    producerName: producer.name,
    todayLabel,
    mixLabel,
    scope,
  };

  return {
    to: producer.email,
    toName: producer.name,
    subject: applyEmailTemplate(template.subject, vars),
    greeting: applyEmailTemplate(template.greeting, vars),
    intro: applyEmailTemplate(template.intro, vars),
    footer: applyEmailTemplate(template.footer, vars),
    signature: applyEmailTemplate(template.signature, vars),
    attachmentFilename: scheduleAttachmentFilename(producer.name),
  };
}

export function renderScheduleRowsPlainText(
  rows: ProducerFacingScheduleRow[]
): string {
  if (rows.length === 0) {
    return "No ongoing scheduled mixes.";
  }

  return rows
    .map((row, index) => {
      const fields = PRODUCER_SCHEDULE_COLUMNS.map(
        (column) => `${column.label}: ${cellValue(row, column.key)}`
      );
      return [`Mix ${index + 1}`, ...fields].join("\n");
    })
    .join("\n\n");
}

export function renderScheduleMailPlainText(
  draft: ScheduleMailDraft,
  rows: ProducerFacingScheduleRow[]
): string {
  return [
    draft.greeting,
    "",
    draft.intro,
    "",
    renderScheduleRowsPlainText(rows),
    "",
    draft.footer,
    "",
    draft.signature,
  ].join("\n");
}

function renderScheduleRowsHtmlTable(rows: ProducerFacingScheduleRow[]): string {
  const headerCells = PRODUCER_SCHEDULE_COLUMNS.map(
    (column) =>
      `<th style="padding:10px 12px;border:1px solid rgba(15,30,45,0.12);background:rgba(82,200,238,0.12);font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(15,20,25,0.55);text-align:left;white-space:nowrap;">${escapeHtml(column.label)}</th>`
  ).join("");

  const bodyRows =
    rows.length === 0
      ? `<tr><td colspan="${PRODUCER_SCHEDULE_COLUMNS.length}" style="padding:16px 12px;border:1px solid rgba(15,30,45,0.08);font-size:13px;color:rgba(15,20,25,0.45);text-align:center;">No ongoing scheduled mixes.</td></tr>`
      : rows
          .map((row, index) => {
            const cells = PRODUCER_SCHEDULE_COLUMNS.map((column) => {
              const value = cellValue(row, column.key);
              const isProgram = column.key === "programName";
              const isStatus = column.key === "status";
              const color = isProgram
                ? "#0f1419"
                : isStatus
                  ? "#e86a17"
                  : "rgba(15,20,25,0.64)";
              const weight = isProgram || isStatus ? "600" : "400";
              return `<td style="padding:10px 12px;border:1px solid rgba(15,30,45,0.08);font-size:12px;line-height:1.4;color:${color};font-weight:${weight};white-space:nowrap;background:${index % 2 === 0 ? "#ffffff" : "#fafbfc"};">${escapeHtml(value)}</td>`;
            }).join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");

  return `<div style="margin:0 0 24px;overflow-x:auto;border-radius:12px;border:1px solid rgba(15,30,45,0.1);">
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;min-width:720px;border-collapse:collapse;background:#ffffff;">
      <thead><tr>${headerCells}</tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>`;
}

/** Modern HTML body for Gmail: includes an Excel-style schedule table. */
export function renderScheduleMailHtml(
  draft: ScheduleMailDraft,
  rows: ProducerFacingScheduleRow[]
): string {
  const signatureHtml = htmlMultiline(draft.signature);
  const scheduleTableHtml = renderScheduleRowsHtmlTable(rows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(draft.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7fa;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:960px;background:#ffffff;border-radius:16px;border:1px solid rgba(15,30,45,0.1);overflow:hidden;box-shadow:0 4px 24px rgba(15,20,25,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#1f8fb3 0%,#52c8ee 100%);padding:28px 32px;">
              <p style="margin:0;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.88);">Sounds Like That</p>
              <h1 style="margin:8px 0 0;font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.02em;line-height:1.2;">Producer Schedule</h1>
              <p style="margin:8px 0 0;font-size:14px;color:rgba(255,255,255,0.92);">${escapeHtml(draft.toName)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 10px;font-size:15px;font-weight:600;color:#0f1419;">${escapeHtml(draft.greeting)}</p>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:rgba(15,20,25,0.64);">${escapeHtml(draft.intro)}</p>
              ${scheduleTableHtml}
              <p style="margin:0;font-size:13px;line-height:1.65;color:rgba(15,20,25,0.64);">${escapeHtml(draft.footer)}</p>
              <p style="margin:16px 0 0;font-size:13px;line-height:1.65;color:#0f1419;">${signatureHtml}</p>
            </td>
          </tr>
        </table>
        <p style="margin:16px 0 0;font-size:11px;color:rgba(15,20,25,0.38);">Sent via SLT Admin</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export type ScheduleAttachmentPresentation = {
  title: string;
  subtitle: string;
  metaLine: string;
  columns: ExcelColumnDef[];
  rows: Record<string, string>[];
  sourceRows: ProducerFacingScheduleRow[];
};

/** Shared model for in-app View + emailed .xlsx — keep these identical. */
export function buildScheduleAttachmentPresentation(
  rows: ProducerFacingScheduleRow[],
  options?: { producerName?: string }
): ScheduleAttachmentPresentation {
  const producerName = options?.producerName?.trim() || "";
  const columns = scheduleExcelColumns();
  const displayRows = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const column of columns) {
      out[column.key] = cellValue(row, column.key);
    }
    return out;
  });

  return {
    title: "Sounds Like That",
    subtitle: ["Producer Schedule", producerName].filter(Boolean).join(" · "),
    metaLine: `${rows.length} scheduled mix${rows.length === 1 ? "" : "es"}`,
    columns,
    rows: displayRows,
    sourceRows: rows,
  };
}

/** Real .xlsx attachment — sized columns + brand colors, no format warning. */
export function generateScheduleExcelAttachment(
  rows: ProducerFacingScheduleRow[],
  options?: { producerName?: string }
): Uint8Array {
  const presentation = buildScheduleAttachmentPresentation(rows, options);
  return buildXlsx({
    sheetName: "Schedule",
    title: presentation.title,
    subtitle: presentation.subtitle,
    metaLine: presentation.metaLine,
    columns: presentation.columns,
    rows: presentation.rows,
  });
}

export function stringToBase64(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value));
}

export { bytesToBase64 };

export {
  assertGmailAttachmentWithinLimit,
  MAX_GMAIL_ATTACHMENT_BASE64_CHARS,
} from "@/lib/gmail-attachments";

/** @deprecated Use stringToBase64 */
export function csvToBase64(csv: string): string {
  return stringToBase64(csv);
}
