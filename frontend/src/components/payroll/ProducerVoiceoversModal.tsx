"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import type { ProducerFacingPayrollRow } from "@/lib/export-csv";

const PAGE_SIZE = 10;

type ProducerVoiceoversModalProps = {
  open: boolean;
  producerName: string;
  rows: ProducerFacingPayrollRow[];
  onClose: () => void;
  /** Archive only: offers "Delete forever" on each line. */
  onDelete?: (row: ProducerFacingPayrollRow) => void;
};

export function ProducerVoiceoversModal({
  open,
  producerName,
  rows,
  onClose,
  onDelete,
}: ProducerVoiceoversModalProps) {
  const [mounted, setMounted] = useState(false);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset per producer, not per row change, so deleting keeps the page.
  useEffect(() => {
    if (!open) return;
    setPage(0);
  }, [open, producerName]);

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

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = useMemo(() => {
    const start = safePage * PAGE_SIZE;
    return rows.slice(start, start + PAGE_SIZE);
  }, [rows, safePage]);

  const rangeStart = rows.length === 0 ? 0 : safePage * PAGE_SIZE + 1;
  const rangeEnd = Math.min(rows.length, (safePage + 1) * PAGE_SIZE);
  const showPager = rows.length > PAGE_SIZE;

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
        aria-labelledby="producer-vos-title"
        className="relative flex max-h-[min(80vh,640px)] w-full max-w-[520px] flex-col overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-brand-line/55 bg-[color-mix(in_srgb,var(--color-brand-blue)_7%,white)] px-5 pb-4 pt-5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
              Voiceovers
            </p>
            <h2
              id="producer-vos-title"
              className="mt-0.5 truncate text-[17px] font-semibold tracking-[-0.02em] text-brand-ink"
            >
              {producerName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close voiceovers"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-line/55 bg-white/80 text-brand-ink-secondary transition hover:border-brand-line hover:bg-white hover:text-brand-ink"
          >
            <X className="h-4 w-4" strokeWidth={2.25} />
          </button>
        </div>

        <ul className="min-h-0 flex-1 overflow-auto px-2 py-2">
          {pageRows.map((row) => (
            <li
              key={row.recId}
              className="flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] leading-5"
            >
              <span className="min-w-0 flex-1 truncate font-medium tracking-[-0.01em] text-brand-ink">
                {row.programName || "Voiceover"}
                <span className="font-normal text-brand-ink-tertiary">
                  {" "}
                  · {row.voiceover?.category ?? row.category}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums tracking-tight text-brand-ink">
                {row.totalPayout}
              </span>
              {onDelete ? (
                <button
                  type="button"
                  onClick={() => onDelete(row)}
                  title="Delete forever"
                  aria-label={`Delete ${row.programName || "voiceover"} forever`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-brand-ink-tertiary transition hover:bg-brand-danger/10 hover:text-brand-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>

        {showPager ? (
          <div className="flex items-center justify-between gap-3 border-t border-brand-line/55 px-4 py-3">
            <p className="text-[12px] font-medium text-brand-ink-tertiary">
              {rangeStart}–{rangeEnd} of {rows.length}
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              </button>
              <span className="min-w-[4.5rem] text-center text-[12px] font-semibold tabular-nums text-brand-ink-secondary">
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() =>
                  setPage((p) => Math.min(totalPages - 1, p + 1))
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
