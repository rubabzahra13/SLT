"use client";

import { LoadError, LoadingState } from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import clsx from "clsx";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Send,
  User,
} from "lucide-react";
import type { MTDRecord, Order, Producer, PayrollAddon } from "@/types";
import { ProducerSelect } from "@/components/ui/ProducerSelect";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/context/AuthContext";
import { formatPrice } from "@/lib/data";
import {
  overlapsAnyStatementPeriod,
  type StatementDateRange,
} from "@/lib/date-filters";
import { datedExcelFilename, triggerExcelDownload } from "@/lib/csv-download";
import {
  getProducerFacingPayrollRows,
  isVoiceoverOnlyStatement,
  isVoiceoverStatementRow,
  type ProducerFacingPayrollRow,
  type ScheduleSendFormScope,
} from "@/lib/export-csv";
import { findProducerByAssignmentKey } from "@/lib/editor-assignment";
import { visibleStatementColumns } from "@/lib/statement-column-visibility";
import {
  statementSections,
  type StatementSection,
  type StatementSectionColumn,
} from "@/lib/statement-columns";
import { formatDisplayDateTime, portalIsoDate } from "@/lib/dates";
import type { MTDSortBy } from "@/lib/mtd-filters";
import {
  sortPayrollSendProducerEntries,
  sortPayrollSendProducerNamesLean,
} from "@/lib/payroll-send-sort";
import { generatePayrollExcelAttachment } from "@/lib/producer-payroll-mail";
import {
  producerStatementSendChipStatus,
  producerStatementSentAt,
  refreshStatementSends,
  statementSendsVersion,
  subscribePayrollStatementSent,
  type StatementRowSendStatus,
} from "@/lib/payroll-statement-sent";

type ProducerStatementPreviewProps = {
  selectedProducer: string;
  onProducerChange: (producer: string) => void;
  /** Union of pay windows from the Send period modal. */
  filterPeriods: StatementDateRange[];
  periodLabel?: string;
  payrollRecords: MTDRecord[];
  allOrders: Order[];
  producers: Producer[];
  payrollAddons?: PayrollAddon[];
  onBack?: () => void;
  embedded?: boolean;
  allowedProducerNames?: string[];
  sendLayout?: "together" | "separate";
  /** Per-producer send under each statement preview (Send tab). */
  onSendToProducer?: (producerName: string) => void;
  canSendToProducer?: boolean;
  isSending?: boolean;
  sendDisabledReason?: string;
  formScope?: ScheduleSendFormScope;
  sortBy?: MTDSortBy;
  /** Skip building every producer’s rows up front (1-year / large Send). */
  deferRows?: boolean;
  /** Columns hidden on screen. Files and emails ignore this. */
  hiddenColumns?: readonly string[];
  /** Rows load per producer: false until this producer's rows are in. */
  isProducerReady?: (name: string) => boolean;
  /** Ask the page to load these producers' rows. */
  requestProducers?: (names: readonly string[]) => void;
  /** Set when a producer's rows failed to load. */
  producerError?: (name: string) => string | undefined;
  onRetryProducer?: (name: string) => void;
};

function ProducerRowsLoading({
  error,
  onRetry,
}: {
  error?: string;
  onRetry?: () => void;
}) {
  return error ? (
    <LoadError
      className="py-8"
      message={`This statement could not be loaded: ${error}`}
      onRetry={onRetry}
    />
  ) : (
    <LoadingState className="py-8" message="Loading producer statement…" />
  );
}


function formatMixAndVoSummary(mixCount: number, voCount: number): string {
  const mixLabel = `${mixCount} mix${mixCount === 1 ? "" : "es"}`;
  if (voCount <= 0) return mixLabel;
  return `${mixLabel} · ${voCount} voiceover${voCount === 1 ? "" : "s"}`;
}

function StatementSendStatusChip({
  status,
  sentAt,
}: {
  status: StatementRowSendStatus | "mixed";
  sentAt: string | null;
}) {
  if (!status) return null;
  // Same clock and format as the Orders Timestamp column. Sends recorded before
  // times were kept have none.
  const sent = status !== "new" && (
    <span className="inline-flex shrink-0 items-center rounded-md bg-brand-success/12 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-brand-success ring-1 ring-inset ring-brand-success/25">
      {sentAt ? `Sent at ${formatDisplayDateTime(sentAt)}` : "Sent"}
    </span>
  );
  const fresh = status !== "sent" && (
    <span className="inline-flex shrink-0 items-center rounded-md bg-brand-blue/12 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-blue ring-1 ring-inset ring-brand-blue/25">
      New
    </span>
  );
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {sent}
      {fresh}
    </span>
  );
}

/** Same page size as Payroll producer tables — keeps DOM/CPU light on large statements. */
const STATEMENT_PREVIEW_PAGE_SIZE = 10;
/** Producer cards in Send “all together” list — keeps the page light at scale. */
const PRODUCERS_LIST_PAGE_SIZE = 10;
const NO_HIDDEN_COLUMNS: readonly string[] = [];

/** One compact box; Mix / VO tabs when both exist; 10 rows per page. */
function StatementPreviewTable({
  rows,
  producerName,
  hiddenColumns,
}: {
  rows: ProducerFacingPayrollRow[];
  producerName: string;
  hiddenColumns: readonly string[];
}) {
  const sections = useMemo(() => statementSections(rows), [rows]);
  const [activeSectionId, setActiveSectionId] = useState<"mixes" | "voiceovers">(
    "mixes"
  );

  useEffect(() => {
    setActiveSectionId("mixes");
  }, [producerName]);

  useEffect(() => {
    if (sections.some((section) => section.id === activeSectionId)) return;
    setActiveSectionId(sections[0]?.id ?? "mixes");
  }, [sections, activeSectionId]);

  const activeSection =
    sections.find((section) => section.id === activeSectionId) ?? sections[0];
  const showSectionSwitch = sections.length > 1;

  if (!activeSection) {
    return (
      <div className="dashboard-panel dashboard-panel-framed overflow-hidden rounded-2xl">
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
          <User className="h-7 w-7 text-brand-ink-tertiary/40" />
          <p className="text-[13px] font-semibold text-brand-ink">
            No completed mixes or voiceovers for this producer.
          </p>
        </div>
      </div>
    );
  }

  const columns =
    activeSection.id === "mixes"
      ? visibleStatementColumns(hiddenColumns)
      : activeSection.columns;

  return (
    <div className="dashboard-panel dashboard-panel-framed overflow-hidden rounded-2xl">
      {showSectionSwitch ? (
        <div className="flex items-center gap-1 border-b border-brand-line/70 bg-brand-surface/90 px-2 py-1.5">
          {sections.map((section) => {
            const selected = section.id === activeSection.id;
            const isVoiceovers = section.id === "voiceovers";
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSectionId(section.id)}
                className={clsx(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold transition",
                  selected
                    ? isVoiceovers
                      ? "bg-brand-blue/15 text-brand-blue ring-1 ring-inset ring-brand-blue/25"
                      : "bg-brand-orange-soft/70 text-brand-orange ring-1 ring-inset ring-brand-orange/30"
                    : "text-brand-ink-secondary hover:bg-brand-bg hover:text-brand-ink"
                )}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={2} />
                {section.title}
              </button>
            );
          })}
          <span className="ml-auto pr-1 text-[10px] font-medium text-brand-ink-tertiary">
            Matching Excel sheet
          </span>
        </div>
      ) : (
        <div
          className={clsx(
            "flex items-center gap-1.5 border-b border-brand-line/70 px-3 py-1.5",
            activeSection.id === "voiceovers"
              ? "bg-brand-blue/8"
              : "bg-brand-surface/90"
          )}
        >
          <FileSpreadsheet
            className={clsx(
              "h-3.5 w-3.5",
              activeSection.id === "voiceovers"
                ? "text-brand-blue"
                : "text-brand-orange"
            )}
          />
          <h4 className="text-[12px] font-bold tracking-wide text-brand-ink">
            {activeSection.title} · Matching Excel sheet
          </h4>
        </div>
      )}

      <StatementSectionTable
        key={`${producerName}-${activeSection.id}`}
        section={activeSection}
        columns={columns}
        producerName={producerName}
      />
    </div>
  );
}

function StatementSectionTable({
  section,
  columns,
  producerName,
}: {
  section: StatementSection;
  columns: readonly StatementSectionColumn[];
  producerName: string;
}) {
  const rows = section.rows;
  const [page, setPage] = useState(0);
  const totalPages = Math.max(
    1,
    Math.ceil(rows.length / STATEMENT_PREVIEW_PAGE_SIZE)
  );
  const safePage = Math.min(page, totalPages - 1);

  useEffect(() => {
    setPage(0);
  }, [producerName, rows.length, section.id]);

  const pageRows = useMemo(() => {
    const start = safePage * STATEMENT_PREVIEW_PAGE_SIZE;
    return rows.slice(start, start + STATEMENT_PREVIEW_PAGE_SIZE);
  }, [rows, safePage]);

  const rangeStart =
    rows.length === 0 ? 0 : safePage * STATEMENT_PREVIEW_PAGE_SIZE + 1;
  const rangeEnd = Math.min(
    rows.length,
    (safePage + 1) * STATEMENT_PREVIEW_PAGE_SIZE
  );
  const showPager = rows.length > STATEMENT_PREVIEW_PAGE_SIZE;

  return (
    <>
      <div className="overflow-x-auto scrollbar-hide">
        <table
          className={`w-full border-collapse text-left ${
            columns.length < 8 ? "min-w-[720px]" : "min-w-[1500px]"
          }`}
        >
          <thead>
            <tr className="table-header-row border-b border-brand-line/70 bg-brand-bg/80">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className="table-header-cell whitespace-nowrap px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-ink-secondary"
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-line/50 bg-white">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(columns.length, 1)}
                  className="px-4 py-8 text-center text-brand-ink-secondary"
                >
                  <div className="flex flex-col items-center justify-center gap-2">
                    <User className="h-7 w-7 text-brand-ink-tertiary/40" />
                    <p className="text-[13px] font-semibold text-brand-ink">
                      No rows in this sheet.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => {
                const start = safePage * STATEMENT_PREVIEW_PAGE_SIZE;
                return (
                  <tr
                    key={section.rowIds[start + idx] || start + idx}
                    className="transition-colors hover:bg-brand-orange-soft/20"
                  >
                    {columns.map((col) => {
                      const val = row[col.key] ?? "";
                      const isTotalCol =
                        col.key === "totalPayout" || col.key === "amount";
                      const isProgramCol = col.key === "programName";

                      return (
                        <td
                          key={col.key}
                          className={`whitespace-nowrap px-2.5 py-1.5 text-[12px] leading-snug ${
                            isTotalCol
                              ? "font-bold tabular-nums text-brand-success"
                              : isProgramCol
                                ? "font-semibold text-brand-ink"
                                : "text-brand-ink-secondary"
                          }`}
                        >
                          {val}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showPager ? (
        <div className="flex items-center justify-between gap-3 border-t border-brand-line/70 bg-brand-surface/50 px-3 py-2">
          <p className="text-[11px] font-medium text-brand-ink-tertiary">
            {rangeStart}–{rangeEnd} of {rows.length}
          </p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
            <span className="min-w-[4rem] text-center text-[11px] font-semibold tabular-nums text-brand-ink-secondary">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() =>
                setPage((p) => Math.min(totalPages - 1, p + 1))
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
              aria-label="Next page"
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

type PreviewSummary = {
  name: string;
  mixCount: number;
  voiceoverCount: number;
  total: number;
  producerObj: Producer | undefined;
  rows: ProducerFacingPayrollRow[];
  deferred: boolean;
};

export function ProducerStatementPreview({
  selectedProducer,
  onProducerChange,
  filterPeriods,
  periodLabel,
  payrollRecords,
  allOrders,
  producers,
  payrollAddons = [],
  onBack,
  embedded = false,
  allowedProducerNames,
  sendLayout = "separate",
  onSendToProducer,
  canSendToProducer = false,
  isSending = false,
  sendDisabledReason,
  formScope,
  sortBy = "newest",
  deferRows = false,
  hiddenColumns = NO_HIDDEN_COLUMNS,
  isProducerReady,
  requestProducers,
  producerError,
  onRetryProducer,
}: ProducerStatementPreviewProps) {
  const ready = useCallback(
    (name: string) => !isProducerReady || isProducerReady(name),
    [isProducerReady]
  );
  const { user } = useAuth();
  const sentEpoch = useSyncExternalStore(
    subscribePayrollStatementSent,
    statementSendsVersion,
    () => 0
  );
  useEffect(() => {
    // Keep what is on screen if this fails; sends still mark themselves.
    refreshStatementSends().catch(() => {});
  }, []);
  const [activeTabProducer, setActiveTabProducer] = useState("");
  /** null = not initialized yet; treat every card as collapsed until names settle. */
  /** Which page of cards the open/closed state was set for. */
  const [collapsedFor, setCollapsedFor] = useState<string | null>(null);
  const [collapsedProducers, setCollapsedProducers] = useState<Set<string> | null>(
    null
  );
  const [loadedRowsByName, setLoadedRowsByName] = useState<
    Map<string, ProducerFacingPayrollRow[]>
  >(() => new Map());

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const order of allOrders) {
      if (order.id) map.set(order.id, order);
      if (order.uuid) map.set(order.uuid, order);
      if (order.legacyId) map.set(order.legacyId, order);
    }
    return map;
  }, [allOrders]);

  const buildRowsFor = useCallback(
    (name: string): ProducerFacingPayrollRow[] =>
      getProducerFacingPayrollRows(
        payrollRecords,
        allOrders,
        producers,
        name,
        filterPeriods,
        payrollAddons,
        orderById,
        formScope
      ),
    [
      payrollRecords,
      allOrders,
      producers,
      filterPeriods,
      payrollAddons,
      orderById,
      formScope,
    ]
  );

  // Data identity for cache invalidation — avoid wiping on referential churn alone.
  const payrollRecordsKey = `${payrollRecords.length}:${payrollRecords[0]?.id ?? ""}:${payrollRecords[payrollRecords.length - 1]?.id ?? ""}`;
  const payrollAddonsKey = `${payrollAddons.length}:${payrollAddons[0]?.id ?? ""}:${payrollAddons[payrollAddons.length - 1]?.id ?? ""}`;
  const filterPeriodKey = filterPeriods
    .map((r) => `${r.start}|${r.end}`)
    .join(";");
  const formScopeKey = formScope
    ? `${formScope.form ?? ""}|${formScope.cheerSubtype ?? ""}|${formScope.danceSubtype ?? ""}`
    : "";

  const activeProducerSummaries = useMemo((): PreviewSummary[] => {
    const allowed =
      allowedProducerNames && allowedProducerNames.length > 0
        ? new Set(allowedProducerNames.map((name) => name.toUpperCase()))
        : null;

    if (deferRows && allowedProducerNames && allowedProducerNames.length > 0) {
      const ordered = sortPayrollSendProducerNamesLean(
        allowedProducerNames,
        sortBy
      );
      return ordered.map((name) => {
        const rows = loadedRowsByName.get(name) ?? [];
        const loaded = loadedRowsByName.has(name);
        const producerObj =
          producers.find(
            (p) => p.name.toUpperCase() === name.toUpperCase() || p.id === name
          ) || findProducerByAssignmentKey(name, producers);
        return {
          name,
          mixCount: loaded
            ? rows.filter((row) => !isVoiceoverStatementRow(row)).length
            : 0,
          voiceoverCount: loaded
            ? rows.filter(isVoiceoverStatementRow).length
            : 0,
          total: loaded
            ? rows.reduce((sum, row) => sum + row.rawTotalPayout, 0)
            : 0,
          producerObj,
          rows,
          deferred: !loaded,
        };
      });
    }

    const dateMatching = payrollRecords.filter((rec) => {
      const recStart = rec.completedAt || rec.mixStartDate || "";
      const recEnd = rec.completedAt || rec.mixEndDate || rec.mixStartDate || "";
      return overlapsAnyStatementPeriod(recStart, recEnd, filterPeriods);
    });

    const payoutByProducer = new Map<string, number>();

    for (const rec of dateMatching) {
      if (!rec.assignedProducer) continue;
      const prodObj = findProducerByAssignmentKey(rec.assignedProducer, producers);
      const name = prodObj?.name || rec.assignedProducer;
      if (!name) continue;
      payoutByProducer.set(name, (payoutByProducer.get(name) ?? 0) + 1);
    }

    // Include VO-only producers who have no mix rows in this period
    for (const addon of payrollAddons) {
      if (addon.addonType !== "voiceover") continue;
      const day = portalIsoDate(addon.createdAt);
      if (!overlapsAnyStatementPeriod(day, day, filterPeriods)) continue;
      const prodObj =
        (addon.producerId
          ? producers.find((p) => p.id === addon.producerId)
          : undefined) ||
        findProducerByAssignmentKey(addon.producerInitials, producers);
      const name = prodObj?.name || addon.producerInitials?.trim();
      if (!name) continue;
      if (!payoutByProducer.has(name)) {
        payoutByProducer.set(name, 0);
      }
    }

    const summaries = Array.from(payoutByProducer.entries())
      .map(([name, mixCount]) => {
        const rows = buildRowsFor(name);
        const voiceoverCount = rows.filter(isVoiceoverStatementRow).length;
        const total = rows.reduce((sum, row) => sum + row.rawTotalPayout, 0);
        const producerObj =
          producers.find(
            (p) => p.name.toUpperCase() === name.toUpperCase() || p.id === name
          ) || findProducerByAssignmentKey(name, producers);
        return {
          name,
          mixCount,
          voiceoverCount,
          total,
          producerObj,
          rows,
          deferred: false,
        };
      })
      .filter((entry) => !allowed || allowed.has(entry.name.toUpperCase()))
      .filter((entry) => entry.rows.length > 0);
    return sortPayrollSendProducerEntries(summaries, sortBy);
  }, [
    deferRows,
    payrollRecords,
    producers,
    filterPeriods,
    allowedProducerNames,
    payrollAddons,
    sortBy,
    buildRowsFor,
    loadedRowsByName,
  ]);

  const activeProducersInPeriod = useMemo(
    () => activeProducerSummaries.map((entry) => entry.name),
    [activeProducerSummaries]
  );

  const producerNamesKey = activeProducersInPeriod.join("|");

  const [producersPage, setProducersPage] = useState(0);
  const producersTotalPages = Math.max(
    1,
    Math.ceil(activeProducerSummaries.length / PRODUCERS_LIST_PAGE_SIZE)
  );
  const safeProducersPage = Math.min(producersPage, producersTotalPages - 1);
  const pagedProducerSummaries = useMemo(() => {
    const start = safeProducersPage * PRODUCERS_LIST_PAGE_SIZE;
    return activeProducerSummaries.slice(
      start,
      start + PRODUCERS_LIST_PAGE_SIZE
    );
  }, [activeProducerSummaries, safeProducersPage]);
  const pagedProducerNames = useMemo(
    () => pagedProducerSummaries.map((entry) => entry.name),
    [pagedProducerSummaries]
  );
  const pagedProducerNamesKey = pagedProducerNames.join("|");
  const producersRangeStart =
    activeProducerSummaries.length === 0
      ? 0
      : safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + 1;
  const producersRangeEnd = Math.min(
    activeProducerSummaries.length,
    (safeProducersPage + 1) * PRODUCERS_LIST_PAGE_SIZE
  );
  const showProducersPager =
    activeProducerSummaries.length > PRODUCERS_LIST_PAGE_SIZE;

  useEffect(() => {
    setProducersPage(0);
  }, [producerNamesKey]);

  useEffect(() => {
    if (!embedded || sendLayout !== "together") return;
    // First producer on the current page starts expanded.
    const names = pagedProducerNamesKey
      ? pagedProducerNamesKey.split("|").filter(Boolean)
      : [];
    setCollapsedProducers(new Set(names.slice(1)));
    setCollapsedFor(pagedProducerNamesKey);
  }, [embedded, sendLayout, pagedProducerNamesKey]);

  const isProducerCollapsed = useCallback(
    (name: string) =>
      collapsedProducers === null ? true : collapsedProducers.has(name),
    [collapsedProducers]
  );

  const loadRowsForNames = useCallback(
    (names: string[], opts?: { replace?: boolean; capCache?: boolean }) => {
      if (!deferRows || names.length === 0) return;
      const waiting = names.filter((name) => !ready(name));
      if (waiting.length > 0) requestProducers?.(waiting);
      // Rows not in yet are built when they land (this runs again then).
      names = names.filter((name) => ready(name));
      const replace = opts?.replace === true;
      const capCache = opts?.capCache === true;
      setLoadedRowsByName((prev) => {
        const next = replace
          ? new Map<string, ProducerFacingPayrollRow[]>()
          : new Map(prev);
        let changed = replace;
        for (const name of names) {
          if (!replace && next.has(name)) continue;
          if (capCache && next.size >= 3) {
            const oldest = next.keys().next().value;
            if (oldest !== undefined) next.delete(oldest);
          }
          next.set(name, buildRowsFor(name));
          changed = true;
        }
        return changed ? next : prev;
      });
    },
    [deferRows, buildRowsFor, ready, requestProducers]
  );

  const ensureRowsLoaded = useCallback(
    (name: string, opts?: { capCache?: boolean }) => {
      loadRowsForNames([name], { capCache: opts?.capCache !== false });
    },
    [loadRowsForNames]
  );

  // Keep expanded cards filled after VO/addon/board refreshes (was wiping to empty
  // tables and looking like a leftover 2-week filter).
  useEffect(() => {
    if (!deferRows || sendLayout !== "together") return;
    if (collapsedProducers === null) return;
    // Until the default is applied every card looks open, which would load
    // every producer at once.
    if (embedded && collapsedFor !== pagedProducerNamesKey) return;
    // This page only: cards on other pages are not on screen.
    const expanded = pagedProducerNames.filter(
      (name) => !collapsedProducers.has(name)
    );
    if (expanded.length === 0) {
      setLoadedRowsByName(new Map());
      return;
    }
    loadRowsForNames(expanded, { replace: true });
    // Intentionally keyed by data identity + expand set, not array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable keys above
  }, [
    deferRows,
    sendLayout,
    filterPeriodKey,
    payrollRecordsKey,
    payrollAddonsKey,
    formScopeKey,
    producerNamesKey,
    collapsedProducers,
    loadRowsForNames,
    embedded,
    collapsedFor,
    pagedProducerNamesKey,
  ]);

  const toggleProducerCollapsed = (name: string) => {
    const willExpand = isProducerCollapsed(name);
    setCollapsedProducers((prev) => {
      const base = prev ?? new Set(activeProducersInPeriod);
      const next = new Set(base);
      if (willExpand) next.delete(name);
      else next.add(name);
      return next;
    });
    if (willExpand) ensureRowsLoaded(name);
  };

  const anyProducerExpanded =
    pagedProducerNames.length > 0 &&
    pagedProducerNames.some((name) => !isProducerCollapsed(name));

  const expandAllProducers = useCallback(() => {
    setCollapsedProducers(new Set());
    loadRowsForNames(pagedProducerNames, { replace: true });
  }, [pagedProducerNames, loadRowsForNames]);

  const collapseAllProducers = useCallback(() => {
    setCollapsedProducers(new Set(pagedProducerNames));
  }, [pagedProducerNames]);

  const toggleAllProducersCollapsed = useCallback(() => {
    if (anyProducerExpanded) {
      collapseAllProducers();
    } else {
      expandAllProducers();
    }
  }, [anyProducerExpanded, expandAllProducers, collapseAllProducers]);

  const currentProducerToView = useMemo(() => {
    if (selectedProducer !== "all") {
      const found = producers.find(
        (p) =>
          p.id === selectedProducer ||
          p.name.toUpperCase() === selectedProducer.toUpperCase()
      );
      return found ? found.name : selectedProducer;
    }
    if (activeTabProducer && activeProducersInPeriod.includes(activeTabProducer)) {
      return activeTabProducer;
    }
    return activeProducersInPeriod[0] || producers[0]?.name || "";
  }, [selectedProducer, activeTabProducer, activeProducersInPeriod, producers]);

  useEffect(() => {
    if (!deferRows || !currentProducerToView) return;
    if (
      sendLayout === "together" &&
      isProducerCollapsed(currentProducerToView)
    ) {
      return;
    }
    ensureRowsLoaded(currentProducerToView);
  }, [
    deferRows,
    currentProducerToView,
    sendLayout,
    isProducerCollapsed,
    ensureRowsLoaded,
  ]);

  // Reuse rows already built in activeProducerSummaries — don't rebuild.
  const currentRows = useMemo(() => {
    const cached = activeProducerSummaries.find(
      (entry) =>
        entry.name.toUpperCase() === currentProducerToView.toUpperCase()
    );
    if (cached && !cached.deferred) return cached.rows;
    if (deferRows && currentProducerToView) {
      return loadedRowsByName.get(currentProducerToView) ?? [];
    }
    if (!currentProducerToView) return [];
    return buildRowsFor(currentProducerToView);
  }, [
    activeProducerSummaries,
    currentProducerToView,
    deferRows,
    loadedRowsByName,
    buildRowsFor,
  ]);

  const currentProducerTotal = useMemo(() => {
    const cached = activeProducerSummaries.find(
      (entry) =>
        entry.name.toUpperCase() === currentProducerToView.toUpperCase()
    );
    if (cached && !cached.deferred) return cached.total;
    return currentRows.reduce((sum, row) => sum + row.rawTotalPayout, 0);
  }, [activeProducerSummaries, currentProducerToView, currentRows]);

  const currentProducerObj = useMemo(() => {
    return (
      producers.find(
        (p) =>
          p.name.toUpperCase() === currentProducerToView.toUpperCase() ||
          p.id.toUpperCase() === currentProducerToView.toUpperCase()
      ) || findProducerByAssignmentKey(currentProducerToView, producers)
    );
  }, [producers, currentProducerToView]);

  const resolveRowsForName = useCallback(
    (name: string): ProducerFacingPayrollRow[] => {
      const fromSummary = activeProducerSummaries.find(
        (entry) => entry.name === name && !entry.deferred
      );
      if (fromSummary) return fromSummary.rows;
      if (loadedRowsByName.has(name)) return loadedRowsByName.get(name) ?? [];
      return buildRowsFor(name);
    },
    [activeProducerSummaries, loadedRowsByName, buildRowsFor]
  );

  const handleDownloadCurrentProducer = () => {
    const rows = resolveRowsForName(currentProducerToView);
    triggerExcelDownload(
      datedExcelFilename(
        `Payroll_Producer_Statement_${currentProducerToView.replace(/\s+/g, "_")}`
      ),
      generatePayrollExcelAttachment(rows, {
        producerName: currentProducerToView,
      })
    );
  };

  const handleDownloadAllProducers = async () => {
    const targets =
      selectedProducer === "all"
        ? activeProducersInPeriod
        : [currentProducerToView];
    if (targets.length === 0) {
      if (typeof window !== "undefined") {
        alert("No completed records found for the selected pay period.");
      }
      return;
    }

    for (let i = 0; i < targets.length; i += 1) {
      const targetName = targets[i];
      const rows = resolveRowsForName(targetName);
      triggerExcelDownload(
        datedExcelFilename(
          `Payroll_Producer_Statement_${targetName.replace(/\s+/g, "_")}`
        ),
        generatePayrollExcelAttachment(rows, { producerName: targetName })
      );
      if (i < targets.length - 1) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 120);
        });
      }
    }
  };

  return (
    <div className={embedded ? "space-y-4" : "space-y-5 animate-fade-in px-6 py-6 lg:px-8"}>
      {!embedded ? (
        <>
          <div className="flex flex-col justify-between gap-4 border-b border-brand-line/70 pb-4 md:flex-row md:items-center">
            <div className="flex items-center gap-3">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-brand-line/80 bg-brand-elevated px-3 text-[13px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-orange/40 hover:bg-brand-orange-soft/35 hover:text-brand-orange focus:outline-none"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back to Payroll</span>
                </button>
              ) : null}
              <div>
                <h2 className="text-[20px] font-bold tracking-tight text-brand-ink">
                  Producer Statement Preview
                </h2>
                <p className="mt-0.5 text-[12px] text-brand-ink-secondary">
                  Exact on-screen preview of the statement sent to the producer.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadCurrentProducer}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/80 bg-brand-elevated px-3.5 text-[12px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line-strong hover:bg-brand-bg"
              >
                <Download className="h-4 w-4 text-brand-ink-secondary" />
                <span>Export Statement</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadAllProducers}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-cta px-4 text-[12px] font-semibold text-brand-cta-text shadow-sm transition hover:bg-brand-cta-hover active:scale-[0.98]"
              >
                <Send className="h-4 w-4" />
                <span>
                  {selectedProducer === "all"
                    ? "Send to All (Download Files)"
                    : "Send Statement (Download)"}
                </span>
              </button>
            </div>
          </div>

          <div className="dashboard-panel relative z-20 !overflow-visible flex flex-col justify-between gap-4 rounded-2xl border border-brand-line/70 bg-brand-surface/90 p-4 shadow-sm md:flex-row md:items-center">
            <div className="flex flex-wrap items-center gap-3">
              <ProducerSelect
                producers={producers}
                value={selectedProducer}
                onChange={(val) => {
                  onProducerChange(val);
                  if (val !== "all") setActiveTabProducer("");
                }}
                label="Producer:"
                allLabel="All producers"
                searchable
                searchPlaceholder="Search producers…"
              />

              {periodLabel ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-[12px] font-semibold text-brand-ink-secondary">
                    Payroll period
                  </span>
                  <span className="truncate text-[12px] font-medium text-brand-ink">
                    {periodLabel}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {selectedProducer === "all" && activeProducersInPeriod.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold uppercase tracking-wider text-brand-ink-tertiary">
                  Active Producer Statements ({activeProducersInPeriod.length})
                </h3>
              </div>

              <div className="flex flex-wrap gap-2">
                {activeProducerSummaries.map(
                  ({ name, mixCount, voiceoverCount, producerObj }) => {
                  const isSelected =
                    currentProducerToView.toUpperCase() === name.toUpperCase();
                  const dotColor = producerObj?.color || "#94a3b8";

                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setActiveTabProducer(name)}
                      className={clsx(
                        "flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px] font-medium shadow-sm transition",
                        isSelected
                          ? "border-brand-orange/60 bg-brand-orange-soft/40 text-brand-ink ring-2 ring-brand-orange/20"
                          : "border-brand-line/70 bg-brand-surface text-brand-ink-secondary hover:border-brand-line-strong hover:bg-brand-bg"
                      )}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                        style={{ backgroundColor: dotColor }}
                        aria-hidden="true"
                      />
                      <span className="font-semibold text-brand-ink">{name}</span>
                      <span className="rounded bg-black/5 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-brand-ink-secondary">
                        {formatMixAndVoSummary(mixCount, voiceoverCount)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="dashboard-panel flex flex-col justify-between gap-4 rounded-2xl border border-brand-line/70 bg-gradient-to-r from-brand-surface to-brand-bg/80 p-5 shadow-sm md:flex-row md:items-center">
            <div className="flex items-center gap-3.5">
              <Avatar producer={currentProducerObj} name={currentProducerToView} size="md" />
              <div>
                <h3 className="text-[16px] font-bold text-brand-ink">
                  {currentProducerToView}&apos;s Payroll Statement
                </h3>
                <p className="mt-0.5 text-[12px] text-brand-ink-secondary">
                  Previewing payout statement
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 rounded-xl border border-brand-line/60 bg-brand-surface/90 px-4 py-2.5 shadow-sm">
              <div className="text-right">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-brand-ink-tertiary">
                  Total Payout
                </span>
                <span className="text-[20px] font-extrabold tabular-nums text-brand-success">
                  {formatPrice(currentProducerTotal)}
                </span>
              </div>
              <div className="h-8 w-px bg-brand-line/70" />
              <div className="text-right">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-brand-ink-tertiary">
                  Completed Mixes
                </span>
                <span className="text-[18px] font-bold tabular-nums text-brand-ink">
                  {currentRows.length}
                </span>
              </div>
            </div>
          </div>
        </>
      ) : null}

      <div className="min-h-0 space-y-4">
        {embedded && sendLayout === "together" ? (
          <>
            {showProducersPager || pagedProducerSummaries.length > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-line/70 bg-brand-surface/50 px-3 py-1.5">
                <p className="text-[11px] font-medium text-brand-ink-tertiary">
                  {showProducersPager
                    ? `Producers ${producersRangeStart}–${producersRangeEnd} of ${activeProducerSummaries.length}`
                    : `${activeProducerSummaries.length} producer${
                        activeProducerSummaries.length === 1 ? "" : "s"
                      }`}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pagedProducerSummaries.length > 1 ? (
                    <button
                      type="button"
                      onClick={toggleAllProducersCollapsed}
                      className="inline-flex h-8 items-center rounded-lg border border-brand-line/60 bg-white px-3 text-[12px] font-semibold text-brand-ink-secondary shadow-sm transition hover:border-brand-line hover:bg-brand-bg hover:text-brand-ink"
                    >
                      {anyProducerExpanded ? "Collapse all" : "Expand all"}
                    </button>
                  ) : null}
                  {showProducersPager ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeProducersPage === 0}
                        onClick={() =>
                          setProducersPage((p) => Math.max(0, p - 1))
                        }
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
                        aria-label="Previous producers page"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      <span className="min-w-[4rem] text-center text-[11px] font-semibold tabular-nums text-brand-ink-secondary">
                        {safeProducersPage + 1} / {producersTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeProducersPage >= producersTotalPages - 1}
                        onClick={() =>
                          setProducersPage((p) =>
                            Math.min(producersTotalPages - 1, p + 1)
                          )
                        }
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
                        aria-label="Next producers page"
                      >
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
            {pagedProducerSummaries.map(
            (
              {
                name,
                mixCount,
                voiceoverCount,
                producerObj,
                rows,
                deferred,
              },
              index
            ) => {
            const isCollapsed = isProducerCollapsed(name);
            const displayIndex =
              safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + index + 1;
            void sentEpoch;
            const sendChipStatus = producerStatementSendChipStatus(
              user?.id,
              name,
              rows.map((row) => row.recId)
            );
            const sentAt = producerStatementSentAt(
              name,
              rows.map((row) => row.recId)
            );

            return (
              <section
                key={name}
                className="overflow-hidden rounded-2xl border border-brand-line/70 bg-brand-surface/90 shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => toggleProducerCollapsed(name)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-brand-bg/50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={clsx(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold tabular-nums tracking-tight ring-1 ring-inset transition",
                        !isCollapsed
                          ? "bg-brand-orange-soft/55 text-brand-orange ring-brand-orange/30"
                          : "bg-brand-bg/90 text-brand-ink-tertiary ring-brand-line/55"
                      )}
                      aria-hidden
                    >
                      {String(displayIndex).padStart(2, "0")}
                    </span>
                    <Avatar producer={producerObj} name={name} size="md" />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <h3 className="truncate text-[15px] font-bold text-brand-ink">
                          {name}
                        </h3>
                        <StatementSendStatusChip status={sendChipStatus} sentAt={sentAt} />
                      </div>
                      <p className="text-[12px] text-brand-ink-secondary">
                        {deferred
                          ? isCollapsed
                            ? "Expand to load statement"
                            : producerError?.(name) && !ready(name)
                              ? "Statement not loaded"
                              : "Loading statement…"
                          : formatMixAndVoSummary(mixCount, voiceoverCount)}
                      </p>
                    </div>
                  </div>
                  <ChevronDown
                    className={clsx(
                      "h-4 w-4 shrink-0 text-brand-ink-tertiary transition-transform duration-200",
                      !isCollapsed && "rotate-180"
                    )}
                    strokeWidth={2}
                    aria-hidden
                  />
                </button>
                {!isCollapsed ? (
                  <div className="border-t border-brand-line/60 px-2.5 pb-2.5 pt-2">
                    {ready(name) ? (
                      <StatementPreviewTable
                        hiddenColumns={hiddenColumns}
                        rows={rows}
                        producerName={name}
                      />
                    ) : (
                      <ProducerRowsLoading
                        error={producerError?.(name)}
                        onRetry={() => onRetryProducer?.(name)}
                      />
                    )}
                    {onSendToProducer ? (
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <StatementSendStatusChip status={sendChipStatus} sentAt={sentAt} />
                        <button
                          type="button"
                          onClick={() => onSendToProducer(name)}
                          disabled={!canSendToProducer || isSending}
                          title={sendDisabledReason}
                          className={clsx(
                            "inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold transition active:scale-[0.98]",
                            canSendToProducer
                              ? "bg-brand-signature text-white hover:bg-brand-signature/90"
                              : "cursor-not-allowed bg-brand-signature/45 text-white/90"
                          )}
                        >
                          <Send className="h-3.5 w-3.5" strokeWidth={2} />
                          Send to {name}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          }
          )}
          </>
        ) : (
          <>
            <div className="dashboard-panel flex items-center justify-between gap-4 rounded-2xl border border-brand-line/70 bg-brand-surface/90 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar
                  producer={currentProducerObj}
                  name={currentProducerToView}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <h3 className="truncate text-[15px] font-bold text-brand-ink">
                      {currentProducerToView}
                    </h3>
                    <StatementSendStatusChip
                      status={(() => {
                        void sentEpoch;
                        return producerStatementSendChipStatus(
                          user?.id,
                          currentProducerToView,
                          currentRows.map((row) => row.recId)
                        );
                      })()}
                      sentAt={producerStatementSentAt(
                        currentProducerToView,
                        currentRows.map((row) => row.recId)
                      )}
                    />
                  </div>
                  <p className="text-[12px] text-brand-ink-secondary">
                    {formatMixAndVoSummary(
                      currentRows.filter((r) => !isVoiceoverStatementRow(r))
                        .length,
                      currentRows.filter(isVoiceoverStatementRow).length
                    )}
                  </p>
                </div>
              </div>
            </div>
            {ready(currentProducerToView) ? (
              <StatementPreviewTable
                hiddenColumns={hiddenColumns}
                rows={currentRows}
                producerName={currentProducerToView}
              />
            ) : (
              <ProducerRowsLoading
                error={producerError?.(currentProducerToView)}
                onRetry={() => onRetryProducer?.(currentProducerToView)}
              />
            )}
            {embedded && onSendToProducer && currentProducerToView ? (
              <div className="flex items-center justify-end gap-2">
                {/* sentEpoch: re-read localStorage after a successful send */}
                <StatementSendStatusChip
                  status={(() => {
                    void sentEpoch;
                    return producerStatementSendChipStatus(
                      user?.id,
                      currentProducerToView,
                      currentRows.map((row) => row.recId)
                    );
                  })()}
                  sentAt={producerStatementSentAt(
                    currentProducerToView,
                    currentRows.map((row) => row.recId)
                  )}
                />
                <button
                  type="button"
                  onClick={() => onSendToProducer(currentProducerToView)}
                  disabled={!canSendToProducer || isSending}
                  title={sendDisabledReason}
                  className={clsx(
                    "inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold transition active:scale-[0.98]",
                    canSendToProducer
                      ? "bg-brand-signature text-white hover:bg-brand-signature/90"
                      : "cursor-not-allowed bg-brand-signature/45 text-white/90"
                  )}
                >
                  <Send className="h-3.5 w-3.5" strokeWidth={2} />
                  Send to {currentProducerToView}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
