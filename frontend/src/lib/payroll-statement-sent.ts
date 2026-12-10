/**
 * Which statement lines were emailed to producers, and when.
 *
 * The database is the source (written by /gmail/send), so every user and
 * computer sees the same thing. This holds a copy in memory for rendering.
 */

import { apiClient } from "@/lib/api/client";

export const PAYROLL_STATEMENT_SENT_CHANGED_EVENT =
  "slt:payroll-statement-sent-changed";

/** producerKey → row id → ISO time that row was first emailed. */
export type StatementSends = Record<string, Record<string, string>>;

const sends: StatementSends = {};
let version = 0;

export function normalizeStatementProducerKey(name: string): string {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

/** Merge in send times, keeping the earliest one known for each row. */
export function addStatementSends(next: StatementSends): void {
  for (const [key, rows] of Object.entries(next)) {
    const times = (sends[key] ??= {});
    for (const [id, at] of Object.entries(rows)) {
      if (!times[id] || at < times[id]) times[id] = at;
    }
  }
  version += 1;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PAYROLL_STATEMENT_SENT_CHANGED_EVENT));
  }
}

export async function refreshStatementSends(): Promise<void> {
  const res = await apiClient.get<{ sent: StatementSends }>(
    "/api/gmail/statement-sends"
  );
  addStatementSends(res.sent);
}

/** Changes whenever the data does (for useSyncExternalStore). */
export function statementSendsVersion(): number {
  return version;
}

/**
 * Sends made before they were saved to the database: this browser only knows
 * that they happened, not when. Read-only.
 */
function legacySentIds(
  userId: string | null | undefined,
  key: string
): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(
      `slt_payroll_statement_sent_v1_${userId || "anon"}`
    );
    const ids = raw ? JSON.parse(raw)?.byProducer?.[key] : null;
    return Array.isArray(ids) ? ids.map((id) => String(id)) : [];
  } catch {
    return [];
  }
}

export function getSentStatementRowIds(
  userId: string | null | undefined,
  producerName: string
): Set<string> {
  const key = normalizeStatementProducerKey(producerName);
  return new Set([
    ...Object.keys(sends[key] ?? {}),
    ...legacySentIds(userId, key),
  ]);
}

export function producerHasStatementSendHistory(
  userId: string | null | undefined,
  producerName: string
): boolean {
  return getSentStatementRowIds(userId, producerName).size > 0;
}

/** Show a successful send at once; the server has already saved it. */
export function markStatementRowsSent(
  producerName: string,
  rowIds: string[],
  sentAt: string = new Date().toISOString()
): void {
  const key = normalizeStatementProducerKey(producerName);
  const cleaned = rowIds.map((id) => String(id || "").trim()).filter(Boolean);
  if (!key || cleaned.length === 0) return;
  addStatementSends({
    [key]: Object.fromEntries(cleaned.map((id) => [id, sentAt])),
  });
}

export type StatementRowSendStatus = "sent" | "new" | null;

/** null = never emailed this producer (no tags yet). */
export function statementRowSendStatus(
  userId: string | null | undefined,
  producerName: string,
  rowId: string
): StatementRowSendStatus {
  if (!producerHasStatementSendHistory(userId, producerName)) return null;
  const id = String(rowId || "").trim();
  if (!id) return "new";
  return getSentStatementRowIds(userId, producerName).has(id) ? "sent" : "new";
}

export type ProducerStatementSendSummary = {
  hasHistory: boolean;
  sentCount: number;
  newCount: number;
  allSent: boolean;
  anyNew: boolean;
};

export function summarizeProducerStatementSendStatus(
  userId: string | null | undefined,
  producerName: string,
  rowIds: string[]
): ProducerStatementSendSummary {
  const hasHistory = producerHasStatementSendHistory(userId, producerName);
  if (!hasHistory) {
    return {
      hasHistory: false,
      sentCount: 0,
      newCount: 0,
      allSent: false,
      anyNew: false,
    };
  }
  const sent = getSentStatementRowIds(userId, producerName);
  let sentCount = 0;
  let newCount = 0;
  for (const raw of rowIds) {
    const id = String(raw || "").trim();
    if (!id) {
      newCount += 1;
      continue;
    }
    if (sent.has(id)) sentCount += 1;
    else newCount += 1;
  }
  return {
    hasHistory: true,
    sentCount,
    newCount,
    allSent: newCount === 0 && sentCount > 0,
    anyNew: newCount > 0,
  };
}

/** Producer-level chip for the Send action row: Sent, New, or both. */
export function producerStatementSendChipStatus(
  userId: string | null | undefined,
  producerName: string,
  rowIds: string[]
): StatementRowSendStatus | "mixed" {
  const summary = summarizeProducerStatementSendStatus(
    userId,
    producerName,
    rowIds
  );
  if (!summary.hasHistory) return null;
  if (summary.anyNew && summary.sentCount > 0) return "mixed";
  if (summary.anyNew) return "new";
  return "sent";
}

/**
 * When the statement on screen was last emailed: the newest first-send time
 * among its rows (all of the producer's rows while none are loaded yet).
 * Null for sends made before times were saved.
 */
export function producerStatementSentAt(
  producerName: string,
  rowIds: string[]
): string | null {
  const times = sends[normalizeStatementProducerKey(producerName)] ?? {};
  const wanted = rowIds.length
    ? rowIds.map((id) => times[String(id || "").trim()])
    : Object.values(times);
  return wanted.filter(Boolean).sort().at(-1) ?? null;
}

/** Subscribe helper for React components. */
export function subscribePayrollStatementSent(
  onChange: () => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => onChange();
  window.addEventListener(PAYROLL_STATEMENT_SENT_CHANGED_EVENT, handler);
  return () => {
    window.removeEventListener(PAYROLL_STATEMENT_SENT_CHANGED_EVENT, handler);
  };
}
