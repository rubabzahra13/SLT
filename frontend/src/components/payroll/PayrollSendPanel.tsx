"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { AlertCircle, Download, Loader2, Send } from "lucide-react";
import { ProducerStatementPreview } from "@/components/payroll/ProducerStatementPreview";
import {
  PayrollSendMailModal,
  type PayrollSendPreviewItem,
} from "@/components/payroll/PayrollSendMailModal";
import { SendDownloadConfirmModal } from "@/components/payroll/SendDownloadConfirmModal";
import { useAuth } from "@/context/AuthContext";
import { useAppEmailTemplates } from "@/context/AppStateContext";
import {
  sendPeriodLabel,
  sendPeriodModeLabel,
  sendPeriodWeekLines,
  type SendPeriodSelection,
  type StatementDateRange,
} from "@/lib/date-filters";
import { ApiClientError } from "@/lib/api/client";
import { getGmailStatus, sendGmailEmail } from "@/lib/api/gmail";
import {
  publishStatementFile,
  StatementStorageUnavailableError,
  statementStorageFailureMessage,
  type StatementFileLink,
} from "@/lib/api/statement-files";
import { datedExcelFilename, triggerExcelDownload } from "@/lib/csv-download";
import {
  getProducerFacingPayrollRows,
  isVoiceoverStatementRow,
  producerFacingPayrollRowsToCsv,
  type ProducerFacingPayrollRow,
} from "@/lib/export-csv";
import {
  buildPayrollMailDraft,
  generatePayrollExcelAttachment,
  renderPayrollMailHtml,
  renderPayrollMailPlainText,
  stringToBase64,
} from "@/lib/producer-payroll-mail";
import { findProducerByAssignmentKey } from "@/lib/editor-assignment";
import { MTD_SORT_BY_OPTIONS, type MTDSortBy } from "@/lib/mtd-filters";
import {
  sortPayrollSendProducerNames,
  sortPayrollSendProducerNamesLean,
} from "@/lib/payroll-send-sort";
import { markStatementRowsSent } from "@/lib/payroll-statement-sent";
import {
  pickStatementMailAttachment,
  shouldBuildStatementRowsEagerly,
} from "@/lib/statement-scale";
import {
  packStatementFile,
  StatementZipBundle,
  statementPeriodEndDate,
  statementPeriodFileSlug,
  statementPeriodKey,
  triggerStatementFileDownload,
  waitForPaint,
  yieldToBrowser,
  ZIP_MIME,
} from "@/lib/statement-delivery";
import type { MTDRecord, Order, Producer, PayrollAddon } from "@/types";

type PayrollSendPanelProps = {
  /** Optional scope label in the header (empty = all categories). */
  categoryLabel?: string;
  producerNames: string[];
  categoryProducers: Producer[];
  selectedSendEditor: string;
  sendPeriod: SendPeriodSelection;
  payrollRecords: MTDRecord[];
  allOrders: Order[];
  producers: Producer[];
  payrollAddons?: PayrollAddon[];
  sortBy?: MTDSortBy;
  /** Columns hidden on screen only. */
  hiddenColumns?: readonly string[];
  /**
   * Rows load one producer at a time. When set, `payrollRecords` holds only
   * the producers loaded so far; downloads and sends load what they need.
   */
  loadProducer?: (name: string) => Promise<{ records: MTDRecord[]; orders: Order[] }>;
  requestProducers?: (names: readonly string[]) => void;
  isProducerReady?: (name: string) => boolean;
  /** Approximate row counts per producer, shown until their rows load. */
  producerCounts?: Map<string, number>;
  /** One producer's loaded rows; the same object until they reload. */
  producerData?: (
    name: string
  ) => { records: MTDRecord[]; orders: Order[] } | undefined;
  producerError?: (name: string) => string | undefined;
  onRetryProducer?: (name: string) => void;
};

type SendFeedback = {
  type: "success" | "error" | "warning";
  message: string;
};

type BatchProgress = { done: number; total: number };

function statementExcelFilename(producerName: string): string {
  return datedExcelFilename(
    `Payroll_Producer_Statement_${producerName.replace(/\s+/g, "_")}`
  );
}

function resolveSendProducer(
  name: string,
  producers: Producer[]
): Producer | undefined {
  // Exact name first: the key lookup also matches first names, which would
  // mail "Griffin Poole"'s statement to a producer named "Griffin".
  const wanted = name.trim().toUpperCase();
  return (
    producers.find((p) => p.name.trim().toUpperCase() === wanted) ??
    // Statements may also list assignment initials (e.g. "DP").
    findProducerByAssignmentKey(name, producers)
  );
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

export function PayrollSendPanel({
  categoryLabel = "",
  producerNames,
  categoryProducers,
  selectedSendEditor,
  sendPeriod,
  payrollRecords,
  allOrders,
  producers,
  payrollAddons = [],
  sortBy = "newest",
  hiddenColumns,
  loadProducer,
  requestProducers,
  isProducerReady,
  producerCounts,
  producerData,
  producerError,
  onRetryProducer,
}: PayrollSendPanelProps) {
  const { token, isViewOnly, user } = useAuth();
  const { emailTemplates } = useAppEmailTemplates();
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailFrom, setGmailFrom] = useState<string | null>(null);
  const [loadingGmail, setLoadingGmail] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadConfirmOpen, setDownloadConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<SendFeedback | null>(null);
  const [mailModalOpen, setMailModalOpen] = useState(false);
  /** null = use toolbar targets (Send all); otherwise one/few names from preview. */
  const [modalTargets, setModalTargets] = useState<string[] | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [sentSummary, setSentSummary] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<BatchProgress | null>(null);
  const [sendProgress, setSendProgress] = useState<BatchProgress | null>(null);
  /** Server answered "no Storage keys" this batch: skip re-asking per producer. */
  const storageUnavailableRef = useRef(false);
  // Set at once on click, before the disabled button re-renders.
  const downloadingRef = useRef(false);
  const sendingRef = useRef(false);

  const periodLabel = useMemo(() => sendPeriodLabel(sendPeriod), [sendPeriod]);
  const periodKey = useMemo(() => statementPeriodKey(sendPeriod), [sendPeriod]);
  const periodFileSlug = useMemo(
    () => statementPeriodFileSlug(sendPeriod),
    [sendPeriod]
  );
  const periodEndDate = useMemo(
    () => statementPeriodEndDate(sendPeriod),
    [sendPeriod]
  );
  const periodWeekLines = useMemo(
    () => sendPeriodWeekLines(sendPeriod),
    [sendPeriod]
  );
  const filterPeriods: StatementDateRange[] = sendPeriod.ranges;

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
        if (!cancelled) setLoadingGmail(false);
      }
    }

    void loadGmailStatus();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const order of allOrders) {
      if (order.id) map.set(order.id, order);
      if (order.uuid) map.set(order.uuid, order);
      if (order.legacyId) map.set(order.legacyId, order);
    }
    return map;
  }, [allOrders]);

  // 2-week boards can still be large — defer past a small producer count.
  const buildEagerly =
    !loadProducer && shouldBuildStatementRowsEagerly(producerNames.length);

  // Eager map only for small periods — 1-year / many producers build on demand.
  const rowsByProducer = useMemo(() => {
    const map = new Map<string, ProducerFacingPayrollRow[]>();
    if (!buildEagerly) return map;
    for (const name of producerNames) {
      map.set(
        name,
        getProducerFacingPayrollRows(
          payrollRecords,
          allOrders,
          producers,
          name,
          filterPeriods,
          payrollAddons,
          orderById
        )
      );
    }
    return map;
  }, [
    buildEagerly,
    producerNames,
    payrollRecords,
    allOrders,
    producers,
    filterPeriods,
    payrollAddons,
    orderById,
  ]);

  const rowCacheRef = useRef(new Map<string, ProducerFacingPayrollRow[]>());

  useEffect(() => {
    rowCacheRef.current = new Map();
  }, [payrollRecords, allOrders, producers, filterPeriods, payrollAddons, orderById]);

  const getRowsForProducer = useCallback(
    (name: string): ProducerFacingPayrollRow[] => {
      if (buildEagerly) {
        return rowsByProducer.get(name) ?? [];
      }
      const cached = rowCacheRef.current.get(name);
      if (cached) return cached;
      const rows = getProducerFacingPayrollRows(
        payrollRecords,
        allOrders,
        producers,
        name,
        filterPeriods,
        payrollAddons,
        orderById
      );
      // Keep at most two producers’ rows so a 1-year Send all cannot OOM.
      if (rowCacheRef.current.size >= 2) {
        const oldest = rowCacheRef.current.keys().next().value;
        if (oldest !== undefined) rowCacheRef.current.delete(oldest);
      }
      rowCacheRef.current.set(name, rows);
      return rows;
    },
    [
      buildEagerly,
      rowsByProducer,
      payrollRecords,
      allOrders,
      producers,
      filterPeriods,
      payrollAddons,
      orderById,
    ]
  );

  // Built rows per loaded producer, so a preview or file is built once.
  const builtRows = useMemo(
    () => new WeakMap<object, Map<string, ProducerFacingPayrollRow[]>>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild on scope change
    [producers, filterPeriods, payrollAddons]
  );

  /** Rows already built for a producer; never builds. */
  const peekRows = useCallback(
    (name: string) => {
      const data = producerData?.(name);
      return data ? builtRows.get(data)?.get(name) : undefined;
    },
    [producerData, builtRows]
  );

  // Through a ref: it changes whenever loaded data does, and the preview
  // loader below must not restart (after a failure, endlessly) when it does.
  const getRowsRef = useRef(getRowsForProducer);
  getRowsRef.current = getRowsForProducer;

  /** Every row of one producer, loading them first when needed. */
  const fetchRowsForProducer = useCallback(
    async (name: string): Promise<ProducerFacingPayrollRow[]> => {
      if (!loadProducer) return getRowsRef.current(name);
      const data = await loadProducer(name);
      // Keyed by name too: producers with no mixes share one empty object.
      let byName = builtRows.get(data);
      if (!byName) {
        byName = new Map();
        builtRows.set(data, byName);
      }
      let rows = byName.get(name);
      if (!rows) {
        await waitForPaint();
        rows = getProducerFacingPayrollRows(
          data.records,
          data.orders,
          producers,
          name,
          filterPeriods,
          payrollAddons
        );
        byName.set(name, rows);
      }
      return rows;
    },
    [
      loadProducer,
      builtRows,
      producers,
      filterPeriods,
      payrollAddons,
    ]
  );

  const scopedProducerNames = useMemo(() => {
    if (!buildEagerly) {
      // Parent already scoped to period mixes/VO — skip N× row builds for filter.
      return sortPayrollSendProducerNamesLean(producerNames, sortBy);
    }
    return sortPayrollSendProducerNames(
      producerNames.filter(
        (name) => (rowsByProducer.get(name)?.length ?? 0) > 0
      ),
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
  const statementCount = scopedProducerNames.length;
  const activeSendTargets = modalTargets ?? targetProducerNames;

  const activeProducerName = viewingAll
    ? scopedProducerNames[0] ?? ""
    : targetProducerNames[0] ?? "";

  const previewItems = useMemo<PayrollSendPreviewItem[]>(() => {
    // Keep the board light with stubs; once the mail modal opens, build real
    // rows + mix counts so tabs never show zeros.
    const leanPreview =
      !mailModalOpen && !buildEagerly && activeSendTargets.length > 3;
    return activeSendTargets.flatMap((producerName) => {
      const producer = resolveSendProducer(producerName, producers);
      if (!producer) return [];

      // Loaded a producer at a time: the modal builds the rows of the one it
      // shows, so opening it never waits on every producer.
      const rows =
        loadProducer || leanPreview ? [] : getRowsForProducer(producerName);
      const mixCount = loadProducer
        ? peekRows(producerName)?.length ??
          producerCounts?.get(producerName) ??
          0
        : rows.length;
      const draft = buildPayrollMailDraft(
        producer,
        mixCount,
        periodLabel,
        categoryLabel,
        emailTemplates.producer_payroll,
        rows.filter(isVoiceoverStatementRow).length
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
    peekRows,
    producerCounts,
    periodLabel,
    categoryLabel,
    emailTemplates.producer_payroll,
  ]);

  const resolveAttachmentRows = useCallback(
    (item: PayrollSendPreviewItem) =>
      peekRows(item.producerName) ?? getRowsForProducer(item.producerName),
    [peekRows, getRowsForProducer]
  );

  const hydratePreviewItem = useCallback(
    async (item: PayrollSendPreviewItem): Promise<PayrollSendPreviewItem> => {
      const producer = resolveSendProducer(item.producerName, producers);
      if (!producer) return item;
      await waitForPaint();
      const rows = await fetchRowsForProducer(item.producerName);
      return {
        ...item,
        rows,
        mixCount: rows.length,
        draft: buildPayrollMailDraft(
          producer,
          rows.length,
          periodLabel,
          categoryLabel,
          emailTemplates.producer_payroll,
          rows.filter(isVoiceoverStatementRow).length
        ),
      };
    },
    [
      producers,
      fetchRowsForProducer,
      periodLabel,
      categoryLabel,
      emailTemplates.producer_payroll,
    ]
  );

  const downloadTargets = useCallback(
    async (targets: string[]): Promise<boolean> => {
      if (targets.length === 0) {
        setFeedback({
          type: "warning",
          message: "No completed records found for the selected pay period.",
        });
        return false;
      }

      if (downloadingRef.current) return false;
      downloadingRef.current = true;
      setIsDownloading(true);
      setFeedback(null);
      setDownloadProgress({ done: 0, total: targets.length });
      try {
        // Built here from the same rows the table shows, so they always match.
        await waitForPaint();
        const buildExcel = async (name: string) =>
          generatePayrollExcelAttachment(await fetchRowsForProducer(name), {
            producerName: name,
            periodLabel,
          });
        if (targets.length === 1) {
          triggerStatementFileDownload(
            await packStatementFile(
              await buildExcel(targets[0]),
              statementExcelFilename(targets[0])
            )
          );
          return true;
        }
        const bundle = new StatementZipBundle();
        for (let i = 0; i < targets.length; i += 1) {
          await bundle.add(
            statementExcelFilename(targets[i]),
            await buildExcel(targets[i])
          );
          setDownloadProgress({ done: i + 1, total: targets.length });
          await yieldToBrowser();
        }
        triggerStatementFileDownload({
          bytes: bundle.build(),
          filename: `Payroll_Statements_${periodFileSlug}.zip`,
          contentType: ZIP_MIME,
        });
        return true;
      } catch (err) {
        setFeedback({
          type: "error",
          message: `Download failed: ${statementStorageFailureMessage(err)}`,
        });
        return false;
      } finally {
        downloadingRef.current = false;
        setIsDownloading(false);
        setDownloadProgress(null);
      }
    },
    [fetchRowsForProducer, periodLabel, periodFileSlug]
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
      { label: "Period", value: periodLabel },
      { label: "Mode", value: sendPeriodModeLabel(sendPeriod) },
      { label: "Producer", value: producerValue },
      {
        label: "Includes",
        value: sendPeriod.includePaid
          ? "Unpaid and paid mixes and voiceovers in period"
          : "Unpaid mixes and voiceovers in period",
      },
      { label: "Sort", value: sortLabel },
      {
        label: "Files",
        value:
          targetCount === 1
            ? "1 Excel file (zipped if over 1 MB)"
            : `1 zip with ${targetCount} Excel files`,
      },
    ];
  }, [
    viewingAll,
    targetCount,
    activeProducerName,
    sortBy,
    periodLabel,
    sendPeriod,
  ]);

  const sendStatementToProducer = useCallback(
    async (producerName: string): Promise<{
      mode: "link" | "attachment";
      sentAt?: string;
      rows: ProducerFacingPayrollRow[];
    }> => {
      const producer = resolveSendProducer(producerName, producers);
      if (!producer || !producerHasSendEmail(producer)) {
        throw new Error(
          `${producerName} has no email on file. Add it on the Producers page.`
        );
      }

      const rows = await fetchRowsForProducer(producerName);
      const mixCount = rows.length;
      const draft = buildPayrollMailDraft(
        producer,
        mixCount,
        periodLabel,
        categoryLabel,
        emailTemplates.producer_payroll,
        rows.filter(isVoiceoverStatementRow).length
      );
      const excelBytes = generatePayrollExcelAttachment(rows, {
        producerName,
        periodLabel,
      });

      const statement = {
        producer: producerName,
        row_ids: rows.map((row) => row.recId),
      };

      // Store the file first: the email only goes out once its link exists.
      let link: StatementFileLink | null = null;
      if (!storageUnavailableRef.current) {
        try {
          const file = await packStatementFile(
            excelBytes,
            draft.attachmentFilename,
            periodEndDate
          );
          link = await publishStatementFile(
            { kind: "payroll", producer: producerName, periodKey, file },
            token
          );
        } catch (err) {
          if (!(err instanceof StatementStorageUnavailableError)) throw err;
          storageUnavailableRef.current = true;
        }
      }

      if (link) {
        const download = {
          url: link.downloadUrl,
          filename: link.filename,
          expiresAt: link.expiresAt,
        };
        const sent = await sendGmailEmail(
          {
            to_email: draft.to,
            subject: draft.subject,
            body: renderPayrollMailPlainText(draft, rows, download),
            html_body: renderPayrollMailHtml(draft, rows, download),
            attachments: [],
            statement,
          },
          token
        );
        return { mode: "link", sentAt: sent.sent_at, rows };
      }

      // Server has no Storage keys yet: keep sends working with an attachment.
      const csvText = producerFacingPayrollRowsToCsv(rows);
      const csvFilename = draft.attachmentFilename.replace(
        /\.xlsx$/i,
        ".csv"
      ).replace(/\.xls$/i, ".csv");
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
          ? `\n\n(Attachment omitted — statement too large for email. A spreadsheet download was started in your browser.)\n`
          : attachment.mime_type === "text/csv"
            ? `\n\n(Full statement attached as CSV — Excel exceeded the email size limit.)\n`
            : "";

      if (attachment === null) {
        triggerExcelDownload(draft.attachmentFilename, excelBytes);
      }

      const sent = await sendGmailEmail(
        {
          to_email: draft.to,
          subject: draft.subject,
          body: `${renderPayrollMailPlainText(draft, rows)}${bodyNote}`,
          html_body: renderPayrollMailHtml(draft, rows),
          attachments: attachment
            ? [
                {
                  filename: attachment.filename,
                  content_base64: attachment.content_base64,
                  mime_type: attachment.mime_type,
                },
              ]
            : [],
          statement,
        },
        token
      );
      return { mode: "attachment", sentAt: sent.sent_at, rows };
    },
    [
      producers,
      fetchRowsForProducer,
      periodLabel,
      periodKey,
      periodEndDate,
      categoryLabel,
      token,
      emailTemplates.producer_payroll,
    ]
  );

  const handleSendTargets = useCallback(
    async (targets: string[]) => {
      if (!canSend || targets.length === 0 || sendingRef.current) return;
      sendingRef.current = true;

      setIsSending(true);
      setSendError(null);
      setFeedback(null);
      storageUnavailableRef.current = false;

      const sentNames: string[] = [];
      const failed: string[] = [];
      let attachmentCount = 0;

      try {
        setSendProgress({ done: 0, total: targets.length });
        for (let i = 0; i < targets.length; i += 1) {
          const targetName = targets[i];
          setSendProgress({ done: i, total: targets.length });
          try {
            const { mode, sentAt, rows } =
              await sendStatementToProducer(targetName);
            if (mode === "attachment") attachmentCount += 1;
            markStatementRowsSent(
              targetName,
              rows.map((row) => row.recId),
              sentAt
            );
            sentNames.push(targetName);
          } catch (sendErr) {
            const message =
              sendErr instanceof ApiClientError
                ? sendErr.message
                : sendErr instanceof Error
                  ? sendErr.message
                  : "Email could not be sent.";
            failed.push(`${targetName}: ${message}`);
          }
          if (i < targets.length - 1) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, 150);
            });
          }
        }
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Statements could not be prepared.";
        setSendError(message);
      } finally {
        setSendProgress(null);
        setIsSending(false);
        sendingRef.current = false;
      }

      const attachmentNote =
        attachmentCount > 0
          ? ` File storage is not set up on the server, so ${attachmentCount} went as attachments.`
          : "";
      if (failed.length === 0 && sentNames.length > 0) {
        const summary =
          sentNames.length === 1
            ? `Statement sent to ${sentNames[0]}.`
            : `Statements sent to ${sentNames.length} editors separately.`;
        setSent(true);
        setSentSummary(`${summary}${attachmentNote}`);
      } else if (sentNames.length === 0 && failed.length > 0) {
        setSendError(failed.join(" "));
      } else if (failed.length > 0) {
        setSendError(`Sent ${sentNames.length} of ${targets.length}. ${failed.join(" ")}`);
        setSentSummary(
          `Sent ${sentNames.length} of ${targets.length} statements.${attachmentNote}`
        );
      }
    },
    [
      canSend,
      sendPeriod,
      token,
      sendStatementToProducer,
      user?.id,
    ]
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

  const downloadLabel = viewingAll ? "Download all" : "Download";
  const sendLabel = viewingAll ? "Send all" : "Send";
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

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {canExport ? (
          <div className="mb-3 shrink-0 space-y-2 border-b border-brand-line/60 pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
                  Results for {sendPeriodModeLabel(sendPeriod)} only
                  {sendPeriod.mode === "year"
                    ? sendPeriod.includePaid
                      ? " · unpaid and paid mixes"
                      : " · unpaid mixes"
                    : ""}
                </p>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  {periodWeekLines.map((line) => (
                    <h2
                      key={line.label}
                      className="flex flex-wrap items-baseline gap-x-1.5 text-[13px] font-semibold tracking-[-0.01em] text-brand-ink"
                    >
                      <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-brand-ink-tertiary">
                        {line.label}
                      </span>
                      <span>{line.range}</span>
                    </h2>
                  ))}
                </div>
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
                  {isSending && sendProgressLabel ? sendProgressLabel : sendLabel}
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
                {statementCount}
              </span>{" "}
              of{" "}
              <span className="font-semibold tabular-nums text-brand-ink">
                {categoryEditorCount}
              </span>{" "}
              {categoryLabel ? `${categoryLabel} producers` : "producers"} have
              statements in this period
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
                  to send statements directly.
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
            <ProducerStatementPreview
              embedded
              sendLayout={sendLayout}
              selectedProducer={viewingAll ? "all" : selectedSendEditor}
              onProducerChange={() => {}}
              filterPeriods={filterPeriods}
              periodLabel={periodLabel}
              allowedProducerNames={targetProducerNames}
              payrollRecords={payrollRecords}
              allOrders={allOrders}
              producers={producers}
              payrollAddons={payrollAddons}
              sortBy={sortBy}
              hiddenColumns={hiddenColumns}
              deferRows={!buildEagerly}
              isProducerReady={isProducerReady}
              requestProducers={requestProducers}
              producerError={producerError}
              onRetryProducer={onRetryProducer}
              onSendToProducer={(name) => openSendModalFor([name])}
              canSendToProducer={canSend && !isDownloading}
              isSending={isSending}
              sendDisabledReason={
                isViewOnly
                  ? "View-only users cannot send email"
                  : loadingGmail
                    ? "Checking the Gmail connection…"
                    : !gmailConnected
                      ? "Connect Gmail in Settings first"
                      : undefined
              }
            />
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-brand-warning/25 bg-brand-warning/8 px-3.5 py-3">
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-warning/15 text-brand-warning">
                <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              <div>
                <p className="text-[13px] font-semibold text-brand-ink">
                  No statements in this period
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-brand-ink-secondary">
                  Nothing matched{" "}
                  <span className="font-semibold text-brand-ink">
                    {periodLabel}
                  </span>
                  . Go back and choose a different date range, or pick another
                  producer.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <SendDownloadConfirmModal
        open={downloadConfirmOpen}
        title={viewingAll ? "Download all statements?" : "Download statement?"}
        fileCount={targetCount}
        fileLabel={
          targetCount === 1 ? "1 Excel file" : `1 zip with ${targetCount} Excel files`
        }
        filters={downloadFilterLines}
        confirming={isDownloading}
        onClose={() => {
          if (!isDownloading) setDownloadConfirmOpen(false);
        }}
        onConfirm={() => {
          void confirmDownload();
        }}
      />

      <PayrollSendMailModal
        open={mailModalOpen}
        onClose={closeSendModal}
        items={previewItems}
        gmailFrom={gmailFrom}
        canSend={canSend && (modalTargets?.length ?? 0) > 0}
        isSending={isSending}
        sendProgressLabel={sendProgressLabel}
        onSend={handleConfirmSend}
        resolveAttachmentRows={resolveAttachmentRows}
        hydratePreviewItem={hydratePreviewItem}
        sendError={sendError}
        sent={sent}
        sentSummary={sentSummary}
        onDownloadStatement={async (producerName) => {
          const ok = await downloadTargets([producerName]);
          if (!ok) {
            throw new Error(
              "Could not download statement. Try again or use Download all."
            );
          }
        }}
      />
    </>
  );
}
