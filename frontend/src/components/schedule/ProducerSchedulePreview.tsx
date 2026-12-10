"use client";

import { LoadError, LoadingState } from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Search,
  Send,
} from "lucide-react";
import clsx from "clsx";
import type { MTDRecord, Order, Producer } from "@/types";
import { ProducerSelect } from "@/components/ui/ProducerSelect";
import { Avatar } from "@/components/ui/Avatar";
import { matchesProducerSearch } from "@/lib/producers";
import { datedExcelFilename, triggerExcelDownload } from "@/lib/csv-download";
import {
  PRODUCER_SCHEDULE_COLUMNS,
  getProducerFacingScheduleRows,
  scheduleCellText,
  type ProducerFacingScheduleRow,
  type ScheduleSendFormScope,
} from "@/lib/export-csv";
import { findProducerByAssignmentKey } from "@/lib/editor-assignment";
import type { MTDSortBy } from "@/lib/mtd-filters";
import { generateScheduleExcelAttachment } from "@/lib/producer-schedule-mail";
import {
  sortScheduleSendProducerEntries,
  sortScheduleSendProducerNamesLean,
} from "@/lib/schedule-send-sort";

type ProducerSchedulePreviewProps = {
  selectedProducer: string;
  onProducerChange: (producer: string) => void;
  mtdRecords: MTDRecord[];
  allOrders: Order[];
  producers: Producer[];
  onBack?: () => void;
  embedded?: boolean;
  allowedProducerNames?: string[];
  sendLayout?: "together" | "separate";
  onViewingProducerChange?: (name: string) => void;
  filterPeriod?: { start: string; end: string };
  formScope?: ScheduleSendFormScope;
  sortBy?: MTDSortBy;
  /** Skip building every producer’s rows up front (large Send scopes). */
  deferRows?: boolean;
  onSendToProducer?: (producerName: string) => void;
  canSendToProducer?: boolean;
  isSending?: boolean;
  sendDisabledReason?: string;
  /** Screen only: files and emails always carry every column. */
  hiddenColumns?: readonly string[];
  /** Rows load per producer: false until this producer's rows are in. */
  isProducerReady?: (name: string) => boolean;
  /** Ask the page to load these producers' rows. */
  requestProducers?: (names: readonly string[]) => void;
  /** Set when a producer's rows failed to load. */
  producerError?: (name: string) => string | undefined;
  onRetryProducer?: (name: string) => void;
  /** Build one producer's rows from their own data (per-producer loading). */
  buildRowsForProducer?: (name: string) => ProducerFacingScheduleRow[];
};

function ScheduleRowsLoading({
  error,
  onRetry,
}: {
  error?: string;
  onRetry?: () => void;
}) {
  return error ? (
    <LoadError
      className="py-8"
      message={`This schedule could not be loaded: ${error}`}
      onRetry={onRetry}
    />
  ) : (
    <LoadingState className="py-8" message="Loading producer schedule…" />
  );
}

/** Same page size as Payroll / Send statement tables. */
const SCHEDULE_PREVIEW_PAGE_SIZE = 10;
/** Producer cards in Send “all together” list — keeps the page light at scale. */
const PRODUCERS_LIST_PAGE_SIZE = 10;
const NO_HIDDEN_COLUMNS: readonly string[] = [];

function SchedulePreviewTable({
  rows,
  producerName,
  hiddenColumns,
}: {
  rows: ProducerFacingScheduleRow[];
  producerName: string;
  hiddenColumns: readonly string[];
}) {
  const columns = PRODUCER_SCHEDULE_COLUMNS.filter(
    (col) => !hiddenColumns.includes(col.key)
  );
  const [page, setPage] = useState(0);
  const totalPages = Math.max(
    1,
    Math.ceil(rows.length / SCHEDULE_PREVIEW_PAGE_SIZE)
  );
  const safePage = Math.min(page, totalPages - 1);

  useEffect(() => {
    setPage(0);
  }, [producerName, rows.length]);

  const pageRows = useMemo(() => {
    const start = safePage * SCHEDULE_PREVIEW_PAGE_SIZE;
    return rows.slice(start, start + SCHEDULE_PREVIEW_PAGE_SIZE);
  }, [rows, safePage]);

  const rangeStart =
    rows.length === 0 ? 0 : safePage * SCHEDULE_PREVIEW_PAGE_SIZE + 1;
  const rangeEnd = Math.min(
    rows.length,
    (safePage + 1) * SCHEDULE_PREVIEW_PAGE_SIZE
  );
  const showPager = rows.length > SCHEDULE_PREVIEW_PAGE_SIZE;

  return (
    <div className="dashboard-panel dashboard-panel-framed overflow-hidden rounded-2xl">
      <div className="flex items-center gap-2 border-b border-brand-line/70 bg-brand-surface/90 px-4 py-3">
        <FileSpreadsheet className="h-4 w-4 text-brand-orange" />
        <h4 className="text-[13px] font-bold tracking-wide text-brand-ink">
          Schedule Data Preview (Matching CSV Export)
        </h4>
      </div>

      <div className="overflow-x-auto scrollbar-hide">
        <table className="w-full min-w-[1000px] border-collapse text-left">
          <thead>
            <tr className="table-header-row border-b border-brand-line/70 bg-brand-bg/80">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className="table-header-cell whitespace-nowrap px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-brand-ink-secondary"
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
                  className="px-4 py-8 text-center text-[13px] text-brand-ink-tertiary"
                >
                  No ongoing scheduled mixes found for this producer.
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => {
                const rowNum =
                  safePage * SCHEDULE_PREVIEW_PAGE_SIZE + idx + 1;
                return (
                  <tr
                    key={row.recId || rowNum}
                    className="transition-colors hover:bg-brand-bg/40"
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap px-3 py-2.5 text-[12px] ${
                          col.key === "programName"
                            ? "font-semibold text-brand-ink"
                            : "text-brand-ink-secondary"
                        }`}
                      >
                        {scheduleCellText(row, col.key) || "-"}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showPager ? (
        <div className="flex items-center justify-between gap-3 border-t border-brand-line/70 bg-brand-surface/50 px-4 py-3">
          <p className="text-[12px] font-medium text-brand-ink-tertiary">
            {rangeStart}-{rangeEnd} of {rows.length}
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
  );
}

export function ProducerSchedulePreview({
  selectedProducer,
  onProducerChange,
  mtdRecords,
  allOrders,
  producers,
  onBack,
  embedded = false,
  allowedProducerNames,
  sendLayout = "separate",
  onViewingProducerChange,
  filterPeriod,
  formScope,
  sortBy = "newest",
  deferRows = false,
  onSendToProducer,
  canSendToProducer = false,
  isSending = false,
  sendDisabledReason,
  hiddenColumns = NO_HIDDEN_COLUMNS,
  isProducerReady,
  requestProducers,
  producerError,
  onRetryProducer,
  buildRowsForProducer,
}: ProducerSchedulePreviewProps) {
  const ready = useCallback(
    (name: string) => !isProducerReady || isProducerReady(name),
    [isProducerReady]
  );
  const [activeTabProducer, setActiveTabProducer] = useState<string>("");
  const [sidebarSearch, setSidebarSearch] = useState("");
  /** Which page of cards the open/closed state was set for. */
  const [collapsedFor, setCollapsedFor] = useState<string | null>(null);
  const [collapsedProducers, setCollapsedProducers] = useState<Set<string>>(
    () => new Set()
  );
  const [loadedRowsByName, setLoadedRowsByName] = useState<
    Map<string, ProducerFacingScheduleRow[]>
  >(() => new Map());

  const buildRowsFor = useCallback(
    (name: string) =>
      buildRowsForProducer
        ? buildRowsForProducer(name)
        : getProducerFacingScheduleRows(
            mtdRecords,
            allOrders,
            producers,
            name,
            filterPeriod,
            formScope
          ),
    [buildRowsForProducer, mtdRecords, allOrders, producers, filterPeriod, formScope]
  );

  // Eager path: one collect for the whole Send preview.
  const allFacingRows = useMemo(() => {
    if (deferRows) return [] as ProducerFacingScheduleRow[];
    return getProducerFacingScheduleRows(
      mtdRecords,
      allOrders,
      producers,
      undefined,
      filterPeriod,
      formScope
    );
  }, [deferRows, mtdRecords, allOrders, producers, filterPeriod, formScope]);

  const rowsByProducer = useMemo(() => {
    const map = new Map<string, ProducerFacingScheduleRow[]>();
    for (const row of allFacingRows) {
      const list = map.get(row.assignedProducer);
      if (list) list.push(row);
      else map.set(row.assignedProducer, [row]);
    }
    return map;
  }, [allFacingRows]);

  const activeProducerSummaries = useMemo(() => {
    const allowed =
      allowedProducerNames && allowedProducerNames.length > 0
        ? new Set(allowedProducerNames.map((name) => name.toUpperCase()))
        : null;

    if (deferRows) {
      const names = sortScheduleSendProducerNamesLean(
        (allowedProducerNames && allowedProducerNames.length > 0
          ? allowedProducerNames
          : []
        ).filter((name) => !allowed || allowed.has(name.toUpperCase())),
        sortBy
      );
      return names.map((name) => {
        const loaded = loadedRowsByName.get(name);
        const producerObj =
          producers.find(
            (p) => p.name.toUpperCase() === name.toUpperCase() || p.id === name
          ) || findProducerByAssignmentKey(name, producers);
        return {
          name,
          mixCount: loaded?.length ?? 0,
          producerObj,
          rows: loaded ?? [],
          deferred: !loaded,
        };
      });
    }

    const summaries = Array.from(rowsByProducer.entries())
      .map(([name, rows]) => {
        const producerObj =
          producers.find(
            (p) => p.name.toUpperCase() === name.toUpperCase() || p.id === name
          ) || findProducerByAssignmentKey(name, producers);
        return {
          name,
          mixCount: rows.length,
          producerObj,
          rows,
          deferred: false,
        };
      })
      .filter((entry) => !allowed || allowed.has(entry.name.toUpperCase()));
    return sortScheduleSendProducerEntries(summaries, sortBy);
  }, [
    deferRows,
    rowsByProducer,
    producers,
    allowedProducerNames,
    sortBy,
    loadedRowsByName,
  ]);

  const activeProducersInSchedule = useMemo(
    () => activeProducerSummaries.map((entry) => entry.name),
    [activeProducerSummaries]
  );

  const producerNamesKey = activeProducersInSchedule.join("|");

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

  // First card on the current page open by default.
  useEffect(() => {
    if (!embedded || sendLayout !== "together") return;
    const names = pagedProducerNamesKey
      ? pagedProducerNamesKey.split("|").filter(Boolean)
      : [];
    setCollapsedProducers(new Set(names.slice(1)));
    setCollapsedFor(pagedProducerNamesKey);
  }, [embedded, sendLayout, pagedProducerNamesKey]);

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
          ? new Map<string, ProducerFacingScheduleRow[]>()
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
    (name: string) => {
      loadRowsForNames([name], { capCache: true });
    },
    [loadRowsForNames]
  );

  useEffect(() => {
    if (!deferRows || sendLayout !== "together") return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by producer set + collapse
  }, [
    deferRows,
    sendLayout,
    producerNamesKey,
    collapsedProducers,
    loadRowsForNames,
    embedded,
    collapsedFor,
    pagedProducerNamesKey,
  ]);

  const toggleProducerCollapsed = (name: string) => {
    const willExpand = collapsedProducers.has(name);
    setCollapsedProducers((prev) => {
      const next = new Set(prev);
      if (willExpand) next.delete(name);
      else next.add(name);
      return next;
    });
    if (willExpand) ensureRowsLoaded(name);
  };

  const anyProducerExpanded =
    pagedProducerNames.length > 0 &&
    pagedProducerNames.some((name) => !collapsedProducers.has(name));

  const expandAllProducers = useCallback(() => {
    setCollapsedProducers(new Set());
    loadRowsForNames(pagedProducerNames, { replace: true });
  }, [pagedProducerNames, loadRowsForNames]);

  const collapseAllProducers = useCallback(() => {
    setCollapsedProducers(new Set(pagedProducerNames));
  }, [pagedProducerNames]);

  // Expand/collapse applies to the current producers page only.
  const toggleAllProducersCollapsed = useCallback(() => {
    if (anyProducerExpanded) {
      collapseAllProducers();
    } else {
      expandAllProducers();
    }
  }, [anyProducerExpanded, expandAllProducers, collapseAllProducers]);

  const filteredProducerSummaries = useMemo(() => {
    const query = sidebarSearch.trim();
    if (!query) return activeProducerSummaries;
    return activeProducerSummaries.filter((entry) => {
      if (entry.producerObj) {
        return matchesProducerSearch(entry.producerObj, query);
      }
      return entry.name.toLowerCase().includes(query.toLowerCase());
    });
  }, [activeProducerSummaries, sidebarSearch]);

  // Determine current active producer name to view
  const currentProducerToView = useMemo(() => {
    if (selectedProducer !== "all") {
      const found = producers.find(
        (p) => p.id === selectedProducer || p.name.toUpperCase() === selectedProducer.toUpperCase()
      );
      return found ? found.name : selectedProducer;
    }
    if (activeTabProducer && activeProducersInSchedule.includes(activeTabProducer)) {
      return activeTabProducer;
    }
    return activeProducersInSchedule[0] || producers[0]?.name || "Casey Marlow";
  }, [selectedProducer, activeTabProducer, activeProducersInSchedule, producers]);

  // Producer object for avatar/color display
  const currentProducerObj = useMemo(() => {
    return (
      producers.find(
        (p) =>
          p.name.toUpperCase() === currentProducerToView.toUpperCase() ||
          p.id.toUpperCase() === currentProducerToView.toUpperCase()
      ) || findProducerByAssignmentKey(currentProducerToView, producers)
    );
  }, [producers, currentProducerToView]);

  useEffect(() => {
    if (!deferRows || sendLayout === "together") return;
    if (!currentProducerToView) return;
    ensureRowsLoaded(currentProducerToView);
  }, [
    deferRows,
    sendLayout,
    currentProducerToView,
    ensureRowsLoaded,
  ]);

  const currentRows = useMemo(() => {
    if (deferRows) return loadedRowsByName.get(currentProducerToView) ?? [];
    return rowsByProducer.get(currentProducerToView) ?? [];
  }, [deferRows, loadedRowsByName, rowsByProducer, currentProducerToView]);

  useEffect(() => {
    onViewingProducerChange?.(currentProducerToView);
  }, [currentProducerToView, onViewingProducerChange]);

  const showSidebar =
    !embedded &&
    sendLayout === "separate" &&
    selectedProducer === "all" &&
    activeProducersInSchedule.length > 0;

  const rowsForName = useCallback(
    (name: string) => {
      if (deferRows) return loadedRowsByName.get(name) ?? buildRowsFor(name);
      return rowsByProducer.get(name) ?? [];
    },
    [deferRows, loadedRowsByName, buildRowsFor, rowsByProducer]
  );

  const handleDownloadCurrentProducer = () => {
    const rows = rowsForName(currentProducerToView);
    triggerExcelDownload(
      datedExcelFilename(
        `Schedule_${currentProducerToView.replace(/\s+/g, "_")}`
      ),
      generateScheduleExcelAttachment(rows, {
        producerName: currentProducerToView,
      })
    );
  };

  const handleDownloadAllProducers = async () => {
    const targets =
      selectedProducer === "all"
        ? activeProducersInSchedule
        : [currentProducerToView];
    if (targets.length === 0) {
      if (typeof window !== "undefined") {
        alert("No ongoing scheduled mixes found for the active producers.");
      }
      return;
    }

    for (let i = 0; i < targets.length; i += 1) {
      const targetName = targets[i];
      const rows = rowsForName(targetName);
      triggerExcelDownload(
        datedExcelFilename(`Schedule_${targetName.replace(/\s+/g, "_")}`),
        generateScheduleExcelAttachment(rows, { producerName: targetName })
      );
      if (i < targets.length - 1) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 90);
        });
      }
    }
  };

  return (
    <div className={embedded ? "space-y-4" : "space-y-5"}>
      {!embedded ? (
        <div className="flex flex-col justify-between gap-4 border-b border-brand-line/60 pb-4 md:flex-row md:items-center">
          <div className="flex items-center gap-3">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-brand-line/70 bg-brand-surface text-brand-ink-secondary shadow-sm transition hover:border-brand-orange/40 hover:bg-brand-orange-soft/35 hover:text-brand-orange"
                title="Back to Schedule Overview"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : null}
            <div>
              <h2 className="text-[18px] font-bold text-brand-ink">
                Producer Schedule Preview
              </h2>
              <p className="text-[12px] text-brand-ink-secondary">
                Review each editor&apos;s schedule, then download or send it individually.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <ProducerSelect
              producers={producers}
              value={selectedProducer}
              onChange={(val) => {
                onProducerChange(val);
                setActiveTabProducer("");
              }}
              label="Producer:"
              allLabel="All producers"
            />

            <button
              type="button"
              onClick={handleDownloadCurrentProducer}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/80 bg-brand-surface px-3.5 text-[12px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-orange/40 hover:bg-brand-orange-soft/35 hover:text-brand-orange active:scale-[0.98]"
            >
              <Download className="h-4 w-4 text-brand-orange" />
              <span>Download this editor&apos;s CSV</span>
            </button>

            {selectedProducer === "all" && (
              <button
                type="button"
                onClick={handleDownloadAllProducers}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-cta px-4 text-[12px] font-semibold text-brand-cta-text shadow-sm transition hover:bg-brand-cta-hover active:scale-[0.98]"
              >
                <Send className="h-4 w-4" />
                <span>Download all editor CSVs</span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div
        className={clsx(
          "min-h-0",
          showSidebar
            ? "flex flex-col gap-4 lg:flex-row lg:items-start"
            : "space-y-4"
        )}
      >
        {showSidebar ? (
          <aside className="dashboard-panel flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-brand-line/70 bg-brand-surface/90 lg:w-[240px]">
            <div className="border-b border-brand-line/50 px-3 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-ink-tertiary">
                Editors ({activeProducersInSchedule.length})
              </p>
              <div className="relative mt-2">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-ink-tertiary"
                  strokeWidth={2}
                />
                <input
                  type="search"
                  value={sidebarSearch}
                  onChange={(event) => setSidebarSearch(event.target.value)}
                  placeholder="Search editors…"
                  aria-label="Search editors"
                  className="h-8 w-full rounded-lg border border-brand-line/70 bg-brand-elevated pl-8 pr-2.5 text-[12px] text-brand-ink outline-none transition placeholder:text-brand-ink-tertiary focus:border-brand-blue/45 focus:ring-2 focus:ring-brand-blue/15"
                />
              </div>
            </div>

            <div className="max-h-[320px] overflow-y-auto p-1.5 lg:max-h-[480px]">
              {filteredProducerSummaries.length === 0 ? (
                <p className="px-2 py-3 text-[12px] text-brand-ink-tertiary">
                  No producers match your search.
                </p>
              ) : (
                filteredProducerSummaries.map(({ name, mixCount, producerObj }) => {
                  const isSelected =
                    currentProducerToView.toUpperCase() === name.toUpperCase();

                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setActiveTabProducer(name)}
                      className={clsx(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition",
                        isSelected
                          ? "bg-brand-orange-soft/50 ring-1 ring-inset ring-brand-orange/25"
                          : "hover:bg-brand-bg/80"
                      )}
                    >
                      <Avatar producer={producerObj} name={name} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-semibold text-brand-ink">
                          {name}
                        </span>
                        <span className="text-[11px] tabular-nums text-brand-ink-tertiary">
                          {mixCount} mix{mixCount === 1 ? "" : "es"}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        ) : null}

        <div className="min-w-0 flex-1 space-y-4">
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
                          disabled={
                            safeProducersPage >= producersTotalPages - 1
                          }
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
                  { name, mixCount, producerObj, rows, deferred },
                  index
                ) => {
                  const isCollapsed = collapsedProducers.has(name);
                  const displayIndex =
                    safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + index + 1;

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
                            <h3 className="truncate text-[15px] font-bold text-brand-ink">
                              {name}
                            </h3>
                            <p className="text-[12px] text-brand-ink-secondary">
                              {deferred
                                ? isCollapsed
                                  ? "Expand to load schedule"
                                  : producerError?.(name) && !ready(name)
                                    ? "Schedule not loaded"
                                    : "Loading schedule…"
                                : `${mixCount} mix${mixCount === 1 ? "" : "es"}`}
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
                        <div className="border-t border-brand-line/60 px-3 pb-3">
                          {ready(name) ? (
                            <SchedulePreviewTable
                              rows={rows}
                              producerName={name}
                              hiddenColumns={hiddenColumns}
                            />
                          ) : (
                            <ScheduleRowsLoading
                              error={producerError?.(name)}
                              onRetry={() => onRetryProducer?.(name)}
                            />
                          )}
                          {onSendToProducer ? (
                            <div className="mt-3 flex justify-end">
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
                    <h3 className="truncate text-[15px] font-bold text-brand-ink">
                      {currentProducerToView}
                    </h3>
                    <p className="text-[12px] text-brand-ink-secondary">
                      {currentRows.length} mix
                      {currentRows.length === 1 ? "" : "es"}
                    </p>
                  </div>
                </div>
              </div>
              {ready(currentProducerToView) ? (
                <SchedulePreviewTable
                  rows={currentRows}
                  producerName={currentProducerToView}
                  hiddenColumns={hiddenColumns}
                />
              ) : (
                <ScheduleRowsLoading
                  error={producerError?.(currentProducerToView)}
                  onRetry={() => onRetryProducer?.(currentProducerToView)}
                />
              )}
              {embedded && onSendToProducer && currentProducerToView ? (
                <div className="flex justify-end">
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
    </div>
  );
}
