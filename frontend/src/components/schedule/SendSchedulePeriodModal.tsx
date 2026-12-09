"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Send, X } from "lucide-react";
import clsx from "clsx";
import { InlineDateInput } from "@/components/mtd/InlineFields";
import { todayIso } from "@/lib/date-filters";
import { formatCompactDateRange, formatDisplayDate } from "@/lib/dates";
import {
  SCHEDULE_SEND_PERIOD_OPTIONS,
  areScheduleSendMonthKeysContiguous,
  buildScheduleSendMonthBlockRange,
  isScheduleSendRangeValid,
  listScheduleSendMonthOptions,
  parseScheduleSendMonthKey,
  scheduleSendMonthKeysInRange,
  scheduleSendPeriodMaxSpanDays,
  scheduleSendPeriodMonthCount,
  type ScheduleSendPeriod,
  type ScheduleSendPeriodSelection,
} from "@/lib/schedule-view";

type SendSchedulePeriodModalProps = {
  open: boolean;
  onClose: () => void;
  onConfirm: (selection: ScheduleSendPeriodSelection) => void;
};

type DateRange = { start: string; end: string };

function emptyRange(): DateRange {
  return { start: "", end: "" };
}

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

/** Allow looking a bit back + full 6-month forward window. */
function earliestSelectableIso(): string {
  const now = new Date();
  return `${now.getFullYear() - 1}-01-01`;
}

function latestSelectableIso(): string {
  return addDaysIso(todayIso(), 200);
}

export function SendSchedulePeriodModal({
  open,
  onClose,
  onConfirm,
}: SendSchedulePeriodModalProps) {
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<ScheduleSendPeriod>("1_week");
  const [range, setRange] = useState<DateRange>(emptyRange);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    setMode("1_week");
    setRange(emptyRange());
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

  const selectMode = (next: ScheduleSendPeriod) => {
    setMode(next);
    setRange(emptyRange());
  };

  const selection = useMemo<ScheduleSendPeriodSelection>(
    () => ({
      mode,
      range: {
        start: range.start.slice(0, 10),
        end: range.end.slice(0, 10),
      },
    }),
    [mode, range]
  );

  const rangeLabel = formatCompactDateRange(
    selection.range.start,
    selection.range.end
  );
  const canConfirm = isScheduleSendRangeValid(mode, selection.range);
  const weekSpan = scheduleSendPeriodMaxSpanDays(mode);
  const monthCount = scheduleSendPeriodMonthCount(mode);

  if (!mounted || !open) return null;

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
        aria-labelledby="send-schedule-period-title"
        className="relative w-full max-w-[440px] overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-brand-line/55 bg-[color-mix(in_srgb,var(--color-brand-blue)_7%,white)] px-5 pb-4 pt-5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
              Send Schedule
            </p>
            <h2
              id="send-schedule-period-title"
              className="mt-0.5 text-[17px] font-semibold tracking-[-0.02em] text-brand-ink"
            >
              Choose schedule period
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
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SCHEDULE_SEND_PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => selectMode(opt.value)}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  mode === opt.value
                    ? "border-brand-orange/40 bg-brand-orange-soft/35 ring-1 ring-inset ring-brand-orange/25"
                    : "border-brand-line/55 bg-white hover:border-brand-line"
                )}
              >
                <p className="text-[13px] font-semibold text-brand-ink">
                  {opt.label}
                </p>
                <p className="mt-0.5 text-[11px] text-brand-ink-tertiary">
                  {opt.hint}
                </p>
              </button>
            ))}
          </div>

          <PeriodRangeFields
            mode={mode}
            value={range}
            onChange={setRange}
            weekSpan={weekSpan}
            monthCount={monthCount}
          />

          <div className="rounded-xl border border-brand-line/50 bg-brand-bg/60 px-3.5 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
              Continuous range
            </p>
            <p className="mt-1 text-[13px] font-medium text-brand-ink">
              {canConfirm
                ? rangeLabel
                : monthCount != null
                  ? monthCount === 1
                    ? "Select a month"
                    : `Select ${monthCount} months`
                  : "Select start and end dates"}
            </p>
          </div>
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
            onClick={() => {
              if (!canConfirm) return;
              onConfirm(selection);
            }}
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

function PeriodRangeFields({
  mode,
  value,
  onChange,
  weekSpan,
  monthCount,
}: {
  mode: ScheduleSendPeriod;
  value: DateRange;
  onChange: (next: DateRange) => void;
  weekSpan: number | null;
  monthCount: number | null;
}) {
  const rangeMin = earliestSelectableIso();
  const rangeMax = latestSelectableIso();

  if (weekSpan != null) {
    const startMin = value.end
      ? maxIso(rangeMin, addDaysIso(value.end, -weekSpan))
      : rangeMin;
    const startMax = value.end ? minIso(value.end, rangeMax) : rangeMax;
    const endMin = value.start || rangeMin;
    const endMax = value.start
      ? minIso(rangeMax, addDaysIso(value.start, weekSpan))
      : rangeMax;

    const setStart = (start: string) => {
      let end = value.end;
      if (end && end > addDaysIso(start, weekSpan)) {
        end = addDaysIso(start, weekSpan);
      }
      if (end && end < start) end = start;
      if (end && end > rangeMax) end = rangeMax;
      onChange({ start, end });
    };

    const setEnd = (end: string) => {
      let start = value.start;
      if (start && start < addDaysIso(end, -weekSpan)) {
        start = addDaysIso(end, -weekSpan);
      }
      if (start && start > end) start = end;
      if (start && start < rangeMin) start = rangeMin;
      onChange({ start, end });
    };

    const spanLabel = weekSpan === 6 ? "1 week" : "3 weeks";
    const tip = (iso: string, allowedMin: string, allowedMax: string) => {
      if (iso >= allowedMin && iso <= allowedMax) return undefined;
      return `${spanLabel} range allowed, try ${formatDisplayDate(allowedMin)} to ${formatDisplayDate(allowedMax)}`;
    };

    return (
      <div className="rounded-xl border border-brand-line/50 bg-white px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
          Date range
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
                dayTitle={(iso) => tip(iso, startMin, startMax)}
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
                dayTitle={(iso) => tip(iso, endMin, endMax)}
                menuZIndex={110}
                className="h-9 w-full"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const count = monthCount ?? 1;
  const monthOptions = listScheduleSendMonthOptions(new Date(), count);
  const selectedKeys =
    value.start && value.end
      ? scheduleSendMonthKeysInRange(value.start, value.end)
      : [];
  const selectedSet = new Set(selectedKeys);

  const applyKeys = (keys: string[]) => {
    if (keys.length === 0) {
      onChange(emptyRange());
      return;
    }
    if (keys.length !== count || !areScheduleSendMonthKeysContiguous(keys)) {
      onChange(emptyRange());
      return;
    }
    const sorted = [...keys].sort();
    const first = parseScheduleSendMonthKey(sorted[0]);
    if (!first) {
      onChange(emptyRange());
      return;
    }
    onChange(
      buildScheduleSendMonthBlockRange(first.year, first.monthIndex, count)
    );
  };

  const toggleMonth = (key: string) => {
    if (count === 1) {
      const parsed = parseScheduleSendMonthKey(key);
      if (!parsed) return;
      onChange(
        buildScheduleSendMonthBlockRange(parsed.year, parsed.monthIndex, 1)
      );
      return;
    }

    // Multi-month: build a contiguous selection of exactly `count` months.
    let next = selectedKeys.includes(key)
      ? selectedKeys.filter((item) => item !== key)
      : [...selectedKeys, key];

    if (next.length > 0 && !areScheduleSendMonthKeysContiguous(next)) {
      // Non-contiguous click starts a new selection from that month.
      next = [key];
    }

    if (next.length > count) {
      // Keep the newest end of the run (last clicked) as the anchor window.
      const sorted = [...next].sort();
      next = sorted.slice(sorted.length - count);
      if (!areScheduleSendMonthKeysContiguous(next)) {
        next = [key];
      }
    }

    if (next.length === count && areScheduleSendMonthKeysContiguous(next)) {
      applyKeys(next);
      return;
    }

    // Partial selection: keep chips highlighted via a provisional range that
    // spans only the selected months so far (not confirmable until complete).
    if (next.length === 0) {
      onChange(emptyRange());
      return;
    }
    const sorted = [...next].sort();
    const first = parseScheduleSendMonthKey(sorted[0]);
    const last = parseScheduleSendMonthKey(sorted[sorted.length - 1]);
    if (!first || !last) {
      onChange(emptyRange());
      return;
    }
    // Store a provisional span; canConfirm stays false until length === count.
    const provisional = buildScheduleSendMonthBlockRange(
      first.year,
      first.monthIndex,
      next.length
    );
    onChange(provisional);
  };

  const title =
    count === 1
      ? "Month"
      : count === 3
        ? "Select 3 months"
        : "Select 6 months";

  const progress =
    count > 1
      ? `${Math.min(selectedKeys.length, count)} of ${count} selected`
      : null;

  return (
    <div className="rounded-xl border border-brand-line/50 bg-white px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
          {title}
        </p>
        {progress ? (
          <p className="text-[10px] font-semibold tabular-nums text-brand-ink-tertiary">
            {progress}
          </p>
        ) : null}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {monthOptions.map((opt) => {
          const selected = selectedSet.has(opt.key);
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => toggleMonth(opt.key)}
              aria-pressed={selected}
              className={clsx(
                "rounded-lg border px-2 py-2 text-center transition",
                selected
                  ? "border-brand-orange/40 bg-brand-orange-soft/35 ring-1 ring-inset ring-brand-orange/25"
                  : "border-brand-line/55 bg-white hover:border-brand-line"
              )}
            >
              <span className="block text-[12px] font-semibold text-brand-ink">
                {opt.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
