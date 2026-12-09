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
  assembleStatementFiles,
  type AssembledStatementItem,
} from "@/lib/api/statement-assemble";
import {
  isStatementStorageFallbackable,
  publishStatementFile,
  StatementStorageUnavailableError,
  statementStorageFailureMessage,
  type StatementFileLink,
} from "@/lib/api/statement-files";
import { datedExcelFilename, triggerExcelDownload } from "@/lib/csv-download";
import {
  getProducerFacingPayrollRows,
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
  shouldConfirmBulkStatementSend,
} from "@/lib/statement-scale";
import {
  packStatementFile,
  StatementZipBundle,
  statementPeriodEndDate,
  statementPeriodFileSlug,
  statementPeriodKey,
  triggerStatementFileDownload,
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

/** Always assemble via Storage so 2-week and 1-year share one safe path. */
function periodBounds(period: SendPeriodSelection): {
  start: string;
  end: string;
  ranges: Array<{ start: string; end: string }>;
} | null {
  const valid = period.ranges.filter((r) => r.start && r.end);
  if (valid.length === 0) return null;
  return {
    start: valid[0].start,
    end: valid[valid.length - 1].end,
    ranges: valid.map((r) => ({ start: r.start, end: r.end })),
  };
}

function resolveSendProducer(
  name: string,
  producers: Producer[]
): Producer | undefined {
  // Statements may list full name or assignment initials (e.g. "DP").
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
  const buildEagerly = shouldBuildStatementRowsEagerly(producerNames.length);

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

      const rows = leanPreview ? [] : getRowsForProducer(producerName);
      const mixCount = leanPreview ? 0 : rows.length;
      const draft = buildPayrollMailDraft(
        producer,
        mixCount,
        periodLabel,
        categoryLabel,
        emailTemplates.producer_payroll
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
    periodLabel,
    categoryLabel,
    emailTemplates.producer_payroll,
  ]);

  const resolveAttachmentRows = useCallback(
    (item: PayrollSendPreviewItem) => getRowsForProducer(item.producerName),
    [getRowsForProducer]
  );

  const hydratePreviewItem = useCallback(
    (item: PayrollSendPreviewItem): PayrollSendPreviewItem => {
      if (item.rows.length > 0) return item;
      const producer = resolveSendProducer(item.producerName, producers);
      if (!producer) return item;
      const rows = getRowsForProducer(item.producerName);
      return {
        ...item,
        rows,
        mixCount: rows.length,
        draft: buildPayrollMailDraft(
          producer,
          rows.length,
          periodLabel,
          categoryLabel,
          emailTemplates.producer_payroll
        ),
      };
    },
    [
      producers,
      getRowsForProducer,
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

      setIsDownloading(true);
      setFeedback(null);
      setDownloadProgress({ done: 0, total: targets.length });
      try {
        const bounds = periodBounds(sendPeriod);
        if (!bounds) {
          throw new Error("Choose a pay period before downloading.");
        }
        // Server rebuilds only stale months (clipped to exact ranges), zips, returns link.
        const assembled = await assembleStatementFiles(
          {
            producers: targets,
            start: bounds.start,
            end: bounds.end,
            ranges: bounds.ranges,
            bundle: targets.length > 1,
          },
          token
        );
        const url =
          assembled.bundle?.download_url ||
          assembled.items[0]?.download_url;
        if (!url) {
          throw new Error("Storage did not return a download link.");
        }
        window.location.assign(url);
        return true;
      } catch (err) {
        // Storage missing/full: fall back to browser build from loaded rows.
        if (isStatementStorageFallbackable(err) && targets.length > 0) {
          try {
            await yieldToBrowser();
            const buildExcel = (name: string) =>
              generatePayrollExcelAttachment(getRowsForProducer(name), {
                producerName: name,
                periodLabel,
              });
            if (targets.length === 1) {
              triggerStatementFileDownload(
                await packStatementFile(
                  buildExcel(targets[0]),
                  statementExcelFilename(targets[0])
                )
              );
              return true;
            }
            const bundle = new StatementZipBundle();
            for (let i = 0; i < targets.length; i += 1) {
              await bundle.add(
                statementExcelFilename(targets[i]),
                buildExcel(targets[i])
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
          } catch (fallbackErr) {
            setFeedback({
              type: "error",
              message: `Download failed: ${statementStorageFailureMessage(
                fallbackErr instanceof Error ? fallbackErr : err
              )}`,
            });
            return false;
          }
        }
        setFeedback({
          type: "error",
          message: `Download failed: ${statementStorageFailureMessage(err)}`,
        });
        return false;
      } finally {
        setIsDownloading(false);
        setDownloadProgress(null);
      }
    },
    [getRowsForProducer, periodLabel, periodFileSlug, sendPeriod, token]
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
      { label: "Includes", value: "Active mixes and voiceovers in period" },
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
    async (producerName: string): Promise<"link" | "attachment"> => {
      const producer = resolveSendProducer(producerName, producers);
      if (!producer || !producerHasSendEmail(producer)) {
        throw new Error(
          `${producerName} has no email on file. Add it on the Producers page.`
        );
      }

      const rows = getRowsForProducer(producerName);
      const mixCount = rows.length;
      const draft = buildPayrollMailDraft(
        producer,
        mixCount,
        periodLabel,
        categoryLabel,
        emailTemplates.producer_payroll
      );
      const excelBytes = generatePayrollExcelAttachment(rows, {
        producerName,
        periodLabel,
      });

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
        await sendGmailEmail(
          {
            to_email: draft.to,
            subject: draft.subject,
            body: renderPayrollMailPlainText(draft, rows, download),
            html_body: renderPayrollMailHtml(draft, rows, download),
            attachments: [],
          },
          token
        );
        return "link";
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

      await sendGmailEmail(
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
        },
        token
      );
      return "attachment";
    },
    [
      producers,
      getRowsForProducer,
      periodLabel,
      periodKey,
      periodEndDate,
      categoryLabel,
      token,
      emailTemplates.producer_payroll,
    ]
  );

  const sendAssembledLink = useCallback(
    async (item: AssembledStatementItem) => {
      const producer = resolveSendProducer(item.producer, producers);
      if (!producer || !producerHasSendEmail(producer)) {
        throw new Error(
          `${item.producer} has no email on file. Add it on the Producers page.`
        );
      }
      const draft = buildPayrollMailDraft(
        producer,
        item.mix_count,
        periodLabel,
        categoryLabel,
        emailTemplates.producer_payroll
      );
      const teaserRows = (item.teaser_rows ?? []).map((row) => ({
        completedDate: String(row.completedDate ?? ""),
        programName: String(row.programName ?? ""),
        category: String(row.category ?? ""),
        subtype: "",
        package: String(row.package ?? ""),
        timeLimit: "",
        voiceoverAddon: "",
        rushFee: "",
        danceExtraSongs: "",
        danceExtraSongTime: "",
        producerRate: "",
        voiceoverPayout: "",
        rushPayout: "",
        miscellaneousAdjustment: "",
        danceExtraSongsPayout: "",
        danceExtraSongTimePayout: "",
        totalPayout: String(row.totalPayout ?? ""),
        producerName: item.producer,
        voProducer: "",
        originalProducer: "",
        recId: String(row.recId ?? ""),
        rawTotalPayout: Number(row.rawTotalPayout) || 0,
      })) as ProducerFacingPayrollRow[];
      const download = {
        url: item.download_url,
        filename: item.filename,
        expiresAt: item.expires_at,
      };
      await sendGmailEmail(
        {
          to_email: draft.to,
          subject: draft.subject,
          body: renderPayrollMailPlainText(draft, teaserRows, download),
          html_body: renderPayrollMailHtml(draft, teaserRows, download),
          attachments: [],
        },
        token
      );
    },
    [
      producers,
      periodLabel,
      categoryLabel,
      emailTemplates.producer_payroll,
      token,
    ]
  );

  const handleSendTargets = useCallback(
    async (targets: string[]) => {
      if (!canSend || targets.length === 0) return;

      setIsSending(true);
      setSendError(null);
      setFeedback(null);
      storageUnavailableRef.current = false;

      const sentNames: string[] = [];
      const failed: string[] = [];
      let attachmentCount = 0;

      try {
        const bounds = periodBounds(sendPeriod);
        if (!bounds) {
          throw new Error("Choose a pay period before sending.");
        }
        setSendProgress({ done: 0, total: targets.length });
        let assembled: Awaited<ReturnType<typeof assembleStatementFiles>> | null =
          null;
        try {
          assembled = await assembleStatementFiles(
            {
              producers: targets,
              start: bounds.start,
              end: bounds.end,
              ranges: bounds.ranges,
              bundle: false,
            },
            token
          );
        } catch (err) {
          if (!isStatementStorageFallbackable(err)) throw err;
          // Storage missing/full: fall back to per-producer browser upload/attach path.
        }

        if (!assembled) {
          for (let i = 0; i < targets.length; i += 1) {
            const targetName = targets[i];
            setSendProgress({ done: i, total: targets.length });
            try {
              const mode = await sendStatementToProducer(targetName);
              if (mode === "attachment") attachmentCount += 1;
              const rows = getRowsForProducer(targetName);
              markStatementRowsSent(
                user?.id,
                targetName,
                rows.map((row) => row.recId)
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
        } else {
          const byName = new Map(
            assembled.items.map((item) => [item.producer.toUpperCase(), item])
          );
          for (let i = 0; i < targets.length; i += 1) {
            const targetName = targets[i];
            setSendProgress({ done: i, total: targets.length });
            try {
              const item = byName.get(targetName.toUpperCase());
              if (!item?.download_url) {
                throw new Error("Statement file was not ready. Nothing was sent.");
              }
              await sendAssembledLink(item);
              markStatementRowsSent(
                user?.id,
                targetName,
                (item.teaser_rows ?? [])
                  .map((row) => String(row.recId ?? ""))
                  .filter(Boolean)
              );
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
            if (i < targets.length - 1) {
              await new Promise<void>((resolve) => {
                window.setTimeout(resolve, 150);
              });
            }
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
      sendAssembledLink,
      sendStatementToProducer,
      getRowsForProducer,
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
    if (
      typeof window !== "undefined" &&
      shouldConfirmBulkStatementSend(targetProducerNames.length)
    ) {
      const ok = window.confirm(
        `Send ${targetProducerNames.length} statements? Each producer gets an email with a 5-row preview and a link to download their full statement. Emails go one at a time.`
      );
      if (!ok) return;
    }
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
    : !gmailConnected
      ? "Connect Gmail in Settings first"
      : undefined;

  const downloadLabel = viewingAll ? "Download all" : "Download";
  const sendLabel = viewingAll ? "Send all" : "Send";
  const downloadBusyLabel =
    downloadProgress && downloadProgress.total > 1
      ? `Preparing ${downloadProgress.done}/${downloadProgress.total}…`
      : "Preparing file…";
  const sendProgressLabel =
    sendProgress && sendProgress.total > 1
      ? `Sending ${sendProgress.done + 1} of ${sendProgress.total}…`
      : null;

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {canExport ? (
          <div className="mb-4 shrink-0 space-y-3 border-b border-brand-line/60 pb-4">
            <div className="min-w-0 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
                Results for {sendPeriodModeLabel(sendPeriod)} only
              </p>
              <div className="space-y-1">
                {periodWeekLines.map((line) => (
                  <h2
                    key={line.label}
                    className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[15px] font-semibold tracking-[-0.01em] text-brand-ink"
                  >
                    <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-brand-ink-tertiary">
                      {line.label}
                    </span>
                    <span>{line.range}</span>
                  </h2>
                ))}
              </div>
              <p className="text-[12px] leading-relaxed text-brand-ink-secondary">
                Showing active mixes and VOs in this date range only.
                {!viewingAll && activeProducerName ? (
                  <>
                    {" "}
                    Viewing{" "}
                    <span className="font-semibold text-brand-ink">
                      {activeProducerName}
                    </span>
                    .
                  </>
                ) : null}
              </p>
            </div>

            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <p className="min-w-0 text-[12px] leading-relaxed text-brand-ink-secondary">
                <span className="font-semibold tabular-nums text-brand-orange">
                  {statementCount}
                </span>{" "}
                of{" "}
                <span className="font-semibold tabular-nums text-brand-ink">
                  {categoryEditorCount}
                </span>{" "}
                {categoryLabel
                  ? `${categoryLabel} producers`
                  : "producers"}{" "}
                have statements in this period.
              </p>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={isDownloading || isSending || targetCount === 0}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-line/80 bg-white px-3.5 text-[12px] font-semibold text-brand-ink transition hover:border-brand-orange/35 hover:text-brand-orange active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isDownloading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-orange" strokeWidth={2} />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-brand-orange" strokeWidth={2} />
                  )}
                  {isDownloading ? downloadBusyLabel : downloadLabel}
                  <span className="tabular-nums text-brand-ink-tertiary">({targetCount})</span>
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
                    "inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold transition active:scale-[0.98]",
                    canSend
                      ? "bg-brand-signature text-white hover:bg-brand-signature/90"
                      : "cursor-not-allowed bg-brand-signature/45 text-white/90"
                  )}
                >
                  {isSending ? (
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
              deferRows={!buildEagerly}
              onSendToProducer={(name) => openSendModalFor([name])}
              canSendToProducer={canSend}
              isSending={isSending}
              sendDisabledReason={
                isViewOnly
                  ? "View-only users cannot send email"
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
