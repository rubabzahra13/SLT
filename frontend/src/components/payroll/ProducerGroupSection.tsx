"use client";

import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import clsx from "clsx";
import { Avatar } from "@/components/ui/Avatar";
import type { Producer } from "@/types";

type ProducerGroupSectionProps = {
  index: number;
  name: string;
  producer?: Producer;
  initials: string;
  /** Optional subtitle under the name (MTD / Voiceovers). */
  summary?: string;
  collapsed: boolean;
  onToggle: () => void;
  /** Open producer voiceovers detail modal. */
  onViewVoiceovers?: () => void;
  voiceoverCount?: number;
  /** Mark every mix in this producer group paid → archive. */
  onMoveAllToArchive?: () => void;
  moveAllDisabled?: boolean;
  children: ReactNode;
};

/** Payroll producer card: compact header, avatar, and collapsible rows. */
export function ProducerGroupSection({
  index,
  name,
  producer,
  initials,
  summary,
  collapsed,
  onToggle,
  onViewVoiceovers,
  voiceoverCount = 0,
  onMoveAllToArchive,
  moveAllDisabled = false,
  children,
}: ProducerGroupSectionProps) {
  return (
    <section className="overflow-hidden rounded-xl border border-brand-line/70 bg-brand-surface/90 shadow-sm">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition hover:opacity-90"
        >
          <span
            className={clsx(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold tabular-nums tracking-tight ring-1 ring-inset transition",
              !collapsed
                ? "bg-brand-orange-soft/55 text-brand-orange ring-brand-orange/30"
                : "bg-brand-bg/90 text-brand-ink-tertiary ring-brand-line/55"
            )}
            aria-hidden
          >
            {String(index + 1).padStart(2, "0")}
          </span>
          <Avatar
            producer={producer}
            name={name}
            initials={initials}
            size="sm"
          />
          <div className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-brand-ink">
              {name}
            </h3>
            {summary ? (
              <p className="truncate text-[11px] leading-tight text-brand-ink-secondary">
                {summary}
              </p>
            ) : null}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {onViewVoiceovers && voiceoverCount > 0 ? (
            <button
              type="button"
              onClick={onViewVoiceovers}
              title={`View ${voiceoverCount} voiceover${
                voiceoverCount === 1 ? "" : "s"
              } for ${name}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand-line/55 bg-[color-mix(in_srgb,var(--color-brand-blue)_7%,white)] px-3 text-[11px] font-semibold text-brand-ink-secondary transition hover:border-brand-line hover:bg-[color-mix(in_srgb,var(--color-brand-blue)_12%,white)] hover:text-brand-ink"
            >
              <span>Voiceovers</span>
              <span className="tabular-nums text-brand-ink-tertiary">
                {voiceoverCount}
              </span>
            </button>
          ) : null}
          {onMoveAllToArchive ? (
            <button
              type="button"
              onClick={onMoveAllToArchive}
              disabled={moveAllDisabled}
              title={`Mark all ${name} mixes as paid and move them to archive`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand-line/55 bg-brand-bg/70 px-3 text-[11px] font-semibold text-brand-ink-secondary transition hover:border-brand-line hover:bg-white hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
              <span>Mark all as paid</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-brand-ink-tertiary transition hover:bg-brand-bg hover:text-brand-ink"
          >
            <ChevronDown
              className={clsx(
                "h-4 w-4 transition-transform duration-200",
                !collapsed && "rotate-180"
              )}
              strokeWidth={2}
              aria-hidden
            />
          </button>
        </div>
      </div>
      {!collapsed ? (
        <div className="border-t border-brand-line/60 px-2.5 pb-2.5 pt-2">
          {children}
        </div>
      ) : null}
    </section>
  );
}
