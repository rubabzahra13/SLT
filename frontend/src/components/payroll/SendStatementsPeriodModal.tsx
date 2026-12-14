"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Send, X } from "lucide-react";
import clsx from "clsx";
import { InlineDateInput } from "@/components/mtd/InlineFields";
import {
  calendarYearToDateRanges,
  sendPeriodLabel,
  todayIso,
  type SendPeriodMode,
  type SendPeriodSelection,
  type StatementDateRange,
} from "@/lib/date-filters";
import { formatDisplayDate } from "@/lib/dates";

type SendStatementsPeriodModalProps = {
  open: boolean;
  onClose: () => void;
  onConfirm: (selection: SendPeriodSelection) => void;
};

function emptyRange(): StatementDateRange {
  return { start: "", end: "" };
}

function rangeValid(r: StatementDateRange): boolean {
  if (!r.start || !r.end) return false;
  const start = r.start.slice(0, 10);
  const end = r.end.slice(0, 10);
  if (start > end) return false;
  // At most 7 days after start (inclusive week window).
  return end <= addDaysIso(start, 7);
}

/** True when the two inclusive ranges share any calendar day. */
function rangesOverlap(
  a: StatementDateRange,
  b: StatementDateRange
): boolean {
  if (!a.start || !a.end || !b.start || !b.end) return false;
  return a.start.slice(0, 10) <= b.end.slice(0, 10) &&
    b.start.slice(0, 10) <= a.end.slice(0, 10);
}

function isoInRange(iso: string, range: StatementDateRange): boolean {
  const day = iso.slice(0, 10);
  const start = range.start?.slice(0, 10) || "";
  const end = range.end?.slice(0, 10) || "";
  if (start && end) return day >= start && day <= end;
  // Partial pick: still block the chosen day so weeks can't share it.
  if (start && day === start) return true;
  if (end && day === end) return true;
  return false;
}

/** Drop start/end that fall inside the other week. */
function clearDatesInBlockedRange(
  value: StatementDateRange,
  blocked: StatementDateRange
): StatementDateRange {
  if (!blocked.start || !blocked.end) return value;
  let start = value.start;
  let end = value.end;
  if (start && isoInRange(start, blocked)) start = "";
  if (end && isoInRange(end, blocked)) end = "";
  return { start, end };
}

export function SendStatementsPeriodModal({
  open,
  onClose,
  onConfirm,
}: SendStatementsPeriodModalProps) {
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<SendPeriodMode>("two_weeks");
  const [week1, setWeek1] = useState<StatementDateRange>(emptyRange);
  const [week2, setWeek2] = useState<StatementDateRange>(emptyRange);
  const [includePaid, setIncludePaid] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset only on opening. The page passes a new onClose on every render, which
  // used to snap the choices back while the user was still picking.
  useEffect(() => {
    if (!open) return;
    setMode("two_weeks");
    setWeek1(emptyRange());
    setWeek2(emptyRange());
    setIncludePaid(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  const yearRanges = useMemo(() => calendarYearToDateRanges(), []);
  const yearLabel = useMemo(
    () => sendPeriodLabel({ mode: "year", ranges: yearRanges }),
    [yearRanges]
  );

  const canConfirm =
    mode === "year" ||
    (rangeValid(week1) &&
      rangeValid(week2) &&
      !rangesOverlap(week1, week2));

  if (!mounted || !open) return null;

  const confirm = () => {
    if (mode === "year") {
      onConfirm({ mode: "year", ranges: yearRanges, includePaid });
      return;
    }
    if (!rangeValid(week1) || !rangeValid(week2)) return;
    onConfirm({
      mode: "two_weeks",
      ranges: [
        { start: week1.start.slice(0, 10), end: week1.end.slice(0, 10) },
        { start: week2.start.slice(0, 10), end: week2.end.slice(0, 10) },
      ],
    });
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        aria-hidden="true"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-period-title"
        className="relative w-full max-w-[440px] overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-brand-line/55 bg-[color-mix(in_srgb,var(--color-brand-blue)_7%,white)] px-5 pb-4 pt-5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
              Send Statements
            </p>
            <h2
              id="send-period-title"
              className="mt-0.5 text-[17px] font-semibold tracking-[-0.02em] text-brand-ink"
            >
              Choose pay period
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-line/55 bg-white/80 text-brand-ink-secondary transition hover:border-brand-line hover:bg-white hover:text-brand-ink"
          >
            <X className="h-4 w-4" strokeWidth={2.25} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode("two_weeks")}
              className={clsx(
                "rounded-xl border px-3 py-2.5 text-left transition",
                mode === "two_weeks"
                  ? "border-brand-orange/40 bg-brand-orange-soft/35 ring-1 ring-inset ring-brand-orange/25"
                  : "border-brand-line/55 bg-white hover:border-brand-line"
              )}
            >
              <p className="text-[13px] font-semibold text-brand-ink">2 weeks</p>
              <p className="mt-0.5 text-[11px] text-brand-ink-tertiary">
                Two date ranges
              </p>
            </button>
            <button
              type="button"
              onClick={() => setMode("year")}
              className={clsx(
                "rounded-xl border px-3 py-2.5 text-left transition",
                mode === "year"
                  ? "border-brand-orange/40 bg-brand-orange-soft/35 ring-1 ring-inset ring-brand-orange/25"
                  : "border-brand-line/55 bg-white hover:border-brand-line"
              )}
            >
              <p className="text-[13px] font-semibold text-brand-ink">1 year</p>
              <p className="mt-0.5 text-[11px] text-brand-ink-tertiary">
                Jan 1 to today
              </p>
            </button>
          </div>

          {mode === "two_weeks" ? (
            <div className="space-y-3">
              <WeekRangeFields
                label="Week 1"
                value={week1}
                onChange={(next) => {
                  setWeek1(next);
                  setWeek2((prev) => clearDatesInBlockedRange(prev, next));
                }}
                blockedRange={week2}
                blockedLabel="Week 2"
                max={todayIso()}
              />
              <WeekRangeFields
                label="Week 2"
                value={week2}
                onChange={(next) => {
                  setWeek2(next);
                  setWeek1((prev) => clearDatesInBlockedRange(prev, next));
                }}
                blockedRange={week1}
                blockedLabel="Week 1"
                max={todayIso()}
              />
              <p className="text-[11px] leading-relaxed text-brand-ink-tertiary">
                Statements and downloads include both weeks together. Weeks cannot
                share the same dates.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-brand-line/50 bg-brand-bg/60 px-3.5 py-3">
              <p className="text-[13px] font-medium text-brand-ink">
                {yearLabel}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-brand-ink-secondary">
                Mixes completed from January 1 of this year through today.
              </p>
              <fieldset className="mt-3 space-y-2">
                <legend className="text-[12px] font-semibold text-brand-ink">
                  Which mixes should be included?
                </legend>
                {(
                  [
                    {
                      value: false,
                      title: "Unpaid mixes only",
                      hint: "Mixes on Payroll that you have not marked as paid.",
                    },
                    {
                      value: true,
                      title: "Unpaid and paid mixes",
                      hint: "Also adds mixes you already marked as paid (now in Archive).",
                    },
                  ] as const
                ).map((option) => (
                  <label
                    key={option.title}
                    className={clsx(
                      "flex cursor-pointer items-start gap-2.5 rounded-xl border bg-white px-3 py-2.5 transition",
                      includePaid === option.value
                        ? "border-brand-orange/40 ring-1 ring-inset ring-brand-orange/25"
                        : "border-brand-line/55 hover:border-brand-line"
                    )}
                  >
                    <input
                      type="radio"
                      name="statement-year-mixes"
                      checked={includePaid === option.value}
                      onChange={() => setIncludePaid(option.value)}
                      className="mt-0.5 accent-brand-orange"
                    />
                    <span>
                      <span className="block text-[13px] font-semibold text-brand-ink">
                        {option.title}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-brand-ink-secondary">
                        {option.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-brand-line px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-brand-line px-4 py-1.5 text-sm font-medium text-brand-ink-secondary transition hover:bg-brand-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={confirm}
            className="inline-flex min-w-[5.5rem] items-center justify-center gap-1.5 rounded-lg bg-brand-orange px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-brand-orange/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={2.25} />
            View results
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function earliestSelectableIso(): string {
  const now = new Date();
  return `${now.getFullYear() - 2}-01-01`;
}

/** Inclusive week span: start + 7 days. */
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function minIso(a: string, b: string): string {
  return a <= b ? a : b;
}

function maxIso(a: string, b: string): string {
  return a >= b ? a : b;
}

function WeekRangeFields({
  label,
  value,
  onChange,
  max,
  blockedRange,
  blockedLabel,
}: {
  label: string;
  value: StatementDateRange;
  onChange: (next: StatementDateRange) => void;
  max: string;
  /** Dates already taken by the other week (disabled in the calendar). */
  blockedRange?: StatementDateRange;
  blockedLabel?: string;
}) {
  const rangeMin = earliestSelectableIso();
  const blocked = blockedRange ?? emptyRange();
  const otherLabel = blockedLabel || "the other week";

  // Whichever side is chosen first locks the other to ±7 days.
  const startMin = value.end
    ? maxIso(rangeMin, addDaysIso(value.end, -7))
    : rangeMin;
  const startMax = value.end ? minIso(value.end, max) : max;
  const endMin = value.start || rangeMin;
  const endMax = value.start
    ? minIso(max, addDaysIso(value.start, 7))
    : max;

  const isBlocked = (iso: string) => isoInRange(iso, blocked);

  const setStart = (start: string) => {
    if (isBlocked(start)) return;
    let end = value.end;
    if (end && end > addDaysIso(start, 7)) end = addDaysIso(start, 7);
    if (end && end < start) end = start;
    if (end && end > max) end = max;
    if (end && isBlocked(end)) end = "";
    onChange({ start, end });
  };

  const setEnd = (end: string) => {
    if (isBlocked(end)) return;
    let start = value.start;
    if (start && start < addDaysIso(end, -7)) start = addDaysIso(end, -7);
    if (start && start > end) start = end;
    if (start && start < rangeMin) start = rangeMin;
    if (start && isBlocked(start)) start = "";
    onChange({ start, end });
  };

  const today = todayIso();

  const weekTip = (iso: string, allowedMin: string, allowedMax: string) => {
    if (iso > today) return "Date is in the future";
    if (isBlocked(iso)) {
      return `Already used in ${otherLabel}`;
    }
    if (iso >= allowedMin && iso <= allowedMax) return undefined;
    return `1 week range allowed, try ${formatDisplayDate(allowedMin)} to ${formatDisplayDate(allowedMax)}`;
  };

  return (
    <div className="rounded-xl border border-brand-line/50 bg-white px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
        {label}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <span className="text-[11px] text-brand-ink-secondary">Start</span>
          <div className="mt-0.5">
            <InlineDateInput
              value={value.start}
              onChange={setStart}
              placeholder="Select date"
              min={startMin}
              max={startMax}
              isDateDisabled={isBlocked}
              dayTitle={(iso) => weekTip(iso, startMin, startMax)}
              menuZIndex={110}
              className="h-9 w-full"
            />
          </div>
        </div>
        <div className="min-w-0">
          <span className="text-[11px] text-brand-ink-secondary">End</span>
          <div className="mt-0.5">
            <InlineDateInput
              value={value.end}
              onChange={setEnd}
              placeholder="Select date"
              min={endMin}
              max={endMax}
              isDateDisabled={isBlocked}
              dayTitle={(iso) => weekTip(iso, endMin, endMax)}
              menuZIndex={110}
              className="h-9 w-full"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
