"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { OrderFormFilters } from "@/components/orders/OrderFormFilters";
import { ProducerGroupSection } from "@/components/payroll/ProducerGroupSection";
import { Avatar } from "@/components/ui/Avatar";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { SoftSelect, type SoftSelectOption } from "@/components/ui/SoftSelect";
import { formatPrice, titleCase } from "@/lib/data";
import { formatDisplayDate, portalIsoDate } from "@/lib/dates";
import {
  findProducerByAssignmentKey,
  producerDisplayName,
} from "@/lib/editor-assignment";
import { groupVoiceoversByProducer } from "@/lib/voiceover-groups";
import {
  countMTDByCheerSubtype,
  countMTDByDanceSubtype,
  countMTDByForm,
} from "@/lib/mtd-filters";
import { getPayrollRecords } from "@/lib/mtd-completion";
import { scheduleFormFilterLabel } from "@/lib/schedule-filters";
import {
  fetchVoiceoverProgramLinkApi,
  fetchVoiceoverProgramsApi,
} from "@/lib/api/voiceover-programs";
import {
  filterPayrollAddonsForForm,
  voiceoverCategoryBucketForForm,
} from "@/lib/payroll-send-filters";
import type { CreatePayrollAddonPayload } from "@/lib/api/payroll-addons";
import type {
  CheerFormSubtypeFilter,
  DanceFormSubtypeFilter,
  MTDRecord,
  Order,
  OrderFormType,
  PayrollAddon,
  Producer,
} from "@/types";

const CHEER_RATES = [
  { label: "$20", value: 20, source: "predefined" as const },
  { label: "$40", value: 40, source: "predefined" as const },
  { label: "Manual", value: null, source: "manual" as const },
];

const DANCE_RATES = [
  { label: "$25", value: 25, source: "predefined" as const },
  { label: "$75", value: 75, source: "predefined" as const },
  { label: "Manual", value: null, source: "manual" as const },
];

/** Same page size as Payroll board DataTable. */
const VOICEOVER_PAGE_SIZE = 10;
/** Producer cards per Voiceovers page — matches Payroll / MTD. */
const PRODUCERS_LIST_PAGE_SIZE = 10;

function categoryFromForm(form: OrderFormType): "Cheer" | "Dance" {
  return voiceoverCategoryBucketForForm(form) ?? "Cheer";
}

type VoiceoversPanelProps = {
  payrollAddons: PayrollAddon[];
  producers: Producer[];
  mtdRecords: MTDRecord[];
  allOrders: Order[];
  form?: OrderFormType;
  cheerSubtype?: CheerFormSubtypeFilter;
  danceSubtype?: DanceFormSubtypeFilter;
  readOnly?: boolean;
  onAdd: (payload: CreatePayrollAddonPayload) => Promise<unknown>;
  onDelete: (id: string) => Promise<void>;
};

export function VoiceoversPanel({
  payrollAddons,
  producers,
  mtdRecords,
  allOrders,
  form: pageForm = "school-all-star-cheer",
  cheerSubtype: pageCheerSubtype = "all-star-cheer",
  danceSubtype: pageDanceSubtype = "pom",
  readOnly = false,
  onAdd,
  onDelete,
}: VoiceoversPanelProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PayrollAddon | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PayrollAddon | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState(
    () => new Set<string>()
  );
  const [producersPage, setProducersPage] = useState(0);

  async function confirmDelete() {
    if (!deleteTarget || deletingId) return;
    const id = deleteTarget.id;
    setDeletingId(id);
    try {
      await onDelete(id);
      setDeleteTarget(null);
    } catch {
      // The page shows the error. Keep the dialog open to retry.
    } finally {
      setDeletingId(null);
    }
  }

  const payrollBoardRecords = useMemo(
    () => getPayrollRecords(mtdRecords),
    [mtdRecords]
  );

  const orderById = useMemo(
    () => new Map(allOrders.map((order) => [order.id, order])),
    [allOrders]
  );

  const voiceovers = useMemo(() => {
    return filterPayrollAddonsForForm(
      payrollAddons,
      pageForm,
      pageCheerSubtype,
      pageDanceSubtype,
      payrollBoardRecords,
      orderById
    )
      .filter((a) => a.addonType === "voiceover")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [
    payrollAddons,
    pageForm,
    pageCheerSubtype,
    pageDanceSubtype,
    payrollBoardRecords,
    orderById,
  ]);

  const voiceoverGroups = useMemo(
    () => groupVoiceoversByProducer(voiceovers, producers),
    [voiceovers, producers]
  );

  const producerGroupsKey = voiceoverGroups.map((g) => g.key).join("|");
  const producersTotalPages = Math.max(
    1,
    Math.ceil(voiceoverGroups.length / PRODUCERS_LIST_PAGE_SIZE)
  );
  const safeProducersPage = Math.min(producersPage, producersTotalPages - 1);
  const pagedVoiceoverGroups = useMemo(() => {
    const start = safeProducersPage * PRODUCERS_LIST_PAGE_SIZE;
    return voiceoverGroups.slice(start, start + PRODUCERS_LIST_PAGE_SIZE);
  }, [voiceoverGroups, safeProducersPage]);
  const producersRangeStart =
    voiceoverGroups.length === 0
      ? 0
      : safeProducersPage * PRODUCERS_LIST_PAGE_SIZE + 1;
  const producersRangeEnd = Math.min(
    voiceoverGroups.length,
    (safeProducersPage + 1) * PRODUCERS_LIST_PAGE_SIZE
  );
  const showProducersPager =
    voiceoverGroups.length > PRODUCERS_LIST_PAGE_SIZE;

  const pagedProducerKeys = useMemo(
    () => pagedVoiceoverGroups.map((group) => group.key),
    [pagedVoiceoverGroups]
  );
  const pagedProducerKeysKey = pagedProducerKeys.join("|");

  useEffect(() => {
    setProducersPage(0);
  }, [producerGroupsKey, pageForm, pageCheerSubtype, pageDanceSubtype]);

  // First producer on the page open; rest collapsed.
  useEffect(() => {
    const keys = pagedProducerKeysKey
      ? pagedProducerKeysKey.split("|").filter(Boolean)
      : [];
    setCollapsedGroups(new Set(keys.slice(1)));
  }, [pagedProducerKeysKey]);

  const toggleGroup = useCallback((key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const anyProducerGroupExpanded =
    pagedProducerKeys.length > 0 &&
    pagedProducerKeys.some((key) => !collapsedGroups.has(key));

  const toggleAllProducerGroupsCollapsed = useCallback(() => {
    setCollapsedGroups((prev) => {
      if (anyProducerGroupExpanded) {
        return new Set([...prev, ...pagedProducerKeys]);
      }
      const next = new Set(prev);
      for (const key of pagedProducerKeys) next.delete(key);
      return next;
    });
  }, [anyProducerGroupExpanded, pagedProducerKeys]);

  function producerFor(addon: PayrollAddon): Producer | null {
    if (addon.producerId) {
      return producers.find((p) => p.id === addon.producerId) ?? null;
    }
    if (addon.producerInitials) {
      return findProducerByAssignmentKey(addon.producerInitials, producers) ?? null;
    }
    return null;
  }

  function originalProducerFor(addon: PayrollAddon): Producer | null {
    if (addon.originalProducerId) {
      return producers.find((p) => p.id === addon.originalProducerId) ?? null;
    }
    if (addon.originalProducerInitials) {
      return (
        findProducerByAssignmentKey(addon.originalProducerInitials, producers) ??
        null
      );
    }
    return null;
  }

  const columns: Column<PayrollAddon>[] = useMemo(() => {
    const cols: Column<PayrollAddon>[] = [
      {
        key: "producer",
        header: "VO producer",
        render: (addon) => {
          const producer = producerFor(addon);
          return (
            <div className="flex items-center gap-2">
              <Avatar
                producer={producer ?? undefined}
                initials={addon.producerInitials ?? "?"}
                size="xs"
              />
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-brand-ink">
                  {producer?.name || addon.producerInitials || "Unknown"}
                </p>
                {producer?.initials ? (
                  <p className="text-[11px] text-brand-ink-tertiary">
                    {producer.initials}
                  </p>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        key: "originalProducer",
        header: "Original producer",
        render: (addon) => {
          const producer = originalProducerFor(addon);
          const name =
            producer?.name ||
            producerDisplayName(
              producers,
              addon.originalProducerId,
              addon.originalProducerInitials
            );
          if (!name) {
            return (
              <span className="text-[13px] text-brand-ink-tertiary">—</span>
            );
          }
          return (
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-brand-ink">
                {name}
              </p>
              {producer?.initials ? (
                <p className="text-[11px] text-brand-ink-tertiary">
                  {producer.initials}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "program",
        header: "School / program",
        render: (addon) => (
          <span className="block max-w-[200px] truncate text-[13px] text-brand-ink">
            {titleCase(addon.programName)}
          </span>
        ),
      },
      {
        key: "category",
        header: "Category",
        render: (addon) => (
          <span className="text-[13px] text-brand-ink-secondary">
            {addon.formType
              ? scheduleFormFilterLabel(
                  addon.formType as OrderFormType,
                  (addon.cheerFormSubtype as CheerFormSubtypeFilter) || "all",
                  (addon.danceFormSubtype as DanceFormSubtypeFilter) || "all"
                )
              : addon.category}
          </span>
        ),
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        render: (addon) => (
          <span className="text-[13px] font-semibold tabular-nums text-brand-ink">
            {formatPrice(addon.amount)}
          </span>
        ),
      },
      {
        key: "added",
        header: "Added",
        render: (addon) => (
          <span className="text-[12px] tabular-nums text-brand-ink-secondary">
            {addon.createdAt
              ? formatDisplayDate(portalIsoDate(addon.createdAt))
              : "-"}
          </span>
        ),
      },
    ];
    if (!readOnly) {
      cols.push({
        key: "actions",
        header: "Actions",
        align: "center",
        render: (addon) => (
          <div className="flex items-center justify-center gap-1">
            <button
              type="button"
              title="Edit"
              disabled={Boolean(deletingId)}
              onClick={() => {
                setEditing(addon);
                setFormOpen(true);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-brand-ink-tertiary transition hover:bg-brand-signature/10 hover:text-brand-signature disabled:pointer-events-none disabled:opacity-40"
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              title="Delete"
              disabled={Boolean(deletingId)}
              onClick={() => setDeleteTarget(addon)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-brand-ink-tertiary transition hover:bg-brand-danger/10 hover:text-brand-danger disabled:pointer-events-none disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
        ),
      });
    }
    return cols;
  }, [producers, readOnly, deletingId]);

  return (
    <div className="min-h-0 space-y-4">
      <div className="dashboard-panel dashboard-panel-framed overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-[13px] font-semibold text-brand-ink">Voiceovers</p>
        {!readOnly ? (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-orange px-3 text-[12px] font-semibold text-white transition hover:bg-brand-orange/90"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
            Add voiceover
          </button>
        ) : null}
      </div>
      </div>

      {voiceovers.length === 0 ? (
        <div className="dashboard-panel dashboard-panel-framed flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
          <Mic className="h-8 w-8 text-brand-ink-tertiary" strokeWidth={1.5} />
          <p className="text-[13px] font-medium text-brand-ink">No voiceovers yet</p>
          <p className="max-w-sm text-[12px] text-brand-ink-tertiary">
            Add a voiceover for the producer who recorded it.
          </p>
        </div>
      ) : (
        <>
          {showProducersPager || pagedVoiceoverGroups.length > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-line/70 bg-brand-surface/50 px-3 py-1.5">
              <p className="text-[11px] font-medium text-brand-ink-tertiary">
                {showProducersPager
                  ? `Producers ${producersRangeStart}–${producersRangeEnd} of ${voiceoverGroups.length}`
                  : `${voiceoverGroups.length} producer${
                      voiceoverGroups.length === 1 ? "" : "s"
                    }`}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {pagedVoiceoverGroups.length > 1 ? (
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
          {pagedVoiceoverGroups.map((group, index) => {
            const countLabel = `${group.rows.length} voiceover${
              group.rows.length === 1 ? "" : "s"
            }`;
            const summary =
              group.key === "__unassigned__"
                ? countLabel
                : `${countLabel} · ${formatPrice(group.total)}`;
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
                summary={summary}
                collapsed={collapsedGroups.has(group.key)}
                onToggle={() => toggleGroup(group.key)}
              >
                <div className="dashboard-panel dashboard-panel-framed overflow-hidden rounded-2xl">
                  <DataTable
                    columns={columns}
                    data={group.rows}
                    rowKey={(addon) => addon.id}
                    emptyMessage="No voiceovers yet"
                    pageSize={VOICEOVER_PAGE_SIZE}
                    resetKey={`${group.key}-${pageForm}-${pageCheerSubtype}-${pageDanceSubtype}`}
                    embedded
                    showScrollIndicator={false}
                  />
                </div>
              </ProducerGroupSection>
            );
          })}
        </>
      )}

      {/* Mount only while open — avoid allOrders program scan when closed. */}
      {(formOpen || editing) && (
        <VoiceoverEntryModal
          open={formOpen || Boolean(editing)}
          editing={editing}
          producers={producers}
          mtdRecords={mtdRecords}
          allOrders={allOrders}
          initialForm={pageForm}
          initialCheerSubtype={pageCheerSubtype}
          initialDanceSubtype={pageDanceSubtype}
          onClose={() => {
            setFormOpen(false);
            setEditing(null);
          }}
          onSave={async (payload) => {
            if (editing) {
              await onDelete(editing.id);
            }
            await onAdd(payload);
            setFormOpen(false);
            setEditing(null);
          }}
        />
      )}

      {deleteTarget && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
              <div
                className="absolute inset-0 bg-brand-scrim backdrop-blur-sm"
                aria-hidden="true"
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-voiceover-title"
                className="relative w-full max-w-[400px] overflow-hidden rounded-[22px] bg-brand-elevated shadow-[0_24px_80px_rgba(0,0,0,0.28)]"
              >
                <div className="px-6 pb-5 pt-7 text-center">
                  <h2
                    id="delete-voiceover-title"
                    className="text-[18px] font-semibold tracking-[-0.02em] text-brand-ink"
                  >
                    Delete voiceover?
                  </h2>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-brand-ink-secondary">
                    {titleCase(deleteTarget.programName)}
                    {deleteTarget.amount != null
                      ? ` · ${formatPrice(deleteTarget.amount)}`
                      : ""}{" "}
                    will be removed. This cannot be undone.
                  </p>
                </div>
                <div className="flex flex-col border-t border-black/[0.08]">
                  <button
                    type="button"
                    disabled={Boolean(deletingId)}
                    onClick={() => void confirmDelete()}
                    className="border-b border-black/[0.08] py-3.5 text-[15px] font-semibold text-brand-danger transition hover:bg-brand-orange-soft/60 disabled:opacity-60"
                  >
                    {deletingId ? "Deleting…" : "Delete"}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(deletingId)}
                    onClick={() => setDeleteTarget(null)}
                    className="py-3.5 text-[15px] font-medium text-brand-ink transition hover:bg-brand-bg disabled:opacity-60"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

type VoiceoverEntryModalProps = {
  open: boolean;
  editing: PayrollAddon | null;
  producers: Producer[];
  mtdRecords: MTDRecord[];
  allOrders: Order[];
  initialForm: OrderFormType;
  initialCheerSubtype: CheerFormSubtypeFilter;
  initialDanceSubtype: DanceFormSubtypeFilter;
  onClose: () => void;
  onSave: (payload: CreatePayrollAddonPayload) => Promise<unknown>;
};

function VoiceoverEntryModal({
  open,
  editing,
  producers,
  mtdRecords,
  allOrders,
  initialForm,
  initialCheerSubtype,
  initialDanceSubtype,
  onClose,
  onSave,
}: VoiceoverEntryModalProps) {
  const [producerId, setProducerId] = useState("");
  const [originalProducerId, setOriginalProducerId] = useState("");
  const [programName, setProgramName] = useState("");
  const [form, setForm] = useState<OrderFormType>("school-all-star-cheer");
  const [cheerSubtype, setCheerSubtype] =
    useState<CheerFormSubtypeFilter>("all-star-cheer");
  const [danceSubtype, setDanceSubtype] =
    useState<DanceFormSubtypeFilter>("pom");
  const [rateIndex, setRateIndex] = useState(0);
  const [manualAmount, setManualAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [producerMenuOpen, setProducerMenuOpen] = useState(false);
  const [originalProducerMenuOpen, setOriginalProducerMenuOpen] = useState(false);
  const [programMenuOpen, setProgramMenuOpen] = useState(false);
  const orderById = useMemo(
    () => new Map(allOrders.map((o) => [o.id, o])),
    [allOrders]
  );

  const payrollMixes = useMemo(() => getPayrollRecords(mtdRecords), [mtdRecords]);

  const formCounts = useMemo(
    () => countMTDByForm(payrollMixes, orderById),
    [payrollMixes, orderById]
  );
  const cheerCounts = useMemo(
    () => countMTDByCheerSubtype(payrollMixes, orderById),
    [payrollMixes, orderById]
  );
  const danceCounts = useMemo(
    () => countMTDByDanceSubtype(payrollMixes, orderById),
    [payrollMixes, orderById]
  );

  const category = categoryFromForm(form);
  const rates = category === "Dance" ? DANCE_RATES : CHEER_RATES;
  const selectedRate = rates[rateIndex] ?? rates[0];
  const isManual = selectedRate.source === "manual";

  const producerOptions: SoftSelectOption[] = useMemo(
    () =>
      [...producers]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({
          value: p.id,
          label: `${p.name} (${p.initials})`,
        })),
    [producers]
  );

  // Loaded each time the form opens, so new orders show and archived ones drop.
  const [programNames, setProgramNames] = useState<string[] | null>(null);
  const [programLoadError, setProgramLoadError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setProgramLoadError(false);
    fetchVoiceoverProgramsApi().then(
      (names) => {
        if (!cancelled) setProgramNames(names);
      },
      () => {
        if (!cancelled) setProgramLoadError(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  const programOptions: SoftSelectOption[] = useMemo(() => {
    const names = [...(programNames ?? [])];
    const current = programName.trim();
    if (
      current &&
      !names.some((name) => name.toUpperCase() === current.toUpperCase())
    ) {
      names.unshift(current);
    }
    return names.map((name) => ({ value: name, label: titleCase(name) }));
  }, [programNames, programName]);

  function switchForm(next: OrderFormType | "all") {
    if (next === "all") return;
    setForm(next);
    if (next !== "school-all-star-cheer") setCheerSubtype("all-star-cheer");
    if (next !== "school-all-star-dance") setDanceSubtype("pom");
    setRateIndex(0);
    setManualAmount("");
    setProgramName("");
    setProducerMenuOpen(false);
    setOriginalProducerMenuOpen(false);
    setProgramMenuOpen(false);
  }

  // Clear producer only if they were removed from the roster entirely.
  useEffect(() => {
    if (editing) return;
    if (producerId && !producers.some((p) => p.id === producerId)) {
      setProducerId("");
    }
    if (
      originalProducerId &&
      !producers.some((p) => p.id === originalProducerId)
    ) {
      setOriginalProducerId("");
    }
  }, [producerId, originalProducerId, producers, editing]);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setProducerId(editing.producerId || "");
      setOriginalProducerId(editing.originalProducerId || "");
      setProgramName(editing.programName || "");
      const nextForm: OrderFormType =
        (editing.formType as OrderFormType) ||
        (editing.category === "Dance"
          ? "school-all-star-dance"
          : "school-all-star-cheer");
      setForm(nextForm);
      setCheerSubtype(
        nextForm === "school-all-star-cheer"
          ? ((editing.cheerFormSubtype as CheerFormSubtypeFilter) ||
              (initialCheerSubtype === "all"
                ? "all-star-cheer"
                : initialCheerSubtype))
          : "all-star-cheer"
      );
      setDanceSubtype(
        nextForm === "school-all-star-dance"
          ? ((editing.danceFormSubtype as DanceFormSubtypeFilter) ||
              (initialDanceSubtype === "all" ? "pom" : initialDanceSubtype))
          : "pom"
      );
      const list = editing.category === "Dance" ? DANCE_RATES : CHEER_RATES;
      const idx = list.findIndex(
        (r) => r.source === "predefined" && r.value === editing.amount
      );
      if (idx >= 0) {
        setRateIndex(idx);
        setManualAmount("");
      } else {
        setRateIndex(list.length - 1);
        setManualAmount(String(editing.amount));
      }
    } else {
      setProducerId("");
      setOriginalProducerId("");
      setProgramName("");
      setForm(initialForm);
      setCheerSubtype(
        initialCheerSubtype === "all" ? "all-star-cheer" : initialCheerSubtype
      );
      setDanceSubtype(initialDanceSubtype === "all" ? "pom" : initialDanceSubtype);
      setRateIndex(0);
      setManualAmount("");
    }
    setProducerMenuOpen(false);
    setOriginalProducerMenuOpen(false);
    setProgramMenuOpen(false);
    setError(null);
    setSaving(false);
  }, [open, editing, initialForm, initialCheerSubtype, initialDanceSubtype]);

  async function handleSave() {
    if (saving) return;
    setError(null);
    const producer = producers.find((p) => p.id === producerId);
    if (!producer) {
      setError("Select the voiceover producer.");
      return;
    }
    const originalProducer = originalProducerId
      ? producers.find((p) => p.id === originalProducerId) ?? null
      : null;
    if (!programName.trim()) {
      setError("Select a school / program.");
      return;
    }
    let amount: number;
    if (isManual) {
      const parsed = parseFloat(manualAmount.replace(/[^0-9.]/g, ""));
      if (!manualAmount.trim() || Number.isNaN(parsed) || parsed <= 0) {
        setError("Enter a valid positive amount.");
        return;
      }
      amount = parsed;
    } else {
      amount = selectedRate.value!;
    }

    if (form === "school-all-star-cheer" && cheerSubtype === "all") {
      setError("Pick a cheer subcategory (not All).");
      return;
    }
    if (form === "school-all-star-dance" && danceSubtype === "all") {
      setError("Pick a dance subcategory (not All).");
      return;
    }

    const cheerScope =
      form === "school-all-star-cheer" ? cheerSubtype : null;
    const danceScope =
      form === "school-all-star-dance" ? danceSubtype : null;

    setSaving(true);
    try {
      let linked = await fetchVoiceoverProgramLinkApi({
        name: programName.trim(),
        formType: form,
        cheerSubtype: cheerScope,
        danceSubtype: danceScope,
      });
      // Editing re-creates the add-on: keep its links if the program has since
      // been archived and no longer matches.
      if (
        !linked.orderId &&
        editing &&
        editing.programName?.trim().toUpperCase() ===
          programName.trim().toUpperCase()
      ) {
        linked = {
          orderId: editing.orderId ?? null,
          mtdId: editing.mtdId ?? null,
          teamName: editing.teamName ?? null,
          contactName: editing.contactName ?? null,
        };
      }
      await onSave({
        orderId: linked.orderId,
        mtdId: linked.mtdId,
        programName: programName.trim(),
        teamName: linked.teamName?.trim() || null,
        contactName: linked.contactName || null,
        category,
        formType: form,
        cheerFormSubtype: cheerScope,
        danceFormSubtype: danceScope,
        addonType: "voiceover",
        amount,
        rateSource: selectedRate.source,
        producerId: producer.id,
        producerInitials: producer.initials,
        originalProducerId: originalProducer?.id ?? null,
        originalProducerInitials: originalProducer?.initials ?? null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save voiceover.");
      setSaving(false);
    }
  }

  if (!open) return null;

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-brand-line bg-brand-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-brand-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-brand-ink">
              {editing ? "Edit voiceover" : "Add voiceover"}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (saving) return;
              onClose();
            }}
            disabled={saving}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-md text-brand-ink-faint transition hover:bg-brand-hover hover:text-brand-ink disabled:pointer-events-none disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-5 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
              Form
            </label>
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-brand-elevated/80 p-0.5 ring-1 ring-inset ring-brand-line/40">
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
                cheerCounts={cheerCounts}
                danceCounts={danceCounts}
                showOptionCounts={false}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
              VO producer <span className="text-brand-orange">*</span>
            </label>
            <SoftSelect
              aria-label="VO producer"
              size="md"
              searchable
              placement="below"
              searchPlaceholder="Search producers…"
              placeholder={
                producerOptions.length === 0
                  ? "No producers…"
                  : "Select producer…"
              }
              value={producerId}
              options={producerOptions}
              open={producerMenuOpen}
              onOpenChange={(next) => {
                setProducerMenuOpen(next);
                if (next) {
                  setOriginalProducerMenuOpen(false);
                  setProgramMenuOpen(false);
                }
              }}
              onChange={(value) => {
                setProducerId(value);
                setProducerMenuOpen(false);
              }}
            />
            <p className="mt-1.5 text-[11px] leading-snug text-brand-ink-tertiary">
              The producer who performed the voiceover and receives the payment.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
              Original Producer
            </label>
            <SoftSelect
              aria-label="Original Producer"
              size="md"
              searchable
              placement="below"
              searchPlaceholder="Search producers…"
              placeholder={
                producerOptions.length === 0
                  ? "No producers…"
                  : "Select producer…"
              }
              value={originalProducerId}
              options={
                originalProducerId
                  ? [{ value: "", label: "None" }, ...producerOptions]
                  : producerOptions
              }
              open={originalProducerMenuOpen}
              onOpenChange={(next) => {
                setOriginalProducerMenuOpen(next);
                if (next) {
                  setProducerMenuOpen(false);
                  setProgramMenuOpen(false);
                }
              }}
              onChange={(value) => {
                setOriginalProducerId(value);
                setOriginalProducerMenuOpen(false);
              }}
            />
            <p className="mt-1.5 text-[11px] leading-snug text-brand-ink-tertiary">
              The producer originally assigned to the voiceover.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
              School / program <span className="text-brand-orange">*</span>
            </label>
            <SoftSelect
              aria-label="School / program"
              size="md"
              searchable
              placement="below"
              searchPlaceholder="Search programs…"
              placeholder={
                programLoadError
                  ? "Programs could not be loaded"
                  : programNames === null
                    ? "Loading programs…"
                    : programOptions.length === 0
                      ? "No programs in the system…"
                      : "Select program…"
              }
              value={programName}
              options={programOptions}
              open={programMenuOpen}
              onOpenChange={(next) => {
                setProgramMenuOpen(next);
                if (next) {
                  setProducerMenuOpen(false);
                  setOriginalProducerMenuOpen(false);
                }
              }}
              onChange={(value) => {
                setProgramName(value);
                setProgramMenuOpen(false);
              }}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
              Voiceover rate ({category}){" "}
              <span className="text-brand-orange">*</span>
            </label>
            <div className="flex gap-2">
              {rates.map((rate, i) => (
                <button
                  key={rate.label}
                  type="button"
                  onClick={() => {
                    setRateIndex(i);
                    if (rate.source !== "manual") setManualAmount("");
                  }}
                  className={`flex-1 rounded-lg border py-2 text-sm font-semibold transition ${
                    rateIndex === i
                      ? "border-brand-orange bg-brand-orange/10 text-brand-orange"
                      : "border-brand-line bg-brand-bg text-brand-ink-secondary hover:border-brand-orange/40"
                  }`}
                >
                  {rate.label}
                </button>
              ))}
            </div>
          </div>

          {isManual ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-brand-ink-secondary">
                Manual amount <span className="text-brand-orange">*</span>
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-3 flex items-center text-sm text-brand-ink-faint">
                  $
                </span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  className="w-full rounded-lg border border-brand-line bg-brand-bg py-2 pl-7 pr-3 text-sm text-brand-ink focus:border-brand-orange/60 focus:outline-none focus:ring-1 focus:ring-brand-orange/30"
                  placeholder="0.00"
                />
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-brand-line px-5 py-4">
          <button
            type="button"
            onClick={() => {
              if (saving) return;
              onClose();
            }}
            disabled={saving}
            className="rounded-lg border border-brand-line px-4 py-1.5 text-sm font-medium text-brand-ink-secondary transition hover:bg-brand-hover disabled:pointer-events-none disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            aria-busy={saving}
            className="inline-flex min-w-[5.5rem] items-center justify-center gap-1.5 rounded-lg bg-brand-orange px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-brand-orange/90 disabled:opacity-80"
          >
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Saving…
              </>
            ) : editing ? (
              "Save"
            ) : (
              "Add voiceover"
            )}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modal, document.body);
}
