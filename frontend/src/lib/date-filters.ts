import { doDateRangesOverlap, formatCompactDateRange } from "@/lib/dates";

/** Confirmed Send Statements window (set by period modal). */
export type SendPeriodMode = "two_weeks" | "year";

export type StatementDateRange = {
  start: string;
  end: string;
};

export type SendPeriodSelection = {
  mode: SendPeriodMode;
  /** Year: one range. Two weeks: two ranges (union; gap excluded). */
  ranges: StatementDateRange[];
  /** Year only: also count mixes already marked paid (now in Archive). */
  includePaid?: boolean;
};

/** @deprecated Prefer SendPeriodSelection — kept for any leftover imports. */
export type PayPeriodRange = "all" | SendPeriodMode;

export type DateFilterValue = {
  type:
    | "all"
    | "today"
    | "last2Weeks"
    | "last4Weeks"
    | "last6Weeks"
    | "last1Month"
    | "last6Months"
    | "last1Year"
    | "thisWeek"
    | "last30Days"
    | "last90Days"
    | "thisMonth"
    | "month"
    | "year"
    | "custom";
  value?: string | { start: string; end: string } | null;
};

export type DateBounds = {
  start: Date | null;
  end: Date | null;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function startOfWeek(d: Date): Date {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const start = new Date(d);
  start.setDate(d.getDate() + diff);
  return startOfDay(start);
}

function endOfWeek(d: Date): Date {
  const start = startOfWeek(d);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return endOfDay(end);
}

function parseIsoDate(iso: string): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatDisplayDate(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function toIsoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Jan 1 of current year → today (inclusive). */
export function calendarYearToDateRanges(now = new Date()): StatementDateRange[] {
  const start = toIsoLocal(new Date(now.getFullYear(), 0, 1));
  const end = toIsoLocal(now);
  return [{ start, end }];
}

export function normalizeStatementPeriods(
  periods?: StatementDateRange | StatementDateRange[] | null
): StatementDateRange[] {
  if (!periods) return [];
  const list = Array.isArray(periods) ? periods : [periods];
  return list
    .map((p) => ({
      start: (p.start || "").slice(0, 10),
      end: (p.end || "").slice(0, 10),
    }))
    .filter((p) => p.start || p.end);
}

/** True when record range overlaps any period; empty periods = unbounded. */
export function overlapsAnyStatementPeriod(
  recStart: string,
  recEnd: string,
  periods?: StatementDateRange | StatementDateRange[] | null
): boolean {
  const active = normalizeStatementPeriods(periods);
  if (active.length === 0) return true;
  return active.some((period) =>
    doDateRangesOverlap({ start: recStart, end: recEnd }, period)
  );
}

/** VO API lookback from earliest range start → today (cap 366). */
export function sendPeriodSinceDays(
  selection: SendPeriodSelection | null | undefined
): number {
  if (!selection?.ranges?.length) return 14;
  const starts = selection.ranges
    .map((r) => parseIsoDate(r.start))
    .filter((d): d is Date => Boolean(d));
  if (starts.length === 0) return 14;
  const earliest = starts.reduce((a, b) => (a < b ? a : b));
  const now = startOfDay(new Date());
  const diffMs = now.getTime() - startOfDay(earliest).getTime();
  const days = Math.floor(diffMs / 86400000) + 1;
  return Math.max(1, Math.min(366, days));
}

/** @deprecated Use sendPeriodSinceDays */
export function payPeriodSinceDays(
  range: PayPeriodRange | SendPeriodSelection | null = "all"
): number {
  if (!range || range === "all") return 366;
  if (typeof range === "object" && "ranges" in range) {
    return sendPeriodSinceDays(range);
  }
  if (range === "year") return sendPeriodSinceDays({
    mode: "year",
    ranges: calendarYearToDateRanges(),
  });
  return 14;
}

/**
 * Map a table Date filter to ISO bounds for board APIs (`created_after` /
 * `created_before`). Empty when the filter is "all" or has no resolvable window.
 */
export function dateFilterToCreatedAtBounds(
  filter: DateFilterValue
): { createdAfter?: string; createdBefore?: string } {
  if (filter.type === "all") return {};
  const bounds = calculateDateBounds(filter.type, filter.value);
  const out: { createdAfter?: string; createdBefore?: string } = {};
  if (bounds.start) out.createdAfter = bounds.start.toISOString();
  if (bounds.end) out.createdBefore = bounds.end.toISOString();
  return out;
}

export function calculateDateBounds(
  type: DateFilterValue["type"],
  value?: DateFilterValue["value"]
): DateBounds {
  const now = new Date();

  switch (type) {
    case "all":
      return { start: null, end: null };
    case "today":
      return { start: startOfDay(now), end: endOfDay(now) };
    case "thisWeek":
      return { start: startOfWeek(now), end: endOfWeek(now) };
    case "last2Weeks": {
      const past = new Date(now);
      past.setDate(now.getDate() - 13);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last4Weeks": {
      const past = new Date(now);
      past.setDate(now.getDate() - 27);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last6Weeks": {
      const past = new Date(now);
      past.setDate(now.getDate() - 41);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last1Month":
    case "last30Days": {
      const past = new Date(now);
      past.setDate(now.getDate() - 29);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last90Days": {
      const past = new Date(now);
      past.setDate(now.getDate() - 89);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last6Months": {
      const past = new Date(now);
      past.setMonth(now.getMonth() - 6);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "last1Year": {
      const past = new Date(now);
      past.setFullYear(now.getFullYear() - 1);
      return { start: startOfDay(past), end: endOfDay(now) };
    }
    case "thisMonth": {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { start: startOfDay(start), end: endOfDay(end) };
    }
    case "month": {
      if (!value || typeof value !== "string") return { start: null, end: null };
      const [yearStr, monthStr] = value.split("-");
      const y = Number(yearStr);
      const m = Number(monthStr) - 1;
      const start = new Date(y, m, 1);
      const end = new Date(y, m + 1, 0);
      return { start: startOfDay(start), end: endOfDay(end) };
    }
    case "year": {
      if (!value || typeof value !== "string") return { start: null, end: null };
      const y = Number(value);
      return {
        start: startOfDay(new Date(y, 0, 1)),
        end: endOfDay(new Date(y, 11, 31)),
      };
    }
    case "custom": {
      if (!value || typeof value !== "object" || !value.start || !value.end) {
        return { start: null, end: null };
      }
      const start = parseIsoDate(value.start);
      const end = parseIsoDate(value.end);
      if (!start || !end) return { start: null, end: null };
      return { start: startOfDay(start), end: endOfDay(end) };
    }
    default:
      return { start: null, end: null };
  }
}

export function payPeriodRangeToDateFilter(
  range: PayPeriodRange = "all"
): DateFilterValue {
  if (range === "year") {
    const [r] = calendarYearToDateRanges();
    return { type: "custom", value: { start: r.start, end: r.end } };
  }
  return { type: "all", value: null };
}

export function sendPeriodLabel(
  selection: SendPeriodSelection | null | undefined
): string {
  if (!selection?.ranges?.length) return "Select period";
  if (selection.mode === "year") {
    const r = selection.ranges[0];
    const range = formatCompactDateRange(r.start, r.end);
    // Said in the email, subject and file header, so paid lines are no surprise.
    return selection.includePaid ? `${range} (including paid mixes)` : range;
  }
  return selection.ranges
    .map((r, i) => `Week ${i + 1} ${formatCompactDateRange(r.start, r.end)}`)
    .join(" · ");
}

/** Per-week lines for Send results header (two-week mode). */
export function sendPeriodWeekLines(
  selection: SendPeriodSelection | null | undefined
): { label: string; range: string }[] {
  if (!selection?.ranges?.length) return [];
  if (selection.mode === "year") {
    const r = selection.ranges[0];
    return [{ label: "Year to date", range: formatCompactDateRange(r.start, r.end) }];
  }
  return selection.ranges.map((r, i) => ({
    label: `Week ${i + 1}`,
    range: formatCompactDateRange(r.start, r.end),
  }));
}

export function sendPeriodModeLabel(
  selection: SendPeriodSelection | null | undefined
): string {
  if (!selection) return "Selected period";
  return selection.mode === "year" ? "1 year" : "2 weeks";
}

/** @deprecated Use sendPeriodLabel */
export function payPeriodRangeLabel(
  range: PayPeriodRange | SendPeriodSelection | null = "all"
): string {
  if (!range || range === "all") return "All unpaid";
  if (typeof range === "object" && "ranges" in range) {
    return sendPeriodLabel(range);
  }
  if (range === "year") {
    return sendPeriodLabel({ mode: "year", ranges: calendarYearToDateRanges() });
  }
  return "2 weeks";
}

/** Human range for chip tooltips / empty-state copy (Timestamp window). */
export function getDateFilterBoundsLabel(
  filter: DateFilterValue
): string | null {
  if (!filter || filter.type === "all") return null;
  const bounds = calculateDateBounds(filter.type, filter.value);
  if (!bounds.start || !bounds.end) return null;
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  return `${fmt(bounds.start)} – ${fmt(bounds.end)}`;
}

export function getDateFilterLabel(filter: DateFilterValue): string {
  if (!filter || filter.type === "all") return "All time";
  if (filter.type === "today") return "Today";
  if (filter.type === "last2Weeks") return "Last 2 weeks";
  if (filter.type === "last4Weeks") return "Last 4 weeks";
  if (filter.type === "last6Weeks") return "Last 6 weeks";
  if (filter.type === "last1Month") return "Last 1 month";
  if (filter.type === "last6Months") return "Last 6 months";
  if (filter.type === "last1Year") return "Last 1 year";
  if (filter.type === "thisWeek") return "This week";
  if (filter.type === "last30Days") return "Last 30 days";
  if (filter.type === "last90Days") return "Last 90 days";
  if (filter.type === "thisMonth") return "This month";
  if (filter.type === "month" && typeof filter.value === "string") {
    const [y, m] = filter.value.split("-").map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }
  if (filter.type === "year" && typeof filter.value === "string") {
    return filter.value;
  }
  if (
    filter.type === "custom" &&
    filter.value &&
    typeof filter.value === "object"
  ) {
    return `${formatDisplayDate(filter.value.start)} - ${formatDisplayDate(filter.value.end)}`;
  }
  return "Filter by date";
}

export function isDateInBounds(iso: string, bounds: DateBounds): boolean {
  if (!bounds.start && !bounds.end) return true;
  const date = parseIsoDate(iso);
  if (!date) return false;
  if (bounds.start && date < bounds.start) return false;
  if (bounds.end && date > bounds.end) return false;
  return true;
}

export function todayIso(): string {
  return toIsoLocal(new Date());
}

export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export { MONTHS, parseIsoDate };
