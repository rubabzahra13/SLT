"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download } from "lucide-react";

export type SendDownloadFilterLine = {
  label: string;
  value: string;
};

type SendDownloadConfirmModalProps = {
  open: boolean;
  title?: string;
  fileCount: number;
  /** Overrides the default "N Excel files" wording (e.g. one zip). */
  fileLabel?: string;
  filters: SendDownloadFilterLine[];
  confirming?: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

export function SendDownloadConfirmModal({
  open,
  title = "Download statements?",
  fileCount,
  fileLabel: fileLabelOverride,
  filters,
  confirming = false,
  onClose,
  onConfirm,
}: SendDownloadConfirmModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!mounted || !open || fileCount <= 0) return null;

  const fileLabel =
    fileLabelOverride ?? `${fileCount} Excel file${fileCount === 1 ? "" : "s"}`;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        aria-hidden="true"
        onClick={confirming ? undefined : onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-download-title"
        className="relative w-full max-w-[420px] overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
      >
        <div className="px-6 pb-5 pt-7 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-orange/12 text-brand-orange ring-1 ring-inset ring-brand-orange/25">
            <Download className="h-7 w-7" strokeWidth={2.25} />
          </div>
          <h2
            id="send-download-title"
            className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-brand-ink"
          >
            {title}
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-brand-ink-secondary">
            Downloads{" "}
            <span className="font-semibold tabular-nums text-brand-ink">
              {fileLabel}
            </span>{" "}
            with the filters below.
          </p>

          <dl className="mt-4 space-y-2 rounded-xl border border-brand-line/55 bg-brand-bg/60 px-3.5 py-3 text-left">
            {filters.map((line) => (
              <div
                key={line.label}
                className="flex items-start justify-between gap-3"
              >
                <dt className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.06em] text-brand-ink-tertiary">
                  {line.label}
                </dt>
                <dd className="min-w-0 text-right text-[12px] font-medium text-brand-ink">
                  {line.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="grid grid-cols-2 border-t border-black/[0.08]">
          <button
            type="button"
            onClick={onClose}
            disabled={confirming}
            className="border-r border-black/[0.08] py-3.5 text-[15px] font-medium text-brand-ink transition hover:bg-brand-bg disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirming}
            className="inline-flex items-center justify-center gap-1.5 py-3.5 text-[15px] font-semibold text-brand-orange transition hover:bg-brand-orange/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" strokeWidth={2.25} />
            {confirming ? "Downloading…" : "Download"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
