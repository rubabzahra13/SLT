/**
 * Track which statement line items were emailed to producers.
 * Stored per-user in localStorage — no extra Supabase egress.
 */

export const PAYROLL_STATEMENT_SENT_CHANGED_EVENT =
  "slt:payroll-statement-sent-changed";

type SentStore = {
  /** producerKey → cumulative row ids included in successful sends */
  byProducer: Record<string, string[]>;
};

function storageKey(userId: string | null | undefined): string {
  return `slt_payroll_statement_sent_v1_${userId || "anon"}`;
}

export function normalizeStatementProducerKey(name: string): string {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

function readStore(userId: string | null | undefined): SentStore {
  if (typeof window === "undefined") return { byProducer: {} };
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { byProducer: {} };
    const parsed = JSON.parse(raw) as { byProducer?: unknown };
    if (!parsed?.byProducer || typeof parsed.byProducer !== "object") {
      return { byProducer: {} };
    }
    const byProducer: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed.byProducer)) {
      if (!Array.isArray(value)) continue;
      const ids = value
        .map((id) => String(id || "").trim())
        .filter(Boolean);
      if (ids.length > 0) byProducer[key] = Array.from(new Set(ids));
    }
    return { byProducer };
  } catch {
    return { byProducer: {} };
  }
}

function writeStore(userId: string | null | undefined, store: SentStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(store));
    window.dispatchEvent(
      new CustomEvent(PAYROLL_STATEMENT_SENT_CHANGED_EVENT, {
        detail: { userId: userId || "anon" },
      })
    );
  } catch {
    /* ignore quota */
  }
}

export function getSentStatementRowIds(
  userId: string | null | undefined,
  producerName: string
): Set<string> {
  const key = normalizeStatementProducerKey(producerName);
  const ids = readStore(userId).byProducer[key] || [];
  return new Set(ids);
}

export function producerHasStatementSendHistory(
  userId: string | null | undefined,
  producerName: string
): boolean {
  return getSentStatementRowIds(userId, producerName).size > 0;
}

/** Mark these statement row ids as sent after a successful email. */
export function markStatementRowsSent(
  userId: string | null | undefined,
  producerName: string,
  rowIds: string[]
): void {
  const key = normalizeStatementProducerKey(producerName);
  const cleaned = rowIds.map((id) => String(id || "").trim()).filter(Boolean);
  if (!key || cleaned.length === 0) return;

  const store = readStore(userId);
  const existing = store.byProducer[key] || [];
  store.byProducer[key] = Array.from(new Set([...existing, ...cleaned]));
  writeStore(userId, store);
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

/** Subscribe helper for React components. */
export function subscribePayrollStatementSent(
  onChange: () => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => onChange();
  window.addEventListener(PAYROLL_STATEMENT_SENT_CHANGED_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(PAYROLL_STATEMENT_SENT_CHANGED_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}
