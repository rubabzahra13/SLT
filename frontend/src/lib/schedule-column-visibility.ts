/**
 * Send Schedule column visibility (screen only — files and emails always carry
 * every column, so only hiding is stored).
 */
import { PRODUCER_SCHEDULE_COLUMNS } from "./export-csv";

const KEYS = new Set(PRODUCER_SCHEDULE_COLUMNS.map((c) => c.key));

function storageKey(userId?: string | null): string {
  return `slt_schedule_column_visibility_v1:${String(userId || "").trim() || "anon"}`;
}

export function readScheduleHiddenColumns(userId?: string | null): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(userId)) || "[]");
    return Array.isArray(raw) ? raw.filter((k) => KEYS.has(k)) : [];
  } catch {
    return [];
  }
}

export function writeScheduleHiddenColumns(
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
