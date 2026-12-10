/**
 * Send Statements column visibility (screen only — files and emails always
 * carry every column, so order is fixed and only hiding is stored).
 */
import { STATEMENT_COLUMNS } from "./statement-columns";

const KEYS = new Set<string>(STATEMENT_COLUMNS.map((c) => c.key));

function storageKey(userId?: string | null): string {
  return `slt_statement_column_visibility_v1:${String(userId || "").trim() || "anon"}`;
}

export function readStatementHiddenColumns(userId?: string | null): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(userId)) || "[]");
    return Array.isArray(raw) ? raw.filter((k) => KEYS.has(k)) : [];
  } catch {
    return [];
  }
}

export function writeStatementHiddenColumns(
  userId: string | null | undefined,
  hidden: readonly string[]
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(hidden));
  } catch {
    /* ignore quota */
  }
}

export function visibleStatementColumns(hidden: readonly string[]) {
  return STATEMENT_COLUMNS.filter((c) => !hidden.includes(c.key));
}
