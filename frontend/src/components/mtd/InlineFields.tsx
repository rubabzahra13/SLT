"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Calendar } from "lucide-react";
import { toIsoDateString, formatDisplayDate } from "@/lib/dates";
import clsx from "clsx";
import { HoverTip } from "@/components/ui/HoverTip";
import { DayCalendarPicker } from "@/components/ui/DayCalendarPicker";
import type { MTDRecord, Order } from "@/types";

const inlineControlClass =
  "h-8 w-full rounded-lg border border-brand-line/60 bg-white px-2.5 text-[12px] font-medium text-brand-ink shadow-[0_1px_1px_rgba(15,30,45,0.04)] outline-none transition-colors hover:border-brand-line-strong focus:border-brand-blue/50 focus:ring-2 focus:ring-brand-blue/15";

type InlineCellProps = {
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  centered?: boolean;
};

/** Keeps inline table controls aligned; optional footer below the control. */
export function InlineCell({
  children,
  footer,
  className,
  centered = false,
}: InlineCellProps) {
  const hasFooter = footer != null;

  return (
    <div
      className={clsx(
        "mx-auto flex w-full min-w-0 flex-col justify-center",
        centered ? "items-center" : "items-stretch",
        className
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
      {hasFooter ? (
        <div
          className={clsx(
            "mt-1 w-full truncate text-[9px] leading-none",
            centered && "text-center"
          )}
        >
          {footer}
        </div>
      ) : null}
    </div>
  );
}

type InlineSelectProps = {
  value: string;
  options: readonly string[] | string[];
  onChange: (value: string) => void;
  className?: string;
  centered?: boolean;
  readOnly?: boolean;
  /** Match inline pill toggles (rush fee row, etc.). */
  variant?: "default" | "pill";
  /** Pill variant: green active styling (e.g. when a rate is selected). */
  pillActive?: boolean;
};

type MenuPosition = {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};

export function InlineSelect({
  value,
  options,
  onChange,
  className,
  centered = false,
  readOnly = false,
  variant = "default",
  pillActive = false,
}: InlineSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Client-only portal: skip a useEffect tick so the first open is same-frame.
  const [mounted] = useState(() => typeof document !== "undefined");
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, options.indexOf(value))
  );

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const spaceBelow = window.innerHeight - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    setPosition({
      left: Math.round(rect.left),
      width: Math.round(rect.width),
      maxHeight: Math.min(288, Math.max(120, openUp ? spaceAbove : spaceBelow)),
      ...(openUp
        ? { bottom: Math.round(window.innerHeight - rect.top + gap) }
        : { top: Math.round(rect.bottom + gap) }),
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setActiveIndex(Math.max(0, options.indexOf(value)));
    const handle = () => updatePosition();
    window.addEventListener("scroll", handle, true);
    window.addEventListener("resize", handle);
    return () => {
      window.removeEventListener("scroll", handle, true);
      window.removeEventListener("resize", handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  const commit = (next: string) => {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => {
        const dir = e.key === "ArrowDown" ? 1 : -1;
        return (prev + dir + options.length) % options.length;
      });
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (!open) setOpen(true);
      else commit(options[activeIndex]);
      return;
    }
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={readOnly}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (readOnly) return;
          if (!open) updatePosition();
          setOpen((v) => !v);
        }}
        onKeyDown={handleKeyDown}
        className={clsx(
          variant === "pill"
            ? clsx(
                inlinePillBaseClass,
                pillActive ? inlinePillActiveClass : inlinePillInactiveClass,
                "inline-flex cursor-pointer items-center gap-0.5 px-2 py-1"
              )
            : clsx(
                inlineControlClass,
                centered
                  ? "relative flex cursor-pointer items-center justify-center px-6 text-center"
                  : "flex cursor-pointer items-center justify-between gap-1.5 pr-2 text-left"
              ),
          readOnly && "!cursor-default !bg-slate-50/50 opacity-80 pointer-events-none",
          className
        )}
      >
        <span className="min-w-0 truncate tabular-nums">{value}</span>
        <ChevronDown
          className={clsx(
            "h-3 w-3 shrink-0 transition-transform duration-150",
            variant === "pill" && pillActive
              ? "text-emerald-700"
              : "text-brand-ink-tertiary",
            open && "rotate-180"
          )}
          strokeWidth={2.25}
          aria-hidden
        />
      </button>

      {mounted && open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="fixed z-[60] overflow-y-auto rounded-xl border border-brand-line/60 bg-white p-1 shadow-[var(--shadow-premium)] ring-1 ring-inset ring-brand-line/10 scrollbar-hide"
              style={{
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                minWidth: position.width,
                maxHeight: position.maxHeight,
              }}
            >
              {options.map((opt, index) => {
                const selected = opt === value;
                const active = index === activeIndex;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={(e) => {
                      e.stopPropagation();
                      commit(opt);
                    }}
                    className={clsx(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors",
                      selected
                        ? "bg-brand-blue-soft text-brand-signature"
                        : active
                          ? "bg-brand-bg-subtle text-brand-ink"
                          : "text-brand-ink-secondary hover:bg-brand-bg-subtle"
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{opt}</span>
                    {selected ? (
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-brand-signature"
                        strokeWidth={2.5}
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

type InlineCheckOptionGroupProps = {
  value: string;
  options: readonly string[] | string[];
  onChange: (value: string) => void;
  getLabel?: (option: string) => string;
  className?: string;
  readOnly?: boolean;
};

/** Single-select options styled as compact checkbox rows. */
export function InlineCheckOptionGroup({
  value,
  options,
  onChange,
  getLabel = (option) => option,
  className,
  readOnly = false,
}: InlineCheckOptionGroupProps) {
  return (
    <div
      className={clsx("flex flex-col gap-0.5", className)}
      role="radiogroup"
      onClick={(e) => e.stopPropagation()}
    >
      {options.map((option) => {
        const selected = value === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            title={option}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              onChange(option);
            }}
            className={clsx(
              "inline-flex w-full items-start gap-1.5 rounded-md px-1 py-0.5 text-left transition",
              selected
                ? "bg-brand-signature-soft/70 ring-1 ring-inset ring-brand-signature/25"
                : "hover:bg-brand-bg/70",
              readOnly && "pointer-events-none opacity-80 cursor-default"
            )}
          >
            <span
              className={clsx(
                "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition",
                selected
                  ? "border-brand-signature bg-brand-signature text-white"
                  : "border-brand-line/80 bg-brand-surface"
              )}
            >
              {selected ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : null}
            </span>
            <span className="min-w-0 whitespace-normal text-[10px] font-medium leading-snug text-brand-ink">
              {getLabel(option)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type InlineMultiCheckItem = {
  id: string;
  label: string;
  checked: boolean;
};

type InlineTriState = "none" | "have" | "need";

type InlineTriStateItem = {
  id: string;
  label: string;
  state: InlineTriState;
};

type InlineMultiCheckGroupProps = {
  items: InlineMultiCheckItem[];
  onToggle: (id: string, checked: boolean) => void;
  className?: string;
  readOnly?: boolean;
};

type InlineTriStateCheckGroupProps = {
  items: InlineTriStateItem[];
  onCycle: (id: string) => void;
  className?: string;
  readOnly?: boolean;
};

export const inlinePillGroupClass =
  "inline-flex max-w-full items-center gap-1 rounded-xl bg-brand-bg-subtle/90 p-1 ring-1 ring-inset ring-brand-line/40";

export const inlinePillBaseClass =
  "relative whitespace-nowrap rounded-lg px-2 py-1 text-[12px] font-medium leading-none transition-all duration-150";

export const inlinePillInactiveClass =
  "bg-brand-elevated/90 text-brand-ink-tertiary ring-1 ring-inset ring-brand-line/45 hover:bg-brand-elevated hover:text-brand-ink hover:ring-brand-line-strong";

export const inlinePillActiveClass =
  "bg-brand-success/22 text-emerald-800 ring-1 ring-inset ring-brand-success/35";

const triStateClassName: Record<InlineTriState, string> = {
  none: inlinePillInactiveClass,
  have: inlinePillActiveClass,
  need: "bg-brand-danger/18 text-red-700 ring-1 ring-inset ring-brand-danger/32",
};

const triStateTitle: Record<InlineTriState, string> = {
  none: "Not used",
  have: "Have",
  need: "Need",
};

/** Horizontal tri-state toggles: none (white) → have (green) → need (red). */
export function InlineTriStateCheckGroup({
  items,
  onCycle,
  className,
  readOnly = false,
}: InlineTriStateCheckGroupProps) {
  return (
    <div
      data-stop-row-nav
      className={clsx(inlinePillGroupClass, className)}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((item) => (
        <HoverTip
          key={item.id}
          label={`${item.label} · ${triStateTitle[item.state]}`}
          placement="top"
        >
          <button
            type="button"
            aria-label={`${item.label}: ${triStateTitle[item.state]}`}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              onCycle(item.id);
            }}
            className={clsx(
              inlinePillBaseClass,
              triStateClassName[item.state],
              readOnly && "pointer-events-none opacity-80 cursor-default"
            )}
          >
            {item.label}
          </button>
        </HoverTip>
      ))}
    </div>
  );
}

type InlineTwoStateToggleProps = {
  value: boolean;
  onToggle: () => void;
  className?: string;
  readOnly?: boolean;
};

/** 2-state toggle chip: No (red) <-> Yes (green). No 3rd state. */
export function InlineTwoStateToggle({
  value,
  onToggle,
  className,
  readOnly = false,
}: InlineTwoStateToggleProps) {
  return (
    <button
      type="button"
      data-stop-row-nav
      aria-label={`Toggle: ${value ? "Yes" : "No"}`}
      onClick={(e) => {
        e.stopPropagation();
        if (readOnly) return;
        onToggle();
      }}
      className={clsx(
        "inline-flex items-center justify-center rounded-lg px-2.5 py-1 text-[11px] font-semibold leading-none shadow-xs transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/30",
        value
          ? "bg-brand-success/22 text-emerald-800 ring-1 ring-inset ring-brand-success/35 hover:bg-brand-success/30"
          : "bg-brand-danger/18 text-red-700 ring-1 ring-inset ring-brand-danger/32 hover:bg-brand-danger/25",
        readOnly && "pointer-events-none opacity-80 cursor-default",
        className
      )}
    >
      {value ? "Yes" : "No"}
    </button>
  );
}

/** Horizontal segmented toggles for compact table cells. */

export function InlineMultiCheckGroup({
  items,
  onToggle,
  className,
  readOnly = false,
}: InlineMultiCheckGroupProps) {
  const selectedCount = items.filter((item) => item.checked).length;

  return (
    <div
      className={clsx(
        "inline-flex max-w-full items-center gap-1 rounded-xl bg-brand-bg-subtle/90 p-1 ring-1 ring-inset ring-brand-line/40",
        className
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="checkbox"
          aria-checked={item.checked}
          title={item.label}
          onClick={(e) => {
            e.stopPropagation();
            if (readOnly) return;
            onToggle(item.id, !item.checked);
          }}
          className={clsx(
            "relative whitespace-nowrap rounded-lg px-2 py-1 text-[10px] font-semibold leading-none transition-all duration-150",
            item.checked
              ? "bg-brand-blue-deep text-white shadow-[0_1px_3px_rgba(42,143,176,0.35)] ring-1 ring-inset ring-brand-blue-deep/40"
              : clsx(
                  "bg-brand-elevated/90 text-brand-ink-tertiary ring-1 ring-inset ring-brand-line/45",
                  selectedCount > 0
                    ? "hover:bg-brand-elevated hover:text-brand-ink-secondary hover:ring-brand-blue-deep/30"
                    : "hover:bg-brand-elevated hover:text-brand-ink hover:ring-brand-line-strong"
                ),
            readOnly && "pointer-events-none opacity-80 cursor-default"
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

type InlineInputProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  type?: string;
  inputMode?:
    | "none"
    | "text"
    | "tel"
    | "url"
    | "email"
    | "numeric"
    | "decimal"
    | "search";
  min?: number | string;
  max?: number | string;
  step?: number | string;
  className?: string;
  readOnly?: boolean;
};

export function InlineInput({
  value,
  onChange,
  onBlur,
  placeholder,
  type = "text",
  inputMode,
  min,
  max,
  step,
  className,
  readOnly = false,
}: InlineInputProps) {
  return (
    <input
      type={type}
      inputMode={inputMode}
      value={value}
      min={min}
      max={max}
      step={step}
      readOnly={readOnly}
      disabled={readOnly}
      placeholder={placeholder}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        if (readOnly) return;
        onChange(e.target.value);
      }}
      onBlur={() => {
        if (readOnly) return;
        onBlur?.();
      }}
      className={clsx(
        inlineControlClass,
        "tabular-nums",
        readOnly && "!cursor-default !bg-slate-50/50 font-semibold text-brand-ink",
        className
      )}
    />
  );
}

type InlineTextareaProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  readOnly?: boolean;
};

export function InlineTextarea({
  value,
  onChange,
  placeholder,
  rows = 3,
  className,
  readOnly = false,
}: InlineTextareaProps) {
  return (
    <textarea
      value={value}
      rows={rows}
      readOnly={readOnly}
      disabled={readOnly}
      placeholder={placeholder}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        if (readOnly) return;
        onChange(e.target.value);
      }}
      className={clsx(
        "w-full resize-y rounded-lg border border-brand-line/60 bg-white px-3 py-2 text-[13px] font-semibold text-brand-ink shadow-[0_1px_1px_rgba(15,30,45,0.04)] outline-none transition-colors placeholder:font-medium placeholder:text-brand-ink-tertiary hover:border-brand-line-strong focus:border-brand-blue/50 focus:ring-2 focus:ring-brand-blue/15",
        readOnly && "!cursor-default !bg-slate-50/50 text-brand-ink",
        className
      )}
    />
  );
}

const detailInputClass =
  "h-auto min-h-[36px] rounded-lg bg-white px-3 py-2 text-[13px] font-semibold text-brand-ink placeholder:font-medium placeholder:text-brand-ink-tertiary";

export function DetailInput({
  className,
  ...props
}: Omit<InlineInputProps, "className"> & { className?: string }) {
  return <InlineInput {...props} className={clsx(detailInputClass, className)} />;
}

export function DetailTextarea({
  className,
  ...props
}: Omit<InlineTextareaProps, "className"> & { className?: string }) {
  return (
    <InlineTextarea {...props} className={clsx(detailInputClass, className)} />
  );
}

type InlineDateInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** Pre-filled date shown when empty (YYYY-MM-DD). */
  template?: string;
  /** Custom text to display when value is empty. */
  placeholder?: string;
  /** Earliest selectable date (YYYY-MM-DD). */
  min?: string;
  /** Latest selectable date (YYYY-MM-DD). */
  max?: string;
  className?: string;
  readOnly?: boolean;
  disabled?: boolean;
  /** Portaled calendar stacking (use above modals, e.g. 110 when modal is z-[100]). */
  menuZIndex?: number;
  /** Extra label after the date (e.g. ordinal day "9TH"). */
  suffix?: string;
  /** Replace the default short date label when set. */
  displayValue?: string;
  /** Block extra days beyond min/max (e.g. a producer's days off). */
  isDateDisabled?: (iso: string) => boolean;
  /** Hover text for a day cell. */
  dayTitle?: (iso: string) => string | undefined;
  /** Colors leave / holiday / mix / Extra days, or flags a pickable day that is not recommended. */
  dayTone?: (
    iso: string
  ) => "holiday" | "leave" | "limit" | "mix" | "extra" | undefined;
  /** Bust open-calendar day cells when producer schedule / mixes change. */
  calendarRevision?: string;
};

export function InlineDateInput({
  value,
  onChange,
  template,
  placeholder,
  min,
  max,
  className,
  readOnly = false,
  disabled = false,
  menuZIndex = 60,
  suffix,
  displayValue,
  isDateDisabled: isDateBlocked,
  dayTitle,
  dayTone,
  calendarRevision,
}: InlineDateInputProps) {
  const isEffectiveReadOnly = readOnly || disabled;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const normalized = toIsoDateString(value);
  const minIso = toIsoDateString(min) || undefined;
  const maxIso = toIsoDateString(max) || undefined;
  const templateIso = toIsoDateString(template) || undefined;
  const isUnset = !normalized;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const isDayBlocked = (iso: string) => Boolean(isDateBlocked?.(iso));

  function selectDate(iso: string) {
    if (isDayBlocked(iso)) return;
    onChange(iso);
    setOpen(false);
    triggerRef.current?.focus();
  }

  const displayLabel = isUnset
    ? placeholder
      ? placeholder
      : templateIso
      ? formatDisplayDate(templateIso)
      : "Select date"
    : displayValue?.trim() || formatDisplayDate(normalized);

  const isOutOfBounds = (iso: string) =>
    Boolean((minIso && iso < minIso) || (maxIso && iso > maxIso));

  const todayDisabled = isOutOfBounds(todayIso) || isDayBlocked(todayIso);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={isEffectiveReadOnly}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          isUnset && templateIso
            ? `Suggested mix date: ${templateIso}`
            : undefined
        }
        onClick={(e) => {
          e.stopPropagation();
          if (isEffectiveReadOnly) return;
          setOpen((v) => !v);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className={clsx(
          inlineControlClass,
          "flex min-w-[108px] cursor-pointer items-center justify-between gap-1.5 pr-2 text-left tabular-nums",
          isUnset && "text-brand-ink-tertiary",
          isEffectiveReadOnly && "!cursor-default !bg-slate-50/50 opacity-80 pointer-events-none",
          className
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <Calendar
            className="h-3.5 w-3.5 shrink-0 text-brand-ink-tertiary"
            strokeWidth={2}
          />
          <span className={clsx("truncate", !isUnset && "text-brand-ink")}>
            {displayLabel}
            {suffix && !isUnset ? (
              <span className="text-brand-ink-tertiary"> · {suffix}</span>
            ) : null}
          </span>
        </span>
        <ChevronDown
          className={clsx(
            "h-3.5 w-3.5 shrink-0 text-brand-ink-tertiary transition-transform duration-150",
            open && "rotate-180"
          )}
          strokeWidth={2.25}
        />
      </button>

      <DayCalendarPicker
        open={open && !isEffectiveReadOnly}
        onClose={() => setOpen(false)}
        onSelect={selectDate}
        excludeRef={triggerRef}
        value={normalized || null}
        minIso={minIso}
        maxIso={maxIso}
        zIndex={menuZIndex}
        dataRevision={calendarRevision}
        isDateDisabled={isDateBlocked}
        dayTitle={(iso, disabled) => {
          const custom = dayTitle?.(iso);
          if (custom) return custom;
          if (!disabled && iso === todayIso) return "Today";
          if (!disabled) return undefined;
          if (isDayBlocked(iso)) return "Unavailable on this day";
          if (iso > todayIso) return "Date is in the future";
          if (minIso && iso < minIso) {
            return `Must be on or after ${formatDisplayDate(minIso)}`;
          }
          if (maxIso && iso > maxIso) {
            return `Must be on or before ${formatDisplayDate(maxIso)}`;
          }
          return "Unavailable on this day";
        }}
        dayTone={(iso) => dayTone?.(iso)}
        footer={
          <>
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => selectDate(todayIso)}
                disabled={todayDisabled}
                className="rounded-lg px-2 py-1 text-[11px] font-semibold text-brand-signature transition hover:bg-white disabled:opacity-40"
              >
                Today
              </button>
            </div>
            {normalized ? (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="rounded-lg px-2 py-1 text-[11px] font-semibold text-brand-ink-secondary transition hover:bg-white hover:text-brand-ink"
              >
                Clear
              </button>
            ) : (
              <span />
            )}
          </>
        }
      />
    </>
  );
}

type InlineDanceVoiceoverPillsProps = {
  record?: MTDRecord;
  onUpdate?: (id: string, patch: Partial<MTDRecord>) => void;
  value?: "25" | "75" | "100" | null;
  hasTraditionalVoiceover?: boolean;
  hasThemedVoiceover?: boolean;
  onChange?: (val: "25" | "75" | "100" | null) => void;
  className?: string;
  readOnly?: boolean;
};

export function InlineDanceVoiceoverPills({
  record,
  onUpdate,
  value,
  hasTraditionalVoiceover,
  hasThemedVoiceover,
  onChange,
  className,
  readOnly = false,
}: InlineDanceVoiceoverPillsProps) {
  const currentVal = value ?? record?.danceVoiceover ?? null;
  const currentTrad =
    hasTraditionalVoiceover ??
    record?.hasTraditionalVoiceover ??
    (currentVal === "25" || currentVal === "100");
  const currentThemed =
    hasThemedVoiceover ??
    record?.hasThemedVoiceover ??
    (currentVal === "75" || currentVal === "100");

  const syncDanceVoiceover = (
    trad: boolean,
    themed: boolean
  ): "25" | "75" | "100" | null => {
    if (trad && themed) return "100";
    if (themed) return "75";
    if (trad) return "25";
    return null;
  };

  const handleToggle = (patch: {
    hasTraditionalVoiceover?: boolean;
    hasThemedVoiceover?: boolean;
  }) => {
    if (readOnly) return;
    const nextTrad = patch.hasTraditionalVoiceover ?? currentTrad;
    const nextThemed = patch.hasThemedVoiceover ?? currentThemed;
    const nextVal = syncDanceVoiceover(nextTrad, nextThemed);

    if (onChange) onChange(nextVal);
    if (record && onUpdate) {
      onUpdate(record.id, {
        danceVoiceover: nextVal,
        hasTraditionalVoiceover: nextTrad,
        hasThemedVoiceover: nextThemed,
      });
    }
  };

  return (
    <div
      data-stop-row-nav
      className={clsx(inlinePillGroupClass, className)}
      onClick={(e) => e.stopPropagation()}
    >
      <HoverTip label="Traditional Voiceover (+$25)" placement="top">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggle({ hasTraditionalVoiceover: !currentTrad });
          }}
          className={clsx(
            inlinePillBaseClass,
            currentTrad ? inlinePillActiveClass : inlinePillInactiveClass
          )}
        >
          +$25
        </button>
      </HoverTip>
      <HoverTip label="Themed Voiceover (+$75)" placement="top">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggle({ hasThemedVoiceover: !currentThemed });
          }}
          className={clsx(
            inlinePillBaseClass,
            currentThemed ? inlinePillActiveClass : inlinePillInactiveClass
          )}
        >
          +$75
        </button>
      </HoverTip>
    </div>
  );
}

type InlineCheerVoiceoverPillsProps = {
  record?: MTDRecord;
  onUpdate?: (id: string, patch: Partial<MTDRecord>) => void;
  has20?: boolean;
  has40?: boolean;
  onChange?: (patch: { cheerVoiceover20?: boolean; cheerVoiceover40?: boolean }) => void;
  className?: string;
  readOnly?: boolean;
};

export function InlineCheerVoiceoverPills({
  record,
  onUpdate,
  has20,
  has40,
  onChange,
  className,
  readOnly = false,
}: InlineCheerVoiceoverPillsProps) {
  const current20 = has20 ?? record?.cheerVoiceover20 ?? false;
  const current40 = has40 ?? record?.cheerVoiceover40 ?? false;

  const handleToggle = (patch: { cheerVoiceover20?: boolean; cheerVoiceover40?: boolean }) => {
    if (readOnly) return;
    if (onChange) onChange(patch);
    if (record && onUpdate) {
      onUpdate(record.id, patch);
    }
  };

  return (
    <div
      data-stop-row-nav
      className={clsx(inlinePillGroupClass, readOnly && "pointer-events-none opacity-80 cursor-default", className)}
      onClick={(e) => e.stopPropagation()}
    >
      <HoverTip label="Cheer Voiceover Option 1 (+$20)" placement="top">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggle({ cheerVoiceover20: !current20 });
          }}
          className={clsx(
            inlinePillBaseClass,
            current20 ? inlinePillActiveClass : inlinePillInactiveClass
          )}
        >
          +$20
        </button>
      </HoverTip>
      <HoverTip label="Cheer Voiceover Option 2 (+$40)" placement="top">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggle({ cheerVoiceover40: !current40 });
          }}
          className={clsx(
            inlinePillBaseClass,
            current40 ? inlinePillActiveClass : inlinePillInactiveClass
          )}
        >
          +$40
        </button>
      </HoverTip>
    </div>
  );
}

type InlineRushFeePillsProps = {
  record?: MTDRecord;
  onUpdate?: (id: string, patch: Partial<MTDRecord>) => void;
  onUpdateOrder?: (orderId: string, patch: Partial<Order>) => void;
  value?: "none" | "single" | "double" | string | null;
  onChange?: (val: "none" | "single" | "double") => void;
  className?: string;
  readOnly?: boolean;
};

export function InlineRushFeePills({
  record,
  onUpdate,
  onUpdateOrder,
  value,
  onChange,
  className,
  readOnly = false,
}: InlineRushFeePillsProps) {
  const rushQty =
    typeof record?.rushFeeQuantity === "number"
      ? record.rushFeeQuantity
      : record?.rushFeeOption === "double"
      ? 2
      : record?.rushFeeOption === "single" || record?.isRushOrder === "yes" || record?.isRushOrder === true
      ? 1
      : 0;

  const currentRate = record?.rushFeeCompensationRate ?? 1.0;
  const currentRatePct = currentRate <= 1 ? Math.round(currentRate * 100) : Math.round(currentRate);

  const handleQtyChange = (qty: number) => {
    if (readOnly) return;
    const nextOption = qty === 2 ? "double" : qty === 1 ? "single" : "none";
    const isRush = qty > 0;
    if (onChange) onChange(nextOption);
    if (record && onUpdate) {
      onUpdate(record.id, {
        rushFeeQuantity: qty,
        rushFeeOption: nextOption,
        isRushOrder: isRush ? "yes" : "no",
      });
      if (record.orderId && onUpdateOrder) {
        onUpdateOrder(record.orderId, {
          rushFeeQuantity: qty,
          rushFeeOption: nextOption,
          isRushOrder: isRush ? "yes" : "no",
        });
      }
    }
  };

  const handleRateChange = (rateVal: number) => {
    if (readOnly) return;
    const decRate = rateVal > 1 ? rateVal / 100 : rateVal;
    if (record && onUpdate) {
      onUpdate(record.id, { rushFeeCompensationRate: decRate });
      if (record.orderId && onUpdateOrder) {
        onUpdateOrder(record.orderId, { rushFeeCompensationRate: decRate });
      }
    }
  };

  const rateChoices = [100, 72, 60, 50];
  if (!rateChoices.includes(currentRatePct)) {
    rateChoices.push(currentRatePct);
    rateChoices.sort((a, b) => b - a);
  }

  return (
    <div
      data-stop-row-nav
      className={clsx("inline-flex items-center gap-1.5", readOnly && "pointer-events-none opacity-80 cursor-default", className)}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={clsx(inlinePillGroupClass)}>
        <HoverTip label="Single Rush (+$150)" placement="top">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleQtyChange(rushQty === 1 ? 0 : 1);
            }}
            className={clsx(
              inlinePillBaseClass,
              rushQty === 1 ? inlinePillActiveClass : inlinePillInactiveClass
            )}
          >
            1x ($150)
          </button>
        </HoverTip>
        <HoverTip label="Double Rush (+$300)" placement="top">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleQtyChange(rushQty === 2 ? 0 : 2);
            }}
            className={clsx(
              inlinePillBaseClass,
              rushQty === 2 ? inlinePillActiveClass : inlinePillInactiveClass
            )}
          >
            2x ($300)
          </button>
        </HoverTip>
        {rushQty > 0 ? (
          <HoverTip label="Override Rush Fee Producer Compensation %" placement="top">
            <InlineSelect
              variant="pill"
              pillActive
              value={`${currentRatePct}%`}
              options={rateChoices.map((r) => `${r}%`)}
              readOnly={readOnly}
              onChange={(next) => {
                if (readOnly) return;
                handleRateChange(parseInt(next.replace("%", ""), 10));
              }}
            />
          </HoverTip>
        ) : null}
      </div>
    </div>
  );
}

type InlineQuantityStepperProps = {
  quantity?: number;
  value?: number;
  unitCost: number;
  label: string;
  onChange: (val: number) => void;
  className?: string;
  readOnly?: boolean;
};

export function InlineQuantityStepper({
  quantity,
  value,
  unitCost,
  label,
  onChange,
  className,
  readOnly = false,
}: InlineQuantityStepperProps) {
  const qty = Math.max(0, quantity ?? value ?? 0);
  const cost = qty * unitCost;
  const stepperButtonClass =
    "flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[12px] font-bold text-brand-ink-secondary transition hover:bg-white/90 hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-35";
  const chipShellClass = clsx(
    "inline-flex h-6 min-w-[4.25rem] items-center justify-center rounded-lg ring-1 ring-inset",
    qty > 0
      ? "bg-brand-success/12 ring-brand-success/30"
      : "bg-brand-elevated/90 ring-brand-line/45"
  );

  return (
    <div
      data-stop-row-nav
      className={clsx(inlinePillGroupClass, className)}
      onClick={(e) => e.stopPropagation()}
    >
      <HoverTip
        label={
          qty > 0
            ? `${qty} ${label} · $${unitCost} each`
            : `${label} · $${unitCost} each`
        }
        placement="top"
      >
        <div className={clsx(chipShellClass, "gap-0.5 px-0.5")}>
          <button
            type="button"
            disabled={qty <= 0 || readOnly}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              onChange(Math.max(0, qty - 1));
            }}
            className={stepperButtonClass}
            aria-label={`Decrease ${label}`}
          >
            −
          </button>
          <span
            className={clsx(
              "min-w-[1.25rem] px-1 text-center text-[12px] font-medium tabular-nums leading-none",
              qty > 0 ? "font-semibold text-emerald-900" : "text-brand-ink-tertiary"
            )}
          >
            {qty}
          </span>
          <button
            type="button"
            disabled={readOnly}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              onChange(qty + 1);
            }}
            className={stepperButtonClass}
            aria-label={`Increase ${label}`}
          >
            +
          </button>
        </div>
      </HoverTip>

      <HoverTip
        label={
          qty > 0
            ? `${qty} × $${unitCost} = $${cost}`
            : `${label} · $${unitCost} each`
        }
        placement="top"
      >
        <span
          className={clsx(
            chipShellClass,
            "px-1 text-[12px] font-medium tabular-nums leading-none",
            qty > 0 ? "font-semibold text-emerald-900" : "text-brand-ink-tertiary"
          )}
        >
          {qty > 0 ? `$${cost}` : "$0"}
        </span>
      </HoverTip>
    </div>
  );
}
