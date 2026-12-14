/**
 * Packing for statement downloads and emailed links. Everything here runs in
 * the browser from rows already loaded — no Vercel CPU, no Supabase reads.
 */

import { triggerBlobDownload } from "@/lib/csv-download";
import { todayIso, type SendPeriodSelection } from "@/lib/date-filters";
import { XLSX_MIME } from "@/lib/excel-xlsx";
import {
  assembleZip,
  packZipEntry,
  type PackedZipEntry,
} from "@/lib/zip-deflate";

export const ZIP_MIME = "application/zip";

/** Raw .xlsx above this ships as a compressed .zip (download + email link). */
export const STATEMENT_ZIP_THRESHOLD_BYTES = 1024 * 1024;

export type PackedStatementFile = {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
  zipped: boolean;
};

export function shouldZipStatementFile(byteLength: number): boolean {
  return byteLength > STATEMENT_ZIP_THRESHOLD_BYTES;
}

function withExtension(filename: string, ext: string): string {
  return `${filename.replace(/\.(xlsx|xls|csv|zip)$/i, "")}.${ext}`;
}

/** .xlsx as-is when small; one-file .zip when large. */
export async function packStatementFile(
  excelBytes: Uint8Array,
  excelFilename: string,
  modifiedAt?: Date
): Promise<PackedStatementFile> {
  const xlsxName = withExtension(excelFilename, "xlsx");
  const plain: PackedStatementFile = {
    bytes: excelBytes,
    filename: xlsxName,
    contentType: XLSX_MIME,
    zipped: false,
  };
  if (!shouldZipStatementFile(excelBytes.length)) return plain;

  const entry = await packZipEntry({ path: xlsxName, data: excelBytes });
  // No compression available: a STORE zip is only bigger, keep the .xlsx.
  if (entry.method === 0) return plain;
  return {
    bytes: assembleZip([entry], modifiedAt),
    filename: withExtension(xlsxName, "zip"),
    contentType: ZIP_MIME,
    zipped: true,
  };
}

/**
 * Many statements → one compressed .zip. Each file is compressed as it is
 * added, so only the small compressed bytes stay in memory.
 */
export class StatementZipBundle {
  private entries: PackedZipEntry[] = [];
  private names = new Set<string>();

  get count(): number {
    return this.entries.length;
  }

  async add(filename: string, bytes: Uint8Array): Promise<void> {
    let name = filename;
    for (let n = 2; this.names.has(name.toLowerCase()); n += 1) {
      name = filename.replace(/(\.[^.]+)?$/, `_${n}$1`);
    }
    this.names.add(name.toLowerCase());
    this.entries.push(await packZipEntry({ path: name, data: bytes }));
  }

  build(modifiedAt?: Date): Uint8Array {
    return assembleZip(this.entries, modifiedAt);
  }
}

function compactIso(iso: string): string {
  return iso.replace(/[^0-9]/g, "");
}

/** Stable Storage folder key for a Send period (e.g. y_20260101_20261209). */
export function statementPeriodKey(selection: SendPeriodSelection): string {
  const prefix = selection.mode === "year" ? "y" : "w";
  const parts = selection.ranges.flatMap((range) => [
    compactIso(range.start),
    compactIso(range.end),
  ]);
  if (selection.includePaid) parts.push("paid");
  return [prefix, ...parts].join("_").slice(0, 64);
}

/** Human file slug for the whole period (first start → last end). */
export function statementPeriodFileSlug(selection: SendPeriodSelection): string {
  const first = selection.ranges[0];
  const last = selection.ranges[selection.ranges.length - 1];
  if (!first?.start || !last?.end) return todayIso();
  const paid = selection.includePaid ? "_including_paid" : "";
  return `${first.start}_to_${last.end}${paid}`;
}

/** Deterministic zip timestamp so unchanged statements hash the same. */
export function statementPeriodEndDate(
  selection: SendPeriodSelection
): Date | undefined {
  const end = selection.ranges[selection.ranges.length - 1]?.end;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end ?? "");
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** Content hash for Storage reuse; random when crypto.subtle is unavailable. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (subtle) {
    try {
      const digest = await subtle.digest("SHA-256", bytes as BufferSource);
      return toHex(new Uint8Array(digest));
    } catch {
      // Insecure context (plain http on a LAN IP): fall through.
    }
  }
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  return toHex(random);
}

/** Let React paint progress between heavy per-producer builds. */
export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function triggerStatementFileDownload(file: {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}): void {
  triggerBlobDownload(
    new Blob([file.bytes as BlobPart], { type: file.contentType }),
    file.filename
  );
}

/**
 * Resolves once the screen has painted, so a spinner is visible before heavy
 * work starts. The timeout covers hidden tabs, where no frame is drawn.
 */
export function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 0);
    if (typeof requestAnimationFrame !== "function") {
      done();
      return;
    }
    const fallback = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(fallback);
      done();
    });
  });
}
