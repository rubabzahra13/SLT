import { formatDisplayDate } from "@/lib/dates";
import { todayIso } from "@/lib/date-filters";
import {
  buildXlsx,
  bytesToBase64,
  type ExcelColumnDef,
} from "@/lib/excel-xlsx";
import {
  producerStatementColumnsForRows,
  type ProducerFacingPayrollRow,
} from "@/lib/export-csv";
import type { Producer } from "@/types";
import {
  applyEmailTemplate,
  DEFAULT_EMAIL_TEMPLATES,
  type EmailTemplateCopy,
} from "@/lib/email-templates";

export type PayrollMailDraft = {
  to: string;
  toName: string;
  subject: string;
  greeting: string;
  intro: string;
  footer: string;
  signature: string;
  attachmentFilename: string;
  periodLabel: string;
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

function cellValue(row: ProducerFacingPayrollRow, key: string): string {
  const value = row[key as keyof ProducerFacingPayrollRow];
  const text = String(value ?? "").trim();
  if (!text || text === "-" || text === "None") return "";
  return text;
}

const MONEY_KEYS = new Set<string>([
  "voiceoverAddon",
  "rushFee",
  "voiceoverPayout",
  "rushPayout",
  "miscellaneousAdjustment",
  "danceExtraSongsPayout",
  "danceExtraSongTimePayout",
  "totalPayout",
]);

export type PayrollAttachmentColumn = ExcelColumnDef & {
  key: keyof ProducerFacingPayrollRow | string;
};

/** Shared model for in-app View + emailed .xlsx — keep these identical. */
export type PayrollAttachmentPresentation = {
  title: string;
  subtitle: string;
  metaLine: string;
  columns: PayrollAttachmentColumn[];
  /** Display-ready cell values keyed like statement rows. */
  rows: Record<string, string>[];
  sourceRows: ProducerFacingPayrollRow[];
};

function payrollExcelColumns(
  rows: ProducerFacingPayrollRow[]
): PayrollAttachmentColumn[] {
  return producerStatementColumnsForRows(rows).map((column) => ({
    key: column.key,
    label: column.label,
    money: MONEY_KEYS.has(column.key),
    widthChars:
      column.key === "programName"
        ? 28
        : column.key === "completedDate"
          ? 14
          : column.key === "category"
            ? 20
            : column.key === "package"
              ? 16
              : column.key === "timeLimit"
                ? 12
                : MONEY_KEYS.has(column.key)
                  ? 16
                  : Math.max(14, Math.min(26, column.label.length + 3)),
  }));
}

function formatAttachmentTotal(rows: ProducerFacingPayrollRow[]): string {
  const total = rows.reduce(
    (sum, row) => sum + (Number(row.rawTotalPayout) || 0),
    0
  );
  if (total === Math.floor(total)) {
    return `$${total.toLocaleString("en-US")}`;
  }
  return `$${total.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Single source of truth for producer statement attachment layout.
 * In-app View and emailed SpreadsheetML both render from this.
 */
export function buildPayrollAttachmentPresentation(
  rows: ProducerFacingPayrollRow[],
  options?: { producerName?: string; periodLabel?: string }
): PayrollAttachmentPresentation {
  const producerName = options?.producerName?.trim() || "";
  const periodLabel = options?.periodLabel?.trim() || "";
  const columns = payrollExcelColumns(rows);
  const displayRows = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const column of columns) {
      out[column.key] = cellValue(row, column.key);
    }
    return out;
  });

  return {
    title: "Sounds Like That",
    subtitle: ["Payroll Statement", producerName, periodLabel]
      .filter(Boolean)
      .join(" · "),
    metaLine: `${rows.length} line item${rows.length === 1 ? "" : "s"} · Total ${formatAttachmentTotal(rows)}`,
    columns,
    rows: displayRows,
    sourceRows: rows,
  };
}

export function payrollAttachmentFilename(producerName: string): string {
  return `Payroll_Statement_${producerName.replace(/\s+/g, "_")}_${todayIso()}.xlsx`;
}

export function buildPayrollMailDraft(
  producer: Producer,
  mixCount: number,
  periodLabel: string,
  categoryLabel?: string,
  template: EmailTemplateCopy = DEFAULT_EMAIL_TEMPLATES.producer_payroll
): PayrollMailDraft {
  const firstName = producer.name.split(" ")[0] || producer.name;
  const scope = categoryLabel ? ` for ${categoryLabel}` : "";
  const mixLabel = `${mixCount} completed mix${mixCount === 1 ? "" : "es"}`;
  const vars = {
    firstName,
    producerName: producer.name,
    periodLabel,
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
    attachmentFilename: payrollAttachmentFilename(producer.name),
    periodLabel,
  };
}

/** Full line-item table stays in the Excel attachment past this size. */
export const PAYROLL_MAIL_INLINE_ROW_CAP = 25;

/** Link emails + in-app previews show this many rows; the file has the rest. */
export const MAIL_TEASER_ROW_CAP = 5;

/** Signed Storage link that replaces the attachment. */
export type PayrollMailDownload = {
  url: string;
  filename: string;
  expiresAt?: string | null;
};

function formatLinkExpiry(expiresAt?: string | null): string {
  if (!expiresAt) return "";
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function rowsAsPlainText(rows: ProducerFacingPayrollRow[]): string {
  const columns = producerStatementColumnsForRows(rows);
  return rows
    .map((row, index) => {
      const fields = columns.map(
        (column) => `${column.label}: ${cellValue(row, column.key)}`
      );
      return [`Mix ${index + 1}`, ...fields].join("\n");
    })
    .join("\n\n");
}

export function renderPayrollRowsPlainText(
  rows: ProducerFacingPayrollRow[]
): string {
  if (rows.length === 0) {
    return "No completed mixes in this pay period.";
  }

  // Large 1-year statements: keep the email body tiny; Excel has the detail.
  if (rows.length > PAYROLL_MAIL_INLINE_ROW_CAP) {
    return `This statement has ${rows.length} line items. Open the attached Excel file for the full breakdown.`;
  }

  return rowsAsPlainText(rows);
}

function renderDownloadPlainText(
  rows: ProducerFacingPayrollRow[],
  download: PayrollMailDownload
): string {
  const teaser = rows.slice(0, MAIL_TEASER_ROW_CAP);
  const lines: string[] = [];
  if (rows.length === 0) {
    lines.push("No completed mixes in this pay period.");
  } else {
    lines.push(rowsAsPlainText(teaser));
    if (rows.length > teaser.length) {
      lines.push(
        "",
        `Showing ${teaser.length} of ${rows.length} line items. The full statement is in the download below.`
      );
    }
  }
  lines.push("", `Download your full statement (${download.filename}):`, download.url);
  const expiry = formatLinkExpiry(download.expiresAt);
  if (expiry) lines.push(`This link works until ${expiry}.`);
  return lines.join("\n");
}

export function renderPayrollMailPlainText(
  draft: PayrollMailDraft,
  rows: ProducerFacingPayrollRow[],
  download?: PayrollMailDownload | null
): string {
  return [
    draft.greeting,
    "",
    draft.intro,
    "",
    download
      ? renderDownloadPlainText(rows, download)
      : renderPayrollRowsPlainText(rows),
    "",
    draft.footer,
    "",
    draft.signature,
  ].join("\n");
}

function renderDownloadHtml(
  rows: ProducerFacingPayrollRow[],
  download: PayrollMailDownload
): string {
  const teaser = rows.slice(0, MAIL_TEASER_ROW_CAP);
  const note =
    rows.length > teaser.length
      ? `<p style="margin:-12px 0 20px;font-size:13px;line-height:1.55;color:rgba(15,20,25,0.64);">Showing <strong style="color:#0f1419;">${teaser.length} of ${rows.length}</strong> line items. The full statement is in the download below.</p>`
      : "";
  const expiry = formatLinkExpiry(download.expiresAt);
  const meta = expiry
    ? `${escapeHtml(download.filename)} · Link works until ${escapeHtml(expiry)}`
    : escapeHtml(download.filename);
  return `${rowsHtmlTable(teaser)}${note}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
      <tr>
        <td style="border-radius:10px;background:#1f8fb3;">
          <a href="${escapeHtml(download.url)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">Download full statement</a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 24px;font-size:12px;line-height:1.5;color:rgba(15,20,25,0.5);">${meta}</p>`;
}

function renderPayrollRowsHtmlTable(rows: ProducerFacingPayrollRow[]): string {
  // Same column set as UI preview / Download CSV (category-aware).
  if (rows.length > PAYROLL_MAIL_INLINE_ROW_CAP) {
    return `<div style="margin:0 0 24px;padding:16px 18px;border-radius:12px;border:1px solid rgba(15,30,45,0.1);background:#fafbfc;">
      <p style="margin:0;font-size:14px;line-height:1.55;color:rgba(15,20,25,0.72);">
        This statement has <strong style="color:#0f1419;">${rows.length} line items</strong>.
        Open the attached Excel file for the full breakdown.
      </p>
    </div>`;
  }
  return rowsHtmlTable(rows);
}

function rowsHtmlTable(rows: ProducerFacingPayrollRow[]): string {
  const columns = producerStatementColumnsForRows(rows);
  const headerCells = columns
    .map(
      (column) =>
        `<th style="padding:10px 12px;border:1px solid rgba(15,30,45,0.12);background:rgba(82,200,238,0.12);font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(15,20,25,0.55);text-align:left;white-space:nowrap;">${escapeHtml(column.label)}</th>`
    )
    .join("");

  const bodyRows =
    rows.length === 0
      ? `<tr><td colspan="${Math.max(columns.length, 1)}" style="padding:16px 12px;border:1px solid rgba(15,30,45,0.08);font-size:13px;color:rgba(15,20,25,0.45);text-align:center;">No completed mixes in this pay period.</td></tr>`
      : rows
          .map((row, index) => {
            const cells = columns
              .map((column) => {
                const value = cellValue(row, column.key);
                const isProgram = column.key === "programName";
                const isTotal = column.key === "totalPayout";
                const color = isProgram
                  ? "#0f1419"
                  : isTotal
                    ? "#16a34a"
                    : "rgba(15,20,25,0.64)";
                const weight = isProgram || isTotal ? "600" : "400";
                return `<td style="padding:10px 12px;border:1px solid rgba(15,30,45,0.08);font-size:12px;line-height:1.4;color:${color};font-weight:${weight};white-space:nowrap;background:${index % 2 === 0 ? "#ffffff" : "#fafbfc"};">${escapeHtml(value)}</td>`;
              })
              .join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");

  return `<div style="margin:0 0 24px;overflow-x:auto;border-radius:12px;border:1px solid rgba(15,30,45,0.1);">
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;min-width:960px;border-collapse:collapse;background:#ffffff;">
      <thead><tr>${headerCells}</tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>`;
}

export function renderPayrollMailHtml(
  draft: PayrollMailDraft,
  rows: ProducerFacingPayrollRow[],
  download?: PayrollMailDownload | null
): string {
  const signatureHtml = htmlMultiline(draft.signature);
  const tableHtml = download
    ? renderDownloadHtml(rows, download)
    : renderPayrollRowsHtmlTable(rows);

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
              <h1 style="margin:8px 0 0;font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.02em;line-height:1.2;">Payroll Statement</h1>
              <p style="margin:8px 0 0;font-size:14px;color:rgba(255,255,255,0.92);">${escapeHtml(draft.toName)} · ${escapeHtml(draft.periodLabel)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 10px;font-size:15px;font-weight:600;color:#0f1419;">${escapeHtml(draft.greeting)}</p>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:rgba(15,20,25,0.64);">${escapeHtml(draft.intro)}</p>
              ${tableHtml}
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

export function generatePayrollExcelAttachment(
  rows: ProducerFacingPayrollRow[],
  options?: { producerName?: string; periodLabel?: string }
): Uint8Array {
  const presentation = buildPayrollAttachmentPresentation(rows, options);
  return buildXlsx({
    sheetName: "Payroll",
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
