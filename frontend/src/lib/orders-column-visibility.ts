/**
 * Orders board column visibility + order.
 * Stored per-browser + per-user in localStorage so choices survive refresh
 * and logout/login (auth session clear does not wipe these keys).
 */

export const ORDERS_COLUMN_VISIBILITY_CHANGED_EVENT =
  "slt-orders-column-visibility-changed";

/** Always shown — structural for the board. */
export const ORDERS_LOCKED_COLUMN_KEYS = ["rowId", "actions"] as const;

export type OrdersBoardColumnKey =
  | "rowId"
  | "createdAt"
  | "orderSource"
  | "contact"
  | "program"
  | "package"
  | "limit"
  | "split"
  | "musicAffiliate"
  | "packagePrice"
  | "couponCodeCol"
  | "collections"
  | "songsArea"
  | "dataStatus"
  | "requestedEditor"
  | "editor"
  | "mixStartDate"
  | "mixEndDate"
  | "daysBooked"
  | "reassignStatus"
  | "rushOrder"
  | "email"
  | "actions";

export const ORDERS_COLUMN_VISIBILITY_META: {
  key: OrdersBoardColumnKey;
  label: string;
  locked?: boolean;
}[] = [
  { key: "rowId", label: "ID", locked: true },
  { key: "createdAt", label: "Timestamp" },
  { key: "orderSource", label: "Source" },
  { key: "contact", label: "Coach name" },
  { key: "program", label: "Gym name" },
  { key: "package", label: "Package type" },
  { key: "limit", label: "Length of Mix" },
  { key: "split", label: "Split" },
  { key: "musicAffiliate", label: "Music Affiliate" },
  { key: "packagePrice", label: "Package Price" },
  { key: "couponCodeCol", label: "Coupon Code" },
  { key: "collections", label: "Collections" },
  { key: "songsArea", label: "Songs" },
  { key: "dataStatus", label: "Form data" },
  { key: "requestedEditor", label: "Requested producer" },
  { key: "editor", label: "Assigned producer" },
  { key: "mixStartDate", label: "Mix start date" },
  { key: "mixEndDate", label: "Mix due date" },
  { key: "daysBooked", label: "Booked days" },
  { key: "reassignStatus", label: "Assignment status" },
  { key: "rushOrder", label: "Rush order" },
  { key: "email", label: "Email" },
  { key: "actions", label: "Actions", locked: true },
];

const DEFAULT_ORDER = ORDERS_COLUMN_VISIBILITY_META.map((c) => c.key);
const TOGGLEABLE_KEYS = ORDERS_COLUMN_VISIBILITY_META.filter(
  (c) => !c.locked
).map((c) => c.key);
const ALL_KEYS = new Set<string>(DEFAULT_ORDER);

export type OrdersColumnPrefs = {
  hidden: string[];
  /** Full column key order; rowId stays first, actions stays last. */
  order: OrdersBoardColumnKey[];
};

export const DEFAULT_ORDERS_COLUMN_PREFS: OrdersColumnPrefs = {
  hidden: [],
  order: [...DEFAULT_ORDER],
};

function storageKey(userId?: string | null): string {
  const id = String(userId || "").trim() || "anon";
  return `slt_orders_column_visibility_v1:${id}`;
}

function normalizeHidden(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const locked = new Set<string>(ORDERS_LOCKED_COLUMN_KEYS);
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

function normalizeOrder(raw: unknown): OrdersBoardColumnKey[] {
  const middleDefault = DEFAULT_ORDER.filter(
    (k) => k !== "rowId" && k !== "actions"
  );
  if (!Array.isArray(raw)) {
    return [...DEFAULT_ORDER];
  }
  const seen = new Set<string>();
  const middle: OrdersBoardColumnKey[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim() as OrdersBoardColumnKey;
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

export function readOrdersColumnPrefs(
  userId?: string | null
): OrdersColumnPrefs {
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

/** @deprecated Prefer readOrdersColumnPrefs */
export function readOrdersHiddenColumns(userId?: string | null): string[] {
  return readOrdersColumnPrefs(userId).hidden;
}

export function writeOrdersColumnPrefs(
  userId: string | null | undefined,
  prefs: Partial<OrdersColumnPrefs> & { hidden?: string[]; order?: string[] }
): void {
  if (typeof window === "undefined") return;
  const current = readOrdersColumnPrefs(userId);
  const next: OrdersColumnPrefs = {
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
      new CustomEvent(ORDERS_COLUMN_VISIBILITY_CHANGED_EVENT, {
        detail: { userId: userId || "anon", ...next },
      })
    );
  } catch {
    /* ignore quota */
  }
}

/** @deprecated Prefer writeOrdersColumnPrefs */
export function writeOrdersHiddenColumns(
  userId: string | null | undefined,
  hidden: string[]
): void {
  writeOrdersColumnPrefs(userId, { hidden });
}

export function isOrdersColumnVisible(
  columnKey: string,
  hidden: readonly string[]
): boolean {
  if ((ORDERS_LOCKED_COLUMN_KEYS as readonly string[]).includes(columnKey)) {
    return true;
  }
  return !hidden.includes(columnKey);
}

export function moveOrdersColumnOrder(
  order: readonly string[],
  fromKey: string,
  toKey: string
): OrdersBoardColumnKey[] {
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

export function orderedOrdersColumnMeta(
  order: readonly string[]
): typeof ORDERS_COLUMN_VISIBILITY_META {
  const byKey = new Map(ORDERS_COLUMN_VISIBILITY_META.map((c) => [c.key, c]));
  const normalized = normalizeOrder(order);
  return normalized
    .map((key) => byKey.get(key))
    .filter(Boolean) as typeof ORDERS_COLUMN_VISIBILITY_META;
}

/** First N visible columns stay frozen on horizontal scroll after reorder. */
export const ORDERS_STICKY_LEFT_COUNT = 6;

function applyStickyLeftPrefix<
  T extends { sticky?: "left" | "right"; key: string },
>(columns: T[], stickyCount: number = ORDERS_STICKY_LEFT_COUNT): T[] {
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

export function applyOrdersColumnPrefs<
  T extends { key: string; sticky?: "left" | "right" },
>(columns: T[], prefs: OrdersColumnPrefs): T[] {
  const orderIndex = new Map<string, number>(
    normalizeOrder(prefs.order).map((key, i) => [key, i])
  );
  const visible = columns.filter((col) =>
    isOrdersColumnVisible(col.key, prefs.hidden)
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

/** @deprecated Prefer applyOrdersColumnPrefs */
export function filterVisibleOrdersColumns<T extends { key: string }>(
  columns: T[],
  hidden: readonly string[]
): T[] {
  if (hidden.length === 0) return columns;
  return columns.filter((col) => isOrdersColumnVisible(col.key, hidden));
}
