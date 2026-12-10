"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Send } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SchedulePageToolbar } from "@/components/schedule/SchedulePageToolbar";
import { ScheduleSendPanel } from "@/components/schedule/ScheduleSendPanel";
import { ScheduleSendToolbar } from "@/components/schedule/ScheduleSendToolbar";
import { SendSchedulePeriodModal } from "@/components/schedule/SendSchedulePeriodModal";
import { TeamScheduleMatrix } from "@/components/schedule/TeamScheduleMatrix";
import { TeamScheduleTodayView } from "@/components/schedule/TeamScheduleTodayView";
import { useAppState } from "@/context/AppStateContext";
import {
  fetchDashboardPulseApi,
  isDashboardPulseFresh,
  readDashboardPulseCache,
  type DashboardPulseApi,
} from "@/lib/api/dashboard";
import { openBookingsToStubMtd } from "@/lib/dashboard-pulse-charts";
import { todayIso } from "@/lib/date-filters";
import { doDateRangesOverlap } from "@/lib/dates";
import { isEligibleProducerScheduleRecord } from "@/lib/export-csv";
import { findProducerByAssignmentKey } from "@/lib/editor-assignment";
import { useAuth } from "@/context/AuthContext";
import {
  readScheduleHiddenColumns,
  writeScheduleHiddenColumns,
} from "@/lib/schedule-column-visibility";
import { useScheduleSendOrders } from "@/hooks/useScheduleSendOrders";
import { useOpenAssignedBookings } from "@/hooks/useOpenAssignedBookings";
import { collectOrdersBoardCachedOrders } from "@/lib/orders-board-cache";
import { collectOpenAssignedMixRecords } from "@/lib/producer-assigned-mixes";
import {
  aggregateColumns,
  buildTeamSchedule,
  filterTeamScheduleByStatus,
  statusLabel,
  type ScheduleSendPeriodSelection,
  type ScheduleStatusFilter,
  type ScheduleViewRange,
} from "@/lib/schedule-view";
import {
  countProducersByCheerSubtype,
  countProducersByDanceSubtype,
  countProducersByForm,
  producerMatchesScheduleFormFilter,
  scheduleFormFilterLabel,
} from "@/lib/schedule-filters";
import {
  DEFAULT_CHEER_SUBTYPE,
  DEFAULT_DANCE_SUBTYPE,
  type MTDSortBy,
} from "@/lib/mtd-filters";
import type {
  CheerFormSubtypeFilter,
  DanceFormSubtypeFilter,
  Order,
  OrderFormTypeFilter,
} from "@/types";

function orderHasScheduleAssignment(order: Order): boolean {
  return Boolean(
    order.assignedProducer?.trim() &&
      order.mixStartDate?.trim() &&
      order.mixEndDate?.trim()
  );
}

function mergeOrdersForSchedule(...lists: Order[][]): Order[] {
  const byId = new Map<string, Order>();
  for (const list of lists) {
    for (const order of list) {
      if (!order?.id) continue;
      const prev = byId.get(order.id);
      if (
        !prev ||
        (!orderHasScheduleAssignment(prev) && orderHasScheduleAssignment(order))
      ) {
        byId.set(order.id, order);
      }
    }
  }
  return [...byId.values()];
}

function bookingSpanKey(r: {
  assignedProducer?: string | null;
  mixStartDate?: string | null;
  mixEndDate?: string | null;
}): string {
  return `${(r.assignedProducer || "").trim().toUpperCase()}|${r.mixStartDate || ""}|${r.mixEndDate || ""}`;
}

/** Prefer concrete Orders/MTD rows; fill gaps from slim pulse stubs. */
function mergeScheduleBookings<T extends { assignedProducer?: string | null; mixStartDate?: string | null; mixEndDate?: string | null }>(
  primary: T[],
  pulseFill: T[]
): T[] {
  if (pulseFill.length === 0) return primary;
  if (primary.length === 0) return pulseFill;
  const seen = new Set(primary.map(bookingSpanKey));
  const extras = pulseFill.filter((r) => {
    const key = bookingSpanKey(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...primary, ...extras];
}

const DEFAULT_FORM: OrderFormTypeFilter = "all";

type SchedulePageTab = "view" | "send";

function SchedulePageContent() {
  const searchParams = useSearchParams();
  const viewParam = searchParams.get("view") || searchParams.get("range");

  const {
    producers,
    schedule,
    mtdRecords,
    allOrders,
    activeOrders,
    ensureLiveMtdLoaded,
  } = useAppState();

  const [pageTab, setPageTab] = useState<SchedulePageTab>("view");
  const [selectedEditor, setSelectedEditor] = useState("all");
  const [selectedSendEditor, setSelectedSendEditor] = useState("all");
  const [sendPeriodModalOpen, setSendPeriodModalOpen] = useState(false);
  const [sendPeriod, setSendPeriod] =
    useState<ScheduleSendPeriodSelection | null>(null);
  const [pulse, setPulse] = useState<DashboardPulseApi | null>(
    () => readDashboardPulseCache()
  );
  // Send Schedule needs real Assigned Orders + live MTD (program/invoice).
  // Board view stays on pulse stubs for egress.
  const sendActive = pageTab === "send" && Boolean(sendPeriod);
  const {
    bookingRecords: sendHydratedBookings,
    conflictOrders: sendAssignedOrders,
    ready: sendBookingsReady,
  } = useOpenAssignedBookings(sendActive, { alwaysFetch: true });

  // Board view: slim pulse open_bookings (same as Dashboard capacity) —
  // never pull full GET /api/mtd?scope=live on every Schedule visit.
  useEffect(() => {
    if (pageTab !== "view") return;
    const cached = readDashboardPulseCache();
    if (cached) setPulse(cached);
    if (isDashboardPulseFresh()) return;
    let cancelled = false;
    void fetchDashboardPulseApi()
      .then((next) => {
        if (!cancelled) setPulse(next);
      })
      .catch(() => {
        /* paint producers + any cached pulse */
      });
    return () => {
      cancelled = true;
    };
  }, [pageTab]);

  // Send Schedule needs program/invoice detail — hydrate live MTD once then.
  useEffect(() => {
    if (!sendActive) return;
    void ensureLiveMtdLoaded().catch(() => {
      /* keep pulse / SWR */
    });
  }, [sendActive, ensureLiveMtdLoaded]);

  const [view, setView] = useState<ScheduleViewRange>(() => {
    if (viewParam === "today") return "today";
    return "week";
  });
  const [sendSortBy, setSendSortBy] = useState<MTDSortBy>("newest");

  useEffect(() => {
    if (viewParam === "today") {
      setView("today");
    }
  }, [viewParam]);

  const [form, setForm] = useState<OrderFormTypeFilter>(DEFAULT_FORM);
  const [cheerSubtype, setCheerSubtype] = useState<CheerFormSubtypeFilter>(
    DEFAULT_CHEER_SUBTYPE
  );
  const [danceSubtype, setDanceSubtype] = useState<DanceFormSubtypeFilter>(
    DEFAULT_DANCE_SUBTYPE
  );
  const [statusFilter, setStatusFilter] = useState<ScheduleStatusFilter>("all");
  const switchForm = useCallback((next: OrderFormTypeFilter) => {
    setForm(next);
    if (next === "all") {
      setCheerSubtype(DEFAULT_CHEER_SUBTYPE);
      setDanceSubtype(DEFAULT_DANCE_SUBTYPE);
      return;
    }
    if (next !== "school-all-star-cheer") {
      setCheerSubtype(DEFAULT_CHEER_SUBTYPE);
    }
    if (next !== "school-all-star-dance") {
      setDanceSubtype(DEFAULT_DANCE_SUBTYPE);
    }
  }, []);

  const formCounts = useMemo(() => countProducersByForm(producers), [producers]);
  const cheerSubtypeCounts = useMemo(
    () => countProducersByCheerSubtype(producers),
    [producers]
  );
  const danceSubtypeCounts = useMemo(
    () => countProducersByDanceSubtype(producers),
    [producers]
  );

  const categoryFilteredProducers = useMemo(
    () =>
      producers.filter((producer) =>
        producerMatchesScheduleFormFilter(producer, form, cheerSubtype, danceSubtype)
      ),
    [producers, form, cheerSubtype, danceSubtype]
  );

  useEffect(() => {
    if (selectedEditor === "all") return;
    const stillValid = producers.some(
      (producer) =>
        producer.id === selectedEditor ||
        producer.name.toUpperCase() === selectedEditor.toUpperCase()
    );
    if (!stillValid) setSelectedEditor("all");
  }, [producers, selectedEditor]);

  const viewFilteredProducers = useMemo(() => {
    // Board rows stay form-scoped; producer dropdown can pick anyone.
    const base = categoryFilteredProducers;
    if (selectedEditor === "all") return base;
    const selected = producers.filter(
      (producer) =>
        producer.id === selectedEditor ||
        producer.name.toUpperCase() === selectedEditor.toUpperCase()
    );
    return selected.length > 0 ? selected : base;
  }, [categoryFilteredProducers, producers, selectedEditor]);

  const currentDate = useMemo(() => new Date(), []);
  const anchorDate = useMemo(
    () => currentDate,
    [currentDate]
  );

  // Orders-tab Assigned + MTD mixes. Board uses pulse + in-memory rows.
  // Send uses hydrate after period confirm.
  const scheduleBookings = useMemo(() => {
    const orders = mergeOrdersForSchedule(
      activeOrders,
      allOrders,
      collectOrdersBoardCachedOrders()
    );
    const fromMemory = collectOpenAssignedMixRecords(orders, mtdRecords);
    if (sendActive) {
      return mergeScheduleBookings(fromMemory, sendHydratedBookings);
    }
    const pulseStubs = openBookingsToStubMtd(pulse?.open_bookings);
    return mergeScheduleBookings(fromMemory, pulseStubs);
  }, [
    sendActive,
    activeOrders,
    allOrders,
    mtdRecords,
    pulse?.open_bookings,
    sendHydratedBookings,
  ]);

  const teamRows = useMemo(
    () =>
      filterTeamScheduleByStatus(
        buildTeamSchedule(
          viewFilteredProducers,
          schedule,
          view,
          anchorDate,
          scheduleBookings,
        ),
        statusFilter,
        view
      ),
    [
      viewFilteredProducers,
      schedule,
      view,
      anchorDate,
      scheduleBookings,
      statusFilter,
    ]
  );

  const emptyMessage = useMemo(() => {
    if (selectedEditor !== "all") {
      const match = producers.find(
        (producer) =>
          producer.id === selectedEditor ||
          producer.name.toUpperCase() === selectedEditor.toUpperCase()
      );
      const name = match?.name ?? selectedEditor;
      return `No schedule rows for ${name} in this view.`;
    }
    if (statusFilter !== "all") {
      return `No producers marked ${statusLabel(statusFilter).toLowerCase()} in this view.`;
    }
    const label = scheduleFormFilterLabel(form, cheerSubtype, danceSubtype);
    return `No producers specialize in ${label}.`;
  }, [form, cheerSubtype, danceSubtype, statusFilter, selectedEditor, producers]);

  const columns = useMemo(
    () => aggregateColumns(teamRows, anchorDate),
    [teamRows, anchorDate]
  );

  const offToday = useMemo(() => {
    const todayKey = todayIso();
    let count = 0;
    for (const r of teamRows) {
      const cell = r.cells.find((c) => c.key === todayKey);
      if (cell && cell.status === "off") count += 1;
    }
    return count;
  }, [teamRows]);

  const sendFilterPeriod = sendPeriod?.range ?? null;

  // Send: every assigned mix overlapping the confirmed continuous period.
  const sendProducerNames = useMemo(() => {
    if (!sendFilterPeriod) return [];
    const eligibleRecords = scheduleBookings.filter((rec) =>
      isEligibleProducerScheduleRecord(rec)
    );
    const set = new Set<string>();
    for (const r of eligibleRecords) {
      if (!r.assignedProducer) continue;
      const recStart = r.mixStartDate || r.completedAt || "";
      const recEnd = r.mixEndDate || r.mixStartDate || r.completedAt || "";
      if (
        !doDateRangesOverlap(
          { start: recStart, end: recEnd },
          sendFilterPeriod
        )
      ) {
        continue;
      }
      const prodObj = findProducerByAssignmentKey(r.assignedProducer, producers);
      const name = prodObj?.name || r.assignedProducer;
      if (name) set.add(name);
    }
    return Array.from(set).sort();
  }, [scheduleBookings, producers, sendFilterPeriod]);

  const loadedSendOrders = useMemo(
    () =>
      mergeOrdersForSchedule(
        allOrders,
        activeOrders,
        sendAssignedOrders,
        collectOrdersBoardCachedOrders()
      ),
    [allOrders, activeOrders, sendAssignedOrders]
  );
  const {
    orders: linkedSendOrders,
    ready: linkedOrdersReady,
    error: linkedOrdersError,
    retry: retryLinkedOrders,
  } = useScheduleSendOrders(
    sendActive && sendBookingsReady,
    mtdRecords,
    loadedSendOrders
  );
  const sendOrders = useMemo(
    () => mergeOrdersForSchedule(loadedSendOrders, linkedSendOrders),
    [loadedSendOrders, linkedSendOrders]
  );
  const sendDataReady = sendBookingsReady && linkedOrdersReady;

  const { user } = useAuth();
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  useEffect(() => {
    setHiddenColumns(readScheduleHiddenColumns(user?.id));
  }, [user?.id]);

  useEffect(() => {
    if (selectedSendEditor === "all") return;
    const stillValid = producers.some(
      (producer) =>
        producer.name === selectedSendEditor ||
        producer.id === selectedSendEditor ||
        producer.name.toUpperCase() === selectedSendEditor.toUpperCase()
    );
    if (!stillValid) setSelectedSendEditor("all");
  }, [producers, selectedSendEditor]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader
        compact
        title="Producer Schedule"
        subtitle={
          sendActive
            ? undefined
            : "Team availability, bookings, and available capacity"
        }
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            {sendActive ? (
              <button
                type="button"
                onClick={() => {
                  setPageTab("view");
                  setSendPeriod(null);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/70 bg-white px-3 text-[13px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line hover:bg-brand-bg/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/20"
                title="Back to schedule board"
              >
                <span>Back to Schedule</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSendPeriodModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/70 bg-white px-3 text-[13px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line hover:bg-brand-bg/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/20"
                title="Send producer schedules"
              >
                <Send className="h-4 w-4" strokeWidth={2} />
                <span>Send Schedule</span>
              </button>
            )}
          </div>
        }
        toolbar={
          sendActive ? (
            <ScheduleSendToolbar
              producers={producers}
              selectedSendEditor={selectedSendEditor}
              onSelectedSendEditorChange={setSelectedSendEditor}
              sortBy={sendSortBy}
              onSortByChange={setSendSortBy}
              hiddenColumns={hiddenColumns}
              onHiddenColumnsChange={(hidden) => {
                setHiddenColumns(hidden);
                writeScheduleHiddenColumns(user?.id, hidden);
              }}
            />
          ) : (
            <SchedulePageToolbar
              form={form}
              cheerSubtype={cheerSubtype}
              danceSubtype={danceSubtype}
              formCounts={formCounts}
              cheerCounts={cheerSubtypeCounts}
              danceCounts={danceSubtypeCounts}
              view={view}
              statusFilter={statusFilter}
              offToday={offToday}
              totalProducers={teamRows.length}
              producers={producers}
              selectedEditor={selectedEditor}
              onEditorChange={setSelectedEditor}
              onFormChange={switchForm}
              onCheerSubtypeChange={setCheerSubtype}
              onDanceSubtypeChange={setDanceSubtype}
              onViewChange={setView}
              onStatusFilterChange={setStatusFilter}
            />
          )
        }
      />

      <div className="min-h-0 flex-1 overflow-auto px-2 pb-6 pt-5 lg:px-3">
        {sendActive && !sendDataReady ? (
          <div className="py-12 text-center text-[13px] text-brand-ink-secondary">
            {linkedOrdersError ? (
              <>
                <p>Schedules could not be loaded: {linkedOrdersError}</p>
                <button
                  type="button"
                  onClick={retryLinkedOrders}
                  className="mt-2 font-semibold text-brand-blue"
                >
                  Try again
                </button>
              </>
            ) : (
              "Loading schedules…"
            )}
          </div>
        ) : sendActive && sendPeriod ? (
          <ScheduleSendPanel
            hiddenColumns={hiddenColumns}
            producerNames={sendProducerNames}
            categoryProducers={producers}
            selectedSendEditor={selectedSendEditor}
            mtdRecords={mtdRecords}
            allOrders={sendOrders}
            producers={producers}
            sendPeriod={sendPeriod}
            sortBy={sendSortBy}
          />
        ) : view === "today" ? (
          <TeamScheduleTodayView
            rows={teamRows}
            date={anchorDate}
            emptyMessage={emptyMessage}
            className="w-full"
          />
        ) : (
          <TeamScheduleMatrix
            rows={teamRows}
            columns={columns}
            range={view}
            statusFilter={statusFilter}
            emptyMessage={emptyMessage}
            className="w-full"
          />
        )}
      </div>

      <SendSchedulePeriodModal
        open={sendPeriodModalOpen}
        onClose={() => setSendPeriodModalOpen(false)}
        onConfirm={(selection) => {
          setSendPeriod(selection);
          setSendPeriodModalOpen(false);
          setPageTab("send");
        }}
      />
    </div>
  );
}

export default function SchedulePage() {
  return (
    <Suspense fallback={null}>
      <SchedulePageContent />
    </Suspense>
  );
}
