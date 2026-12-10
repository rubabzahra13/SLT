"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { AlertCircle, Download, Loader2, Send } from "lucide-react";
import { ProducerSchedulePreview } from "@/components/schedule/ProducerSchedulePreview";
import { SendDownloadConfirmModal } from "@/components/payroll/SendDownloadConfirmModal";
import {
  ScheduleSendMailModal,
  type ScheduleSendPreviewItem,
} from "@/components/schedule/ScheduleSendMailModal";
import { useAuth } from "@/context/AuthContext";
import { useAppEmailTemplates } from "@/context/AppStateContext";
import { ApiClientError } from "@/lib/api/client";
import { getGmailStatus, sendGmailEmail } from "@/lib/api/gmail";
import { todayIso } from "@/lib/date-filters";
import {
  StatementZipBundle,
  triggerStatementFileDownload,
  waitForPaint,
  yieldToBrowser,
  ZIP_MIME,
} from "@/lib/statement-delivery";
import { datedExcelFilename, triggerExcelDownload } from "@/lib/csv-download";
import {
  getProducerFacingScheduleRows,
  producerFacingScheduleRowsToCsv,
  type ProducerFacingScheduleRow,
} from "@/lib/export-csv";
import {
  buildScheduleMailDraft,
  generateScheduleExcelAttachment,
  renderScheduleMailHtml,
  renderScheduleMailPlainText,
  stringToBase64,
} from "@/lib/producer-schedule-mail";
import { findProducerByAssignmentKey } from "@/lib/editor-assignment";
import { MTD_SORT_BY_OPTIONS, type MTDSortBy } from "@/lib/mtd-filters";
import {
  sortScheduleSendProducerNames,
  sortScheduleSendProducerNamesLean,
} from "@/lib/schedule-send-sort";
import {
  pickStatementMailAttachment,
  shouldBuildStatementRowsEagerly,
} from "@/lib/statement-scale";
import type { MTDRecord, Order, Producer } from "@/types";
import { formatCompactDateRange } from "@/lib/dates";
import {
  sendPeriodLabel,
  sendPeriodModeLabel,
  type ScheduleSendPeriodSelection,
} from "@/lib/schedule-view";

type ScheduleSendPanelProps = {
  /** Optional scope label (empty = all categories). */
  categoryLabel?: string;
  producerNames: string[];
  categoryProducers: Producer[];
  selectedSendEditor: string;
  mtdRecords: MTDRecord[];
  allOrders: Order[];
  producers: Producer[];
  sendPeriod: ScheduleSendPeriodSelection;
  sortBy?: MTDSortBy;
  hiddenColumns?: readonly string[];
  /**
   * Rows load one producer at a time. When set, `mtdRecords` / `allOrders`
   * hold only producers loaded so far; downloads and sends load what they need.
   */
  loadProducer?: (name: string) => Promise<{ records: MTDRecord[]; orders: Order[] }>;
  requestProducers?: (names: readonly string[]) => void;
  isProducerReady?: (name: string) => boolean;
  /** Approximate row counts per producer, shown until their rows load. */
  producerCounts?: Map<string, number>;
  /** One producer's loaded rows. Rows are built from these alone. */
  producerData?: (name: string) => { records: MTDRecord[]; orders: Order[] } | undefined;
  producerError?: (name: string) => string | undefined;
  onRetryProducer?: (name: string) => void;
};

type SendFeedback = {
  type: "success" | "error" | "warning";
  message: string;
};

function resolveSendProducer(
  name: string,
  producers: Producer[]
): Producer | undefined {
  return findProducerByAssignmentKey(name, producers);
}

function producerHasSendEmail(producer: Producer | undefined): boolean {
  return Boolean(producer?.email?.trim());
}

function formatMissingEmailMessage(names: string[]): string {
  const list = names.join(", ");
  return `Missing email for: ${list}. Open Producers, add their email, then send again.`;
}

function resolveSelectedProducerName(
  selectedSendEditor: string,
  producerNames: string[],
  producers: Producer[]
): string | null {
  if (selectedSendEditor === "all") return null;

  const byName = producerNames.find(
    (name) => name.toUpperCase() === selectedSendEditor.toUpperCase()
  );
  if (byName) return byName;

  const producer = producers.find(
    (entry) =>
      entry.id === selectedSendEditor ||
      entry.name.toUpperCase() === selectedSendEditor.toUpperCase()
  );
  if (!producer) return null;

  return producerNames.find(
    (name) => name.toUpperCase() === producer.name.toUpperCase()
  ) ?? null;
}

export function ScheduleSendPanel({
  categoryLabel = "",
  producerNames,
  categoryProducers,
  selectedSendEditor,
  mtdRecords,
  allOrders,
  producers,
  sendPeriod,
  sortBy = "newest",
  hiddenColumns,
  loadProducer,
  requestProducers,
  isProducerReady,
  producerCounts,
  producerData,
  producerError,
  onRetryProducer,
}: ScheduleSendPanelProps) {
  const filterPeriod = sendPeriod.range;
  const { token, isViewOnly } = useAuth();
  const { emailTemplates } = useAppEmailTemplates();
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailFrom, setGmailFrom] = useState<string | null>(null);
  const [loadingGmail, setLoadingGmail] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadConfirmOpen, setDownloadConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<SendFeedback | null>(null);
  const [mailModalOpen, setMailModalOpen] = useState(false);
  /** null = toolbar targets (Send all); otherwise one/few names from preview. */
  const [modalTargets, setModalTargets] = useState<string[] | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [sentSummary, setSentSummary] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [sendProgress, setSendProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  // Set at once on click, before the disabled button re-renders.
  const downloadingRef = useRef(false);
  const sendingRef = useRef(false);

  const viewingAll = selectedSendEditor === "all";
  const sendLayout = viewingAll ? "together" : "separate";
  const categoryEditorCount = categoryProducers.length;

  useEffect(() => {
    let cancelled = false;

    async function loadGmailStatus() {
      try {
        setLoadingGmail(true);
        const status = await getGmailStatus(token);
        if (!cancelled) {
          setGmailConnected(status.connected);
          setGmailFrom(status.email);
        }
      } catch {
        if (!cancelled) {
          setGmailConnected(false);
          setGmailFrom(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingGmail(false);
        }
      }
    }

    void loadGmailStatus();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Tiny scopes build every producer up front; larger Send stays on-demand
  // so Fluid CPU does not rebuild N schedules before the user expands a card.
  const buildEagerly =
    !loadProducer && shouldBuildStatementRowsEagerly(producerNames.length);

  const rowsByProducer = useMemo(() => {
    const map = new Map<string, ProducerFacingScheduleRow[]>();
    if (!buildEagerly) return map;
    const allFacingRows = getProducerFacingScheduleRows(
      mtdRecords,
      allOrders,
      producers,
      undefined,
      filterPeriod
    );
    for (const row of allFacingRows) {
      const name = row.assignedProducer;
      const list = map.get(name);
      if (list) list.push(row);
      else map.set(name, [row]);
    }
    return map;
  }, [buildEagerly, mtdRecords, allOrders, producers, filterPeriod]);

  const rowCacheRef = useRef(new Map<string, ProducerFacingScheduleRow[]>());
  useEffect(() => {
    rowCacheRef.current = new Map();
  }, [filterPeriod.start, filterPeriod.end, mtdRecords, allOrders]);

  // Built rows per loaded producer: their data object never changes once in.
  const builtRows = useMemo(
    () =>
      new WeakMap<object, ProducerFacingScheduleRow[]>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild on scope change
    [producers, filterPeriod.start, filterPeriod.end]
  );

  const getRowsForProducer = useCallback(
    (name: string) => {
      if (producerData) {
        // Only this producer's data: scanning every loaded producer for each
        // one froze the page at 10,000 rows.
        const data = producerData(name);
        if (!data) return [];
        let rows = builtRows.get(data);
        if (!rows) {
          rows = getProducerFacingScheduleRows(
            data.records,
            data.orders,
            producers,
            name,
            filterPeriod
          );
          builtRows.set(data, rows);
        }
        return rows;
      }
      if (buildEagerly) return rowsByProducer.get(name) ?? [];
      const cached = rowCacheRef.current.get(name);
      if (cached) return cached;
      const rows = getProducerFacingScheduleRows(
        mtdRecords,
        allOrders,
        producers,
        name,
        filterPeriod
      );
      if (rowCacheRef.current.size >= 2) {
        const oldest = rowCacheRef.current.keys().next().value;
        if (oldest !== undefined) rowCacheRef.current.delete(oldest);
      }
      rowCacheRef.current.set(name, rows);
      return rows;
    },
    [
      producerData,
      builtRows,
      buildEagerly,
      rowsByProducer,
      mtdRecords,
      allOrders,
      producers,
      filterPeriod,
    ]
  );

  // Through a ref: it changes whenever loaded data does, and the preview
  // loader below must not restart (after a failure, endlessly) when it does.
  const getRowsRef = useRef(getRowsForProducer);
  getRowsRef.current = getRowsForProducer;

  /** Every row of one producer, loading them first when needed. */
  const fetchRowsForProducer = useCallback(
    async (name: string): Promise<ProducerFacingScheduleRow[]> => {
      if (!loadProducer) return getRowsRef.current(name);
      const data = await loadProducer(name);
      let rows = builtRows.get(data);
      if (!rows) {
        await waitForPaint();
        rows = getProducerFacingScheduleRows(
          data.records,
          data.orders,
          producers,
          name,
          filterPeriod
        );
        builtRows.set(data, rows);
      }
      return rows;
    },
    [loadProducer, builtRows, producers, filterPeriod]
  );

  // Parent already scoped names to the period; deferral skips N× row builds.
  const scopedProducerNames = useMemo(() => {
    if (!buildEagerly) {
      return sortScheduleSendProducerNamesLean(producerNames, sortBy);
    }
    const withRows = new Set(
      [...rowsByProducer.keys()].map((name) => name.toUpperCase())
    );
    return sortScheduleSendProducerNames(
      producerNames.filter((name) => withRows.has(name.toUpperCase())),
      rowsByProducer,
      sortBy
    );
  }, [buildEagerly, producerNames, rowsByProducer, sortBy]);

  const targetProducerNames = useMemo(() => {
    if (viewingAll) return scopedProducerNames;
    const resolved = resolveSelectedProducerName(
      selectedSendEditor,
      scopedProducerNames,
      producers
    );
    return resolved ? [resolved] : scopedProducerNames;
  }, [viewingAll, selectedSendEditor, scopedProducerNames, producers]);

  const targetCount = targetProducerNames.length;
  const canExport = targetCount > 0;
  const canSend = canExport && gmailConnected && !isViewOnly && !isSending;
  const onScheduleCount = scopedProducerNames.length;
  const activeSendTargets = modalTargets ?? targetProducerNames;
  const activeProducerName = viewingAll
    ? scopedProducerNames[0] ?? ""
    : targetProducerNames[0] ?? "";

  const periodLabel = sendPeriodLabel(sendPeriod);
  const periodRangeLabel = formatCompactDateRange(
    sendPeriod.range.start,
    sendPeriod.range.end
  );

  const previewItems = useMemo<ScheduleSendPreviewItem[]>(() => {
    // Keep the board light with stubs; once the mail modal opens, build real
    // rows + mix counts so tabs never show zeros.
    const leanPreview =
      !mailModalOpen && !buildEagerly && activeSendTargets.length > 3;
    return activeSendTargets.flatMap((producerName) => {
      const producer = resolveSendProducer(producerName, producers);
      if (!producer) return [];

      // Loaded a producer at a time: the modal builds the rows of the one it
      // shows, so opening it never waits on every producer.
      const data = producerData?.(producerName);
      const built = data ? builtRows.get(data) : undefined;
      const rows =
        loadProducer || leanPreview ? [] : getRowsForProducer(producerName);
      // Tab badge may use the summary count; email copy waits for real rows so
      // a late load cannot leave a huge stale mix count with an empty table.
      const mixCount = loadProducer
        ? built?.length ?? producerCounts?.get(producerName) ?? 0
        : rows.length;
      const draft = buildScheduleMailDraft(
        producer,
        rows.length,
        categoryLabel,
        emailTemplates.producer_schedule
      );

      return [
        {
          producerName,
          email: producer.email,
          draft,
          mixCount,
          rows,
        },
      ];
    });
  }, [
    activeSendTargets,
    producers,
    getRowsForProducer,
    buildEagerly,
    mailModalOpen,
    loadProducer,
    producerData,
    builtRows,
    producerCounts,
    categoryLabel,
    emailTemplates.producer_schedule,
  ]);

  const missingEmailNames = useMemo(
    () =>
      activeSendTargets.filter(
        (name) => !producerHasSendEmail(resolveSendProducer(name, producers))
      ),
    [activeSendTargets, producers]
  );

  const sendableProducerNames = useMemo(
    () => activeSendTargets.filter((name) => !missingEmailNames.includes(name)),
    [activeSendTargets, missingEmailNames]
  );

  const resolveAttachmentRows = useCallback(
    (item: ScheduleSendPreviewItem) => getRowsForProducer(item.producerName),
    [getRowsForProducer]
  );

  /** Fill real rows + mix-count copy for the editor currently shown in the mail modal. */
  const hydratePreviewItem = useCallback(
    async (item: ScheduleSendPreviewItem): Promise<ScheduleSendPreviewItem> => {
      const producer = resolveSendProducer(item.producerName, producers);
      if (!producer) return item;
      // Wait for the producer load so late data still fills the preview.
      await waitForPaint();
      const rows = await fetchRowsForProducer(item.producerName);
      return {
        ...item,
        rows,
        mixCount: rows.length,
        draft: buildScheduleMailDraft(
          producer,
          rows.length,
          categoryLabel,
          emailTemplates.producer_schedule
        ),
      };
    },
    [
      producers,
      fetchRowsForProducer,
      categoryLabel,
      emailTemplates.producer_schedule,
    ]
  );

  const downloadTargets = useCallback(
    async (targets: string[]) => {
      if (targets.length === 0) {
        if (typeof window !== "undefined") {
          alert("No ongoing scheduled mixes found for the current send filters.");
        }
        return;
      }

      if (downloadingRef.current) return;
      downloadingRef.current = true;
      setIsDownloading(true);
      setFeedback(null);
      setDownloadProgress({ done: 0, total: targets.length });
      try {
        await waitForPaint();
        const fileFor = async (name: string) => ({
          filename: datedExcelFilename(`Schedule_${name.replace(/\s+/g, "_")}`),
          bytes: generateScheduleExcelAttachment(
            await fetchRowsForProducer(name),
            { producerName: name }
          ),
        });
        if (targets.length === 1) {
          const file = await fileFor(targets[0]);
          triggerExcelDownload(file.filename, file.bytes);
          return;
        }
        // One .zip: browsers drop some of many separate downloads in a row.
        const bundle = new StatementZipBundle();
        for (const [index, name] of targets.entries()) {
          const file = await fileFor(name);
          await bundle.add(file.filename, file.bytes);
          setDownloadProgress({ done: index + 1, total: targets.length });
          await yieldToBrowser();
        }
        triggerStatementFileDownload({
          bytes: bundle.build(),
          filename: `Schedules_${todayIso()}.zip`,
          contentType: ZIP_MIME,
        });
      } catch (err) {
        setFeedback({
          type: "error",
          message: `Download failed: ${err instanceof Error ? err.message : "please try again."}`,
        });
      } finally {
        downloadingRef.current = false;
        setDownloadProgress(null);
        setIsDownloading(false);
      }
    },
    [fetchRowsForProducer]
  );

  const handleDownload = useCallback(() => {
    setDownloadConfirmOpen(true);
  }, []);

  const confirmDownload = useCallback(async () => {
    setDownloadConfirmOpen(false);
    await downloadTargets(targetProducerNames);
  }, [downloadTargets, targetProducerNames]);

  const downloadFilterLines = useMemo(() => {
    const producerValue = viewingAll
      ? `All producers (${targetCount})`
      : activeProducerName || "Selected producer";
    const sortLabel =
      MTD_SORT_BY_OPTIONS.find((opt) => opt.value === sortBy)?.label ?? "Newest";
    return [
      { label: "Period", value: `${sendPeriodModeLabel(sendPeriod.mode)} · ${periodRangeLabel}` },
      { label: "Producer", value: producerValue },
      { label: "Includes", value: "Ongoing mixes overlapping this range" },
      { label: "Sort", value: sortLabel },
      {
        label: "Files",
        value:
          targetCount === 1
            ? "1 Excel file"
            : `${targetCount} Excel files in one .zip`,
      },
    ];
  }, [
    viewingAll,
    targetCount,
    activeProducerName,
    sortBy,
    sendPeriod.mode,
    periodRangeLabel,
  ]);

  const sendScheduleToProducer = useCallback(
    async (producerName: string) => {
      const producer = resolveSendProducer(producerName, producers);
      if (!producer || !producerHasSendEmail(producer)) {
        throw new Error(
          `${producerName} has no email on file. Add it on the Producers page.`
        );
      }

      const rows = await fetchRowsForProducer(producerName);
      const mixCount = rows.length;
      const draft = buildScheduleMailDraft(
        producer,
        mixCount,
        categoryLabel,
        emailTemplates.producer_schedule
      );
      const excelBytes = generateScheduleExcelAttachment(rows, {
        producerName,
      });
      const csvText = producerFacingScheduleRowsToCsv(rows);
      const csvFilename = draft.attachmentFilename
        .replace(/\.xlsx$/i, ".csv")
        .replace(/\.xls$/i, ".csv");
      const attachment = pickStatementMailAttachment({
        producerName,
        excelBytes,
        csvText,
        excelFilename: draft.attachmentFilename,
        csvFilename,
        toBase64: stringToBase64,
      });

      const bodyNote =
        attachment === null
          ? `\n\n(Attachment omitted — schedule too large for email. A spreadsheet download was started in your browser.)\n`
          : attachment.mime_type === "text/csv"
            ? `\n\n(Full schedule attached as CSV — Excel exceeded the email size limit.)\n`
            : "";

      if (attachment === null) {
        triggerExcelDownload(draft.attachmentFilename, excelBytes);
      }

      await sendGmailEmail(
        {
          to_email: draft.to,
          subject: draft.subject,
          body: `${renderScheduleMailPlainText(draft, rows)}${bodyNote}`,
          html_body: renderScheduleMailHtml(draft, rows),
          attachments: attachment
            ? [
                {
                  filename: attachment.filename,
                  content_base64: attachment.content_base64,
                  mime_type: attachment.mime_type,
                },
              ]
            : [],
        },
        token
      );
    },
    [
      producers,
      fetchRowsForProducer,
      categoryLabel,
      token,
      emailTemplates.producer_schedule,
    ]
  );

  const handleSendTargets = useCallback(
    async (targets: string[]) => {
      if (!canSend || targets.length === 0 || sendingRef.current) return;
      sendingRef.current = true;

      setIsSending(true);
      setSendError(null);
      setFeedback(null);

      const sentNames: string[] = [];
      const failed: string[] = [];

      for (let i = 0; i < targets.length; i += 1) {
        const targetName = targets[i];
        setSendProgress({ done: i, total: targets.length });
        try {
          await sendScheduleToProducer(targetName);
          sentNames.push(targetName);
        } catch (err) {
          const message =
            err instanceof ApiClientError
              ? err.message
              : err instanceof Error
                ? err.message
                : "Email could not be sent.";
          failed.push(`${targetName}: ${message}`);
        }
        // Brief pause between Gmail calls — Fluid-friendly + rate-limit safe.
        if (i < targets.length - 1) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 150);
          });
        }
      }

      if (failed.length === 0) {
        const summary =
          sentNames.length === 1
            ? `Schedule sent to ${sentNames[0]}.`
            : `Schedules sent to ${sentNames.length} producers separately.`;
        setSent(true);
        setSentSummary(summary);
      } else if (sentNames.length === 0) {
        setSendError(failed.join(" "));
      } else {
        setSendError(`Sent ${sentNames.length} of ${targets.length}. ${failed.join(" ")}`);
        setSentSummary(`Sent ${sentNames.length} of ${targets.length} schedules.`);
      }

      setSendProgress(null);
      setIsSending(false);
      sendingRef.current = false;
    },
    [canSend, sendScheduleToProducer]
  );

  const openSendModalFor = useCallback(
    (names: string[]) => {
      setFeedback(null);
      const missing = names.filter(
        (name) => !producerHasSendEmail(resolveSendProducer(name, producers))
      );
      const sendable = names.filter((name) => !missing.includes(name));
      if (sendable.length === 0) {
        setFeedback({
          type: "error",
          message: formatMissingEmailMessage(missing),
        });
        return;
      }
      if (missing.length > 0) {
        setFeedback({
          type: "warning",
          message: `Sending ${sendable.length} of ${names.length}. ${formatMissingEmailMessage(missing)}`,
        });
      }
      setModalTargets(sendable);
      setSendError(null);
      setSent(false);
      setSentSummary(null);
      setMailModalOpen(true);
    },
    [producers]
  );

  const openSendModal = useCallback(() => {
    openSendModalFor(targetProducerNames);
  }, [openSendModalFor, targetProducerNames]);

  const closeSendModal = useCallback(() => {
    if (isSending) return;
    setMailModalOpen(false);
    setModalTargets(null);
    setSendError(null);
    setSent(false);
    setSentSummary(null);
    setFeedback(null);
  }, [isSending]);

  const handleConfirmSend = useCallback(() => {
    void handleSendTargets(activeSendTargets);
  }, [handleSendTargets, activeSendTargets]);

  const sendDisabledReason = isViewOnly
    ? "View-only users cannot send email"
    : loadingGmail
      ? "Checking the Gmail connection…"
      : !gmailConnected
        ? "Connect Gmail in Settings first"
        : undefined;

  const downloadBusyLabel =
    downloadProgress && downloadProgress.total > 1
      ? `Preparing Excel files… ${downloadProgress.done}/${downloadProgress.total}`
      : "Preparing Excel file…";
  const sendProgressLabel =
    sendProgress && sendProgress.total > 1
      ? `Sending emails… ${sendProgress.done + 1} of ${sendProgress.total}`
      : sendProgress
        ? "Sending email…"
        : null;

  const downloadLabel = viewingAll ? "Download all" : "Download";
  const sendLabel = viewingAll ? "Send all" : "Send";

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {canExport ? (
          <div className="mb-3 shrink-0 space-y-2 border-b border-brand-line/60 pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
                  Results for {sendPeriodModeLabel(sendPeriod.mode)} only
                </p>
                <h2 className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[13px] font-semibold tracking-[-0.01em] text-brand-ink">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-brand-ink-tertiary">
                    {sendPeriodModeLabel(sendPeriod.mode)}
                  </span>
                  <span>{periodRangeLabel}</span>
                </h2>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={isDownloading || isSending || targetCount === 0}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand-line/80 bg-white px-3 text-[11px] font-semibold text-brand-ink transition hover:border-brand-orange/35 hover:text-brand-orange active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isDownloading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-orange" strokeWidth={2} />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-brand-orange" strokeWidth={2} />
                  )}
                  {isDownloading ? downloadBusyLabel : downloadLabel}
                  {isDownloading ? null : (
                    <span className="tabular-nums text-brand-ink-tertiary">({targetCount})</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={openSendModal}
                  disabled={
                    isViewOnly ||
                    !gmailConnected ||
                    isSending ||
                    isDownloading ||
                    targetCount === 0
                  }
                  title={sendDisabledReason}
                  className={clsx(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold transition active:scale-[0.98]",
                    canSend
                      ? "bg-brand-signature text-white hover:bg-brand-signature/90"
                      : "cursor-not-allowed bg-brand-signature/45 text-white/90"
                  )}
                >
                  {isSending || loadingGmail ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                  ) : (
                    <Send className="h-3.5 w-3.5" strokeWidth={2} />
                  )}
                  {sendProgressLabel ?? sendLabel}
                  <span
                    className={clsx(
                      "tabular-nums",
                      canSend ? "text-white/80" : "text-white/60"
                    )}
                  >
                    ({targetCount})
                  </span>
                </button>
              </div>
            </div>

            <p className="text-[11px] leading-snug text-brand-ink-secondary">
              <span className="font-semibold tabular-nums text-brand-orange">
                {onScheduleCount}
              </span>{" "}
              of{" "}
              <span className="font-semibold tabular-nums text-brand-ink">
                {categoryEditorCount}
              </span>{" "}
              {categoryLabel ? `${categoryLabel} producers` : "producers"} have
              mixes in this period
              {!viewingAll && activeProducerName ? (
                <>
                  {" "}
                  · Viewing{" "}
                  <span className="font-semibold text-brand-ink">
                    {activeProducerName}
                  </span>
                </>
              ) : null}
              .
            </p>

            {!loadingGmail && !gmailConnected ? (
              <div className="flex items-start gap-2 text-[11px] leading-relaxed text-brand-ink-secondary">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-warning" />
                <p>
                  Connect Gmail in{" "}
                  <Link
                    href="/settings"
                    className="font-semibold text-brand-signature hover:underline"
                  >
                    Settings
                  </Link>{" "}
                  to send schedules directly.
                </p>
              </div>
            ) : null}

            {feedback ? (
              <p
                className={clsx(
                  "text-[11px] leading-relaxed",
                  feedback.type === "success" && "text-brand-success",
                  feedback.type === "warning" && "text-brand-warning",
                  feedback.type === "error" && "text-brand-danger"
                )}
              >
                {feedback.message.includes("Producers") ? (
                  <>
                    {feedback.message.replace(
                      /Open Producers, add their email, then send again\./,
                      ""
                    )}
                    Open{" "}
                    <Link
                      href="/producers"
                      className="font-semibold underline underline-offset-2"
                    >
                      Producers
                    </Link>
                    , add their email, then send again.
                  </>
                ) : (
                  feedback.message
                )}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {canExport ? (
            <ProducerSchedulePreview
              hiddenColumns={hiddenColumns}
              isProducerReady={isProducerReady}
              requestProducers={requestProducers}
              buildRowsForProducer={producerData ? getRowsForProducer : undefined}
              embedded
              sendLayout={sendLayout}
              selectedProducer={viewingAll ? "all" : selectedSendEditor}
              onProducerChange={() => {}}
              allowedProducerNames={targetProducerNames}
              mtdRecords={mtdRecords}
              allOrders={allOrders}
              producers={producers}
              filterPeriod={filterPeriod}
              sortBy={sortBy}
              deferRows={!buildEagerly}
              producerError={producerError}
              onRetryProducer={onRetryProducer}
              onSendToProducer={(name) => openSendModalFor([name])}
              canSendToProducer={canSend && !isDownloading}
              isSending={isSending}
              sendDisabledReason={sendDisabledReason}
            />
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-brand-warning/25 bg-brand-warning/8 px-3.5 py-3">
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-warning/15 text-brand-warning">
                <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              <div>
                <p className="text-[13px] font-semibold text-brand-ink">
                  No schedules to send
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-brand-ink-secondary">
                  No ongoing mixes overlapping {periodRangeLabel}. Go back and
                  choose another period, or adjust the producer filter.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <SendDownloadConfirmModal
        open={downloadConfirmOpen}
        title={viewingAll ? "Download all schedules?" : "Download schedule?"}
        fileCount={targetCount}
        filters={downloadFilterLines}
        confirming={isDownloading}
        onClose={() => {
          if (!isDownloading) setDownloadConfirmOpen(false);
        }}
        onConfirm={() => {
          void confirmDownload();
        }}
      />

      <ScheduleSendMailModal
        open={mailModalOpen}
        onClose={closeSendModal}
        items={previewItems}
        gmailFrom={gmailFrom}
        canSend={canSend && sendableProducerNames.length > 0}
        isSending={isSending}
        sendProgressLabel={sendProgressLabel}
        onSend={handleConfirmSend}
        resolveAttachmentRows={resolveAttachmentRows}
        hydratePreviewItem={hydratePreviewItem}
        fetchAttachmentRows={fetchRowsForProducer}
        sendError={sendError}
        sent={sent}
        sentSummary={sentSummary}
      />
    </>
  );
}
