/**
 * MTD board column visibility + order.
 * Stored per-browser + per-user in localStorage (same pattern as Orders).
 */

export const MTD_COLUMN_VISIBILITY_CHANGED_EVENT =
  "slt-mtd-column-visibility-changed";

/** Always shown — structural for the board. */
export const MTD_LOCKED_COLUMN_KEYS = ["rowId", "actions"] as const;

export type MtdBoardColumnKey =
  | "rowId"
  | "createdAt"
  | "contactC"
  | "programD"
  | "packageE"
  | "limitE"
  | "splitE"
  | "musicAffiliateCol"
  | "chosenInitialsF"
  | "priceG"
  | "couponCodeCol"
  | "mixDateI"
  | "mixEndDate"
  | "daysBooked"
  | "editorB"
  | "invoiceAction"
  | "recordStatus"
  | "actions";

export const MTD_COLUMN_VISIBILITY_META: {
  key: MtdBoardColumnKey;
  label: string;
  locked?: boolean;
}[] = [
  { key: "rowId", label: "ID", locked: true },
  { key: "createdAt", label: "Timestamp" },
  { key: "contactC", label: "Coach name" },
  { key: "programD", label: "Program" },
  { key: "packageE", label: "Package type" },
  { key: "limitE", label: "Length of Mix" },
  { key: "splitE", label: "Split" },
  { key: "musicAffiliateCol", label: "Music Affiliate" },
  { key: "chosenInitialsF", label: "Requested producer" },
  { key: "priceG", label: "Package Price" },
  { key: "couponCodeCol", label: "Coupon Code" },
  { key: "mixDateI", label: "Mix start date" },
  { key: "mixEndDate", label: "Mix due date" },
  { key: "daysBooked", label: "Booked days" },
  { key: "editorB", label: "Assigned producer" },
  { key: "invoiceAction", label: "Invoice #" },
  { key: "recordStatus", label: "Status" },
  { key: "actions", label: "Actions", locked: true },
];

const DEFAULT_ORDER = MTD_COLUMN_VISIBILITY_META.map((c) => c.key);
const TOGGLEABLE_KEYS = MTD_COLUMN_VISIBILITY_META.filter((c) => !c.locked).map(
  (c) => c.key
);
const ALL_KEYS = new Set<string>(DEFAULT_ORDER);

export type MtdColumnPrefs = {
  hidden: string[];
  /** Full column key order; rowId stays first, actions stays last. */
  order: MtdBoardColumnKey[];
};

export const DEFAULT_MTD_COLUMN_PREFS: MtdColumnPrefs = {
  hidden: [],
  order: [...DEFAULT_ORDER],
};

function storageKey(userId?: string | null): string {
  const id = String(userId || "").trim() || "anon";
  return `slt_mtd_column_visibility_v1:${id}`;
}

function normalizeHidden(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const locked = new Set<string>(MTD_LOCKED_COLUMN_KEYS);
  const allowed = new Set<string>(TOGGLEABLE_KEYS);
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim();
    if (!key || locked.has(key) || !allowed.has(key) || seen.has(key)) continue;
    seen.add(key);
    next.push(key);
  }
  return next;
}

function normalizeOrder(raw: unknown): MtdBoardColumnKey[] {
  const middleDefault = DEFAULT_ORDER.filter(
    (k) => k !== "rowId" && k !== "actions"
  );
  if (!Array.isArray(raw)) {
    return [...DEFAULT_ORDER];
  }
  const seen = new Set<string>();
  const middle: MtdBoardColumnKey[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim() as MtdBoardColumnKey;
    if (!key || key === "rowId" || key === "actions") continue;
    if (!ALL_KEYS.has(key) || seen.has(key)) continue;
    seen.add(key);
    middle.push(key);
  }
  for (const key of middleDefault) {
    if (seen.has(key)) continue;
    middle.push(key);
  }
  return ["rowId", ...middle, "actions"];
}

export function readMtdColumnPrefs(userId?: string | null): MtdColumnPrefs {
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

export function writeMtdColumnPrefs(
  userId: string | null | undefined,
  prefs: Partial<MtdColumnPrefs> & { hidden?: string[]; order?: string[] }
): void {
  if (typeof window === "undefined") return;
  const current = readMtdColumnPrefs(userId);
  const next: MtdColumnPrefs = {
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
      new CustomEvent(MTD_COLUMN_VISIBILITY_CHANGED_EVENT, {
        detail: { userId: userId || "anon", ...next },
      })
    );
  } catch {
    /* ignore quota */
  }
}

export function isMtdColumnVisible(
  columnKey: string,
  hidden: readonly string[]
): boolean {
  if ((MTD_LOCKED_COLUMN_KEYS as readonly string[]).includes(columnKey)) {
    return true;
  }
  return !hidden.includes(columnKey);
}

export function moveMtdColumnOrder(
  order: readonly string[],
  fromKey: string,
  toKey: string
): MtdBoardColumnKey[] {
  if (fromKey === toKey) return normalizeOrder(order);
  if (fromKey === "rowId" || fromKey === "actions") return normalizeOrder(order);
  if (toKey === "rowId" || toKey === "actions") return normalizeOrder(order);
  const middle = order.filter((k) => k !== "rowId" && k !== "actions");
  const fromIdx = middle.indexOf(fromKey);
  const toIdx = middle.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return normalizeOrder(order);
  const next = [...middle];
  const [item] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, item!);
  return normalizeOrder(["rowId", ...next, "actions"]);
}

export function orderedMtdColumnMeta(
  order: readonly string[]
): typeof MTD_COLUMN_VISIBILITY_META {
  const byKey = new Map(MTD_COLUMN_VISIBILITY_META.map((c) => [c.key, c]));
  const normalized = normalizeOrder(order);
  return normalized
    .map((key) => byKey.get(key))
    .filter(Boolean) as typeof MTD_COLUMN_VISIBILITY_META;
}

/** First N visible columns stay frozen on horizontal scroll after reorder. */
export const MTD_STICKY_LEFT_COUNT = 5;

function applyStickyLeftPrefix<
  T extends { sticky?: "left" | "right"; key: string },
>(columns: T[], stickyCount: number = MTD_STICKY_LEFT_COUNT): T[] {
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

export function applyMtdColumnPrefs<
  T extends { key: string; sticky?: "left" | "right" },
>(columns: T[], prefs: MtdColumnPrefs): T[] {
  const orderIndex = new Map<string, number>(
    normalizeOrder(prefs.order).map((key, i) => [key, i])
  );
  const visible = columns.filter((col) =>
    isMtdColumnVisible(col.key, prefs.hidden)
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
