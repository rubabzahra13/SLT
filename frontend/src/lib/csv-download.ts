/** Shared helpers for premium CSV / Excel downloads. */

import { XLSX_MIME } from "@/lib/excel-xlsx";

export const CSV_UTF8_BOM = "\uFEFF";

/** Ensure CSV text starts with a UTF-8 BOM for Excel. */
export function withCsvBom(csvText: string): string {
  if (!csvText) return CSV_UTF8_BOM;
  return csvText.startsWith(CSV_UTF8_BOM) ? csvText : `${CSV_UTF8_BOM}${csvText}`;
}

/** Parse `attachment; filename="Orders_Export_2026-12-09.csv"`. */
export function filenameFromContentDisposition(
  header: string | null,
  fallback: string
): string {
  if (!header) return fallback;
  const utfMatch = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plainMatch = /filename="([^"]+)"/i.exec(header);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  const bareMatch = /filename=([^;]+)/i.exec(header);
  if (bareMatch?.[1]) return bareMatch[1].trim().replace(/^["']|["']$/g, "");
  return fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === "undefined") return;
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoking synchronously can cancel large downloads in Safari / Firefox.
  window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

/** Dated filename helper for client-side exports. */
export function datedCsvFilename(prefix: string, dayIso?: string): string {
  const day =
    dayIso ||
    (() => {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const dayNum = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${dayNum}`;
    })();
  const safe = prefix.replace(/[^a-zA-Z0-9_-]+/g, "_");
  return `${safe}_${day}.csv`;
}

export function datedExcelFilename(prefix: string, dayIso?: string): string {
  return datedCsvFilename(prefix, dayIso).replace(/\.csv$/i, ".xlsx");
}

/**
 * Download a real .xlsx workbook (or legacy string payload).
 * Prefer Uint8Array from `buildXlsx` / generate*ExcelAttachment.
 */
export function triggerExcelDownload(
  filename: string,
  excel: string | Uint8Array
): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([excel as BlobPart], { type: XLSX_MIME });
  let safe = filename.replace(/\.xls$/i, ".xlsx").replace(/\.csv$/i, ".xlsx");
  if (!safe.toLowerCase().endsWith(".xlsx")) safe = `${safe}.xlsx`;
  triggerBlobDownload(blob, safe);
}
