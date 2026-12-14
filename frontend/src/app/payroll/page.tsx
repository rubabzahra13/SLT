"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Archive, Check, ChevronLeft, ChevronRight, Send, Trash2 } from "lucide-react";
import { PayrollRushFeeControls } from "@/components/payroll/PayrollRushFeeControls";
import { DeleteForeverConfirmModal } from "@/components/payroll/DeleteForeverConfirmModal";
import { MarkPaidConfirmModal } from "@/components/payroll/MarkPaidConfirmModal";
import { ProducerVoiceoversModal } from "@/components/payroll/ProducerVoiceoversModal";
import { SendStatementsPeriodModal } from "@/components/payroll/SendStatementsPeriodModal";
import {
  PayoutCalculationButton,
  PayoutCalculationModal,
} from "@/components/payroll/PayoutCalculationModal";
import { MiscAdjustmentModal } from "@/components/payroll/MiscAdjustmentModal";
import { ProducerGroupSection } from "@/components/payroll/ProducerGroupSection";
import { PayrollColumnsMenu } from "@/components/payroll/PayrollColumnsMenu";
import { VoiceoversPanel } from "@/components/payroll/VoiceoversPanel";
import type { CreatePayrollAddonPayload } from "@/lib/api/payroll-addons";
import {
  applyMiscAdjustmentToPayout,
  formatSignedMiscAdjustment,
  miscAdjustmentAddonForRecord,
  miscAdjustmentAmount,
} from "@/lib/misc-payroll-adjustment";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReturnNavBanner } from "@/components/layout/ReturnNavBanner";
import { MTDPageToolbar } from "@/components/mtd/MTDPageToolbar";
import { OrderFormFilters } from "@/components/orders/OrderFormFilters";
import { PayrollSendPanel } from "@/components/payroll/PayrollSendPanel";
import { LoadError, LoadingState } from "@/components/ui/LoadingState";
import { PayrollSendToolbar } from "@/components/payroll/PayrollSendToolbar";
import { useSendProducerData } from "@/hooks/useSendProducerData";
import {
  PAYROLL_PRODUCER_PAGE_SIZE,
  usePayrollProducerPages,
} from "@/hooks/usePayrollProducerPages";
import {
  readStatementHiddenColumns,
  writeStatementHiddenColumns,
} from "@/lib/statement-column-visibility";
import { STATEMENT_COLUMNS } from "@/lib/statement-columns";
import {
  DEFAULT_MTD_TABLE_FILTERS,
  type MTDTableFilterState,
} from "@/components/mtd/MTDTableFilters";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Avatar } from "@/components/ui/Avatar";
import {
  fetchPaidStatementAddonsApi,
  fetchVoiceoverAddonsApi,
} from "@/lib/api/payroll-addons";
import { TruncatedText } from "@/components/ui/TruncatedText";
import { Tabs } from "@/components/ui/Tabs";
import { magentoPackageBoardLabel } from "@/components/mtd/PackageTypeField";
import clsx from "clsx";
import { useAppState } from "@/context/AppStateContext";
import { useAuth } from "@/context/AuthContext";
import {
  applyPayrollColumnPrefs,
  DEFAULT_PAYROLL_COLUMN_PREFS,
  PAYROLL_COLUMN_VISIBILITY_CHANGED_EVENT,
  readPayrollColumnPrefs,
  type PayrollColumnPrefs,
} from "@/lib/payroll-column-visibility";
import {
  prefetchMtdBoard,
  prefetchMtdBoardCounts,
  useMtdBoard,
} from "@/hooks/useMtdBoard";
import {
  mtdActiveChipTotal,
  mtdBoardCountsQueryKey,
  mtdBoardQueryKey,
  readMtdBoardCache,
  readMtdBoardCountsCache,
  writeMtdBoardCache,
} from "@/lib/mtd-board-cache";
import {
  formatDisplayDate,
  formatDisplayDateTime,
  toIsoDateString,
} from "@/lib/dates";
import {
  sendPeriodSinceDays,
  type SendPeriodSelection,
} from "@/lib/date-filters";
import {
  getProducerFacingPayrollRows,
  isVoiceoverStatementRow,
  resolveProducerStatementMixLength,
  type ProducerFacingPayrollRow,
} from "@/lib/export-csv";
import { formatPrice, titleCase } from "@/lib/data";
import {
  getPayrollRecords,
  patchMarkPayrollPaid,
} from "@/lib/mtd-completion";
import {
  filterMTDRecords,
  matchesFormFilter,
  matchesMTDSearch,
  resolveMTDFormMeta,
  sortMTDRecordsBySortKey,
  sortMTDRecordsByViewOrder,
  type MTDSortBy,
} from "@/lib/mtd-filters";
import {
  findLinkedOrder,
  findProducerByAssignmentKey,
  producerAssignmentKey,
} from "@/lib/editor-assignment";
import { normalizeProducerKey } from "@/lib/producer-keys";
import {
  getContactColumnHeader,
  getOrderContactPersonName,
  getOrderIdentityName,
} from "@/lib/order-detail-sections";
import { orderFromMTDRecord } from "@/lib/order-detail-fields";
import { resolveMtdTimestamp } from "@/lib/mtd-timestamp";
import { payrollRowIsRushOrder } from "@/lib/forward-order-mail";
import type {
  CheerFormSubtype,
  CheerFormSubtypeFilter,
  DanceFormSubtype,
  DanceFormSubtypeFilter,
  MTDRecord,
  OrderFormType,
  PayrollAddon,
} from "@/types";
import { CHEER_FORM_SUBTABS, DANCE_FORM_SUBTABS } from "@/types";

import { payrollAmountsForRow } from "@/lib/order-package-price";
import {
  computeClientPayroll,
  finalizedPayrollRate,
  packagePayoutMatchingCompliance,
} from "@/lib/pricing-display";
import {
  compensationRatesEqual,
  DEFAULT_RUSH_FEE_UNIT,
  finalizeMixPayout,
  normalizeCompensationFraction,
  resolveRushFeeSelection,
  rushCustomerTotal,
  rushFeeAddonForRecord,
  rushFeeAddonsForRecord,
  sportsEntertainmentIncludedRushCompensation,
  sportsEntertainmentIncludedRushFeeAmount,
} from "@/lib/rush-fee";
import { HoverTip } from "@/components/ui/HoverTip";
import { getPayrollSendProducerNames } from "@/lib/payroll-send-filters";

/** Survives a dev remount so a rush row is not created twice for the same mix. */
const rushCreateInflight = new Set<string>();
/** Clear requested while a create was still in flight: delete as soon as it lands. */
const rushPendingClear = new Set<string>();

const RUSH_SAVE_DEBOUNCE_MS = 200;

const compactCellClass = "!px-1 !py-1 overflow-hidden";
const compactHeaderClass = "!px-1 !py-2";
const compactTextClass = "text-[12px] leading-snug text-brand-ink";

type RushFeeOverlay = {
  quantity: number;
  compensationRate?: number | null;
  compensationOverridden?: boolean;
};

const DEFAULT_FORM: OrderFormType = "school-all-star-cheer";
/** Producer cards per Payroll page — matches MTD / table page size. */
const PRODUCERS_LIST_PAGE_SIZE = 10;
type PayrollPageTab = "view" | "archive" | "voiceovers" | "send";
const DEFAULT_CHEER_SUBTYPE: CheerFormSubtypeFilter = "all-star-cheer";
const DEFAULT_DANCE_SUBTYPE: DanceFormSubtypeFilter = "pom";

const VALID_PAYROLL_FORMS: OrderFormType[] = [
  "school-all-star-cheer",
  "school-all-star-dance",
  "marching-band",
  "sports-entertainment",
  "school-anthem",
];
const VALID_PAYROLL_CHEER: CheerFormSubtypeFilter[] = [
  "all-star-cheer",
  "school-cheer-viroc-yes",
  "school-cheer-viroc-no",
  "youth-rec-cheer",
];
const VALID_PAYROLL_DANCE: DanceFormSubtypeFilter[] = [
  "pom",
  "hip-hop",
  "team-performance-variety",
  "gameday",
  "jazz-kick",
];

/** Read on first paint so sidebar return hits the warm board cache key. */
function readStoredPayrollFilters(): {
  form: OrderFormType;
  cheerSubtype: CheerFormSubtypeFilter;
  danceSubtype: DanceFormSubtypeFilter;
  search: string;
  tableFilters: MTDTableFilterState;
} {
  if (typeof window === "undefined") {
    return {
      form: DEFAULT_FORM,
      cheerSubtype: DEFAULT_CHEER_SUBTYPE,
      danceSubtype: DEFAULT_DANCE_SUBTYPE,
      search: "",
      tableFilters: DEFAULT_MTD_TABLE_FILTERS,
    };
  }
  const savedForm = sessionStorage.getItem(
    "slt_payroll_form"
  ) as OrderFormType | null;
  const savedCheer = sessionStorage.getItem(
    "slt_payroll_cheer_subtype"
  ) as CheerFormSubtypeFilter | null;
  const savedDance = sessionStorage.getItem(
    "slt_payroll_dance_subtype"
  ) as DanceFormSubtypeFilter | null;
  const savedSearch = sessionStorage.getItem("slt_payroll_search");
  let tableFilters = DEFAULT_MTD_TABLE_FILTERS;
  const savedTableFilters = sessionStorage.getItem("slt_payroll_table_filters");
  if (savedTableFilters) {
    try {
      const parsed = JSON.parse(savedTableFilters);
      if (parsed && typeof parsed === "object") {
        tableFilters = { ...DEFAULT_MTD_TABLE_FILTERS, ...parsed };
      }
    } catch {
      /* keep defaults */
    }
  }
  return {
    form:
      savedForm && VALID_PAYROLL_FORMS.includes(savedForm)
        ? savedForm
        : DEFAULT_FORM,
    cheerSubtype:
      savedCheer && VALID_PAYROLL_CHEER.includes(savedCheer)
        ? savedCheer
        : DEFAULT_CHEER_SUBTYPE,
    danceSubtype:
      savedDance && VALID_PAYROLL_DANCE.includes(savedDance)
        ? savedDance
        : DEFAULT_DANCE_SUBTYPE,
    search: savedSearch ?? "",
    tableFilters,
  };
}

const paidBtnClass =
  "inline-flex h-7 items-center gap-1 rounded-md border border-brand-success/35 bg-brand-success/10 px-2.5 text-[11px] font-semibold text-brand-success transition hover:bg-brand-success/18";
const deleteForeverBtnClass =
  "inline-flex h-7 items-center gap-1 rounded-md border border-brand-danger/35 bg-brand-danger/8 px-2.5 text-[11px] font-semibold text-brand-danger transition hover:bg-brand-danger/15";

export default function PayrollPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus");
  const {
    allOrders: appOrders,
    producers,
    payrollAddons,
    addPayrollAddon,
    updatePayrollAddon,
    removePayrollAddon,
    updateMTD,
    removeMTDRecord,
    removeMTDRecordsBulk,
    markMTDRecordsPaid,
    ensurePayrollLinkedAddonsLoaded,
    ensureAddonsForMtdIdsLoaded,
    ensureVoiceoverAddonsLoaded,
    markVoiceoversPaid,
    isViewOnly,
    addAlert,
  } = useAppState();
  const { user } = useAuth();

  const [columnPrefs, setColumnPrefs] = useState<PayrollColumnPrefs>(() =>
    typeof window !== "undefined"
      ? readPayrollColumnPrefs(user?.id)
      : {
          hidden: [...DEFAULT_PAYROLL_COLUMN_PREFS.hidden],
          order: [...DEFAULT_PAYROLL_COLUMN_PREFS.order],
        }
  );

  useEffect(() => {
    setColumnPrefs(readPayrollColumnPrefs(user?.id));
    const onChange = () => {
      setColumnPrefs(readPayrollColumnPrefs(user?.id));
    };
    window.addEventListener(PAYROLL_COLUMN_VISIBILITY_CHANGED_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(
        PAYROLL_COLUMN_VISIBILITY_CHANGED_EVENT,
        onChange
      );
      window.removeEventListener("storage", onChange);
    };
  }, [user?.id]);

  const [pageTab, setPageTab] = useState<PayrollPageTab>("view");
  const [rushOverlay, setRushOverlay] = useState<Record<string, RushFeeOverlay>>({});
  const rushOverlayRef = useRef<Record<string, RushFeeOverlay>>({});
  const [highlightId, setHighlightId] = useState<string | null>(focusParam);
  const [selectedSendEditor, setSelectedSendEditor] = useState("all");
  const [addonDeleteId, setAddonDeleteId] = useState<string | null>(null);
  const [deleteForeverRecord, setDeleteForeverRecord] =
    useState<MTDRecord | null>(null);
  const [archiveSelectedIds, setArchiveSelectedIds] = useState(
    () => new Set<string>()
  );
  /** Snapshot of ids when the bulk confirm modal opens. */
  const [pendingBulkDeleteIds, setPendingBulkDeleteIds] = useState<
    string[] | null
  >(null);
  const [deletingForever, setDeletingForever] = useState(false);
  const [deletePaidVoiceover, setDeletePaidVoiceover] =
    useState<ProducerFacingPayrollRow | null>(null);
  const [markPaidRecord, setMarkPaidRecord] = useState<MTDRecord | null>(null);
  const [markPaidGroup, setMarkPaidGroup] = useState<{
    voiceoverIds: string[];
    name: string;
    rows: MTDRecord[];
  } | null>(null);
  const [voiceoversModal, setVoiceoversModal] = useState<{
    name: string;
    rows: ProducerFacingPayrollRow[];
  } | null>(null);
  const [miscAdjustmentRecord, setMiscAdjustmentRecord] =
    useState<MTDRecord | null>(null);
  const [payoutViewRecord, setPayoutViewRecord] = useState<MTDRecord | null>(
    null
  );
  const [collapsedProducerGroups, setCollapsedProducerGroups] = useState(
    () => new Set<string>()
  );
  const [producersPage, setProducersPage] = useState(0);
  /** Which page of cards the open/closed state was set for. */
  const [collapsedForKeys, setCollapsedForKeys] = useState("");

  const [formState, setFormState] = useState<OrderFormType>(() =>
    typeof window !== "undefined"
      ? readStoredPayrollFilters().form
      : DEFAULT_FORM
  );
  const [cheerSubtypeState, setCheerSubtypeState] =
    useState<CheerFormSubtypeFilter>(() =>
      typeof window !== "undefined"
        ? readStoredPayrollFilters().cheerSubtype
        : DEFAULT_CHEER_SUBTYPE
    );
  const [danceSubtypeState, setDanceSubtypeState] =
    useState<DanceFormSubtypeFilter>(() =>
      typeof window !== "undefined"
        ? readStoredPayrollFilters().danceSubtype
        : DEFAULT_DANCE_SUBTYPE
    );
  const [tableFiltersState, setTableFiltersState] =
    useState<MTDTableFilterState>(() =>
      typeof window !== "undefined"
        ? readStoredPayrollFilters().tableFilters
        : DEFAULT_MTD_TABLE_FILTERS
    );
  const [searchInput, setSearchInput] = useState(() =>
    typeof window !== "undefined" ? readStoredPayrollFilters().search : ""
  );
  const [searchQuery, setSearchQuery] = useState(() =>
    typeof window !== "undefined" ? readStoredPayrollFilters().search : ""
  );

  // Payroll tab: producer list first, then each producer's mixes 10 at a time.
  const producerPages = usePayrollProducerPages({
    enabled: pageTab === "view",
    search: searchQuery,
  });
  const allOrders = useMemo(() => {
    if (producerPages.orders.length === 0) return appOrders;
    const byId = new Map(appOrders.map((o) => [o.id, o]));
    for (const order of producerPages.orders) byId.set(order.id, order);
    return [...byId.values()];
  }, [appOrders, producerPages.orders]);
  /** Every Payroll-tab mix loaded so far, and which producer card it is on. */
  const { payrollPageRecords, producerKeyByRecordId } = useMemo(() => {
    const records: MTDRecord[] = [];
    const keyById = new Map<string, string>();
    for (const [key, store] of Object.entries(producerPages.stores)) {
      for (const rec of store.records) {
        if (keyById.has(rec.id)) continue;
        keyById.set(rec.id, key);
        records.push(rec);
      }
    }
    return { payrollPageRecords: records, producerKeyByRecordId: keyById };
  }, [producerPages.stores]);

  const [sendPeriodModalOpen, setSendPeriodModalOpen] = useState(false);
  const [sendPeriod, setSendPeriod] = useState<SendPeriodSelection | null>(
    null
  );
  const [sendSortBy, setSendSortBy] = useState<MTDSortBy>("newest");
  /** Board-only: one producer across every category (Form/Cheer menus removed). */
  const [boardProducerFilter, setBoardProducerFilter] = useState("all");

  // Sticky Payroll tab badge only — Archive has no count (no /mtd/counts).
  const [payrollBadgeTotal, setPayrollBadgeTotal] = useState<number | null>(
    () => {
      if (typeof window === "undefined") return null;
      const pay = readMtdBoardCountsCache(
        mtdBoardCountsQueryKey({ scope: "payroll" })
      );
      return pay ? pay.counts.all : null;
    }
  );

  const [form, setForm] = [
    formState,
    (next: OrderFormType) => {
      setFormState(next);
      if (typeof window !== "undefined") sessionStorage.setItem("slt_payroll_form", next);
    },
  ];

  const [cheerSubtype, setCheerSubtype] = [
    cheerSubtypeState,
    (next: CheerFormSubtypeFilter) => {
      setCheerSubtypeState(next);
      if (typeof window !== "undefined") sessionStorage.setItem("slt_payroll_cheer_subtype", next);
    },
  ];

  const [danceSubtype, setDanceSubtype] = [
    danceSubtypeState,
    (next: DanceFormSubtypeFilter) => {
      setDanceSubtypeState(next);
      if (typeof window !== "undefined") sessionStorage.setItem("slt_payroll_dance_subtype", next);
    },
  ];

  const [tableFilters, setTableFilters] = [
    tableFiltersState,
    (next: MTDTableFilterState | ((prev: MTDTableFilterState) => MTDTableFilterState)) => {
      setTableFiltersState((prev) => {
        const value = typeof next === "function" ? next(prev) : next;
        if (typeof window !== "undefined") {
          sessionStorage.setItem("slt_payroll_table_filters", JSON.stringify(value));
        }
        return value;
      });
    },
  ];

  // Debounce board search like Orders/MTD — avoid /mtd/board per keystroke.
  useEffect(() => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("slt_payroll_search", searchInput);
    }
    if (!searchInput.trim()) {
      setSearchQuery("");
      return;
    }
    const t = window.setTimeout(() => setSearchQuery(searchInput), 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  /** Orders-style: Payroll tab badge mirrors counts cache (never local +/-). */
  const syncPayrollBadgeFromCache = useCallback(() => {
    const pay = readMtdBoardCountsCache(
      mtdBoardCountsQueryKey({ scope: "payroll" })
    );
    setPayrollBadgeTotal(pay ? pay.counts.all : null);
  }, []);

  // Warm unpaid payroll badge once (counts-only — cheap). No archive counts.
  useEffect(() => {
    let cancelled = false;
    const warm = async () => {
      await prefetchMtdBoardCounts({ scope: "payroll" });
      if (cancelled) return;
      syncPayrollBadgeFromCache();
    };
    void warm();
    return () => {
      cancelled = true;
    };
  }, [syncPayrollBadgeFromCache]);

  const boardTabActive = pageTab === "view" || pageTab === "archive";
  const payrollRowsActive = boardTabActive || pageTab === "send";
  const payrollBoardQuery = useMemo(
    () => ({
      // Board + Send: all categories (producer statements span every form).
      scope: (pageTab === "archive" ? "archive" : "payroll") as
        | "archive"
        | "payroll",
      search: searchQuery.trim() || undefined,
    }),
    [pageTab, searchQuery]
  );
  const {
    records: payrollBoardRecords,
    counts: payrollBoardCounts,
    nextPageToken: payrollNextPageToken,
    loading: payrollBoardLoading,
    loadingMore: payrollBoardLoadingMore,
    countsReady: payrollCountsReady,
    loadMore: loadMorePayrollBoard,
    reload: reloadPayrollBoard,
  } = useMtdBoard(payrollBoardQuery, { enabled: payrollRowsActive });

  // Unpaid rush/misc for Payroll / Archive / Send payouts — not Add Voiceover.
  useEffect(() => {
    if (pageTab === "voiceovers") return;
    void ensurePayrollLinkedAddonsLoaded().catch(() => {
      /* keep empty / optimistic */
    });
  }, [pageTab, ensurePayrollLinkedAddonsLoaded]);

  // Archive page: rush/misc for visible rows only.
  useEffect(() => {
    if (pageTab !== "archive") return;
    const ids = payrollBoardRecords.flatMap((r) =>
      [r.id, r.orderId, r.uuid].filter(Boolean)
    ) as string[];
    if (ids.length === 0) return;
    void ensureAddonsForMtdIdsLoaded(ids).catch(() => {
      /* keep empty */
    });
  }, [pageTab, payrollBoardRecords, ensureAddonsForMtdIdsLoaded]);

  // Unpaid voiceovers for the cards, the VO tab and statements. Refetched on
  // each tab so ones paid elsewhere drop out.
  useEffect(() => {
    if (pageTab === "archive") return;
    void ensureVoiceoverAddonsLoaded().catch(() => {
      /* keep empty */
    });
  }, [pageTab, sendPeriod, ensureVoiceoverAddonsLoaded]);

  // Paid voiceovers stay out of shared state, so they never reach totals or
  // statements.
  const [paidVoiceovers, setPaidVoiceovers] = useState<PayrollAddon[]>([]);
  useEffect(() => {
    if (pageTab !== "archive") return;
    let cancelled = false;
    fetchVoiceoverAddonsApi(undefined, { paid: true }).then(
      (rows) => {
        if (!cancelled) setPaidVoiceovers(rows);
      },
      () => {
        if (!cancelled) {
          addAlert({
            tone: "error",
            title: "Paid voiceovers could not be loaded",
            message: "Reopen the Archive to try again.",
          });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [pageTab, addAlert]);

  const paidVoiceoverGroups = useMemo(() => {
    const names = new Set<string>();
    for (const addon of paidVoiceovers) {
      const producer =
        producers.find((p) => p.id === addon.producerId) ||
        findProducerByAssignmentKey(addon.producerInitials, producers);
      if (producer?.name) names.add(producer.name);
    }
    return [...names].sort().map((name) => ({
      name,
      producer: producers.find((p) => p.name === name),
      rows: getProducerFacingPayrollRows(
        [],
        [],
        producers,
        name,
        undefined,
        paidVoiceovers
      ).filter(isVoiceoverStatementRow),
    }));
  }, [paidVoiceovers, producers]);

  // Payroll tab badge only — Archive never shows / fetches scope counts.
  useEffect(() => {
    if (pageTab !== "view" || !payrollCountsReady) return;
    setPayrollBadgeTotal(payrollBoardCounts.all);
  }, [pageTab, payrollCountsReady, payrollBoardCounts.all]);

  // Snapshot unpaid payroll for Voiceovers/Send — Archive freezes board on
  // paid rows, and VO/Send pause fetch so they must not read that freeze.
  const lastUnpaidPayrollRef = useRef<MTDRecord[]>([]);
  // Form chips stay on unpaid payroll totals — Archive never fetches counts.
  const lastPayrollCountsRef = useRef(payrollBoardCounts);
  useEffect(() => {
    if (pageTab === "view" || pageTab === "send") {
      lastUnpaidPayrollRef.current = payrollBoardRecords;
    }
    if (pageTab === "view" && payrollCountsReady) {
      lastPayrollCountsRef.current = payrollBoardCounts;
    }
  }, [pageTab, payrollBoardRecords, payrollBoardCounts, payrollCountsReady]);

  const chipCounts =
    pageTab === "archive" ? lastPayrollCountsRef.current : payrollBoardCounts;

  const unpaidPayrollForPanels =
    pageTab === "view" || pageTab === "send"
      ? payrollBoardRecords
      : lastUnpaidPayrollRef.current;

  // Instant Mark Paid paint — don't wait for useMtdBoard queryKey swap.
  const [optimisticArchiveRow, setOptimisticArchiveRow] =
    useState<MTDRecord | null>(null);
  const [optimisticPaidIds, setOptimisticPaidIds] = useState<Set<string>>(
    () => new Set()
  );

  // Clear optimistic overlays once the board cache/hook catches up.
  useEffect(() => {
    if (!optimisticArchiveRow) return;
    const onBoard =
      pageTab === "archive" &&
      payrollBoardRecords.some(
        (r) =>
          r.id === optimisticArchiveRow.id ||
          r.uuid === optimisticArchiveRow.id
      );
    if (onBoard) {
      setOptimisticArchiveRow(null);
      setOptimisticPaidIds((prev) => {
        if (!prev.has(optimisticArchiveRow.id)) return prev;
        const next = new Set(prev);
        next.delete(optimisticArchiveRow.id);
        return next;
      });
    }
  }, [pageTab, payrollBoardRecords, optimisticArchiveRow]);

  const payrollRecords = useMemo(
    () =>
      pageTab === "archive"
        ? []
        : [
            ...(pageTab === "view"
              ? payrollPageRecords
              : unpaidPayrollForPanels),
          ]
            .filter(
              (r) =>
                !r.paidAt &&
                !optimisticPaidIds.has(r.id) &&
                !(r.uuid && optimisticPaidIds.has(r.uuid))
            )
            .sort((a, b) =>
              (b.completedAt ?? "").localeCompare(a.completedAt ?? "")
            ),
    [
      pageTab,
      payrollPageRecords,
      unpaidPayrollForPanels,
      optimisticPaidIds,
    ]
  );

  const sortedArchivedPayrollRecords = useMemo(() => {
    if (pageTab !== "archive") return [];
    const byId = new Map<string, MTDRecord>();
    for (const r of payrollBoardRecords) byId.set(r.id, r);
    if (optimisticArchiveRow) {
      byId.set(optimisticArchiveRow.id, {
        ...byId.get(optimisticArchiveRow.id),
        ...optimisticArchiveRow,
      });
    }
    return [...byId.values()].sort((a, b) =>
      (b.paidAt ?? b.completedAt ?? "").localeCompare(
        a.paidAt ?? a.completedAt ?? ""
      )
    );
  }, [pageTab, payrollBoardRecords, optimisticArchiveRow]);

  const orderById = useMemo(() => {
    const map = new Map<string, (typeof allOrders)[number]>();
    for (const order of allOrders) {
      if (order.id) map.set(order.id, order);
      if (order.uuid) map.set(order.uuid, order);
      if (order.legacyId) map.set(order.legacyId, order);
    }
    return map;
  }, [allOrders]);

  // No Source filter here: manuals are merged/split on Orders/MTD before
  // completion, so Payroll rows are effectively form-sourced.
  const sourceRecords =
    pageTab === "archive" ? sortedArchivedPayrollRecords : payrollRecords;

  /** Set while a mark-as-paid save is running. */
  const [markingPaid, setMarkingPaid] = useState<{
    name: string;
    count: number;
  } | null>(null);
  const markingPaidRef = useRef(false);

  /** Saves every mix in one request; the screen changes only once it is in. */
  const markPaidMany = useCallback(
    async (recs: MTDRecord[], toastLabel?: string): Promise<boolean> => {
      if (isViewOnly || recs.length === 0 || markingPaidRef.current) {
        return false;
      }
      setMarkPaidRecord(null);
      setMarkPaidGroup(null);
      markingPaidRef.current = true;
      setMarkingPaid({ name: toastLabel?.trim() || "", count: recs.length });
      let paidAt: string;
      try {
        paidAt = await markMTDRecordsPaid(recs);
      } catch (err) {
        addAlert({
          tone: "error",
          title: "Could not confirm mark as paid",
          message: `${err instanceof Error ? err.message : "Please try again."} Refresh to see what was saved.`,
        });
        return false;
      } finally {
        markingPaidRef.current = false;
        setMarkingPaid(null);
      }
      const paidPatch = { ...patchMarkPayrollPaid(), paidAt };
      const orderMap = new Map(allOrders.map((order) => [order.id, order]));
      const paidRows = recs.map((rec) => ({ ...rec, ...paidPatch }));

      // Hide from Payroll immediately; seed Archive for when that tab opens.
      setOptimisticArchiveRow(paidRows[0] ?? null);
      setOptimisticPaidIds((prev) => {
        const next = new Set(prev);
        for (const rec of recs) {
          next.add(rec.id);
          if (rec.uuid) next.add(rec.uuid);
        }
        return next;
      });

      // Group archive cache writes by form key so multi-form bulk stays correct.
      const byArchiveKey = new Map<
        string,
        { key: ReturnType<typeof mtdBoardQueryKey>; rows: MTDRecord[] }
      >();
      for (const paidRow of paidRows) {
        const meta = resolveMTDFormMeta(paidRow, orderMap);
        const key = mtdBoardQueryKey({
          scope: "archive",
          formType: meta.formType,
          cheerFormSubtype:
            meta.formType === "school-all-star-cheer"
              ? meta.cheerFormSubtype || undefined
              : undefined,
        });
        const bucket = byArchiveKey.get(key) ?? { key, rows: [] };
        bucket.rows.push(paidRow);
        byArchiveKey.set(key, bucket);
      }
      for (const { key, rows } of byArchiveKey.values()) {
        const prevArchive = readMtdBoardCache(key)?.entry;
        const paidIds = new Set(
          rows.flatMap((r) => [r.id, r.uuid].filter(Boolean) as string[])
        );
        const rest = (prevArchive?.records ?? []).filter(
          (r) => !paidIds.has(r.id) && !(r.uuid && paidIds.has(r.uuid))
        );
        writeMtdBoardCache(key, {
          records: [...rows, ...rest],
          nextPageToken: prevArchive?.nextPageToken ?? null,
        });
      }

      syncPayrollBadgeFromCache();

      const producerLabel = toastLabel?.trim() || "";
      const mixNoun = recs.length === 1 ? "mix" : "mixes";
      const countLabel =
        recs.length === 1
          ? "1 mix"
          : `all ${recs.length} mixes`;
      const singleName =
        titleCase(recs[0]?.programName || "").trim() ||
        titleCase(recs[0]?.contactName || "").trim() ||
        "Mix";
      addAlert({
        tone: "success",
        title:
          recs.length === 1 ? "Marked as paid" : "All marked as paid",
        message: producerLabel
          ? `${producerLabel}: ${countLabel} marked as paid and moved to Archive.`
          : recs.length === 1
            ? `${singleName} was marked as paid and moved to Archive.`
            : `${recs.length} ${mixNoun} marked as paid and moved to Archive.`,
      });
      // Stay on Payroll — toast only (no Archive tab jump).
      return true;
    },
    [
      isViewOnly,
      markMTDRecordsPaid,
      allOrders,
      syncPayrollBadgeFromCache,
      addAlert,
    ]
  );

  const markPaid = useCallback(
    (rec: MTDRecord) => {
      void markPaidMany([rec]);
    },
    [markPaidMany]
  );

  const clearHighlight = useCallback(() => {
    setHighlightId(null);
    if (typeof window !== "undefined" && focusParam) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("focus");
      const next = params.toString();
      router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
    }
  }, [focusParam, pathname, router, searchParams]);

  useEffect(() => {
    setHighlightId(focusParam);
  }, [focusParam]);

  useEffect(() => {
    if (pageTab !== "archive") {
      setArchiveSelectedIds(new Set());
      setPendingBulkDeleteIds(null);
    }
  }, [pageTab]);

  useEffect(() => {
    setArchiveSelectedIds(new Set());
  }, [searchQuery, boardProducerFilter, tableFilters]);

  // Focus from board pages only — no full live-MTD hydrate for deep links.
  useEffect(() => {
    if (!focusParam) return;
    const match = (r: MTDRecord) =>
      r.id === focusParam ||
      r.orderId === focusParam ||
      r.uuid === focusParam ||
      r.legacyId === focusParam;
    const focused = payrollBoardRecords.find(match) ?? null;
    if (!focused) return;
    const paid = Boolean(focused.paidAt);
    setPageTab(paid ? "archive" : "view");
    const meta = resolveMTDFormMeta(focused, orderById);
    setFormState(meta.formType);
    if (meta.formType === "school-all-star-cheer" && meta.cheerFormSubtype) {
      setCheerSubtypeState(meta.cheerFormSubtype as CheerFormSubtypeFilter);
    }
    if (meta.formType === "school-all-star-dance" && meta.danceFormSubtype) {
      setDanceSubtypeState(meta.danceFormSubtype as DanceFormSubtypeFilter);
    }
  }, [focusParam, payrollBoardRecords, orderById]);

  const switchForm = useCallback(
    (next: OrderFormType | "all") => {
      if (next === "all") return;
      setForm(next);
      if (next === "school-all-star-cheer") {
        const byCheer = chipCounts.by_cheer_form_subtype || {};
        const nextCheer =
          CHEER_FORM_SUBTABS.find((t) => (byCheer[t.id] ?? 0) > 0)?.id ??
          DEFAULT_CHEER_SUBTYPE;
        setCheerSubtype(nextCheer);
        setDanceSubtype(DEFAULT_DANCE_SUBTYPE);
        return;
      }
      if (next === "school-all-star-dance") {
        const byDance = chipCounts.by_dance_form_subtype || {};
        const nextDance =
          DANCE_FORM_SUBTABS.find((t) => (byDance[t.id] ?? 0) > 0)?.id ??
          DEFAULT_DANCE_SUBTYPE;
        setDanceSubtype(nextDance);
        setCheerSubtype(DEFAULT_CHEER_SUBTYPE);
        return;
      }
      setCheerSubtype(DEFAULT_CHEER_SUBTYPE);
      setDanceSubtype(DEFAULT_DANCE_SUBTYPE);
    },
    [setForm, setCheerSubtype, setDanceSubtype, chipCounts]
  );

  const warmBoardQuery = useCallback(
    (patch: {
      formType?: OrderFormType;
      cheerFormSubtype?: string;
    }) => {
      const nextForm = patch.formType ?? form;
      void prefetchMtdBoard({
        scope: pageTab === "archive" ? "archive" : "payroll",
        formType: nextForm,
        cheerFormSubtype:
          patch.cheerFormSubtype !== undefined
            ? patch.cheerFormSubtype || undefined
            : nextForm === "school-all-star-cheer"
              ? cheerSubtype
              : undefined,
        search: searchQuery.trim() || undefined,
      });
    },
    [form, cheerSubtype, searchQuery, pageTab]
  );

  // One-shot land on a form that has rows. Never re-run after the user (or
  // session restore) picks Cheer/Dance subtype — keepPrevious + empty School
  // Cheer used to snap the dropdown back to All Star Cheer.
  const didAutoLandFormRef = useRef(false);
  useEffect(() => {
    if (didAutoLandFormRef.current) return;
    if (typeof window === "undefined") return;
    if (
      sessionStorage.getItem("slt_payroll_form") ||
      sessionStorage.getItem("slt_payroll_cheer_subtype") ||
      sessionStorage.getItem("slt_payroll_dance_subtype")
    ) {
      didAutoLandFormRef.current = true;
      return;
    }

    if (sourceRecords.length === 0) return;

    const hasVisibleForForm = sourceRecords.some((rec) =>
      matchesFormFilter(rec, orderById, form, cheerSubtype, danceSubtype)
    );
    if (hasVisibleForForm) {
      didAutoLandFormRef.current = true;
      return;
    }

    const latest = sourceRecords[0];
    const meta = resolveMTDFormMeta(latest, orderById);
    setFormState(meta.formType);
    if (meta.formType === "school-all-star-cheer" && meta.cheerFormSubtype) {
      setCheerSubtypeState(meta.cheerFormSubtype as CheerFormSubtypeFilter);
    }
    if (meta.formType === "school-all-star-dance" && meta.danceFormSubtype) {
      setDanceSubtypeState(meta.danceFormSubtype as DanceFormSubtypeFilter);
    }
    didAutoLandFormRef.current = true;
  }, [sourceRecords, orderById, form, cheerSubtype, danceSubtype]);

  const tableFiltered = useMemo(() => {
    // Skip table pipeline on VO/Send — those tabs don't render the board.
    if (!boardTabActive) return [];
    // Prefer toolbar producer dropdown; fall back to Filters → Assigned producer.
    const producerFromToolbar =
      boardProducerFilter && boardProducerFilter !== "all"
        ? boardProducerFilter
        : tableFilters.assignedProducer;
    return filterMTDRecords(sourceRecords, {
      packageTier: tableFilters.packageTier,
      timeLimit: tableFilters.timeLimit,
      split: tableFilters.split,
      assignedProducer: producerFromToolbar,
      requestedProducer: tableFilters.requestedProducer,
      dateFilter: tableFilters.dateFilter,
      scheduleFilter: tableFilters.scheduleFilter,
      infoFilter: tableFilters.infoFilter ?? "all",
      // No Form/Cheer scope on board — any category for the selected producer.
      orderById,
      producers,
    });
  }, [
    boardTabActive,
    sourceRecords,
    tableFilters,
    boardProducerFilter,
    orderById,
    producers,
  ]);

  const filtered = useMemo(() => {
    if (!boardTabActive) return [];
    // Instant client filter on keystrokes; debounced searchQuery drives /mtd/board.
    const q = searchInput.trim();
    const searched = !q
      ? tableFiltered
      : tableFiltered.filter((rec) => matchesMTDSearch(rec, q));
    const sorted = sortMTDRecordsBySortKey(
      searched,
      tableFilters.sortBy ?? "newest",
      producers,
      orderById,
      { packagePrice: "stored" }
    );
    return sortMTDRecordsByViewOrder(sorted, "by_producer", producers);
  }, [
    boardTabActive,
    tableFiltered,
    searchInput,
    tableFilters.sortBy,
    producers,
    orderById,
  ]);

  const confirmDeleteForever = useCallback(async () => {
    if (isViewOnly || deletingForever) return;

    if (deletePaidVoiceover) {
      const id = deletePaidVoiceover.recId;
      setDeletingForever(true);
      try {
        await removePayrollAddon(id);
        setPaidVoiceovers((prev) => prev.filter((a) => a.id !== id));
        setVoiceoversModal((prev) => {
          const rows = prev?.rows.filter((row) => row.recId !== id) ?? [];
          return prev && rows.length > 0 ? { ...prev, rows } : null;
        });
        setDeletePaidVoiceover(null);
      } catch (err) {
        addAlert({
          tone: "error",
          title: "Voiceover was not deleted",
          message: err instanceof Error ? err.message : "Please try again.",
        });
      } finally {
        setDeletingForever(false);
      }
      return;
    }

    if (pendingBulkDeleteIds && pendingBulkDeleteIds.length > 0) {
      const ids = pendingBulkDeleteIds;
      setDeletingForever(true);
      try {
        await removeMTDRecordsBulk(ids);
        setArchiveSelectedIds(new Set());
        setPendingBulkDeleteIds(null);
        syncPayrollBadgeFromCache();
        void reloadPayrollBoard();
      } catch {
        // Error toast from removeMTDRecordsBulk
        void reloadPayrollBoard();
      } finally {
        setDeletingForever(false);
      }
      return;
    }

    if (!deleteForeverRecord) return;
    setDeletingForever(true);
    try {
      await removeMTDRecord(deleteForeverRecord.id);
      setDeleteForeverRecord(null);
      setArchiveSelectedIds((prev) => {
        if (!prev.has(deleteForeverRecord.id)) return prev;
        const next = new Set(prev);
        next.delete(deleteForeverRecord.id);
        return next;
      });
      // Cache already shifted payroll totals — re-read like Orders.
      syncPayrollBadgeFromCache();
      void reloadPayrollBoard();
    } catch {
      // Error toast from removeMTDRecord
    } finally {
      setDeletingForever(false);
    }
  }, [
    isViewOnly,
    deletePaidVoiceover,
    removePayrollAddon,
    addAlert,
    deleteForeverRecord,
    pendingBulkDeleteIds,
    deletingForever,
    removeMTDRecord,
    removeMTDRecordsBulk,
    reloadPayrollBoard,
    syncPayrollBadgeFromCache,
  ]);

  const archiveSelectedCount = archiveSelectedIds.size;
  const archiveAllLoadedSelected =
    filtered.length > 0 &&
    pageTab === "archive" &&
    filtered.every((rec) => archiveSelectedIds.has(rec.id));

  const selectAllLoadedArchive = useCallback(() => {
    setArchiveSelectedIds(new Set(filtered.map((rec) => rec.id)));
  }, [filtered]);

  // Drop selections that left the loaded archive set (after delete / reload).
  useEffect(() => {
    if (pageTab !== "archive" || archiveSelectedIds.size === 0) return;
    const loaded = new Set(filtered.map((rec) => rec.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of archiveSelectedIds) {
      if (loaded.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setArchiveSelectedIds(next);
  }, [pageTab, filtered, archiveSelectedIds]);

  /** Toolbar producer, else Filters → Assigned producer ("all" when none). */
  const boardProducerChoice =
    boardProducerFilter && boardProducerFilter !== "all"
      ? boardProducerFilter
      : tableFilters.assignedProducer && tableFilters.assignedProducer !== "All"
        ? tableFilters.assignedProducer
        : "all";

  /**
   * Filters or a sort other than newest need a producer's every mix to be
   * right, so an open card then loads all of them (in big pages). Plain
   * newest-first loads 10 at a time as pages are reached.
   */
  const payrollRowFiltersActive = useMemo(() => {
    const sortBy = tableFilters.sortBy ?? "newest";
    if (sortBy !== "newest" && sortBy !== "none") return true;
    const defaults = DEFAULT_MTD_TABLE_FILTERS;
    return (
      tableFilters.packageTier !== defaults.packageTier ||
      tableFilters.timeLimit !== defaults.timeLimit ||
      tableFilters.split !== defaults.split ||
      tableFilters.requestedProducer !== defaults.requestedProducer ||
      tableFilters.scheduleFilter !== defaults.scheduleFilter ||
      (tableFilters.infoFilter ?? "all") !== defaults.infoFilter ||
      (tableFilters.dateFilter?.type ?? "all") !== "all"
    );
  }, [tableFilters]);
  /** Rows are narrowed on screen, so the server counts no longer apply. */
  const payrollRowsClientFiltered =
    payrollRowFiltersActive || searchInput.trim() !== searchQuery.trim();

  /** Producer cards: from the producer list, plus voiceover-only producers. */
  const payrollProducerGroups = useMemo(() => {
    if (pageTab !== "view") return [];

    type Group = {
      key: string;
      name: string;
      producer?: (typeof producers)[number];
      /** Key the server pages this producer's mixes by; null for VO-only. */
      loadKey: string | null;
      /** Unpaid mixes on the server, less ones paid or deleted since. */
      mixTotal: number;
      rows: MTDRecord[];
      voiceoverCount: number;
      voiceoverRows: ProducerFacingPayrollRow[];
    };
    const groups: Group[] = [];
    const byLoadKey = new Map<string, Group>();
    const byProducerId = new Map<string, Group>();

    const chosen =
      boardProducerChoice === "all"
        ? null
        : findProducerByAssignmentKey(boardProducerChoice, producers);
    const wanted = (
      producer: (typeof producers)[number] | undefined,
      name: string
    ) => {
      if (boardProducerChoice === "all") return true;
      if (chosen) return producer?.id === chosen.id;
      return normalizeProducerKey(name) === normalizeProducerKey(boardProducerChoice);
    };

    for (const summary of producerPages.summaries ?? []) {
      const isRaw = summary.key.startsWith("raw:");
      const raw = isRaw ? summary.key.slice(4) : "";
      const producer = isRaw
        ? raw
          ? findProducerByAssignmentKey(raw, producers)
          : undefined
        : producers.find((p) => p.id === summary.key);
      const name = producer?.name?.trim() || summary.name || "Unassigned";
      if (!wanted(producer, name)) continue;
      const store = producerPages.stores[summary.key];
      const group: Group = {
        key: isRaw && !raw ? "__unassigned__" : summary.key,
        name,
        producer,
        loadKey: summary.key,
        mixTotal: Math.max(0, summary.count - (store?.removed ?? 0)),
        rows: [],
        voiceoverCount: 0,
        voiceoverRows: [],
      };
      groups.push(group);
      byLoadKey.set(summary.key, group);
      if (producer && !byProducerId.has(producer.id)) {
        byProducerId.set(producer.id, group);
      }
    }

    for (const rec of filtered) {
      const loadKey = producerKeyByRecordId.get(rec.id);
      const group = loadKey ? byLoadKey.get(loadKey) : undefined;
      if (group) group.rows.push(rec);
    }

    // VO-only producers appear on Send Statements, so they show here too.
    if (!searchQuery.trim()) {
      for (const addon of payrollAddons) {
        if (addon.addonType !== "voiceover") continue;
        const producer =
          (addon.producerId
            ? producers.find((p) => p.id === addon.producerId)
            : undefined) ||
          findProducerByAssignmentKey(addon.producerInitials, producers);
        if (!producer?.name?.trim() || byProducerId.has(producer.id)) continue;
        if (!wanted(producer, producer.name)) continue;
        const group: Group = {
          key: producerAssignmentKey(producer),
          name: producer.name.trim(),
          producer,
          loadKey: null,
          mixTotal: 0,
          rows: [],
          voiceoverCount: 0,
          voiceoverRows: [],
        };
        groups.push(group);
        byProducerId.set(producer.id, group);
      }
    }

    // Voiceover lines only (no mixes passed): the same builder as Send.
    for (const group of groups) {
      if (group.key === "__unassigned__") continue;
      group.voiceoverRows = getProducerFacingPayrollRows(
        [],
        allOrders,
        producers,
        group.name,
        undefined,
        payrollAddons,
        orderById
      ).filter(isVoiceoverStatementRow);
      group.voiceoverCount = group.voiceoverRows.length;
    }

    const nonEmpty = groups.filter(
      (g) => g.mixTotal > 0 || g.rows.length > 0 || g.voiceoverCount > 0
    );

    // Server list is A-Z; Z-A flips it. Unassigned stays last.
    const assigned = nonEmpty.filter((g) => g.key !== "__unassigned__");
    const unassigned = nonEmpty.filter((g) => g.key === "__unassigned__");
    assigned.sort((a, b) => {
      const cmp = a.name.localeCompare(b.name, undefined, {
        sensitivity: "base",
      });
      return tableFilters.sortBy === "name_za" ? -cmp : cmp;
    });
    return [...assigned, ...unassigned];
  }, [
    pageTab,
    producerPages.summaries,
    producerPages.stores,
    producerKeyByRecordId,
    boardProducerChoice,
    filtered,
    producers,
    allOrders,
    payrollAddons,
    orderById,
    searchQuery,
    tableFilters.sortBy,
  ]);

  const producerGroupsKey = payrollProducerGroups.map((g) => g.key).join("|");
  const producersTotalPages = Math.max(
    1,
    Math.ceil(payrollProducerGroups.length / PRODUCERS_LIST_PAGE_SIZE)
  );
  const safeProducersPage = Math.min(producersPage, producersTotalPages - 1);
  const pagedPayrollProducerGroups = useMemo(() => {
    const start = safeProducersPage * PRODUCERS_LIST_PAGE_SIZE;
    return payrollProducerGroups.slice(
      start,
      start + PRODUCERS_LIST_PAGE_SIZE
    );
  }, [payrollProducerGroups, safeProducersPage]);
  const producersRangeStart =
    payrollProducerGroups.length === 0
      ? 0
      : safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + 1;
  const producersRangeEnd = Math.min(
    payrollProducerGroups.length,
    (safeProducersPage + 1) * PRODUCERS_LIST_PAGE_SIZE
  );
  const showProducersPager =
    payrollProducerGroups.length > PRODUCERS_LIST_PAGE_SIZE;

  const pagedProducerKeys = useMemo(
    () => pagedPayrollProducerGroups.map((group) => group.key),
    [pagedPayrollProducerGroups]
  );
  const pagedProducerKeysKey = pagedProducerKeys.join("|");

  useEffect(() => {
    setProducersPage(0);
  }, [producerGroupsKey, boardProducerFilter, searchQuery, pageTab]);

  // First producer on the page open; rest collapsed.
  useEffect(() => {
    if (pageTab !== "view") return;
    const keys = pagedProducerKeysKey
      ? pagedProducerKeysKey.split("|").filter(Boolean)
      : [];
    setCollapsedProducerGroups(new Set(keys.slice(1)));
    setCollapsedForKeys(pagedProducerKeysKey);
  }, [pageTab, pagedProducerKeysKey]);

  const toggleProducerGroupCollapsed = useCallback((key: string) => {
    setCollapsedProducerGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const anyProducerGroupExpanded =
    pagedProducerKeys.length > 0 &&
    pagedProducerKeys.some((key) => !collapsedProducerGroups.has(key));

  const toggleAllProducerGroupsCollapsed = useCallback(() => {
    setCollapsedProducerGroups((prev) => {
      if (anyProducerGroupExpanded) {
        return new Set([...prev, ...pagedProducerKeys]);
      }
      const next = new Set(prev);
      for (const key of pagedProducerKeys) next.delete(key);
      return next;
    });
  }, [anyProducerGroupExpanded, pagedProducerKeys]);

  const goToPrevProducersPage = useCallback(() => {
    setProducersPage((p) => Math.max(0, p - 1));
  }, []);

  const goToNextProducersPage = useCallback(() => {
    setProducersPage((p) => Math.min(producersTotalPages - 1, p + 1));
  }, [producersTotalPages]);

  // Open cards on this page load their first 10 mixes (or all of them while
  // filters are on). Later pages load as the card's table reaches them.
  const { loadNext: loadNextProducerPage, loadAll: loadAllProducerRows } =
    producerPages;
  useEffect(() => {
    if (pageTab !== "view") return;
    // Wait until this page's cards have their open/closed state, so closed
    // cards do not load.
    if (collapsedForKeys !== pagedProducerKeysKey) return;
    for (const group of pagedPayrollProducerGroups) {
      if (!group.loadKey || collapsedProducerGroups.has(group.key)) continue;
      const store = producerPages.stores[group.loadKey];
      if (store?.loading || store?.error) continue;
      if (payrollRowFiltersActive) {
        if (!store?.started || store.nextPageToken) {
          void loadAllProducerRows(group.loadKey).catch(() => {
            /* card shows the error */
          });
        }
      } else if (!store?.started) {
        void loadNextProducerPage(group.loadKey);
      }
    }
  }, [
    pageTab,
    pagedPayrollProducerGroups,
    collapsedProducerGroups,
    collapsedForKeys,
    pagedProducerKeysKey,
    producerPages.stores,
    payrollRowFiltersActive,
    loadNextProducerPage,
    loadAllProducerRows,
  ]);

  /** Mark all as paid waits for the producer's every mix, then confirms. */
  const [markAllLoadingKey, setMarkAllLoadingKey] = useState<string | null>(
    null
  );
  const startMarkAllPaid = useCallback(
    async (groupKey: string, loadKey: string | null) => {
      if (loadKey) {
        setMarkAllLoadingKey(groupKey);
        try {
          await loadAllProducerRows(loadKey);
        } catch (err) {
          addAlert({
            tone: "error",
            title: "Could not load every mix",
            message: err instanceof Error ? err.message : "Please try again.",
          });
          setMarkAllLoadingKey(null);
          return;
        }
      }
      // The confirm opens from the effect below once the rows are on the card.
      setMarkAllLoadingKey(null);
      setPendingMarkAllKey(groupKey);
    },
    [loadAllProducerRows, addAlert]
  );
  const [pendingMarkAllKey, setPendingMarkAllKey] = useState<string | null>(
    null
  );
  useEffect(() => {
    if (!pendingMarkAllKey) return;
    setPendingMarkAllKey(null);
    const group = payrollProducerGroups.find((g) => g.key === pendingMarkAllKey);
    if (!group || group.rows.length + group.voiceoverRows.length === 0) return;
    setMarkPaidRecord(null);
    setMarkPaidGroup({
      name: group.name,
      rows: group.rows,
      voiceoverIds: group.voiceoverRows.map((row) => row.recId),
    });
  }, [pendingMarkAllKey, payrollProducerGroups]);

  const rushStateForRecord = useCallback(
    (rec: MTDRecord) => {
      const order = findLinkedOrder(rec, allOrders);
      const producerObj = findProducerByAssignmentKey(
        rec.assignedProducer,
        producers
      );
      const isRush = payrollRowIsRushOrder(rec, order);
      const key = rec.uuid || rec.id;
      const addonBase = rushFeeAddonForRecord(rec.id, rec.orderId, payrollAddons);
      const overlay = rushOverlay[key];
      const unit = addonBase?.unitAmount ?? DEFAULT_RUSH_FEE_UNIT;
      const addon = overlay
        ? {
            ...(addonBase ?? {}),
            amount: rushCustomerTotal(unit, overlay.quantity),
            quantity: overlay.quantity,
            unitAmount: unit,
            compensationOverridden:
              overlay.compensationOverridden ??
              addonBase?.compensationOverridden ??
              false,
            compensationRate: overlay.compensationOverridden
              ? overlay.compensationRate ?? null
              : addonBase?.compensationRate ?? null,
            producerId: addonBase?.producerId ?? producerObj?.id ?? null,
          }
        : addonBase;
      const selection = resolveRushFeeSelection({
        isRush,
        producerRate: producerObj?.rushFeeRate,
        producerId: producerObj?.id,
        addon,
      });
      return { order, producerObj, isRush, addon, selection };
    },
    [allOrders, producers, payrollAddons, rushOverlay]
  );

  const totalPayroll = useMemo(() => {
    if (!boardTabActive) return 0;
    // Mix editors: package payout plus rush compensation once.
    // Voiceovers are paid separately to VO producers.
    const mixTotal = filtered.reduce((sum, rec) => {
      const { order, producerObj, selection } = rushStateForRecord(rec);
      const meta = resolveMTDFormMeta(rec, orderById);
      const priced = payrollAmountsForRow(rec, order, meta, orderById);
      const custPrice = priced.customerPrice;
      const payrollPrice = priced.payrollPrice;
      const selectedRate = finalizedPayrollRate(order);

      const seRushFee =
        meta.formType === "sports-entertainment"
          ? sportsEntertainmentIncludedRushFeeAmount({
              isRush: payrollRowIsRushOrder(rec, order),
              formType: meta.formType,
              category: order?.category || rec.category,
              finalCustomerPrice: custPrice,
              finalPayrollPrice: payrollPrice,
            })
          : 0;
      const calc = computeClientPayroll(
        producerObj,
        custPrice,
        null,
        selectedRate,
        rec.manualPayoutInput ?? null,
        meta.canonicalSubtypeId,
        payrollPrice,
        {
          // Package (+ SE Magento rush × rushFeeRate). Cheer Rushby added below.
          rushFeeQuantity: 0,
          includeRushFeeInPayout: false,
          sportsEntertainmentRushFee: seRushFee,
          danceVoiceover: null,
          hasTraditionalVoiceover: false,
          hasThemedVoiceover: false,
          cheerVoiceover20: false,
          cheerVoiceover40: false,
          formType: meta.formType,
          rushFeeCompensationRate: producerObj?.rushFeeRate ?? 1.0,
        }
      );
      const base =
        packagePayoutMatchingCompliance(
          order,
          calc.producerPayout,
          priced.savedPayrollPrice,
          payrollPrice,
          meta.formType
        ) ?? 0;
      const withRush = finalizeMixPayout(base, calc.status, selection) ?? 0;
      const misc = miscAdjustmentAmount(rec.id, rec.orderId, payrollAddons);
      const payout = applyMiscAdjustmentToPayout(withRush, misc) ?? withRush;
      return sum + payout;
    }, 0);

    const voTotal = payrollAddons
      .filter((a) => a.addonType === "voiceover")
      .reduce((sum, a) => sum + a.amount, 0);
    return mixTotal + voTotal;
  }, [boardTabActive, filtered, orderById, payrollAddons, rushStateForRecord]);

  const formCounts = useMemo(
    () => (chipCounts.by_form_type || {}) as Record<OrderFormType, number>,
    [chipCounts.by_form_type]
  );

  const cheerSubtypeCounts = useMemo(
    () =>
      (chipCounts.by_cheer_form_subtype || {}) as Record<
        CheerFormSubtypeFilter,
        number
      >,
    [chipCounts.by_cheer_form_subtype]
  );

  const danceSubtypeCounts = useMemo(
    () =>
      (chipCounts.by_dance_form_subtype || {}) as Record<
        DanceFormSubtypeFilter,
        number
      >,
    [chipCounts.by_dance_form_subtype]
  );

  const emptyMessage = useMemo(() => {
    if (pageTab === "archive") {
      if (sortedArchivedPayrollRecords.length === 0) {
        return "No paid mixes in archive yet. Mark a mix as Paid on Payroll to move it here.";
      }
      if (filtered.length === 0) {
        return "No archived mixes match the current category or filters.";
      }
      return "No mixes to show.";
    }
    if (payrollRecords.length === 0) {
      return "No completed mixes in payroll yet. On MTD, set status to Completed and click Confirm & Move to Payroll in the final step.";
    }
    if (filtered.length === 0) {
      return "No mixes match the current category or filters. Try another tab or clear filters.";
    }
    return "No mixes to show.";
  }, [
    pageTab,
    sortedArchivedPayrollRecords.length,
    payrollRecords.length,
    filtered.length,
  ]);

  // Build unique program options from allOrders for the add-on modals
  const programOptions = useMemo(() => {
    if (!boardTabActive) return [];
    const seen = new Set<string>();
    const result: { programName: string; contactName: string; category: string }[] = [];
    for (const order of allOrders) {
      const key = order.programName?.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push({
        programName: order.programName,
        contactName: order.contactName || order.customerName || "",
        category: order.category || "",
      });
    }
    return result.sort((a, b) => a.programName.localeCompare(b.programName));
  }, [boardTabActive, allOrders]);

  const handleDeleteAddon = useCallback(
    async (id: string) => {
      try {
        await removePayrollAddon(id);
      } catch (err) {
        addAlert({
          tone: "error",
          title: "Voiceover was not deleted",
          message: err instanceof Error ? err.message : "Please try again.",
        });
        // Callers keep their dialog open, and an edit must not add a duplicate.
        throw err;
      }
      setAddonDeleteId(null);
    },
    [removePayrollAddon, addAlert]
  );

  const payrollAddonsRef = useRef(payrollAddons);
  payrollAddonsRef.current = payrollAddons;
  const knownRushAddonRef = useRef(new Map<string, PayrollAddon>());
  const rushSaveTimerRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const clearRushOverlay = useCallback((key: string) => {
    delete rushOverlayRef.current[key];
    setRushOverlay({ ...rushOverlayRef.current });
  }, []);

  const flushRushFeeSave = useCallback(
    async (rec: MTDRecord) => {
      const key = rec.uuid || rec.id;
      const overlay = rushOverlayRef.current[key];
      if (!overlay) return;

      const order = findLinkedOrder(rec, allOrders);
      if (!payrollRowIsRushOrder(rec, order)) {
        clearRushOverlay(key);
        rushPendingClear.delete(key);
        return;
      }

      const producer = findProducerByAssignmentKey(
        rec.assignedProducer,
        producers
      );
      const existing =
        rushFeeAddonForRecord(rec.id, rec.orderId, payrollAddonsRef.current) ||
        knownRushAddonRef.current.get(key) ||
        null;
      const quantity = Math.max(0, Math.min(100, Math.round(overlay.quantity) || 0));

      // Qty 0 = remove the add-on. Never PATCH quantity 0 (API 422).
      if (quantity < 1) {
        rushPendingClear.add(key);
        if (rushCreateInflight.has(key) && !existing) {
          // Create still running: delete in that path once it finishes.
          clearRushOverlay(key);
          return;
        }
        if (existing) {
          try {
            await removePayrollAddon(existing.id);
          } catch (err) {
            console.error("Failed to remove rush fee:", err);
            return;
          }
          knownRushAddonRef.current.delete(key);
        }
        rushPendingClear.delete(key);
        clearRushOverlay(key);
        return;
      }

      rushPendingClear.delete(key);

      const current = resolveRushFeeSelection({
        isRush: true,
        producerRate: producer?.rushFeeRate,
        producerId: producer?.id,
        addon: existing,
      });
      const unit = current.unitAmount > 0 ? current.unitAmount : DEFAULT_RUSH_FEE_UNIT;
      const rawOverridden = Boolean(overlay.compensationOverridden);
      const compensationRate = rawOverridden
        ? normalizeCompensationFraction(overlay.compensationRate)
        : null;
      // Avoid 422: override flag with a missing rate is rejected by the API.
      const overridden = rawOverridden && compensationRate != null;
      const amount = rushCustomerTotal(unit, quantity);
      const producerId = producer?.id || null;
      const producerInitials =
        producer?.initials || rec.assignedProducer || null;

      try {
        if (!existing && rushCreateInflight.has(key)) return;
        if (!existing) rushCreateInflight.add(key);
        const saved = existing
          ? await updatePayrollAddon(existing.id, {
              quantity,
              unitAmount: unit,
              amount,
              compensationRate,
              compensationOverridden: overridden,
              producerId,
              producerInitials,
            })
          : await addPayrollAddon({
              orderId: rec.orderId || rec.id,
              mtdId: rec.id,
              programName: rec.programName || "-",
              teamName: (rec as { teamName?: string }).teamName || null,
              contactName: rec.contactName || null,
              category:
                resolveMTDFormMeta(rec, orderById).formType ===
                "school-all-star-dance"
                  ? "Dance"
                  : "Cheer",
              addonType: "rush_fee",
              amount,
              quantity,
              unitAmount: unit,
              compensationRate,
              compensationOverridden: overridden,
              rateSource: "predefined",
              producerId,
              producerInitials,
            });

        // User cleared while create was in flight: drop the row now.
        if (rushPendingClear.has(key) || (rushOverlayRef.current[key]?.quantity ?? 1) < 1) {
          rushPendingClear.delete(key);
          knownRushAddonRef.current.delete(key);
          clearRushOverlay(key);
          try {
            await removePayrollAddon(saved.id);
          } catch (err) {
            console.error("Failed to remove rush fee after clear:", err);
          }
          return;
        }

        knownRushAddonRef.current.set(key, saved);
        clearRushOverlay(key);
      } catch (err) {
        console.error("Failed to save rush fee:", err);
      } finally {
        rushCreateInflight.delete(key);
      }
    },
    [
      allOrders,
      producers,
      orderById,
      addPayrollAddon,
      updatePayrollAddon,
      removePayrollAddon,
      clearRushOverlay,
    ]
  );

  const persistRushFee = useCallback(
    (rec: MTDRecord, next: { quantity: number; ratePercent?: number }) => {
      if (isViewOnly) return;
      const key = rec.uuid || rec.id;
      const producer = findProducerByAssignmentKey(
        rec.assignedProducer,
        producers
      );
      const producerRate = normalizeCompensationFraction(producer?.rushFeeRate);
      const quantity = Math.max(0, Math.min(100, Math.round(next.quantity) || 0));
      const prior = rushOverlayRef.current[key];
      const existingAddon = rushFeeAddonForRecord(
        rec.id,
        rec.orderId,
        payrollAddonsRef.current
      );
      let compensationOverridden =
        prior?.compensationOverridden ?? existingAddon?.compensationOverridden;
      let compensationRate =
        prior?.compensationRate ?? existingAddon?.compensationRate ?? null;

      if (next.ratePercent !== undefined) {
        const selected = normalizeCompensationFraction(next.ratePercent);
        if (selected == null) return;
        compensationOverridden =
          producerRate == null || !compensationRatesEqual(selected, producerRate);
        compensationRate = compensationOverridden ? selected : null;
      }

      if (quantity < 1) {
        rushPendingClear.add(key);
        compensationOverridden = false;
        compensationRate = null;
      } else {
        rushPendingClear.delete(key);
      }

      rushOverlayRef.current = {
        ...rushOverlayRef.current,
        [key]: {
          quantity,
          compensationOverridden: compensationOverridden ?? false,
          compensationRate: compensationOverridden ? compensationRate ?? null : null,
        },
      };
      setRushOverlay({ ...rushOverlayRef.current });

      const existingTimer = rushSaveTimerRef.current.get(key);
      if (existingTimer) clearTimeout(existingTimer);
      // Clear immediately so a second click/double-click removes without waiting.
      const delay = quantity < 1 ? 0 : RUSH_SAVE_DEBOUNCE_MS;
      rushSaveTimerRef.current.set(
        key,
        setTimeout(() => {
          rushSaveTimerRef.current.delete(key);
          void flushRushFeeSave(rec);
        }, delay)
      );
    },
    [isViewOnly, producers, flushRushFeeSave]
  );

  // Rush Order Yes/No is informational (and gates the Rush Fee controls).
  // Never auto-create a Rushby payroll add-on: admin must add amount/qty
  // explicitly. Drop orphan fees when Rush Order is No; de-dupe extras;
  // clear an override that belonged to a previous producer.
  const orphanRushCleanupRef = useRef(new Set<string>());
  const overrideResetRef = useRef(new Set<string>());
  const duplicateRushCleanupRef = useRef(new Set<string>());
  useEffect(() => {
    if (isViewOnly || pageTab !== "view") return;
    for (const rec of payrollRecords) {
      const key = rec.uuid || rec.id;
      const { isRush, addon, producerObj, selection } = rushStateForRecord(rec);
      const matches = rushFeeAddonsForRecord(rec.id, rec.orderId, payrollAddonsRef.current);

      if (!isRush) {
        for (const extra of matches) {
          if (orphanRushCleanupRef.current.has(extra.id)) continue;
          orphanRushCleanupRef.current.add(extra.id);
          knownRushAddonRef.current.delete(key);
          void removePayrollAddon(extra.id);
        }
        continue;
      }

      for (const extra of matches) {
        if (!addon || extra.id === addon.id) continue;
        if (duplicateRushCleanupRef.current.has(extra.id)) continue;
        duplicateRushCleanupRef.current.add(extra.id);
        void removePayrollAddon(extra.id);
      }

      if (
        addon?.compensationOverridden &&
        addon.producerId &&
        producerObj?.id &&
        addon.producerId !== producerObj.id
      ) {
        const resetKey = `${addon.id}:${producerObj.id}`;
        if (!overrideResetRef.current.has(resetKey)) {
          overrideResetRef.current.add(resetKey);
          void persistRushFee(rec, {
            quantity: Math.max(1, selection.quantity || 1),
          });
        }
      }
    }
  }, [
    isViewOnly,
    pageTab,
    payrollRecords,
    rushStateForRecord,
    persistRushFee,
    removePayrollAddon,
  ]);

  // Send: unpaid board mixes + VOs, clipped to confirmed period ranges (union).
  // Producer list first; each producer's rows load when opened or sent.
  // 1-year "unpaid and paid": the first day of the period, else undefined.
  const sendPaidSince = sendPeriod?.includePaid
    ? sendPeriod.ranges[0]?.start
    : undefined;
  const sendData = useSendProducerData(
    "payroll",
    pageTab === "send" && sendPeriod ? sendPeriod.ranges : null,
    sendPaidSince
  );
  const statementError = sendData.error;
  const retryStatementData = sendData.retry;
  const sendPayrollRecords = useMemo(
    () =>
      sendData.records
        .filter(
          (r) => sendPaidSince || (!r.paidAt && !optimisticPaidIds.has(r.id))
        )
        .sort((a, b) =>
          (b.completedAt ?? "").localeCompare(a.completedAt ?? "")
        ),
    [sendData.records, optimisticPaidIds, sendPaidSince]
  );
  const sendOrders = useMemo(() => {
    const byId = new Map(allOrders.map((o) => [o.id, o]));
    for (const order of sendData.orders) byId.set(order.id, order);
    return [...byId.values()];
  }, [allOrders, sendData.orders]);
  const sendOrderById = useMemo(() => {
    const map = new Map<string, (typeof allOrders)[number]>();
    for (const order of sendOrders) {
      if (order.id) map.set(order.id, order);
      if (order.uuid) map.set(order.uuid, order);
      if (order.legacyId) map.set(order.legacyId, order);
    }
    return map;
  }, [sendOrders]);

  // Statements must not be previewed or sent before rush, misc and voiceover
  // lines are in, or they would go out short.
  const [sendExtrasState, setSendExtrasState] = useState<{
    key: string;
    status: "loading" | "ready" | "error";
    /** Paid-side lines. Kept out of shared state, like the Archive's. */
    paid: PayrollAddon[];
  }>({ key: "", status: "loading", paid: [] });
  const sendExtrasKey = sendPaidSince ?? "";
  const sendExtras =
    sendExtrasState.key === sendExtrasKey ? sendExtrasState.status : "loading";
  const [sendExtrasAttempt, setSendExtrasAttempt] = useState(0);
  useEffect(() => {
    const key = sendPaidSince ?? "";
    const settle = (status: "loading" | "ready" | "error", paid: PayrollAddon[]) =>
      setSendExtrasState({ key, status, paid });
    if (pageTab !== "send") {
      setSendExtrasState({ key: "", status: "loading", paid: [] });
      return;
    }
    let cancelled = false;
    settle("loading", []);
    Promise.all([
      sendPaidSince
        ? fetchPaidStatementAddonsApi(sendPaidSince)
        : Promise.resolve([] as PayrollAddon[]),
      ensurePayrollLinkedAddonsLoaded(),
      ensureVoiceoverAddonsLoaded(),
    ]).then(
      ([paid]) => {
        if (!cancelled) settle("ready", paid);
      },
      () => {
        if (!cancelled) settle("error", []);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [
    pageTab,
    sendPaidSince,
    sendExtrasAttempt,
    ensurePayrollLinkedAddonsLoaded,
    ensureVoiceoverAddonsLoaded,
  ]);
  const sendPayrollAddons = useMemo(() => {
    if (sendExtrasState.paid.length === 0) return payrollAddons;
    const byId = new Map(payrollAddons.map((a) => [a.id, a]));
    for (const addon of sendExtrasState.paid) byId.set(addon.id, addon);
    return [...byId.values()];
  }, [payrollAddons, sendExtrasState.paid]);

  const [hiddenStatementColumns, setHiddenStatementColumns] = useState<
    string[]
  >([]);
  useEffect(() => {
    setHiddenStatementColumns(readStatementHiddenColumns(user?.id));
  }, [user?.id]);

  const sendProducerNames = useMemo(() => {
    if (!sendPeriod?.ranges?.length || !sendData.summaries) return [];
    // Mix producers come from the server list; voiceover-only producers
    // from the voiceovers already in memory.
    const names = new Set(sendData.summaries.map((s) => s.name));
    for (const name of getPayrollSendProducerNames(
      [],
      sendOrderById,
      producers,
      null,
      "all",
      "all",
      sendPeriod.ranges,
      sendPayrollAddons,
      []
    )) {
      names.add(name);
    }
    return [...names].sort();
  }, [
    sendPeriod,
    sendData.summaries,
    sendOrderById,
    producers,
    sendPayrollAddons,
  ]);


  // Names already come from period-scoped mixes/VO — do not rebuild every
  // producer statement here (1-year Send would OOM on large boards).
  const sendStatementProducerNames = sendProducerNames;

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

  const addonsLocked = isViewOnly || pageTab === "archive";

  const columns: Column<MTDRecord>[] = useMemo(
    () => {
      if (!boardTabActive) return [];
      const programHeader = "Program Name";
      const contactHeader = getContactColumnHeader(
        form,
        cheerSubtype === "all" ? undefined : cheerSubtype,
        danceSubtype === "all" ? undefined : danceSubtype
      );
      const baseCols: Column<MTDRecord>[] = [
      {
        key: "rowId",
        header: "ID",
        width: "56px",
        align: "center",
        sticky: "left" as const,
        cellClassName: compactCellClass,
        headerClassName: compactHeaderClass,
        render: (_rec, index) => (
          <span className="text-[12px] tabular-nums text-brand-ink">
            {index + 1}
          </span>
        ),
      },
      {
        key: "createdAt",
        header: "Timestamp",
        width: "128px",
        align: "center",
        nowrap: true,
        sticky: "left" as const,
        cellClassName: compactCellClass,
        headerClassName: compactHeaderClass,
        render: (rec) => (
          <span className="whitespace-nowrap text-[11px] tabular-nums text-brand-ink-secondary">
            {formatDisplayDateTime(resolveMtdTimestamp(rec, allOrders))}
          </span>
        ),
      },
      {
        key: "contact",
        header: contactHeader,
        width: contactHeader.length > 14 ? "150px" : "100px",
        align: "left" as const,
        nowrap: false,
        sticky: "left" as const,
        cellClassName: clsx(
          compactCellClass,
          contactHeader.length > 14 ? "max-w-[150px]" : "max-w-[100px]"
        ),
        headerClassName: clsx(
          compactHeaderClass,
          contactHeader.length > 14 && "whitespace-normal leading-tight"
        ),
        render: (rec) => {
          const linked = findLinkedOrder(rec, allOrders);
          const name = titleCase(
            getOrderContactPersonName(
              linked || orderFromMTDRecord(rec),
              rec.contactName,
              rec.programName
            )
          ).trim();
          return (
            <TruncatedText
              text={name || "No data"}
              className={clsx(
                "w-full min-w-0 text-left",
                compactTextClass,
                !name && "text-brand-ink-tertiary"
              )}
              style={{ maxWidth: "100%" }}
            />
          );
        },
      },
      {
        key: "program",
        header: programHeader,
        width: programHeader.length > 14 ? "150px" : "100px",
        align: "left" as const,
        nowrap: false,
        sticky: "left" as const,
        cellClassName: clsx(
          compactCellClass,
          programHeader.length > 14 ? "max-w-[150px]" : "max-w-[100px]"
        ),
        headerClassName: clsx(
          compactHeaderClass,
          "whitespace-normal leading-tight"
        ),
        render: (rec) => {
          const linked = findLinkedOrder(rec, allOrders);
          const name = getOrderIdentityName(
            linked || orderFromMTDRecord(rec)
          ).trim();
          return (
            <TruncatedText
              text={name || "No data"}
              className={clsx(
                "w-full min-w-0 text-left",
                compactTextClass,
                !name && "text-brand-ink-tertiary"
              )}
              style={{ maxWidth: "100%" }}
            />
          );
        },
      },
      {
        key: "package",
        header: "Package type",
        width: "120px",
        align: "center",
        nowrap: false,
        sticky: "left" as const,
        cellClassName: clsx(compactCellClass, "max-w-[120px]"),
        headerClassName: compactHeaderClass,
        render: (rec) => {
          const linked = findLinkedOrder(rec, allOrders);
          const meta = resolveMTDFormMeta(rec, orderById);
          const raw =
            linked?.packageType || linked?.package || rec.package || "";
          const label = magentoPackageBoardLabel(
            meta.formType,
            raw,
            meta.danceFormSubtype,
            meta.cheerFormSubtype
          );
          return (
            <TruncatedText
              text={label || "No data"}
              className={clsx(
                "mx-auto w-full min-w-0 text-center font-medium",
                compactTextClass,
                !label && "text-brand-ink-tertiary"
              )}
              style={{ maxWidth: "100%" }}
            />
          );
        },
      },
      {
        key: "editor",
        header: "Assigned producer",
        width: "100px",
        align: "center",
        cellClassName: clsx(compactCellClass, "max-w-[100px]"),
        headerClassName: compactHeaderClass,
        render: (rec) => {
          const assigned = rec.assignedProducer?.trim() || "";
          const producer = assigned
            ? findProducerByAssignmentKey(assigned, producers)
            : undefined;
          const tip = producer?.name?.trim() || assigned || "Unassigned";
          return (
            <div className="flex items-center justify-center">
              {assigned ? (
                <HoverTip label={tip} placement="top">
                  <Avatar
                    producer={producer}
                    initials={assigned}
                    size="xs"
                  />
                </HoverTip>
              ) : (
                <span className="text-[11px] text-brand-ink-tertiary">—</span>
              )}
            </div>
          );
        },
      },
      {
        key: "invoice",
        header: "Invoice #",
        width: "108px",
        align: "center",
        cellClassName: clsx(compactCellClass, "max-w-[108px]"),
        headerClassName: compactHeaderClass,
        render: (rec) => (
          <span className="text-[12px] font-semibold tabular-nums text-brand-ink">
            {rec.invoice}
          </span>
        ),
      },
      {
        key: "mixStart",
        header: "Mix start\ndate",
        width: "112px",
        align: "center",
        cellClassName: compactCellClass,
        headerClassName: clsx(
          compactHeaderClass,
          "whitespace-pre-line leading-tight"
        ),
        render: (rec) => (
          <span className="text-[12px] tabular-nums text-brand-ink-secondary">
            {formatDisplayDate(toIsoDateString(rec.mixStartDate))}
          </span>
        ),
      },
      {
        key: "mixEnd",
        header: "Mix due\ndate",
        width: "112px",
        align: "center",
        cellClassName: compactCellClass,
        headerClassName: clsx(
          compactHeaderClass,
          "whitespace-pre-line leading-tight"
        ),
        render: (rec) => (
          <span className="text-[12px] tabular-nums text-brand-ink-secondary">
            {formatDisplayDate(toIsoDateString(rec.mixEndDate ?? ""))}
          </span>
        ),
      },
      ...(form !== "school-anthem"
        ? [
            {
              key: "timeLimit",
              header: "Mix Length",
              width: "80px",
              align: "center" as const,
              cellClassName: compactCellClass,
              headerClassName: compactHeaderClass,
              render: (rec: MTDRecord) => {
                const linked = findLinkedOrder(rec, allOrders);
                const order = orderFromMTDRecord(rec, linked, orderById);
                const limit = resolveProducerStatementMixLength(
                  rec,
                  order,
                  linked,
                  orderById
                );
                return (
                  <span
                    className={clsx(
                      "text-[12px] tabular-nums",
                      limit === "-"
                        ? "text-brand-ink-tertiary"
                        : "text-brand-ink"
                    )}
                  >
                    {limit}
                  </span>
                );
              },
            },
          ]
        : []),
      {
        key: "price",
        header: "Package Price",
        width: "110px",
        align: "center",
        cellClassName: compactCellClass,
        headerClassName: compactHeaderClass,
        render: (rec) => {
          const order = findLinkedOrder(rec, allOrders);
          const custPrice =
            order?.finalCustomerPrice ??
            order?.systemCalculatedCustomerPrice ??
            rec.finalCustomerPrice ??
            rec.price;
          const isOverridden = Boolean(
            order?.finalCustomerPriceOverridden ?? rec.finalCustomerPriceOverridden
          );

          return (
            <div className="flex flex-col items-center">
              <div className="flex items-center justify-center gap-1">
                <span className="text-[12px] font-semibold tabular-nums text-brand-ink">
                  {formatPrice(custPrice)}
                </span>
                {isOverridden && (
                  <span
                    className="rounded bg-brand-orange/10 px-1 py-0.2 text-[9px] font-semibold uppercase text-brand-orange ring-1 ring-inset ring-brand-orange/20"
                    title="Customer price overridden"
                  >
                    edited
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      ];

      baseCols.push(
      {
        key: "payout",
        header: "Producer Payout",
        width: "148px",
        align: "center",
        cellClassName: "!px-2 !py-1.5",
        headerClassName: "!px-2 !py-2",
        render: (rec) => {
          const { order, producerObj, selection } = rushStateForRecord(rec);
          const model = producerObj?.compensationModel;
          const meta = resolveMTDFormMeta(rec, orderById);
          const priced = payrollAmountsForRow(rec, order, meta, orderById);
          const custPrice = priced.customerPrice;
          const payrollPrice = priced.payrollPrice;

          const selectedRate = finalizedPayrollRate(order);

          const seRushFee =
            meta.formType === "sports-entertainment"
              ? sportsEntertainmentIncludedRushFeeAmount({
                  isRush: payrollRowIsRushOrder(rec, order),
                  formType: meta.formType,
                  category: order?.category || rec.category,
                  finalCustomerPrice: custPrice,
                  finalPayrollPrice: payrollPrice,
                })
              : 0;
          const calculated = computeClientPayroll(
            producerObj,
            custPrice,
            null,
            selectedRate,
            rec.manualPayoutInput ?? null,
            meta.canonicalSubtypeId,
            payrollPrice,
            {
              // Package (+ SE Magento rush × rushFeeRate). Cheer Rushby below.
              rushFeeQuantity: 0,
              includeRushFeeInPayout: false,
              sportsEntertainmentRushFee: seRushFee,
              rushFeeCompensationRate: producerObj?.rushFeeRate ?? 1.0,
              danceVoiceover: null,
              hasTraditionalVoiceover: false,
              hasThemedVoiceover: false,
              cheerVoiceover20: false,
              cheerVoiceover40: false,
              formType: meta.formType,
            }
          );

          const withRush = finalizeMixPayout(
            packagePayoutMatchingCompliance(
              order,
              calculated.producerPayout,
              priced.savedPayrollPrice,
              payrollPrice,
              meta.formType
            ),
            calculated.status,
            selection
          );
          const miscAdj = miscAdjustmentAmount(
            rec.id,
            rec.orderId,
            payrollAddons
          );
          const payout = applyMiscAdjustmentToPayout(withRush, miscAdj);
          const isRateOverridden = order?.rateSource === "manual_override";
          const isPriceOverridden = Boolean(
            order?.finalCustomerPriceOverridden ?? rec.finalCustomerPriceOverridden
          );

          const viewCalc = (
            <PayoutCalculationButton
              onOpen={() => setPayoutViewRecord(rec)}
            />
          );

          if (model === "not_paid_for_mixing") {
            // Misc adjustments still apply when the mix itself is unpaid.
            const unpaidTotal = applyMiscAdjustmentToPayout(0, miscAdj) ?? 0;
            return (
              <div className="flex flex-col items-center">
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[12px] font-semibold tabular-nums text-brand-ink">
                    {formatPrice(unpaidTotal)}
                  </span>
                  {viewCalc}
                </div>
                <span className="text-[10px] text-brand-ink-tertiary">
                  Not Paid for Mixing
                </span>
              </div>
            );
          }

          if (model === "hourly_manual") {
            return (
              <div className="flex flex-col items-center">
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[12px] font-semibold tabular-nums text-brand-ink">
                    {payout !== undefined && payout !== null
                      ? formatPrice(payout)
                      : "Hourly"}
                  </span>
                  {viewCalc}
                </div>
                <span className="text-[10px] text-brand-ink-tertiary">
                  Manual Pay Sheet
                </span>
              </div>
            );
          }

          if (payout === undefined || payout === null) {
            return (
              <div className="flex flex-col items-center">
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[12px] font-semibold tabular-nums text-brand-orange">
                    Needs Review
                  </span>
                  {viewCalc}
                </div>
                <span className="text-[10px] text-brand-ink-tertiary">
                  No rate on file
                </span>
              </div>
            );
          }

          return (
            <div className="flex flex-col items-center">
              <div className="flex items-center justify-center gap-1">
                <span className="text-[12px] font-bold tabular-nums text-brand-success">
                  {formatPrice(payout)}
                </span>
                {(isRateOverridden || isPriceOverridden) && (
                  <span
                    className="rounded bg-brand-orange/10 px-1 py-0.2 text-[9px] font-semibold uppercase text-brand-orange ring-1 ring-inset ring-brand-orange/20"
                    title="Rate or customer price overridden"
                  >
                    edited
                  </span>
                )}
                {viewCalc}
              </div>
            </div>
          );
        },
      },
      {
        key: "completedAt",
        header: "Completed",
        width: "112px",
        align: "center",
        cellClassName: "!px-2 !py-1.5",
        headerClassName: "!px-2 !py-2",
        render: (rec) => (
          <span className="text-[12px] tabular-nums text-brand-ink-secondary">
            {rec.completedAt
              ? formatDisplayDate(rec.completedAt.slice(0, 10))
              : "-"}
          </span>
        ),
      },
      {
        key: "rushOrder",
        header: "Rush order",
        width: "120px",
        align: "center",
        cellClassName: "!px-2 !py-1.5",
        headerClassName: "!px-2 !py-2",
        render: (rec) => {
          const order = findLinkedOrder(rec, allOrders);
          const isRush = payrollRowIsRushOrder(rec, order);
          const meta = resolveMTDFormMeta(rec, orderById);
          const custPrice =
            order?.finalCustomerPrice ?? rec.finalCustomerPrice ?? rec.price;
          const payrollPrice =
            order?.finalPayrollPrice ?? rec.finalPayrollPrice ?? rec.price;
          const producerObj = findProducerByAssignmentKey(
            rec.assignedProducer,
            producers
          );
          const seIncluded = sportsEntertainmentIncludedRushCompensation({
            isRush,
            formType: meta.formType,
            category: order?.category || rec.category,
            finalCustomerPrice: custPrice,
            finalPayrollPrice: payrollPrice,
            rushFeeRate: producerObj?.rushFeeRate ?? null,
          });

          if (!isRush) {
            return (
              <span className="text-[12px] text-brand-ink-tertiary">No</span>
            );
          }

          const badge = (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-orange-soft px-2 py-0.5 text-[11px] font-semibold text-brand-orange-deep">
              Yes
              {seIncluded ? (
                <span className="tabular-nums font-semibold">
                  ({formatPrice(seIncluded.compensation)})
                </span>
              ) : null}
            </span>
          );

          if (!seIncluded) return badge;

          return (
            <HoverTip
              placement="top"
              label={`$${seIncluded.feeAmount} Sports Entertainment rush fee already applied in the producer payout.`}
            >
              {badge}
            </HoverTip>
          );
        },
      },
      {
        key: "miscAdjustment",
        header: "Misc Adjustment",
        width: "128px",
        align: "center",
        cellClassName: "!px-2 !py-1.5",
        headerClassName: "!px-2 !py-2",
        render: (rec) => {
          const amount = miscAdjustmentAmount(
            rec.id,
            rec.orderId,
            payrollAddons
          );
          const label =
            amount !== 0 ? formatSignedMiscAdjustment(amount) : "Add";
          return (
            <div
              className="flex items-center justify-center"
              data-stop-row-nav
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                disabled={addonsLocked}
                onClick={() => setMiscAdjustmentRecord(rec)}
                title="Miscellaneous Adjustment"
                className={
                  amount !== 0
                    ? "inline-flex h-7 items-center rounded-md border border-brand-orange/35 bg-brand-orange/10 px-2.5 text-[11px] font-semibold tabular-nums text-brand-orange transition hover:bg-brand-orange/18 disabled:cursor-not-allowed disabled:opacity-50"
                    : "inline-flex h-7 items-center rounded-md border border-brand-line px-2.5 text-[11px] font-semibold text-brand-ink-secondary transition hover:border-brand-orange/40 hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-50"
                }
              >
                {label}
              </button>
            </div>
          );
        },
      },
      {
        key: "rushFee",
        header: "Rush Fee",
        width: "1px",
        nowrap: false,
        align: "center",
        cellClassName:
          "!px-1 !py-1 !max-w-none w-px overflow-visible whitespace-normal",
        headerClassName: "!px-1 !py-1.5 whitespace-nowrap",
        render: (rec) => {
          const { isRush, selection, producerObj } = rushStateForRecord(rec);
          return (
            <PayrollRushFeeControls
              rushOrder={isRush}
              selection={selection}
              producerRate={producerObj?.rushFeeRate}
              readOnly={addonsLocked}
              onQuantity={(quantity) => {
                void persistRushFee(rec, { quantity });
              }}
              onRate={(percent) => {
                void persistRushFee(rec, {
                  quantity: Math.max(1, selection.quantity || 1),
                  ratePercent: percent,
                });
              }}
            />
          );
        },
      }
      );

      if (pageTab === "archive") {
        baseCols.push({
          key: "paidAt",
          header: "Paid",
          width: "112px",
          align: "center",
          cellClassName: "!px-2 !py-1.5",
          headerClassName: "!px-2 !py-2",
          render: (rec) => (
            <span className="text-[12px] tabular-nums text-brand-ink-secondary">
              {rec.paidAt
                ? formatDisplayDate(rec.paidAt.slice(0, 10))
                : "-"}
            </span>
          ),
        });
        if (!isViewOnly) {
          baseCols.push({
            key: "deleteForever",
            header: "Archive",
            width: "128px",
            align: "center",
            cellClassName: "!px-2 !py-1.5",
            headerClassName: "!px-2 !py-2",
            render: (rec) => (
              <div
                className="flex items-center justify-center"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDeleteForeverRecord(rec);
                  }}
                  className={deleteForeverBtnClass}
                  title="Delete forever"
                >
                  <Trash2 className="h-3 w-3" strokeWidth={2.25} />
                  <span>Delete forever</span>
                </button>
              </div>
            ),
          });
        }
      } else if (pageTab === "view" && !isViewOnly) {
        baseCols.push({
          key: "markPaid",
          header: "Paid",
          width: "96px",
          align: "center",
          cellClassName: "!px-2 !py-1.5",
          headerClassName: "!px-2 !py-2",
          render: (rec) => (
            <div
              className="flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setMarkPaidRecord(rec)}
                className={paidBtnClass}
                title="Mark paid and move to archive"
              >
                <Check className="h-3 w-3" strokeWidth={2.5} />
                <span>Paid</span>
              </button>
            </div>
          ),
        });
      }

      return baseCols;
    },
    [
      boardTabActive,
      form,
      cheerSubtype,
      danceSubtype,
      addonsLocked,
      isViewOnly,
      orderById,
      allOrders,
      producers,
      payrollAddons,
      rushStateForRecord,
      persistRushFee,
      pageTab,
    ]
  );

  const visibleColumns = useMemo(
    () => applyPayrollColumnPrefs(columns, columnPrefs),
    [columns, columnPrefs]
  );

  const miscAdjustmentExisting = useMemo(
    () =>
      miscAdjustmentRecord
        ? miscAdjustmentAddonForRecord(
            miscAdjustmentRecord.id,
            miscAdjustmentRecord.orderId,
            payrollAddons
          )
        : null,
    [miscAdjustmentRecord, payrollAddons]
  );

  const persistMiscAdjustment = useCallback(
    async (payload: CreatePayrollAddonPayload) => {
      const rec = miscAdjustmentRecord;
      if (!rec) return;

      const isPendingAddon = (id: string) => id.startsWith("pending-addon-");

      // Always read the latest list: a stale closure after create would miss
      // the row and POST a second misc_adjustment for the same mix.
      const latest = payrollAddonsRef.current;
      const matches = latest.filter((addon) => {
        if (addon.addonType !== "misc_adjustment") return false;
        // Optimistic rows aren't server IDs — never PATCH/DELETE them.
        if (isPendingAddon(addon.id)) return false;
        const aMtd = addon.mtdId ? String(addon.mtdId).trim() : "";
        const aOrd = addon.orderId ? String(addon.orderId).trim() : "";
        const rId = String(rec.id).trim();
        const rOrd = rec.orderId ? String(rec.orderId).trim() : "";
        if (aMtd && (aMtd === rId || (rOrd && aMtd === rOrd))) return true;
        if (aOrd && ((rOrd && aOrd === rOrd) || aOrd === rId)) return true;
        return false;
      });

      const primary = matches[0] ?? null;
      // Keep exactly one misc adjustment per mix: drop duplicates.
      for (const extra of matches.slice(1)) {
        await removePayrollAddon(extra.id);
      }

      if (primary) {
        await updatePayrollAddon(primary.id, { amount: payload.amount });
        return;
      }
      await addPayrollAddon(payload);
    },
    [
      miscAdjustmentRecord,
      addPayrollAddon,
      updatePayrollAddon,
      removePayrollAddon,
    ]
  );

  const clearMiscAdjustment = useCallback(async () => {
    const rec = miscAdjustmentRecord;
    if (!rec) return;
    const matches = payrollAddonsRef.current.filter((addon) => {
      if (addon.addonType !== "misc_adjustment") return false;
      const aMtd = addon.mtdId ? String(addon.mtdId).trim() : "";
      const aOrd = addon.orderId ? String(addon.orderId).trim() : "";
      const rId = String(rec.id).trim();
      const rOrd = rec.orderId ? String(rec.orderId).trim() : "";
      if (aMtd && (aMtd === rId || (rOrd && aMtd === rOrd))) return true;
      if (aOrd && ((rOrd && aOrd === rOrd) || aOrd === rId)) return true;
      return false;
    });
    for (const addon of matches) {
      await removePayrollAddon(addon.id);
    }
  }, [miscAdjustmentRecord, removePayrollAddon]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ReturnNavBanner />
      <PageHeader
        compact
        title="Payroll"
        subtitle={
          pageTab === "view"
            ? "Ready for payout"
            : pageTab === "archive"
              ? "Paid mixes · delete forever when done"
              : undefined
        }
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            {pageTab === "send" ? (
              <button
                type="button"
                onClick={() => {
                  setPageTab("view");
                  setSendPeriod(null);
                  void prefetchMtdBoardCounts({ scope: "payroll" }).then(() =>
                    syncPayrollBadgeFromCache()
                  );
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/70 bg-white px-3 text-[13px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line hover:bg-brand-bg/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/20"
                title="Back to unpaid payroll"
              >
                <span>Back to Payroll</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSendPeriodModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-line/70 bg-white px-3 text-[13px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line hover:bg-brand-bg/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/20"
                title="Send producer statements"
              >
                <Send className="h-4 w-4" strokeWidth={2} />
                <span>Send Statements</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (pageTab === "archive") {
                  setPageTab("view");
                  void prefetchMtdBoardCounts({ scope: "payroll" }).then(() =>
                    syncPayrollBadgeFromCache()
                  );
                  return;
                }
                setPageTab("archive");
              }}
              aria-pressed={pageTab === "archive"}
              className={clsx(
                "inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/20",
                pageTab === "archive"
                  ? "border-brand-orange/40 bg-brand-orange-soft/40 text-brand-orange"
                  : "border-brand-line/70 bg-white text-brand-ink hover:border-brand-line hover:bg-brand-bg/60"
              )}
              title={
                pageTab === "archive"
                  ? "Back to unpaid payroll"
                  : "View paid mixes archive"
              }
            >
              <Archive className="h-4 w-4" strokeWidth={2} />
              <span>Archive</span>
            </button>
          </div>
        }
        tabs={
          pageTab === "send" ? undefined : (
            <Tabs
              accent="orange"
              value={pageTab === "archive" ? "" : pageTab}
              onChange={(value) => {
                const next = value as PayrollPageTab;
                setPageTab(next);
                // Payroll badge only — Archive never warms /mtd/counts.
                if (next === "view") {
                  void prefetchMtdBoardCounts({ scope: "payroll" }).then(() =>
                    syncPayrollBadgeFromCache()
                  );
                }
              }}
              options={[
                {
                  value: "view",
                  label: "Payroll",
                  count: payrollBadgeTotal || undefined,
                },
                {
                  value: "voiceovers",
                  label: isViewOnly ? "Voiceovers" : "Add Voiceover",
                },
              ]}
            />
          )
        }
        toolbar={
          pageTab === "view" || pageTab === "archive" ? (
            <MTDPageToolbar
              hideFormFilters
              boardProducerFilter={boardProducerFilter}
              onBoardProducerFilterChange={setBoardProducerFilter}
              records={sourceRecords}
              producers={producers}
              orderById={orderById}
              filters={tableFilters}
              onFiltersChange={(patch) =>
                setTableFilters((prev) => ({ ...prev, ...patch }))
              }
              onFiltersReset={() =>
                setTableFilters((prev) => ({
                  ...DEFAULT_MTD_TABLE_FILTERS,
                  sortBy: prev.sortBy ?? "newest",
                }))
              }
              afterSort={
                <PayrollColumnsMenu
                  grouped
                  userId={user?.id}
                  prefs={columnPrefs}
                  onPrefsChange={setColumnPrefs}
                />
              }
            />
          ) : pageTab === "voiceovers" ? (
            <div className="relative z-40 inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-brand-elevated/80 p-0.5 ring-1 ring-inset ring-brand-line/40">
              <OrderFormFilters
                grouped
                portalMenus
                form={form}
                cheerSubtype={cheerSubtype}
                danceSubtype={danceSubtype}
                onFormChange={switchForm}
                onCheerSubtypeChange={setCheerSubtype}
                onDanceSubtypeChange={setDanceSubtype}
                formCounts={formCounts}
                cheerCounts={cheerSubtypeCounts}
                danceCounts={danceSubtypeCounts}
                showOptionCounts={false}
              />
            </div>
          ) : (
            <PayrollSendToolbar
              producers={producers}
              selectedSendEditor={selectedSendEditor}
              onSelectedSendEditorChange={setSelectedSendEditor}
              sortBy={sendSortBy}
              onSortByChange={setSendSortBy}
              columnsMenu={
                <PayrollColumnsMenu
                  grouped
                  fixedColumns={STATEMENT_COLUMNS}
                  prefs={{ hidden: hiddenStatementColumns, order: [] }}
                  onPrefsChange={({ hidden }) => {
                    setHiddenStatementColumns(hidden);
                    writeStatementHiddenColumns(user?.id, hidden);
                  }}
                />
              }
            />
          )
        }
      />

      <div className="min-h-0 flex-1 overflow-auto px-2 pb-6 pt-5 lg:px-3">
        {pageTab === "archive" ? (
          <div className="min-h-0 space-y-4">
            {!isViewOnly && archiveSelectedCount > 0 ? (
              <div className="flex flex-col gap-2 rounded-xl border border-brand-danger/20 bg-brand-danger/[0.06] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-[12px] text-brand-ink">
                  <span className="font-semibold tabular-nums text-brand-danger">
                    {archiveSelectedCount}
                  </span>{" "}
                  selected
                  {!archiveAllLoadedSelected && filtered.length > archiveSelectedCount ? (
                    <>
                      {" "}
                      ·{" "}
                      <button
                        type="button"
                        onClick={selectAllLoadedArchive}
                        className="font-semibold text-brand-orange underline-offset-2 hover:underline"
                      >
                        Select all {filtered.length} loaded
                      </button>
                    </>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setArchiveSelectedIds(new Set())}
                    disabled={deletingForever}
                    className="inline-flex h-8 items-center rounded-lg px-2.5 text-[12px] font-medium text-brand-ink-secondary transition hover:bg-white/70 hover:text-brand-ink disabled:opacity-60"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ids = Array.from(archiveSelectedIds);
                      if (ids.length === 0) return;
                      setDeleteForeverRecord(null);
                      setPendingBulkDeleteIds(ids);
                    }}
                    disabled={deletingForever}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand-danger/35 bg-brand-danger/10 px-3 text-[12px] font-semibold text-brand-danger transition hover:bg-brand-danger/18 disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2.25} />
                    Delete selected ({archiveSelectedCount})
                  </button>
                </div>
              </div>
            ) : null}
            <div className="dashboard-panel dashboard-panel-framed overflow-hidden">
              <p className="px-3 py-2.5 text-[12px] font-semibold text-brand-ink">
                Paid mixes
              </p>
              <DataTable
                key="archive"
                columns={visibleColumns}
                data={filtered}
                rowKey={(rec) => rec.id}
                emptyMessage={emptyMessage}
                loading={payrollBoardLoading && filtered.length === 0}
                pageSize={10}
                resetKey={`archive-${searchQuery}-${boardProducerFilter}`}
                embedded
                showScrollIndicator={false}
                highlightRowKey={highlightId}
                onClearHighlight={clearHighlight}
                selection={
                  isViewOnly
                    ? undefined
                    : {
                        selectedKeys: archiveSelectedIds,
                        onChange: setArchiveSelectedIds,
                        disabled: deletingForever,
                      }
                }
              />
            </div>
            {Boolean(payrollNextPageToken) ? (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => void loadMorePayrollBoard()}
                  disabled={payrollBoardLoadingMore}
                  className="inline-flex h-9 items-center rounded-xl border border-brand-line/60 bg-white px-4 text-[12px] font-semibold text-brand-ink shadow-sm transition hover:border-brand-line hover:bg-brand-bg disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {payrollBoardLoadingMore ? "Loading…" : "Load more"}
                </button>
              </div>
            ) : null}
            {paidVoiceoverGroups.length > 0 ? (
              <div className="dashboard-panel dashboard-panel-framed px-3 py-2.5">
                <p className="text-[12px] font-semibold text-brand-ink">
                  Paid voiceovers
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {paidVoiceoverGroups.map((group) => (
                    <button
                      key={group.name}
                      type="button"
                      onClick={() =>
                        setVoiceoversModal({
                          name: group.name,
                          rows: group.rows,
                        })
                      }
                      title={`View paid voiceovers for ${group.name}`}
                      className="inline-flex h-9 items-center gap-2 rounded-full border border-brand-line/55 bg-white py-1 pl-1.5 pr-3 text-[12px] font-semibold text-brand-ink transition hover:border-brand-line hover:bg-brand-bg"
                    >
                      <Avatar
                        producer={group.producer}
                        name={group.name}
                        size="xs"
                      />
                      {group.name}
                      <span className="font-medium text-brand-ink-secondary">
                        Voiceovers {group.rows.length}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : pageTab === "view" ? (
          <div className="min-h-0 space-y-4">
            {markingPaid ? (
              <LoadingState
                className="rounded-xl border border-brand-line/70 bg-brand-surface/60 py-4"
                message={`Marking ${markingPaid.count} mix${markingPaid.count === 1 ? "" : "es"} as paid${markingPaid.name ? ` for ${markingPaid.name}` : ""}… Keep this page open.`}
              />
            ) : null}
            {payrollProducerGroups.length > 0 &&
            (showProducersPager || pagedPayrollProducerGroups.length > 1) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-line/70 bg-brand-surface/50 px-3 py-1.5">
                <p className="text-[11px] font-medium text-brand-ink-tertiary">
                  {showProducersPager
                    ? `Producers ${producersRangeStart}–${producersRangeEnd} of ${payrollProducerGroups.length}`
                    : `${payrollProducerGroups.length} producer${
                        payrollProducerGroups.length === 1 ? "" : "s"
                      }`}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pagedPayrollProducerGroups.length > 1 ? (
                    <button
                      type="button"
                      onClick={toggleAllProducerGroupsCollapsed}
                      className="inline-flex h-8 items-center rounded-lg border border-brand-line/60 bg-white px-3 text-[12px] font-semibold text-brand-ink-secondary shadow-sm transition hover:border-brand-line hover:bg-brand-bg hover:text-brand-ink"
                    >
                      {anyProducerGroupExpanded
                        ? "Collapse all"
                        : "Expand all"}
                    </button>
                  ) : null}
                  {showProducersPager ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeProducersPage === 0}
                        onClick={goToPrevProducersPage}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-brand-ink-secondary transition hover:bg-brand-bg hover:text-brand-ink disabled:opacity-30"
                        aria-label="Previous producers page"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      <span className="min-w-[4rem] text-center text-[11px] font-semibold tabular-nums text-brand-ink-secondary">
                        {`${safeProducersPage + 1} / ${producersTotalPages}`}
                      </span>
                      <button
                        type="button"
                        disabled={safeProducersPage >= producersTotalPages - 1}
                        onClick={goToNextProducersPage}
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
            {producerPages.error && !producerPages.summaries ? (
              <div className="py-12 text-center text-[13px] text-brand-ink-secondary">
                <p>Payroll could not be loaded: {producerPages.error}</p>
                <button
                  type="button"
                  onClick={producerPages.reload}
                  className="mt-2 font-semibold text-brand-blue"
                >
                  Try again
                </button>
              </div>
            ) : !producerPages.summaries ? (
              <div className="dashboard-panel dashboard-panel-framed overflow-hidden">
                <DataTable
                  columns={visibleColumns}
                  data={[]}
                  rowKey={(rec) => rec.id}
                  emptyMessage={emptyMessage}
                  loading
                  pageSize={10}
                  embedded
                  showScrollIndicator={false}
                />
              </div>
            ) : payrollProducerGroups.length === 0 ? (
              <div className="dashboard-panel dashboard-panel-framed overflow-hidden">
                <DataTable
                  columns={visibleColumns}
                  data={[]}
                  rowKey={(rec) => rec.id}
                  emptyMessage={
                    searchQuery.trim() || boardProducerChoice !== "all"
                      ? "No unpaid mixes match the current search or producer."
                      : emptyMessage
                  }
                  pageSize={10}
                  embedded
                  showScrollIndicator={false}
                />
              </div>
            ) : (
              pagedPayrollProducerGroups.map((group, index) => {
                const displayIndex =
                  safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + index;
                return (
                  <ProducerGroupSection
                    key={group.key}
                    index={displayIndex}
                    name={group.name}
                    producer={group.producer}
                    initials={
                      group.key === "__unassigned__"
                        ? "?"
                        : group.producer?.initials || group.key
                    }
                    collapsed={collapsedProducerGroups.has(group.key)}
                    onToggle={() => toggleProducerGroupCollapsed(group.key)}
                    voiceoverCount={group.voiceoverCount}
                    onViewVoiceovers={
                      group.voiceoverRows.length > 0
                        ? () =>
                            setVoiceoversModal({
                              name: group.name,
                              rows: group.voiceoverRows,
                            })
                        : undefined
                    }
                    onMoveAllToArchive={
                      isViewOnly ||
                      group.mixTotal +
                        group.rows.length +
                        group.voiceoverRows.length ===
                        0 ||
                      markAllLoadingKey !== null ||
                      markingPaid !== null
                        ? undefined
                        : () => void startMarkAllPaid(group.key, group.loadKey)
                    }
                    moveAllDisabled={
                      isViewOnly ||
                      markAllLoadingKey !== null ||
                      markingPaid !== null
                    }
                  >
                    {markAllLoadingKey === group.key ? (
                      <p className="px-1 pb-2 text-[12px] text-brand-ink-secondary">
                        Loading every mix for {group.name}…
                      </p>
                    ) : null}
                    {(() => {
                      const store = group.loadKey
                        ? producerPages.stores[group.loadKey]
                        : undefined;
                      if (!group.loadKey || (group.mixTotal === 0 && group.rows.length === 0)) {
                        return (
                          <p className="px-1 text-[12px] text-brand-ink-secondary">
                            No unpaid mixes. Voiceover payouts only.
                          </p>
                        );
                      }
                      if (store?.error && group.rows.length === 0) {
                        return (
                          <p className="px-1 text-[12px] text-brand-ink-secondary">
                            Mixes could not be loaded: {store.error}{" "}
                            <button
                              type="button"
                              onClick={() =>
                                void loadNextProducerPage(group.loadKey!)
                              }
                              className="font-semibold text-brand-blue"
                            >
                              Try again
                            </button>
                          </p>
                        );
                      }
                      const waitingForAll =
                        payrollRowFiltersActive &&
                        Boolean(!store?.started || store?.nextPageToken);
                      const loadKey = group.loadKey;
                      return (
                        <div className="dashboard-panel dashboard-panel-framed overflow-hidden rounded-2xl">
                          <DataTable
                            key={`view-${group.key}`}
                            columns={visibleColumns}
                            data={waitingForAll ? [] : group.rows}
                            rowKey={(rec) => rec.id}
                            emptyMessage={
                              payrollRowsClientFiltered
                                ? "No mixes for this producer match the current filters."
                                : emptyMessage
                            }
                            loading={
                              waitingForAll ||
                              (!store?.started && group.rows.length === 0)
                            }
                            pageSize={PAYROLL_PRODUCER_PAGE_SIZE}
                            totalCount={
                              payrollRowsClientFiltered
                                ? undefined
                                : group.mixTotal
                            }
                            hasMore={
                              !payrollRowFiltersActive &&
                              Boolean(store?.nextPageToken)
                            }
                            onLoadMore={
                              payrollRowFiltersActive
                                ? undefined
                                : () => void loadNextProducerPage(loadKey)
                            }
                            loadingMore={Boolean(store?.loading)}
                            resetKey={`view-${group.key}-${searchQuery}-${boardProducerFilter}-${payrollRowFiltersActive}`}
                            embedded
                            showScrollIndicator={false}
                            highlightRowKey={highlightId}
                            onClearHighlight={clearHighlight}
                          />
                        </div>
                      );
                    })()}
                  </ProducerGroupSection>
                );
              })
            )}
          </div>
        ) : pageTab === "voiceovers" ? (
          <VoiceoversPanel
            payrollAddons={payrollAddons}
            producers={producers}
            mtdRecords={unpaidPayrollForPanels}
            allOrders={allOrders}
            form={form}
            cheerSubtype={cheerSubtype}
            danceSubtype={danceSubtype}
            readOnly={isViewOnly}
            onAdd={addPayrollAddon}
            onDelete={handleDeleteAddon}
          />
        ) : sendPeriod && (!sendData.summaries || sendExtras !== "ready") ? (
          statementError ? (
            <LoadError
              message={`Statements could not be loaded: ${statementError}`}
              onRetry={retryStatementData}
            />
          ) : sendExtras === "error" ? (
            <LoadError
              message="Voiceovers and fees could not be loaded."
              onRetry={() => setSendExtrasAttempt((n) => n + 1)}
            />
          ) : (
            <LoadingState message="Loading statement records…" />
          )
        ) : sendPeriod ? (
          <PayrollSendPanel
            producerNames={sendStatementProducerNames}
            categoryProducers={producers}
            selectedSendEditor={selectedSendEditor}
            sendPeriod={sendPeriod}
            payrollRecords={sendPayrollRecords}
            allOrders={sendOrders}
            producers={producers}
            payrollAddons={sendPayrollAddons}
            sortBy={sendSortBy}
            hiddenColumns={hiddenStatementColumns}
            loadProducer={sendData.loadProducer}
            requestProducers={sendData.requestProducers}
            isProducerReady={sendData.isReady}
            producerCounts={sendData.counts}
            producerData={sendData.dataFor}
            producerError={(name) => sendData.failed.get(name)}
            onRetryProducer={sendData.retryProducer}
          />
        ) : null}
      </div>

      <SendStatementsPeriodModal
        open={sendPeriodModalOpen}
        onClose={() => setSendPeriodModalOpen(false)}
        onConfirm={(selection) => {
          setSendPeriod(selection);
          setSendPeriodModalOpen(false);
          setPageTab("send");
        }}
      />

      <PayoutCalculationModal
        open={Boolean(payoutViewRecord)}
        record={payoutViewRecord}
        allOrders={allOrders}
        producers={producers}
        payrollAddons={payrollAddons}
        onClose={() => setPayoutViewRecord(null)}
      />

      <MarkPaidConfirmModal
        open={Boolean(markPaidRecord) || Boolean(markPaidGroup)}
        record={markPaidRecord}
        producerName={markPaidGroup?.name}
        mixCount={markPaidGroup?.rows.length ?? 0}
        voiceoverCount={markPaidGroup?.voiceoverIds.length ?? 0}
        onClose={() => {
          setMarkPaidRecord(null);
          setMarkPaidGroup(null);
        }}
        onConfirm={() => {
          if (markPaidGroup) {
            const { rows, voiceoverIds, name } = markPaidGroup;
            setMarkPaidGroup(null);
            void (async () => {
              // Mixes first: if they are not saved, leave voiceovers alone.
              if (rows.length > 0 && !(await markPaidMany(rows, name))) return;
              if (voiceoverIds.length === 0) return;
              await markVoiceoversPaid(voiceoverIds).then(
                () => {
                  if (rows.length === 0) {
                    addAlert({
                      tone: "success",
                      title: "Voiceovers marked as paid",
                      message: `${name}: moved to Archive.`,
                    });
                  }
                },
                (err) => {
                  addAlert({
                    tone: "error",
                    title: "Voiceovers were not marked as paid",
                    message: `${name}: ${err instanceof Error ? err.message : "please try again."}`,
                  });
                }
              );
            })();
            return;
          }
          if (markPaidRecord) markPaid(markPaidRecord);
        }}
      />

      <ProducerVoiceoversModal
        open={Boolean(voiceoversModal)}
        producerName={voiceoversModal?.name ?? ""}
        rows={voiceoversModal?.rows ?? []}
        onClose={() => {
          if (!deletePaidVoiceover) setVoiceoversModal(null);
        }}
        onDelete={
          pageTab === "archive" && !isViewOnly
            ? setDeletePaidVoiceover
            : undefined
        }
      />

      <MiscAdjustmentModal
        open={Boolean(miscAdjustmentRecord)}
        record={miscAdjustmentRecord}
        existing={miscAdjustmentExisting}
        allOrders={allOrders}
        producers={producers}
        onClose={() => setMiscAdjustmentRecord(null)}
        onSave={persistMiscAdjustment}
        onClear={clearMiscAdjustment}
      />

      <DeleteForeverConfirmModal
        open={
          Boolean(deleteForeverRecord) ||
          Boolean(deletePaidVoiceover) ||
          Boolean(pendingBulkDeleteIds && pendingBulkDeleteIds.length > 0)
        }
        record={deleteForeverRecord}
        count={pendingBulkDeleteIds?.length}
        voiceoverName={
          deletePaidVoiceover
            ? deletePaidVoiceover.programName || "Voiceover"
            : undefined
        }
        deleting={deletingForever}
        onClose={() => {
          if (deletingForever) return;
          setDeleteForeverRecord(null);
          setDeletePaidVoiceover(null);
          setPendingBulkDeleteIds(null);
        }}
        onConfirm={() => void confirmDeleteForever()}
      />
    </div>
  );
}

