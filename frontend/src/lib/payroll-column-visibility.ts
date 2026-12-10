/**
 * Payroll board column visibility + order.
 * Stored per-browser + per-user in localStorage (same pattern as MTD / Orders).
 */

export const PAYROLL_COLUMN_VISIBILITY_CHANGED_EVENT =
  "slt-payroll-column-visibility-changed";

/** Always shown — structural / action columns. */
export const PAYROLL_LOCKED_COLUMN_KEYS = [
  "rowId",
  "markPaid",
  "deleteForever",
] as const;

export type PayrollBoardColumnKey =
  | "rowId"
  | "createdAt"
  | "contact"
  | "program"
  | "package"
  | "editor"
  | "invoice"
  | "mixStart"
  | "mixEnd"
  | "timeLimit"
  | "price"
  | "payout"
  | "completedAt"
  | "rushOrder"
  | "miscAdjustment"
  | "rushFee"
  | "paidAt"
  | "markPaid"
  | "deleteForever";

export const PAYROLL_COLUMN_VISIBILITY_META: {
  key: PayrollBoardColumnKey;
  label: string;
  locked?: boolean;
}[] = [
  { key: "rowId", label: "ID", locked: true },
  { key: "createdAt", label: "Timestamp" },
  { key: "contact", label: "Contact" },
  { key: "program", label: "Program Name" },
  { key: "package", label: "Package type" },
  { key: "editor", label: "Assigned producer" },
  { key: "invoice", label: "Invoice #" },
  { key: "mixStart", label: "Mix start date" },
  { key: "mixEnd", label: "Mix due date" },
  { key: "timeLimit", label: "Mix Length" },
  { key: "price", label: "Package Price" },
  { key: "payout", label: "Producer Payout" },
  { key: "completedAt", label: "Completed" },
  { key: "rushOrder", label: "Rush order" },
  { key: "miscAdjustment", label: "Misc Adjustment" },
  { key: "rushFee", label: "Rush Fee" },
  { key: "paidAt", label: "Paid" },
  { key: "markPaid", label: "Mark paid", locked: true },
  { key: "deleteForever", label: "Delete forever", locked: true },
];

const DEFAULT_ORDER = PAYROLL_COLUMN_VISIBILITY_META.map((c) => c.key);
const TOGGLEABLE_KEYS = PAYROLL_COLUMN_VISIBILITY_META.filter(
  (c) => !c.locked
).map((c) => c.key);
const ALL_KEYS = new Set<string>(DEFAULT_ORDER);
const LOCKED_KEYS = new Set<string>(PAYROLL_LOCKED_COLUMN_KEYS);

export type PayrollColumnPrefs = {
  hidden: string[];
  order: PayrollBoardColumnKey[];
};

export const DEFAULT_PAYROLL_COLUMN_PREFS: PayrollColumnPrefs = {
  hidden: [],
  order: [...DEFAULT_ORDER],
};

function storageKey(userId?: string | null): string {
  const id = String(userId || "").trim() || "anon";
  return `slt_payroll_column_visibility_v1:${id}`;
}

function normalizeHidden(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(TOGGLEABLE_KEYS);
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim();
    if (!key || LOCKED_KEYS.has(key) || !allowed.has(key) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    next.push(key);
  }
  return next;
}

function normalizeOrder(raw: unknown): PayrollBoardColumnKey[] {
  const middleDefault = DEFAULT_ORDER.filter((k) => !LOCKED_KEYS.has(k));
  if (!Array.isArray(raw)) {
    return [...DEFAULT_ORDER];
  }
  const seen = new Set<string>();
  const middle: PayrollBoardColumnKey[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim() as PayrollBoardColumnKey;
    if (!key || LOCKED_KEYS.has(key)) continue;
    if (!ALL_KEYS.has(key) || seen.has(key)) continue;
    seen.add(key);
    middle.push(key);
  }
  for (const key of middleDefault) {
    if (seen.has(key)) continue;
    middle.push(key);
  }
  // Keep rowId first; action columns stay at the end in default relative order.
  const trailing = DEFAULT_ORDER.filter(
    (k) => k !== "rowId" && LOCKED_KEYS.has(k)
  );
  return ["rowId", ...middle, ...trailing];
}

export function readPayrollColumnPrefs(
  userId?: string | null
): PayrollColumnPrefs {
  if (typeof window === "undefined") {
    return {
      hidden: [],
      order: [...DEFAULT_ORDER],
    };
  }
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) {
      return {
        hidden: [],
        order: [...DEFAULT_ORDER],
      };
    }
    const parsed = JSON.parse(raw) as {
      hidden?: unknown;
      order?: unknown;
    };
    return {
      hidden: normalizeHidden(parsed?.hidden),
      order: normalizeOrder(parsed?.order),
    };
  } catch {
    return {
      hidden: [],
      order: [...DEFAULT_ORDER],
    };
  }
}

export function writePayrollColumnPrefs(
  userId: string | null | undefined,
  prefs: Partial<PayrollColumnPrefs> & { hidden?: string[]; order?: string[] }
): void {
  if (typeof window === "undefined") return;
  const current = readPayrollColumnPrefs(userId);
  const next: PayrollColumnPrefs = {
    hidden: normalizeHidden(
      prefs.hidden !== undefined ? prefs.hidden : current.hidden
    ),
    order: normalizeOrder(
      prefs.order !== undefined ? prefs.order : current.order
    ),
  };
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent(PAYROLL_COLUMN_VISIBILITY_CHANGED_EVENT, {
        detail: { userId: userId || "anon", ...next },
      })
    );
  } catch {
    /* ignore quota */
  }
}

export function isPayrollColumnVisible(
  columnKey: string,
  hidden: readonly string[]
): boolean {
  if (LOCKED_KEYS.has(columnKey)) return true;
  return !hidden.includes(columnKey);
}

export function movePayrollColumnOrder(
  order: readonly string[],
  fromKey: string,
  toKey: string
): PayrollBoardColumnKey[] {
  if (fromKey === toKey) return normalizeOrder(order);
  if (LOCKED_KEYS.has(fromKey) || LOCKED_KEYS.has(toKey)) {
    return normalizeOrder(order);
  }
  const middle = order.filter((k) => !LOCKED_KEYS.has(k));
  const fromIdx = middle.indexOf(fromKey);
  const toIdx = middle.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return normalizeOrder(order);
  const next = [...middle];
  const [item] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, item!);
  return normalizeOrder(["rowId", ...next]);
}

export function orderedPayrollColumnMeta(
  order: readonly string[]
): typeof PAYROLL_COLUMN_VISIBILITY_META {
  const byKey = new Map(PAYROLL_COLUMN_VISIBILITY_META.map((c) => [c.key, c]));
  const normalized = normalizeOrder(order);
  return normalized
    .map((key) => byKey.get(key))
    .filter(Boolean) as typeof PAYROLL_COLUMN_VISIBILITY_META;
}

/** First N visible columns stay frozen on horizontal scroll after reorder. */
export const PAYROLL_STICKY_LEFT_COUNT = 5;

function applyStickyLeftPrefix<
  T extends { sticky?: "left" | "right"; key: string },
>(columns: T[], stickyCount: number = PAYROLL_STICKY_LEFT_COUNT): T[] {
  return columns.map((col, index) => {
    if (col.sticky === "right") return col;
    if (index < stickyCount) {
      return col.sticky === "left" ? col : { ...col, sticky: "left" as const };
    }
    if (col.sticky === "left") {
      const { sticky: _drop, ...rest } = col;
      return rest as T;
    }
    return col;
  });
}

export function applyPayrollColumnPrefs<
  T extends { key: string; sticky?: "left" | "right" },
>(columns: T[], prefs: PayrollColumnPrefs): T[] {
  const orderIndex = new Map<string, number>(
    normalizeOrder(prefs.order).map((key, i) => [key, i])
  );
  const visible = columns.filter((col) =>
    isPayrollColumnVisible(col.key, prefs.hidden)
  );
  visible.sort((a, b) => {
    const ai = orderIndex.has(a.key)
      ? orderIndex.get(a.key)!
      : Number.MAX_SAFE_INTEGER;
    const bi = orderIndex.has(b.key)
      ? orderIndex.get(b.key)!
      : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
  return applyStickyLeftPrefix(visible);
}
