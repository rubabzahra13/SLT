"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import {
  AlertCircle,
  Check,
  Download,
  FileSpreadsheet,
  Loader2,
  Mail,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { LoadError, LoadingState } from "@/components/ui/LoadingState";
import { triggerExcelDownload } from "@/lib/csv-download";
import {
  PRODUCER_SCHEDULE_COLUMNS,
  scheduleCellText,
  type ProducerFacingScheduleRow,
} from "@/lib/export-csv";
import {
  buildScheduleAttachmentPresentation,
  generateScheduleExcelAttachment,
  type ScheduleMailDraft,
} from "@/lib/producer-schedule-mail";

/** Preview teasers stay tiny; Download still builds the full workbook. */
const MAIL_PREVIEW_TEASER_ROWS = 5;

function IncompletePreviewNotice({
  shown,
  total,
  noun,
}: {
  shown: number;
  total: number;
  noun: string;
}) {
  if (total <= shown) return null;
  return (
    <p className="border-t border-brand-line/50 bg-brand-orange-soft/20 px-3 py-2.5 text-[12px] leading-relaxed text-brand-ink-secondary">
      Showing {shown} of {total} {noun}. This preview is not complete. Use{" "}
      <span className="font-semibold text-brand-ink">Download</span> for the
      full file.
    </p>
  );
}

export type ScheduleSendPreviewItem = {
  producerName: string;
  email: string;
  draft: ScheduleMailDraft;
  mixCount: number;
  rows: ProducerFacingScheduleRow[];
};

type ScheduleSendMailModalProps = {
  open: boolean;
  onClose: () => void;
  items: ScheduleSendPreviewItem[];
  gmailFrom?: string | null;
  canSend: boolean;
  isSending: boolean;
  /** e.g. "Sending emails… 3 of 12" during a bulk send. */
  sendProgressLabel?: string | null;
  onSend: () => void;
  /**
   * Resolve schedule rows for the Excel attachment preview when the mail
   * preview kept rows empty (large Send scopes).
   */
  resolveAttachmentRows?: (
    item: ScheduleSendPreviewItem
  ) => ProducerFacingScheduleRow[];
  /**
   * Fill real rows + mix-count email copy for the active editor (bulk lean
   * stubs otherwise say “0 ongoing mixes”). May await a producer load.
   */
  hydratePreviewItem?: (
    item: ScheduleSendPreviewItem
  ) => ScheduleSendPreviewItem | Promise<ScheduleSendPreviewItem>;
  /** Prefer this for VIEW attachment so late loads still fill the sheet. */
  fetchAttachmentRows?: (
    producerName: string
  ) => Promise<ProducerFacingScheduleRow[]>;
  sendError?: string | null;
  sent?: boolean;
  sentSummary?: string | null;
};

/** In-app view of the Excel attachment — same presentation model as the .xlsx. */
function ScheduleAttachmentViewer({
  filename,
  producerName,
  rows,
  onClose,
}: {
  filename: string;
  producerName: string;
  rows: ProducerFacingScheduleRow[];
  onClose: () => void;
}) {
  const presentation = buildScheduleAttachmentPresentation(rows, {
    producerName,
  });
  const teaserRows = presentation.rows.slice(0, MAIL_PREVIEW_TEASER_ROWS);

  const handleDownload = () => {
    triggerExcelDownload(
      filename,
      generateScheduleExcelAttachment(rows, { producerName })
    );
  };

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-brand-elevated">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-brand-line/60 px-5 py-3.5">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
            Email attachment
          </p>
          <p className="mt-0.5 truncate text-[13px] font-semibold text-brand-ink">
            {filename}
          </p>
          <p className="mt-0.5 text-[11px] text-brand-ink-tertiary">
            Preview only. Download for the full file producers get.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-line/70 bg-white px-3 py-1.5 text-[12px] font-semibold text-brand-ink transition hover:border-brand-orange/40 hover:bg-brand-orange-soft/35 hover:text-brand-orange"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={2} />
            Download
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-[12px] font-semibold text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink"
          >
            Back to email
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-brand-bg/50 p-4">
        <div className="overflow-hidden rounded-xl border border-brand-line/70 bg-white shadow-[var(--shadow-premium-sm)]">
          <div className="bg-brand-signature px-4 py-3.5">
            <p className="text-[15px] font-bold tracking-[-0.02em] text-white">
              {presentation.title}
            </p>
          </div>
          <div className="bg-brand-blue px-4 py-2.5">
            <p className="text-[12px] font-semibold text-brand-ink">
              {presentation.subtitle}
            </p>
          </div>
          <p className="border-b border-brand-line/50 px-4 py-2 text-[11px] text-brand-ink-secondary">
            {presentation.metaLine}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max border-collapse text-left">
              <thead>
                <tr className="bg-brand-blue-soft">
                  {presentation.columns.map((column) => (
                    <th
                      key={column.key}
                      className="whitespace-nowrap border-b border-brand-blue/40 px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-brand-ink"
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {presentation.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(presentation.columns.length, 1)}
                      className="px-3 py-8 text-center text-[12px] text-brand-ink-tertiary"
                    >
                      No line items in this attachment.
                    </td>
                  </tr>
                ) : (
                  teaserRows.map((row, index) => (
                    <tr
                      key={presentation.sourceRows[index]?.recId || index}
                      className={clsx(
                        "border-b border-brand-line/40",
                        index % 2 === 1 ? "bg-brand-surface" : "bg-white"
                      )}
                    >
                      {presentation.columns.map((column) => {
                        const value = row[column.key] || "";
                        const isProgram = column.key === "programName";
                        return (
                          <td
                            key={column.key}
                            className={clsx(
                              "whitespace-nowrap px-3 py-2 text-[12px]",
                              isProgram
                                ? "font-semibold text-brand-ink"
                                : "text-brand-ink-secondary"
                            )}
                          >
                            {value || "-"}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <IncompletePreviewNotice
            shown={teaserRows.length}
            total={presentation.rows.length}
            noun="scheduled mixes"
          />
        </div>
      </div>
    </div>
  );
}

function ScheduleMailTablePreview({
  rows,
}: {
  rows: ProducerFacingScheduleRow[];
}) {
  const teaserRows = rows.slice(0, MAIL_PREVIEW_TEASER_ROWS);

  return (
    <div className="overflow-hidden rounded-xl border border-brand-line/60 bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-b border-brand-line/60 bg-brand-signature/8">
              {PRODUCER_SCHEDULE_COLUMNS.map((column) => (
                <th
                  key={column.key}
                  className="whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-brand-ink-secondary"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-line/40">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={PRODUCER_SCHEDULE_COLUMNS.length}
                  className="px-3 py-6 text-center text-[12px] text-brand-ink-tertiary"
                >
                  No ongoing scheduled mixes.
                </td>
              </tr>
            ) : (
              teaserRows.map((row, index) => (
                <tr
                  key={row.recId || index}
                  className="bg-white even:bg-brand-bg/30"
                >
                  {PRODUCER_SCHEDULE_COLUMNS.map((column) => {
                    const value = scheduleCellText(row, column.key) || "-";
                    const isProgram = column.key === "programName";
                    return (
                      <td
                        key={column.key}
                        className={clsx(
                          "whitespace-nowrap px-3 py-2 text-[11px]",
                          isProgram
                            ? "font-semibold text-brand-ink"
                            : "text-brand-ink-secondary"
                        )}
                      >
                        {value}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <IncompletePreviewNotice
        shown={teaserRows.length}
        total={rows.length}
        noun="scheduled mixes"
      />
    </div>
  );
}

function ScheduleMailPreview({
  draft,
  rows,
  onViewAttachment,
}: {
  draft: ScheduleMailDraft;
  rows: ProducerFacingScheduleRow[];
  onViewAttachment?: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-brand-line/70 bg-white shadow-[var(--shadow-premium-sm)] ring-1 ring-inset ring-brand-line/15">
      <div className="bg-gradient-to-br from-brand-signature to-brand-blue px-5 py-5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-white/85">
          Sounds Like That
        </p>
        <h3 className="mt-1 text-[18px] font-bold tracking-[-0.02em] text-white">
          Producer Schedule
        </h3>
        <p className="mt-1 text-[13px] text-white/90">{draft.toName}</p>
      </div>

      <div className="space-y-4 px-5 py-5">
        <div className="rounded-xl border border-brand-line/50 bg-brand-bg/40 px-3 py-2.5">
          <div className="grid gap-1.5 text-[12px]">
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-semibold uppercase tracking-wide text-brand-ink-tertiary">
                To
              </span>
              <span className="min-w-0 text-brand-ink">
                {draft.toName}{" "}
                <span className="text-brand-ink-secondary">&lt;{draft.to}&gt;</span>
              </span>
            </div>
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-semibold uppercase tracking-wide text-brand-ink-tertiary">
                Subject
              </span>
              <span className="min-w-0 font-medium text-brand-ink">{draft.subject}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onViewAttachment}
          disabled={!onViewAttachment}
          title="View the Excel attachment that will be emailed"
          className={clsx(
            "flex w-full items-center gap-2 rounded-xl border border-brand-line/50 bg-brand-orange-soft/20 px-3 py-2.5 text-left transition",
            onViewAttachment
              ? "hover:border-brand-orange/40 hover:bg-brand-orange-soft/35 active:scale-[0.995]"
              : "cursor-default"
          )}
        >
          <Paperclip className="h-4 w-4 shrink-0 text-brand-orange" strokeWidth={2} />
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-brand-ink">
            {draft.attachmentFilename}
          </span>
          {onViewAttachment ? (
            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-brand-orange">
              View
            </span>
          ) : null}
        </button>

        <p className="text-[14px] font-semibold text-brand-ink">{draft.greeting}</p>
        <p className="text-[13px] leading-relaxed text-brand-ink-secondary">{draft.intro}</p>
        {rows.length === 0 ? (
          <p className="rounded-xl border border-brand-line/50 bg-brand-bg/40 px-3 py-3 text-[12px] leading-relaxed text-brand-ink-secondary">
            No ongoing scheduled mixes for this producer in the selected period.
          </p>
        ) : (
          <ScheduleMailTablePreview rows={rows} />
        )}
        <p className="text-[13px] leading-relaxed text-brand-ink-secondary">{draft.footer}</p>
        <p className="whitespace-pre-line text-[13px] leading-relaxed text-brand-ink">
          {draft.signature}
        </p>
      </div>
    </div>
  );
}

export function ScheduleSendMailModal({
  open,
  onClose,
  items,
  gmailFrom,
  canSend,
  isSending,
  sendProgressLabel,
  onSend,
  resolveAttachmentRows,
  hydratePreviewItem,
  fetchAttachmentRows,
  sendError,
  sent = false,
  sentSummary,
}: ScheduleSendMailModalProps) {
  const [mounted, setMounted] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hydratedByName, setHydratedByName] = useState(
    () => new Map<string, ScheduleSendPreviewItem>()
  );
  const [attachmentView, setAttachmentView] = useState<{
    filename: string;
    producerName: string;
    rows: ProducerFacingScheduleRow[];
  } | null>(null);
  const [attachmentLoading, setAttachmentLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset only when the modal opens — not on every items refresh after a load.
  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    setAttachmentView(null);
    setHydratedByName(new Map());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const stubActiveItem = items[activeIndex] ?? items[0];
  const activeName = stubActiveItem?.producerName;
  const stubRef = useRef(stubActiveItem);
  stubRef.current = stubActiveItem;
  const [errorByName, setErrorByName] = useState(
    () => new Map<string, string>()
  );
  const [attempt, setAttempt] = useState(0);

  // Build the shown producer's preview, loading their rows first. Keyed by
  // name so a list refresh does not restart a load in progress.
  useEffect(() => {
    const stub = stubRef.current;
    if (!open || !stub || !hydratePreviewItem) return;
    const name = stub.producerName;
    let cancelled = false;
    setErrorByName((prev) => {
      if (!prev.has(name)) return prev;
      const map = new Map(prev);
      map.delete(name);
      return map;
    });
    void (async () => {
      try {
        const next = await hydratePreviewItem(stub);
        if (cancelled) return;
        setHydratedByName((prev) => new Map(prev).set(name, next));
      } catch (err) {
        if (cancelled) return;
        setErrorByName((prev) =>
          new Map(prev).set(
            name,
            err instanceof Error ? err.message : "Please try again."
          )
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, activeName, hydratePreviewItem, attempt]);

  const hydrated = activeName ? hydratedByName.get(activeName) : undefined;
  const activeItem = hydrated ?? stubActiveItem;
  /** Nothing can be sent until the preview on screen is complete. */
  const previewReady = !hydratePreviewItem || Boolean(hydrated);
  const previewError =
    !previewReady && activeName ? errorByName.get(activeName) : undefined;

  // Reloading or closing the tab would stop the remaining emails: ask first.
  useEffect(() => {
    if (!isSending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isSending]);

  const multiple = items.length > 1;

  const itemForTab = (item: ScheduleSendPreviewItem) =>
    hydratedByName.get(item.producerName) ?? item;

  const sendLabel = useMemo(() => {
    if (isSending) return sendProgressLabel || "Sending emails…";
    if (multiple) return `Send ${items.length} separate emails`;
    return `Send to ${activeItem?.producerName ?? "editor"}`;
  }, [isSending, sendProgressLabel, multiple, items.length, activeItem?.producerName]);

  if (!mounted || !open || items.length === 0) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-send-mail-title"
        className="relative flex max-h-[90vh] w-full max-w-[920px] flex-col overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
      >
        <div className="border-b border-brand-line/60 bg-gradient-to-br from-brand-signature/10 via-brand-elevated to-brand-blue/8 px-6 pb-5 pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-signature/12 text-brand-signature ring-1 ring-inset ring-brand-signature/20">
                <Mail className="h-5 w-5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
                  {sent ? "Emails sent" : "Review before sending"}
                </p>
                <h2
                  id="schedule-send-mail-title"
                  className="mt-0.5 text-[18px] font-semibold tracking-[-0.02em] text-brand-ink"
                >
                  {sent ? "Schedules delivered" : "Schedule email preview"}
                </h2>
                <p className="mt-1 text-[13px] text-brand-ink-secondary">
                  {sent
                    ? sentSummary
                    : multiple
                      ? "Each editor receives their own email with the schedule table and an Excel attachment."
                      : "Confirm the schedule table and Excel attachment before sending."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSending}
              title={isSending ? "Emails are still sending" : undefined}
              className="rounded-lg p-1.5 text-brand-ink-tertiary transition hover:bg-brand-bg hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
              aria-label="Close dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {sent ? (
            <div className="flex flex-col items-center py-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-success/12 text-brand-success ring-1 ring-inset ring-brand-success/25">
                <Check className="h-7 w-7" strokeWidth={2} />
              </div>
              <p className="mt-4 text-[15px] font-semibold text-brand-ink">{sentSummary}</p>
            </div>
          ) : (
            <>
              {gmailFrom ? (
                <p className="mb-4 text-[11px] text-brand-ink-tertiary">
                  Sending from{" "}
                  <span className="font-semibold text-brand-ink-secondary">{gmailFrom}</span>
                </p>
              ) : null}

              {sendError ? (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-brand-danger/25 bg-brand-danger/8 px-3.5 py-3">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-brand-danger" />
                  <p className="text-[12px] leading-relaxed text-brand-ink-secondary">
                    {sendError}
                  </p>
                </div>
              ) : null}

              {multiple ? (
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {items.map((item, index) => {
                    const shown = itemForTab(item);
                    return (
                      <button
                        key={item.producerName}
                        type="button"
                        onClick={() => setActiveIndex(index)}
                        className={clsx(
                          "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition",
                          index === activeIndex
                            ? "bg-brand-signature/12 text-brand-signature ring-1 ring-inset ring-brand-signature/25"
                            : "bg-brand-bg/80 text-brand-ink-secondary hover:bg-brand-bg"
                        )}
                      >
                        <FileSpreadsheet className="h-3 w-3" strokeWidth={2} />
                        {item.producerName}
                        <span className="rounded bg-brand-orange/10 px-1 py-0.5 text-[9px] font-bold tabular-nums text-brand-orange">
                          {shown.mixCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {previewError ? (
                <LoadError
                  className="min-h-[320px] py-12"
                  message={`The preview could not be loaded: ${previewError}`}
                  onRetry={() => setAttempt((n) => n + 1)}
                />
              ) : !previewReady ? (
                <LoadingState
                  className="min-h-[320px] py-12"
                  message={
                    multiple
                      ? "Loading producer schedules…"
                      : "Loading producer schedule…"
                  }
                />
              ) : activeItem ? (
                <ScheduleMailPreview
                  draft={activeItem.draft}
                  rows={activeItem.rows}
                  onViewAttachment={() => {
                    void (async () => {
                      setAttachmentLoading(true);
                      try {
                        let rows =
                          activeItem.rows.length > 0
                            ? activeItem.rows
                            : resolveAttachmentRows?.(activeItem) ?? [];
                        if (rows.length === 0 && fetchAttachmentRows) {
                          rows = await fetchAttachmentRows(
                            activeItem.producerName
                          );
                        }
                        setAttachmentView({
                          filename: activeItem.draft.attachmentFilename,
                          producerName: activeItem.producerName,
                          rows,
                        });
                      } finally {
                        setAttachmentLoading(false);
                      }
                    })();
                  }}
                />
              ) : null}
              {attachmentLoading ? (
                <LoadingState className="mt-2" message="Preparing attachment…" />
              ) : null}
            </>
          )}
        </div>

        {attachmentView ? null : (
          <div className="flex flex-col border-t border-black/[0.08]">
            {sent ? (
              <button
                type="button"
                onClick={onClose}
                className="py-3.5 text-[15px] font-semibold text-brand-signature transition hover:bg-brand-signature/8"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!canSend || isSending || !previewReady}
                  className="inline-flex items-center justify-center gap-2 border-b border-black/[0.08] py-3.5 text-[15px] font-semibold text-brand-signature transition hover:bg-brand-signature/8 disabled:cursor-not-allowed disabled:text-brand-ink-tertiary disabled:hover:bg-transparent"
                >
                  {isSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {!isSending && !previewReady && !previewError
                    ? "Loading preview…"
                    : sendLabel}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSending}
                  className="py-3.5 text-[15px] font-medium text-brand-ink transition hover:bg-brand-bg disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        )}

        {attachmentView ? (
          <ScheduleAttachmentViewer
            filename={attachmentView.filename}
            producerName={attachmentView.producerName}
            rows={attachmentView.rows}
            onClose={() => setAttachmentView(null)}
          />
        ) : null}
      </div>
    </div>,
    document.body
  );
}
