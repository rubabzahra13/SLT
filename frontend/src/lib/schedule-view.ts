import type { MTDRecord, Producer, ScheduleEntry } from "@/types";
import { parseFlexibleDate } from "@/lib/dates";
import {
  buildProducerDayMixCountIndex,
  DAILY_LIMIT_FULL_RATIO,
  DAILY_LIMIT_WARNING_RATIO,
  isProducerDailyLimitFull,
  isProducerOnTimeOff,
  isProducerExtraDay,
  isProducerReachingDailyLimit,
  isProducerWorkDay,
  mixCountFromDayIndex,
} from "@/lib/producer-availability";
import { isEligibleProducerScheduleRecord } from "@/lib/export-csv";
import { isMTDRecord } from "@/lib/mtd-filters";

export type ScheduleViewRange = "today" | "week" | "month" | "90days" | "6months";

/**
 * Send Schedule period: one continuous window (no gaps).
 * Rolling weeks from today; calendar months for month / 3 / 6.
 */
export type ScheduleSendPeriod =
  | "1_week"
  | "3_weeks"
  | "month"
  | "3_months"
  | "6_months";

export type ScheduleSendPeriodSelection = {
  mode: ScheduleSendPeriod;
  /** Inclusive continuous ISO range. */
  range: { start: string; end: string };
};

export const SCHEDULE_SEND_PERIOD_OPTIONS: {
  value: ScheduleSendPeriod;
  label: string;
  hint: string;
}[] = [
  { value: "1_week", label: "1 week", hint: "Pick a 7-day window" },
  { value: "3_weeks", label: "3 weeks", hint: "Pick a 21-day window" },
  { value: "month", label: "Month", hint: "Pick a month by name" },
  { value: "3_months", label: "3 months", hint: "Pick 3 months by name" },
  { value: "6_months", label: "6 months", hint: "Pick 6 months by name" },
];

/** Absolute month index for sorting / contiguity checks (year * 12 + monthIndex). */
export function scheduleSendMonthAbsoluteIndex(
  year: number,
  monthIndex: number
): number {
  return year * 12 + monthIndex;
}

export function parseScheduleSendMonthKey(
  key: string
): { year: number; monthIndex: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key.slice(0, 7));
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (!Number.isFinite(year) || monthIndex < 0 || monthIndex > 11) return null;
  return { year, monthIndex };
}

export function formatScheduleSendMonthKey(
  year: number,
  monthIndex: number
): string {
  const date = new Date(year, monthIndex, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** True when keys form one continuous calendar-month run (any order). */
export function areScheduleSendMonthKeysContiguous(keys: string[]): boolean {
  if (keys.length <= 1) return true;
  const abs = keys
    .map((key) => {
      const parsed = parseScheduleSendMonthKey(key);
      return parsed
        ? scheduleSendMonthAbsoluteIndex(parsed.year, parsed.monthIndex)
        : null;
    })
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b);
  if (abs.length !== keys.length) return false;
  for (let i = 1; i < abs.length; i += 1) {
    if (abs[i] !== abs[i - 1] + 1) return false;
  }
  return true;
}

/** Month keys covered by an inclusive ISO date range (by calendar month). */
export function scheduleSendMonthKeysInRange(
  start: string,
  end: string
): string[] {
  if (!start || !end) return [];
  const startY = Number(start.slice(0, 4));
  const startM = Number(start.slice(5, 7)) - 1;
  const endY = Number(end.slice(0, 4));
  const endM = Number(end.slice(5, 7)) - 1;
  if (
    !Number.isFinite(startY) ||
    !Number.isFinite(startM) ||
    !Number.isFinite(endY) ||
    !Number.isFinite(endM)
  ) {
    return [];
  }
  const keys: string[] = [];
  let y = startY;
  let m = startM;
  while (y < endY || (y === endY && m <= endM)) {
    keys.push(formatScheduleSendMonthKey(y, m));
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return keys;
}

/** Inclusive day span for week modes (start + N). Null for calendar-month modes. */
export function scheduleSendPeriodMaxSpanDays(
  mode: ScheduleSendPeriod
): number | null {
  if (mode === "1_week") return 6;
  if (mode === "3_weeks") return 20;
  return null;
}

/** How many calendar months the continuous window covers. */
export function scheduleSendPeriodMonthCount(
  mode: ScheduleSendPeriod
): number | null {
  if (mode === "month") return 1;
  if (mode === "3_months") return 3;
  if (mode === "6_months") return 6;
  return null;
}

export const SCHEDULE_SEND_MONTH_NAMES = [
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
] as const;

export type ScheduleSendMonthOption = {
  key: string;
  year: number;
  monthIndex: number;
  label: string;
  shortLabel: string;
};

/**
 * Named month chips for Month / 3 months / 6 months pickers.
 * Covers a few months back through enough forward starts for a 6-month block.
 */
export function listScheduleSendMonthOptions(
  anchorDate = new Date(),
  monthCount = 1
): ScheduleSendMonthOption[] {
  const anchor = new Date(anchorDate);
  anchor.setHours(0, 0, 0, 0);
  const startOffset = -2;
  const endOffset = 11;
  const options: ScheduleSendMonthOption[] = [];
  for (let offset = startOffset; offset <= endOffset; offset += 1) {
    const date = new Date(anchor.getFullYear(), anchor.getMonth() + offset, 1);
    const year = date.getFullYear();
    const monthIndex = date.getMonth();
    const name = SCHEDULE_SEND_MONTH_NAMES[monthIndex];
    options.push({
      key: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
      year,
      monthIndex,
      label: `${name} ${year}`,
      shortLabel: `${name.slice(0, 3)} ${year}`,
    });
  }
  // Drop starts whose full block would begin more than ~a year out — keep list tight.
  void monthCount;
  return options;
}

/**
 * Continuous month block: 1st of the start month through the last day of the
 * final month. When that final month is the current calendar month, end caps
 * at today (1st → today); otherwise end is the month’s last day.
 */
export function buildScheduleSendMonthBlockRange(
  year: number,
  monthIndex: number,
  monthCount: number,
  today = new Date()
): { start: string; end: string } {
  const start = new Date(year, monthIndex, 1);
  start.setHours(0, 0, 0, 0);
  const lastDay = new Date(year, monthIndex + monthCount, 0);
  lastDay.setHours(0, 0, 0, 0);
  const startIso = toLocalIsoDate(start);
  let endIso = toLocalIsoDate(lastDay);
  const todayDate = new Date(today);
  todayDate.setHours(0, 0, 0, 0);
  const todayIsoStr = toLocalIsoDate(todayDate);
  const endIsCurrentMonth =
    lastDay.getFullYear() === todayDate.getFullYear() &&
    lastDay.getMonth() === todayDate.getMonth();
  // Current final month: 1st → today. Past/future final months: 1st → last day.
  if (endIsCurrentMonth) {
    endIso = todayIsoStr;
  }
  return { start: startIso, end: endIso };
}

export type CellBooking = {
  work: string;
  until: string;
  mixId?: string;
  status?: string;
  /** True when the mix currently lives on the MTD board (else Orders). */
  inMTD?: boolean;
};

/** Orders or MTD focus URL for a schedule cell booking. */
export function hrefForScheduleBooking(booking: CellBooking): string | null {
  if (!booking.mixId) return null;
  const focus = encodeURIComponent(booking.mixId);
  return booking.inMTD ? `/mtd?focus=${focus}` : `/orders?focus=${focus}`;
}

export type ScheduleCell = {
  key: string;
  date: Date;
  dayLabel: string;
  dateLabel: string;
  /** "capacity" = daily mix/cost ≥ 80% and < 99% (Reaching limit).
   *  "limit_full" = at/over daily mix or cost, or ≥ 99% of either (Limit full).
   *  "nonwork" = outside regular workDays and not an extra day.
   *  "off" = time off on a regular work day. */
  status: "available" | "mix" | "off" | "capacity" | "limit_full" | "nonwork";
  unavailable: boolean;
  booking?: CellBooking | null;
  bookings?: CellBooking[];
  /** Leave reason when status is "off". */
  offDetail?: string;
  /** True when this day is an extra day (not a regular work weekday). */
  isExtraDay?: boolean;
  /** Hidden when a status filter is active and this day does not match. */
  filteredOut?: boolean;
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function producerScheduleId(producer: Producer): string {
  return producer.name.toUpperCase();
}

export function parseToDate(date: any): Date {
  if (!date) return new Date();
  if (date instanceof Date) {
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }
  if (typeof date === "string") {
    const flex = parseFlexibleDate(date);
    if (flex && !Number.isNaN(flex.getTime())) return flex;
  }
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function formatLegacyDay(date: any): string {
  const d = parseToDate(date);
  return `${DAY_NAMES[d.getDay()]} ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}

/** Leave name for an Off day. */
export function describeScheduleOffDetail(
  producer: Producer,
  date: Date
): string | undefined {
  const dayIso = toLocalIsoDate(date);
  const parts: string[] = [];

  for (const entry of producer.timeOff ?? []) {
    if (dayIso < entry.startDate || dayIso > entry.endDate) continue;
    const reason = (entry.reason || "").trim() || "Off day";
    if (!parts.includes(reason)) parts.push(reason);
  }

  if (parts.length > 0) return parts.join(", ");
  return undefined;
}

/**
 * Determines a producer's cell status for a given date.
 *
 * Priority:
 * 1. Legacy `schedule` entry (explicit day-level override, e.g. from a future
 *    db-backed producer availability table).
 * 2. Weekends / non-work: "nonwork".
 * 3. Work / Extra days: "available" (unless on leave → "off").
 *
 * NOTE: We deliberately do NOT randomly generate "mix" statuses here.
 * A cell is marked "mix" only when `coveringAssignments()` finds a real
 * eligible booking (Orders Assigned or MTD Ongoing/Outsourced, with dates)
 * covering that date. Random/hash-based "mix" generation was removed because
 * it produced phantom bookings that had no backing database record.
 */
function inferStatus(
  producer: Producer,
  date: Date,
  scheduleByDay: Map<string, ScheduleEntry>
): ScheduleCell["status"] {
  const legacy = formatLegacyDay(date);
  const entry = scheduleByDay.get(legacy);
  // Only honour explicit "off" or "available" overrides from the legacy table.
  // Ignore legacy "mix" entries: those referred to old demo mixes that no
  // longer exist in the database.
  if (entry && (entry.status === "off" || entry.status === "available")) {
    return entry.status;
  }

  // Time off only applies on regular work days. Extra days are cancelled
  // via removing the Extra day date: not by adding leave.
  if (
    isProducerWorkDay(producer, date) &&
    isProducerOnTimeOff(producer, date)
  ) {
    return "off";
  }

  if (isProducerWorkDay(producer, date) || isProducerExtraDay(producer, date)) {
    return "available";
  }

  return "nonwork";
}

function addDays(date: any, days: number): Date {
  const next = new Date(parseToDate(date));
  next.setHours(0, 0, 0, 0);
  next.setDate(next.getDate() + days);
  return next;
}

function toLocalIsoDate(date: any): string {
  const d = parseToDate(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDisplayDate(date: any): string {
  const d = parseToDate(date);
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function producerMatchesAssignment(producer: Producer, assigned: string): boolean {
  const key = assigned.trim().toUpperCase();
  return (
    key === producer.name.toUpperCase() ||
    key === producer.initials.toUpperCase() ||
    key === producerScheduleId(producer)
  );
}

/**
 * Returns all MTD records assigned to this producer that are eligible to
 * appear in the Schedule view.
 *
 * Eligibility (mirrors isEligibleProducerScheduleRecord):
 *   - Has an assigned producer matching this producer
 *   - Orders Assigned (pre-MTD), or MTD Ongoing / Outsourced
 *   - Has a valid Mix Start Date and Mix End Date
 *   - Not in payroll / completed
 */
function producerAssignments(
  producer: Producer,
  mtdRecords: MTDRecord[]
): MTDRecord[] {
  return mtdRecords.filter(
    (rec) =>
      rec.assignedProducer &&
      producerMatchesAssignment(producer, rec.assignedProducer) &&
      isEligibleProducerScheduleRecord(rec)
  );
}

function coveringAssignments(date: Date, assignments: MTDRecord[]): MTDRecord[] {
  return assignments.filter((rec) => {
    const start = parseFlexibleDate(rec.mixStartDate);
    const end = parseFlexibleDate(rec.mixEndDate);
    if (!start) return false;
    const day = new Date(date);
    day.setHours(12, 0, 0, 0);
    const startDay = new Date(start);
    startDay.setHours(0, 0, 0, 0);
    if (day < startDay) return false;
    if (end) {
      const endDay = new Date(end);
      endDay.setHours(23, 59, 59, 999);
      return day <= endDay;
    }
    return day.getTime() - startDay.getTime() <= 7 * 86400000;
  });
}

function bookingsFromAssignments(date: Date, records: MTDRecord[]): CellBooking[] {
  return records.map((pick) => {
    const untilDate =
      parseFlexibleDate(pick.mixEndDate) ??
      addDays(parseFlexibleDate(pick.mixStartDate) ?? date, 3);
    return {
      work: pick.programName,
      until: formatDisplayDate(untilDate),
      mixId: pick.id,
      status: pick.status,
      inMTD: isMTDRecord(pick),
    };
  });
}

function resolveBookings(
  producer: Producer,
  date: Date,
  status: ScheduleCell["status"],
  assignments: MTDRecord[]
): CellBooking[] {
  const covering = coveringAssignments(date, assignments);

  if (status === "available") return [];

  // Off / regular-off cells must not invent a placeholder booking: that made
  // the matrix show "Off: 1 mix" when there was no mix at all. Only attach
  // real covering assignments (leave vs booking conflict).
  if (status === "off" || status === "nonwork") {
    return covering.length > 0
      ? bookingsFromAssignments(date, covering)
      : [];
  }

  if (covering.length > 0) {
    return bookingsFromAssignments(date, covering);
  }

  // No real assignments cover this date: return empty (no phantom bookings).
  return [];
}

function resolveBooking(
  producer: Producer,
  date: Date,
  status: ScheduleCell["status"],
  assignments: MTDRecord[]
): CellBooking | null {
  const bookings = resolveBookings(producer, date, status, assignments);
  return bookings[0] ?? null;
}

function startOfCalendarWeek(date: any): Date {
  const start = new Date(parseToDate(date));
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return start;
}

function buildDateRange(range: ScheduleViewRange, anchor: any): Date[] {
  const today = new Date(parseToDate(anchor));
  today.setHours(0, 0, 0, 0);

  if (range === "today") {
    return [today];
  }

  if (range === "week") {
    const start = startOfCalendarWeek(today);
    const dates: Date[] = [];
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      dates.push(d);
    }
    return dates;
  }

  if (range === "month") {
    return enumerateCalendarMonth(today.getFullYear(), today.getMonth());
  }

  if (range === "90days") {
    // Three full calendar months: current, next, and the one after.
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const endMonth = new Date(today.getFullYear(), today.getMonth() + 3, 0);
    return enumerateDays(start, endMonth);
  }

  // Six full calendar months starting with the current month (28-31 days each).
  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  const endMonth = new Date(today.getFullYear(), today.getMonth() + 6, 0);
  return enumerateDays(start, endMonth);
}

function enumerateCalendarMonth(year: number, monthIndex: number): Date[] {
  const start = new Date(year, monthIndex, 1);
  const end = new Date(year, monthIndex + 1, 0);
  return enumerateDays(start, end);
}

function enumerateDays(start: Date, end: Date): Date[] {
  const dates: Date[] = [];
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const last = new Date(end);
  last.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= last.getTime()) {
    dates.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function scheduleDayLimitStatus(
  producer: Producer,
  date: Date,
  mtdRecords: MTDRecord[],
  mixIndex: Map<string, number> | null
): "limit_full" | "capacity" | "ok" {
  const indexed = mixCountFromDayIndex(mixIndex, producer, date);
  const maxMixes = producer.maxMixesPerDay;
  // Prefer the precomputed mix index (Schedule matrix). Fall back to full
  // scans only when cost caps matter and we have no index.
  if (indexed != null && maxMixes != null && maxMixes > 0) {
    const ratio = indexed / maxMixes;
    if (indexed >= maxMixes || ratio >= DAILY_LIMIT_FULL_RATIO) {
      return "limit_full";
    }
    if (ratio >= DAILY_LIMIT_WARNING_RATIO) return "capacity";
    // Cost caps still need a scan when a max cost is set.
    if (
      producer.maxProducerCostPerDay != null &&
      producer.maxProducerCostPerDay > 0 &&
      isProducerDailyLimitFull(producer, date, mtdRecords)
    ) {
      return "limit_full";
    }
    if (
      producer.maxProducerCostPerDay != null &&
      producer.maxProducerCostPerDay > 0 &&
      isProducerReachingDailyLimit(producer, date, mtdRecords)
    ) {
      return "capacity";
    }
    return "ok";
  }
  if (isProducerDailyLimitFull(producer, date, mtdRecords)) return "limit_full";
  if (isProducerReachingDailyLimit(producer, date, mtdRecords)) {
    return "capacity";
  }
  return "ok";
}

export function getScheduleCells(
  producer: Producer,
  schedule: ScheduleEntry[],
  range: ScheduleViewRange,
  anchorDate = new Date(),
  mtdRecords: MTDRecord[] = [],
  mixIndex: Map<string, number> | null = null
): ScheduleCell[] {
  const scheduleId = producerScheduleId(producer);
  const scheduleByDay = new Map(
    schedule
      .filter((entry) => entry.producer === scheduleId)
      .map((entry) => [entry.day, entry])
  );
  const assignments = producerAssignments(producer, mtdRecords);

  return buildDateRange(range, anchorDate).map((date) => {
    let status = inferStatus(producer, date, scheduleByDay);
    const coveringBookings = bookingsFromAssignments(
      date,
      coveringAssignments(date, assignments)
    );

    if (coveringBookings.length > 0 && status === "available") {
      const limit = scheduleDayLimitStatus(
        producer,
        date,
        mtdRecords,
        mixIndex
      );
      status =
        limit === "limit_full"
          ? "limit_full"
          : limit === "capacity"
            ? "capacity"
            : "mix";
    } else if (status === "available") {
      const limit = scheduleDayLimitStatus(
        producer,
        date,
        mtdRecords,
        mixIndex
      );
      if (limit === "limit_full") status = "limit_full";
      else if (limit === "capacity") status = "capacity";
    }

    const bookings =
      status === "mix" || status === "capacity" || status === "limit_full"
        ? coveringBookings.length > 0
          ? coveringBookings
          : resolveBookings(producer, date, status, assignments)
        : resolveBookings(producer, date, status, assignments);

    const unavailable =
      status === "off" ||
      status === "nonwork" ||
      status === "mix" ||
      status === "capacity" ||
      status === "limit_full" ||
      bookings.length > 0;
    const isExtraDay =
      isProducerExtraDay(producer, date) && !isProducerWorkDay(producer, date);
    return {
      key: toLocalIsoDate(date),
      date,
      dayLabel: DAY_NAMES[date.getDay()],
      dateLabel: `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`,
      status,
      unavailable,
      booking: bookings[0] ?? null,
      bookings,
      offDetail:
        status === "off"
          ? describeScheduleOffDetail(producer, date)
          : undefined,
      isExtraDay: isExtraDay || undefined,
    };
  });
}

export function groupCellsByWeek(cells: ScheduleCell[]): ScheduleCell[][] {
  if (cells.length === 0) return [];

  const weeks: ScheduleCell[][] = [];
  let current: ScheduleCell[] = [];

  const first = cells[0].date.getDay();
  for (let i = 0; i < first; i += 1) {
    current.push({
      key: `pad-start-${i}`,
      date: new Date(0),
      dayLabel: "",
      dateLabel: "",
      status: "available",
      unavailable: false,
    });
  }

  for (const cell of cells) {
    current.push(cell);
    if (current.length === 7) {
      weeks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    while (current.length < 7) {
      current.push({
        key: `pad-end-${current.length}`,
        date: new Date(0),
        dayLabel: "",
        dateLabel: "",
        status: "available",
        unavailable: false,
      });
    }
    weeks.push(current);
  }

  return weeks;
}

export function countUnavailable(cells: ScheduleCell[]): number {
  return cells.filter((cell) => cell.unavailable && cell.key && !cell.key.startsWith("pad")).length;
}

export function rangeLabel(
  range: ScheduleViewRange,
  anchorDate = new Date()
): string {
  if (range === "today") return "Today";
  if (range === "week") {
    const dates = buildDateRange("week", anchorDate);
    const start = dates[0];
    const end = dates[dates.length - 1];
    const sameMonth = start.getMonth() === end.getMonth();
    if (sameMonth) {
      return `Week of ${MONTH_NAMES[start.getMonth()]} ${start.getDate()}-${end.getDate()}`;
    }
    return `Week of ${MONTH_NAMES[start.getMonth()]} ${start.getDate()}-${MONTH_NAMES[end.getMonth()]} ${end.getDate()}`;
  }
  if (range === "month") return "This month";
  if (range === "90days") return "This month + next 2";
  return "Next 6 months";
}

/** Inclusive ISO start/end for filtering mixes that overlap a schedule view range. */
export function scheduleViewFilterPeriod(
  range: ScheduleViewRange,
  anchorDate = new Date()
): { start: string; end: string } {
  const dates = buildDateRange(range, anchorDate);
  if (dates.length === 0) {
    const today = toLocalIsoDate(anchorDate);
    return { start: today, end: today };
  }
  return {
    start: toLocalIsoDate(dates[0]),
    end: toLocalIsoDate(dates[dates.length - 1]),
  };
}

function addDaysLocal(date: Date, days: number): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  next.setDate(next.getDate() + days);
  return next;
}

/** Continuous inclusive ISO range for a Send Schedule period mode. */
export function scheduleSendPeriodRange(
  mode: ScheduleSendPeriod,
  anchorDate = new Date()
): { start: string; end: string } {
  const today = new Date(parseToDate(anchorDate));
  today.setHours(0, 0, 0, 0);

  if (mode === "1_week") {
    return {
      start: toLocalIsoDate(today),
      end: toLocalIsoDate(addDaysLocal(today, 6)),
    };
  }
  if (mode === "3_weeks") {
    return {
      start: toLocalIsoDate(today),
      end: toLocalIsoDate(addDaysLocal(today, 20)),
    };
  }
  if (mode === "month") {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    return { start: toLocalIsoDate(start), end: toLocalIsoDate(end) };
  }
  if (mode === "3_months") {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const end = new Date(today.getFullYear(), today.getMonth() + 3, 0);
    return { start: toLocalIsoDate(start), end: toLocalIsoDate(end) };
  }
  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  const end = new Date(today.getFullYear(), today.getMonth() + 6, 0);
  return { start: toLocalIsoDate(start), end: toLocalIsoDate(end) };
}

export function sendPeriodModeLabel(mode: ScheduleSendPeriod): string {
  return (
    SCHEDULE_SEND_PERIOD_OPTIONS.find((opt) => opt.value === mode)?.label ??
    mode
  );
}

export function sendPeriodLabel(
  period: ScheduleSendPeriod | ScheduleSendPeriodSelection
): string {
  if (typeof period === "string") {
    const range = scheduleSendPeriodRange(period);
    return `${sendPeriodModeLabel(period)} (${range.start} to ${range.end})`;
  }
  return `${sendPeriodModeLabel(period.mode)} (${period.range.start} to ${period.range.end})`;
}

/** Date window for Send Schedule (always a continuous range). */
export function scheduleSendFilterPeriod(
  period:
    | ScheduleSendPeriod
    | ScheduleSendPeriodSelection
    | { start: string; end: string }
    | null
    | undefined,
  anchorDate = new Date()
): { start: string; end: string } | undefined {
  if (!period) return undefined;
  if (typeof period === "string") {
    return scheduleSendPeriodRange(period, anchorDate);
  }
  if ("range" in period) return period.range;
  if ("start" in period && "end" in period) return period;
  return undefined;
}

export function buildScheduleSendPeriodSelection(
  mode: ScheduleSendPeriod,
  anchorDate = new Date()
): ScheduleSendPeriodSelection {
  return { mode, range: scheduleSendPeriodRange(mode, anchorDate) };
}

/** Continuous calendar-month block whose last month is the month of `endIso`. */
export function scheduleSendPeriodRangeEndingOn(
  mode: ScheduleSendPeriod,
  endIso: string
): { start: string; end: string } {
  const months = scheduleSendPeriodMonthCount(mode);
  if (months == null) {
    return scheduleSendPeriodRange(mode);
  }
  const [y, m, d] = endIso.slice(0, 10).split("-").map(Number);
  const endMonth = new Date(y, m - 1, d || 1);
  endMonth.setHours(0, 0, 0, 0);
  const startMonthIndex = endMonth.getMonth() - (months - 1);
  return buildScheduleSendMonthBlockRange(
    endMonth.getFullYear(),
    startMonthIndex,
    months
  );
}

export function isScheduleSendRangeValid(
  mode: ScheduleSendPeriod,
  range: { start: string; end: string }
): boolean {
  const start = range.start?.slice(0, 10) || "";
  const end = range.end?.slice(0, 10) || "";
  if (!start || !end || start > end) return false;
  const span = scheduleSendPeriodMaxSpanDays(mode);
  if (span != null) {
    const [y, m, d] = start.split("-").map(Number);
    const maxEnd = addDaysLocal(new Date(y, m - 1, d), span);
    return end <= toLocalIsoDate(maxEnd);
  }
  const months = scheduleSendPeriodMonthCount(mode);
  if (months == null) return false;
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7)) - 1;
  const d = Number(start.slice(8, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || d !== 1) return false;
  const expected = buildScheduleSendMonthBlockRange(y, m, months);
  return start === expected.start && end === expected.end;
}

export type TeamScheduleRow = {
  producer: Producer;
  cells: ScheduleCell[];
};

export type CalendarDayProducer = {
  producer: Producer;
  cell: ScheduleCell;
};

export type CalendarDay = {
  key: string;
  date: Date;
  dayLabel: string;
  dateLabel: string;
  unavailableCount: number;
  unavailableProducers: CalendarDayProducer[];
  isToday: boolean;
  isCurrentMonth: boolean;
};

export type ColumnAggregate = {
  key: string;
  availableCount: number;
  unavailableCount: number;
  total: number;
  label: string;
  dayLabel: string;
  isToday: boolean;
};

export function buildTeamSchedule(
  producers: Producer[],
  schedule: ScheduleEntry[],
  range: ScheduleViewRange,
  anchorDate = new Date(),
  mtdRecords: MTDRecord[] = []
): TeamScheduleRow[] {
  // One pass over bookings for all producers×days (not P×D rescans).
  const mixIndex = buildProducerDayMixCountIndex(mtdRecords);
  return producers.map((producer) => ({
    producer,
    cells: getScheduleCells(
      producer,
      schedule,
      range,
      anchorDate,
      mtdRecords,
      mixIndex
    ),
  }));
}

export function aggregateColumns(
  rows: TeamScheduleRow[],
  anchorDate = new Date()
): ColumnAggregate[] {
  if (rows.length === 0) return [];

  const todayKey = toLocalIsoDate(anchorDate);

  return rows[0].cells.map((cell, index) => {
    const visibleRows = rows.filter((row) => !row.cells[index]?.filteredOut);
    const unavailableCount = visibleRows.filter(
      (row) => row.cells[index]?.unavailable
    ).length;
    const availableCount = visibleRows.length - unavailableCount;
    return {
      key: cell.key,
      availableCount,
      unavailableCount,
      total: visibleRows.length,
      label: cell.dateLabel,
      dayLabel: cell.dayLabel,
      isToday: cell.key === todayKey,
    };
  });
}

export function buildScheduleColumnAggregates(
  range: ScheduleViewRange,
  anchorDate = new Date()
): ColumnAggregate[] {
  const todayKey = toLocalIsoDate(anchorDate);

  return buildDateRange(range, anchorDate).map((date) => {
    const key = toLocalIsoDate(date);
    return {
      key,
      availableCount: 0,
      unavailableCount: 0,
      total: 0,
      label: `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`,
      dayLabel: DAY_NAMES[date.getDay()],
      isToday: key === todayKey,
    };
  });
}

export function buildCalendarDays(
  rows: TeamScheduleRow[],
  range: Extract<ScheduleViewRange, "week" | "month">,
  anchorDate: any = new Date()
): CalendarDay[] {
  const parsedAnchor = parseToDate(anchorDate);
  const todayKey = toLocalIsoDate(parsedAnchor);
  const dates =
    range === "week"
      ? buildDateRange("week", parsedAnchor)
      : enumerateCalendarMonth(
          parsedAnchor.getFullYear(),
          parsedAnchor.getMonth()
        );

  return dates.map((date) => {
    const key = toLocalIsoDate(date);
    const unavailableProducers = rows
      .map((row) => {
        const cell = row.cells.find((entry) => entry.key === key);
        return cell?.unavailable && !cell.filteredOut
          ? { producer: row.producer, cell }
          : null;
      })
      .filter((entry): entry is CalendarDayProducer => Boolean(entry));

    return {
      key,
      date,
      dayLabel: DAY_NAMES[date.getDay()],
      dateLabel: `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`,
      unavailableCount: unavailableProducers.length,
      unavailableProducers,
      isToday: key === todayKey,
      isCurrentMonth: true,
    };
  });
}

export function groupCalendarDaysByWeek(days: CalendarDay[]): CalendarDay[][] {
  if (days.length === 0) return [];

  const weeks: CalendarDay[][] = [];
  let current: CalendarDay[] = [];
  const firstDay = days[0].date.getDay();

  for (let i = 0; i < firstDay; i += 1) {
    current.push(createPaddedCalendarDay(days[0].date, -(firstDay - i)));
  }

  for (const day of days) {
    current.push(day);
    if (current.length === 7) {
      weeks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    const padCount = 7 - current.length;
    for (let i = 1; i <= padCount; i += 1) {
      current.push(createPaddedCalendarDay(days[days.length - 1].date, i));
    }
    weeks.push(current);
  }

  return weeks;
}

export function buildMonthGrid(
  rows: TeamScheduleRow[],
  anchorDate = new Date()
): CalendarDay[][] {
  return groupCalendarDaysByWeek(buildCalendarDays(rows, "month", anchorDate));
}

function createPaddedCalendarDay(baseDate: Date, offsetDays: number): CalendarDay {
  const date = new Date(baseDate);
  date.setDate(baseDate.getDate() + offsetDays);

  return {
    key: `pad-${toLocalIsoDate(date)}`,
    date,
    dayLabel: DAY_NAMES[date.getDay()],
    dateLabel: `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`,
    unavailableCount: 0,
    unavailableProducers: [],
    isToday: false,
    isCurrentMonth: date.getMonth() === baseDate.getMonth(),
  };
}

export function cellSizeForRange(range: ScheduleViewRange): "sm" | "md" | "lg" {
  if (range === "today" || range === "week") return "lg";
  if (range === "month") return "md";
  return "sm";
}

export function statusLabel(status: ScheduleCell["status"]): string {
  if (status === "mix") return "Assigned";
  if (status === "off") return "Off";
  if (status === "nonwork") return "Regular off day";
  if (status === "limit_full") return "Limit full";
  if (status === "capacity") return "Reaching limit";
  return "Free slot";
}

export type ScheduleStatusFilter = "all" | ScheduleCell["status"];

export const SCHEDULE_STATUS_FILTERS: {
  value: ScheduleStatusFilter;
  label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "mix", label: "Assigned" },
  { value: "capacity", label: "Reaching limit" },
  { value: "limit_full", label: "Limit full" },
  { value: "off", label: "Off" },
  { value: "nonwork", label: "Regular off day" },
  { value: "available", label: "Free slot" },
];

function maskCellForStatusFilter(cell: ScheduleCell): ScheduleCell {
  return {
    ...cell,
    status: "available",
    unavailable: false,
    booking: null,
    bookings: [],
    filteredOut: true,
  };
}

export function filterTeamScheduleByStatus(
  rows: TeamScheduleRow[],
  filter: ScheduleStatusFilter,
  range: ScheduleViewRange
): TeamScheduleRow[] {
  if (filter === "all") return rows;

  if (range === "today") {
    return rows.filter((row) => row.cells[0]?.status === filter);
  }

  const matchingRows = rows.filter((row) =>
    row.cells.some((cell) => cell.status === filter)
  );

  if (matchingRows.length === 0) return [];

  const columnCount = matchingRows[0].cells.length;
  const visibleColumnIndices: number[] = [];
  for (let index = 0; index < columnCount; index += 1) {
    const columnHasMatch = matchingRows.some(
      (row) => row.cells[index]?.status === filter
    );
    if (columnHasMatch) visibleColumnIndices.push(index);
  }

  return matchingRows.map((row) => ({
    ...row,
    cells: visibleColumnIndices.map((index) => {
      const cell = row.cells[index];
      return cell.status === filter ? cell : maskCellForStatusFilter(cell);
    }),
  }));
}

export type MatrixDateDisplay = {
  top: string;
  day: string;
  title: string;
  emphasizeTop?: boolean;
  weekday?: string;
};

export type MatrixMonthGroup = {
  key: string;
  label: string;
  startIndex: number;
  rowCount: number;
};

export function formatMatrixDateCell(
  column: ColumnAggregate,
  _range: ScheduleViewRange,
  _previousKey?: string
): MatrixDateDisplay {
  const title = `${column.dayLabel}, ${column.label}`;
  const dayStr = column.key.split("-")[2];
  const day = String(Number(dayStr));
  const weekday = column.dayLabel.slice(0, 3).toUpperCase();

  if (column.isToday) {
    return {
      top: "Today",
      day: column.label,
      title,
      emphasizeTop: true,
      weekday,
    };
  }

  return { top: weekday, day, title };
}

/** Group matrix day columns by calendar month for longer ranges. */
export function buildMatrixMonthGroups(
  columns: ColumnAggregate[]
): MatrixMonthGroup[] {
  const groups: MatrixMonthGroup[] = [];

  for (let i = 0; i < columns.length; i += 1) {
    const monthKey = columns[i].key.slice(0, 7); // YYYY-MM
    const last = groups[groups.length - 1];
    if (last && last.key === monthKey) {
      last.rowCount += 1;
      continue;
    }
    const month = Number(monthKey.split("-")[1]);
    groups.push({
      key: monthKey,
      label: MONTH_NAMES[month - 1],
      startIndex: i,
      rowCount: 1,
    });
  }

  return groups;
}
