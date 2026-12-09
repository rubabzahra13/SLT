import {
  calculateDateBounds,
  isDateInBounds,
  type DateFilterValue,
} from "./date-filters";
import { doDateRangesOverlap, toIsoDateString } from "./dates";
import { resolveMtdTimestamp } from "./mtd-timestamp";
import {
  findLinkedOrder,
  findProducerByAssignmentKey,
  formatRequestedProducerDisplay,
  getRequestedEditorFromRecord,
  mixWorkDaysForRecord,
  orderCategoryToProducerCategory,
  producerAssignmentKey,
  producerFirstName,
  producerSupportsCategory,
} from "./editor-assignment";
import { producerKeysMatch } from "./producer-keys";
import { titleCase } from "./data";
import { determineComplianceStatus } from "./pricing-engine";
import { resolveOrderPackageDisplayPrice } from "./order-package-price";
import {
  inferCheerFormSubtype,
  inferDanceFormSubtype,
  inferFormType,
} from "./order-form";
import { displayMixLengthLabel } from "./mix-duration";
import { parsePackage } from "./package";
import type {
  CheerFormSubtype,
  CheerFormSubtypeFilter,
  DanceFormSubtype,
  DanceFormSubtypeFilter,
  MTDRecord,
  Order,
  OrderFormType,
  Producer,
} from "../types";
import {
  CHEER_FORM_SUBTABS,
  CHEER_FORM_SUBTABS_WITH_ALL,
  DANCE_FORM_SUBTABS,
  DANCE_FORM_SUBTABS_WITH_ALL,
  ORDER_FORM_TABS,
} from "../types";

export const DEFAULT_CHEER_SUBTYPE: CheerFormSubtypeFilter = "all-star-cheer";
export const DEFAULT_DANCE_SUBTYPE: DanceFormSubtypeFilter = "pom";

export type MTDFormMeta = {
  formType: OrderFormType;
  cheerFormSubtype: CheerFormSubtype;
  danceFormSubtype: DanceFormSubtype;
  canonicalSubtypeId: string;
};

export function resolveMTDFormMeta(
  rec: MTDRecord,
  orderById: Map<string, Order>
): MTDFormMeta {
  const targetId = rec.orderId || rec.id;
  const linked = targetId
    ? orderById.get(targetId) ||
      (rec.legacyId ? orderById.get(rec.legacyId) : undefined) ||
      (rec.uuid ? orderById.get(rec.uuid) : undefined)
    : undefined;

  let formType: OrderFormType = "school-all-star-cheer";
  let cheerFormSubtype: CheerFormSubtype = "all-star-cheer";
  let danceFormSubtype: DanceFormSubtype = "pom";

  // Prefer Order SoT when present; fall back to board-projected fields so
  // Payroll/MTD still classify when allOrders is cold (paged boards).
  const recFormType = rec.formType;
  const recCheer = rec.cheerFormSubtype;
  const recDance = rec.danceFormSubtype;

  if (linked || recFormType || recCheer || recDance) {
    formType =
      linked?.formType || recFormType || "school-all-star-cheer";
    cheerFormSubtype =
      linked?.cheerFormSubtype || recCheer || "all-star-cheer";
    danceFormSubtype =
      linked?.danceFormSubtype || recDance || "pom";
  } else {
    const partial: Partial<Order> = {
      category: rec.category,
      package: rec.package,
      musicTheme: rec.musicTheme,
      division: rec.section,
    };
    formType = inferFormType(partial);
    cheerFormSubtype =
      (rec as any).cheerFormSubtype ||
      inferCheerFormSubtype({ ...partial, formType }) ||
      "all-star-cheer";
    danceFormSubtype =
      (rec as any).danceFormSubtype ||
      inferDanceFormSubtype({ ...partial, formType }) ||
      "pom";
  }

  // Only expose subtypes that belong to this form: avoid "pom" leaking onto
  // School Anthem / MB rows and hijacking the edit modal into Dance.
  if (formType !== "school-all-star-cheer") {
    cheerFormSubtype = "all-star-cheer";
  }
  if (formType !== "school-all-star-dance") {
    danceFormSubtype = "pom";
  }

  const canonicalSubtypeId =
    formType === "school-all-star-cheer"
      ? cheerFormSubtype
      : formType === "school-all-star-dance"
        ? danceFormSubtype
        : formType;

  return {
    formType,
    cheerFormSubtype,
    danceFormSubtype,
    canonicalSubtypeId,
  };
}

export function matchesFormFilter(
  rec: MTDRecord,
  orderById: Map<string, Order>,
  form: OrderFormType | "all",
  cheerSubtype: CheerFormSubtypeFilter,
  danceSubtype: DanceFormSubtypeFilter
): boolean {
  // All forms: every form + subtype (server already returned the unscoped page).
  if (form === "all") return true;
  const meta = resolveMTDFormMeta(rec, orderById);
  if (meta.formType !== form) return false;

  if (form === "school-all-star-cheer") {
    if (cheerSubtype === "all") return true;
    const targetId = rec.orderId || rec.id;
    const linked = targetId ? orderById.get(targetId) : undefined;
    const viroc =
      linked?.varsityVirocCustomer || (rec as any).varsityVirocCustomer;
    const subtype = String(meta.cheerFormSubtype || "");
    const isVirocYes =
      subtype === "school-cheer-viroc-yes" ||
      viroc === "yes" ||
      viroc === "Yes" ||
      viroc === true;
    const isSchoolCheer =
      subtype.startsWith("school-cheer") ||
      subtype === "school-cheer-viroc-no";

    if (cheerSubtype === "school-cheer-viroc-yes") {
      return isVirocYes;
    }
    if (cheerSubtype === "school-cheer-viroc-no") {
      return isSchoolCheer && !isVirocYes;
    }
    return meta.cheerFormSubtype === cheerSubtype;
  }

  if (form === "school-all-star-dance") {
    if (danceSubtype === "all") return true;
    if (danceSubtype === "team-performance-variety") {
      return (
        (meta.danceFormSubtype as string).startsWith("team-performance")
      );
    }
    return meta.danceFormSubtype === danceSubtype;
  }

  return true;
}

export function countMTDByForm(
  records: MTDRecord[],
  orderById: Map<string, Order>
): Record<OrderFormType, number> {
  const counts = Object.fromEntries(
    ORDER_FORM_TABS.map(({ id }) => [id, 0])
  ) as Record<OrderFormType, number>;

  for (const rec of records) {
    const { formType } = resolveMTDFormMeta(rec, orderById);
    if (counts[formType] !== undefined) counts[formType] += 1;
  }

  return counts;
}

export function countMTDByCheerSubtype(
  records: MTDRecord[],
  orderById: Map<string, Order>
): Record<CheerFormSubtypeFilter, number> {
  const counts = {
    all: 0,
    ...Object.fromEntries(CHEER_FORM_SUBTABS.map(({ id }) => [id, 0])),
  } as Record<CheerFormSubtypeFilter, number>;

  for (const rec of records) {
    const meta = resolveMTDFormMeta(rec, orderById);
    if (meta.formType !== "school-all-star-cheer") continue;
    counts.all += 1;

    if ((meta.cheerFormSubtype as string).startsWith("school-cheer")) {
      const targetId = rec.orderId || rec.id;
      const linked = targetId ? orderById.get(targetId) : undefined;
      const viroc =
        linked?.varsityVirocCustomer || (rec as any).varsityVirocCustomer;
      const subtype = String(meta.cheerFormSubtype || "");
      if (
        subtype === "school-cheer-viroc-yes" ||
        viroc === "yes" ||
        viroc === "Yes" ||
        viroc === true
      ) {
        counts["school-cheer-viroc-yes"] += 1;
      } else {
        counts["school-cheer-viroc-no"] += 1;
      }
    } else if (counts[meta.cheerFormSubtype as CheerFormSubtypeFilter] !== undefined) {
      counts[meta.cheerFormSubtype as CheerFormSubtypeFilter] += 1;
    }
  }

  return counts;
}

export function countMTDByDanceSubtype(
  records: MTDRecord[],
  orderById: Map<string, Order>
): Record<DanceFormSubtypeFilter, number> {
  const counts = {
    all: 0,
    ...Object.fromEntries(DANCE_FORM_SUBTABS.map(({ id }) => [id, 0])),
  } as Record<DanceFormSubtypeFilter, number>;

  for (const rec of records) {
    const meta = resolveMTDFormMeta(rec, orderById);
    if (meta.formType !== "school-all-star-dance") continue;
    counts.all += 1;

    const subKey =
      (meta.danceFormSubtype as string).startsWith("team-performance")
        ? "team-performance-variety"
        : meta.danceFormSubtype;

    if (counts[subKey as DanceFormSubtypeFilter] !== undefined) {
      counts[subKey as DanceFormSubtypeFilter] += 1;
    }
  }

  return counts;
}

export function isOngoingRecord(rec: MTDRecord): boolean {
  if (!rec.assignedProducer) return false;
  if (rec.status === "outsourced" || rec.section === "OUTSOURCED MIXES") {
    return false;
  }
  return rec.status === "active";
}

export function isOutsourcedRecord(rec: MTDRecord): boolean {
  return (
    rec.status === "outsourced" || rec.section === "OUTSOURCED MIXES"
  );
}

export function isInProgressRecord(rec: MTDRecord): boolean {
  return isOngoingRecord(rec) || isOutsourcedRecord(rec);
}

export function getInProgressRecords(records: MTDRecord[]): MTDRecord[] {
  return records.filter(isInProgressRecord);
}

export function getOngoingRecords(records: MTDRecord[]): MTDRecord[] {
  return records.filter(isOngoingRecord);
}

export function getOutsourcedRecords(records: MTDRecord[]): MTDRecord[] {
  return records.filter(isOutsourcedRecord);
}

export function getInProgressCount(records: MTDRecord[]): number {
  return getInProgressRecords(records).length;
}

export function matchesAssignedProducerFilter(
  rec: MTDRecord,
  producer: string
): boolean {
  if (producer === "All") return true;
  if (producer === "Unassigned") return !rec.assignedProducer?.trim();
  if (producer === "Outsourced") return isOutsourcedRecord(rec);
  return producerKeysMatch(rec.assignedProducer || "", producer);
}

/** @deprecated Use matchesAssignedProducerFilter */
export function matchesProducerFilter(
  rec: MTDRecord,
  producer: string
): boolean {
  return matchesAssignedProducerFilter(rec, producer);
}

export function matchesRequestedProducerFilter(
  rec: MTDRecord,
  producer: string,
  producers: Producer[],
  orderById: Map<string, Order>
): boolean {
  if (producer === "All") return true;

  const linked = rec.orderId ? orderById.get(rec.orderId) : undefined;
  const requested = getRequestedEditorFromRecord(rec, producers, linked);

  if (producer === "FA") return !requested;
  if (!requested) return false;
  return producerKeysMatch(requested, producer);
}

export type SplitFilter = "all" | "split" | "no_split";

/** Package tier key for filters: strip Magento SoftSelect prices / paren noise. */
function recordPackageTier(rec: MTDRecord): string {
  const raw =
    String(rec.package || "").trim() ||
    String((rec as { packageType?: string }).packageType || "").trim();
  const { tier } = parsePackage(raw);
  if (!tier || tier === "-") return "";
  return tier
    .replace(/\s*\(\$[\d,]+(?:\.\d{2})?\)\s*$/g, "")
    .replace(/\s*\$[\d,]+(?:\.\d{2})?\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Mix length for cheer filters / chips.
 * Prefer timeLengthOfMix (Magento SoftSelect + form field). Fall back to a
 * legacy "GOLD 2:30" composed package string when still present.
 */
export function recordMixLength(rec: MTDRecord): string {
  const fromField = displayMixLengthLabel(rec.timeLengthOfMix);
  if (fromField) {
    if (/^other\b/i.test(fromField) || /please specify/i.test(fromField)) {
      return "Other";
    }
    return fromField;
  }
  const { limit } = parsePackage(rec.package || "");
  if (!limit || limit === "-") return "";
  if (/^other\b/i.test(limit) || /please specify/i.test(limit)) return "Other";
  return limit;
}

function recordSplitLabel(rec: MTDRecord): "Split" | "No Split" | "-" {
  const field = String(
    (rec as { splitOrNoSplit?: string }).splitOrNoSplit || ""
  )
    .trim()
    .toLowerCase();
  if (field) {
    if (/\bno\s*split\b/.test(field) || field === "no") return "No Split";
    if (/\bsplit\b/.test(field) || field === "yes") return "Split";
  }
  const { split } = parsePackage(rec.package || "");
  if (split === "Split" || split === "No Split") return split;
  return "-";
}

export function matchesPackageTierFilter(
  rec: MTDRecord,
  tier: string
): boolean {
  if (tier === "All") return true;
  const parsed = recordPackageTier(rec);
  return Boolean(parsed) && parsed.toUpperCase() === tier.toUpperCase();
}

export function matchesTimeLimitFilter(
  rec: MTDRecord,
  limit: string
): boolean {
  if (limit === "All") return true;
  const parsed = recordMixLength(rec);
  if (!parsed) return false;
  if (limit === "Other" || /^other\b/i.test(limit)) {
    return parsed === "Other";
  }
  return parsed === limit;
}

export function matchesSplitFilter(
  rec: MTDRecord,
  filter: SplitFilter
): boolean {
  if (filter === "all") return true;
  const split = recordSplitLabel(rec);
  if (filter === "split") return split === "Split";
  return split === "No Split";
}

const TIER_ORDER = [
  "TITANIUM",
  "PLATINUM",
  "GOLD",
  "SILVER",
  "BRONZE",
  "HOMECOMING",
];

function sortTiers(a: string, b: string): number {
  const ai = TIER_ORDER.indexOf(a.toUpperCase());
  const bi = TIER_ORDER.indexOf(b.toUpperCase());
  if (ai !== -1 && bi !== -1) return ai - bi;
  if (ai !== -1) return -1;
  if (bi !== -1) return 1;
  return a.localeCompare(b);
}

function sortTimeLimits(a: string, b: string): number {
  if (a === "TBD" || /^other\b/i.test(a)) return 1;
  if (b === "TBD" || /^other\b/i.test(b)) return -1;
  const parse = (value: string) => {
    const [m, s] = value.split(":").map(Number);
    return (m || 0) * 60 + (s || 0);
  };
  return parse(a) - parse(b);
}

export function buildPackageTierOptions(records: MTDRecord[]) {
  const counts = new Map<string, number>();
  for (const rec of records) {
    const cleaned = recordPackageTier(rec);
    if (!cleaned) continue;
    const key = cleaned.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [
    { value: "All", label: "All packages", count: records.length },
    ...Array.from(counts.entries())
      .sort(([a], [b]) => sortTiers(a, b))
      .map(([value, count]) => ({
        value,
        label: value
          .toLowerCase()
          .replace(/\b\w/g, (ch) => ch.toUpperCase()),
        count,
      })),
  ];
}

export function buildTimeLimitOptions(records: MTDRecord[]) {
  const counts = new Map<string, number>();
  for (const rec of records) {
    const limit = recordMixLength(rec);
    if (!limit) continue;
    counts.set(limit, (counts.get(limit) ?? 0) + 1);
  }

  return [
    { value: "All", label: "All limits", count: records.length },
    ...Array.from(counts.entries())
      .sort(([a], [b]) => sortTimeLimits(a, b))
      .map(([value, count]) => ({
        value,
        label: value,
        count,
      })),
  ];
}

export function buildSplitOptions(records: MTDRecord[]) {
  let split = 0;
  let noSplit = 0;
  for (const rec of records) {
    const parsed = recordSplitLabel(rec);
    if (parsed === "Split") split += 1;
    else if (parsed === "No Split") noSplit += 1;
  }

  return [
    { value: "all", label: "All", count: records.length },
    { value: "split", label: "Split", count: split },
    { value: "no_split", label: "No split", count: noSplit },
  ];
}

const CHEER_PRODUCER_CATEGORIES = [
  "All-Star Cheer",
  "School Cheer",
  "Youth Rec Cheer",
] as const;

const DANCE_PRODUCER_CATEGORIES = [
  "Pom",
  "Hip Hop",
  "Team Performance / Variety",
  "Gameday",
  "Jazz / Kick",
] as const;

/** Producers who can take work for the active Orders/MTD form + subtype. */
export function producersForFormCategory(
  producers: Producer[],
  form?: OrderFormType,
  cheerSubtype?: CheerFormSubtypeFilter,
  danceSubtype?: DanceFormSubtypeFilter
): Producer[] {
  if (!form) return producers;

  if (form === "school-all-star-cheer") {
    const subtype =
      cheerSubtype && cheerSubtype !== "all" ? cheerSubtype : undefined;
    if (!subtype) {
      return producers.filter((producer) =>
        CHEER_PRODUCER_CATEGORIES.some((category) =>
          producerSupportsCategory(producer, category)
        )
      );
    }
    const category = orderCategoryToProducerCategory(form, subtype);
    return category
      ? producers.filter((producer) =>
          producerSupportsCategory(producer, category)
        )
      : producers;
  }

  if (form === "school-all-star-dance") {
    const subtype =
      danceSubtype && danceSubtype !== "all" ? danceSubtype : undefined;
    if (!subtype) {
      return producers.filter((producer) =>
        DANCE_PRODUCER_CATEGORIES.some((category) =>
          producerSupportsCategory(producer, category)
        )
      );
    }
    const category = orderCategoryToProducerCategory(form, subtype);
    return category
      ? producers.filter((producer) =>
          producerSupportsCategory(producer, category)
        )
      : producers;
  }

  const category = orderCategoryToProducerCategory(form, undefined);
  return category
    ? producers.filter((producer) =>
        producerSupportsCategory(producer, category)
      )
    : producers;
}

export function buildAssignedProducerOptions(
  records: MTDRecord[],
  producerNames: readonly string[] = [],
  producers: Producer[] = []
) {
  const counts = new Map<string, number>();

  for (const rec of records) {
    const assigned = rec.assignedProducer?.trim();
    if (!assigned) continue;
    const matched = findProducerByAssignmentKey(assigned, producers);
    const key = matched
      ? producerAssignmentKey(matched)
      : assigned.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const seen = new Set<string>();
  const editorOptions: Array<{ value: string; label: string; count: number }> =
    [];

  // Live roster only: do not pad with legacy mock EDITOR_NAMES.
  for (const producer of producers) {
    const key = producerAssignmentKey(producer);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({
      value: key,
      label: producer.name?.trim() || key,
      count: counts.get(key) ?? 0,
    });
  }

  for (const name of producerNames) {
    const key = name.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({
      value: key,
      label: name,
      count: counts.get(key) ?? 0,
    });
  }

  for (const [key, count] of counts) {
    if (seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({ value: key, label: key, count });
  }

  editorOptions.sort((a, b) => a.label.localeCompare(b.label));

  return [
    { value: "All", label: "All", count: records.length },
    ...editorOptions,
  ];
}

export function buildRequestedProducerOptions(
  records: MTDRecord[],
  producerNames: readonly string[] = [],
  producers: Producer[] = [],
  orderById: Map<string, Order> = new Map()
) {
  const counts = new Map<string, number>();
  let fa = 0;

  for (const rec of records) {
    const linked = rec.orderId ? orderById.get(rec.orderId) : undefined;
    const requested = getRequestedEditorFromRecord(rec, producers, linked);
    if (!requested) {
      fa += 1;
    } else {
      const matched = findProducerByAssignmentKey(requested, producers);
      const key = matched
        ? producerAssignmentKey(matched)
        : requested.trim().toUpperCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const seen = new Set<string>();
  const editorOptions: Array<{ value: string; label: string; count: number }> =
    [];

  for (const producer of producers) {
    const key = producerAssignmentKey(producer);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({
      value: key,
      label: producerFirstName(producer) || producer.name?.trim() || key,
      count: counts.get(key) ?? 0,
    });
  }

  for (const name of producerNames) {
    const key = name.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({
      value: key,
      label: formatRequestedProducerDisplay(name, producers),
      count: counts.get(key) ?? 0,
    });
  }

  for (const [key, count] of counts) {
    // "FA" may be a real producer (initials): only skip duplicates already added.
    if (seen.has(key)) continue;
    seen.add(key);
    editorOptions.push({
      value: key,
      label: formatRequestedProducerDisplay(key, producers),
      count,
    });
  }

  editorOptions.sort((a, b) => a.label.localeCompare(b.label));

  return [
    { value: "All", label: "All requests", count: records.length },
    { value: "FA", label: "First Available", count: fa },
    ...editorOptions,
  ];
}

export function matchesCategoryFilter(
  rec: MTDRecord,
  category: string
): boolean {
  if (category === "All") return true;
  if (category === "Outsourced") return rec.status === "outsourced";
  return rec.category === category;
}

/**
 * Mix-schedule overlap (pay-period / calendar booking windows).
 * Prefer {@link matchesDateFilter} for Orders/MTD/Payroll table Date filters —
 * those follow the Timestamp column (createdAt), not mix start/end.
 */
export function matchesMixScheduleDateFilter(
  rec: MTDRecord,
  dateFilter: DateFilterValue
): boolean {
  if (dateFilter.type === "all") return true;

  const bounds = calculateDateBounds(dateFilter.type, dateFilter.value);
  return doDateRangesOverlap(
    { start: rec.mixStartDate, end: rec.mixEndDate },
    bounds
  );
}

/**
 * Table Date filter: same clock as the Timestamp column (order createdAt).
 * "Last 2 weeks" keeps rows whose TIMESTAMP falls in that window.
 */
export function matchesDateFilter(
  rec: MTDRecord,
  dateFilter: DateFilterValue,
  orderById?: Map<string, Order> | null
): boolean {
  if (dateFilter.type === "all") return true;

  const bounds = calculateDateBounds(dateFilter.type, dateFilter.value);
  if (!bounds.start && !bounds.end) return true;

  const stamp = resolveMtdTimestamp(
    rec,
    orderById ? Array.from(orderById.values()) : []
  );
  if (!stamp) return false;

  const ms = Date.parse(stamp);
  if (Number.isNaN(ms)) {
    // Fall back to calendar-day compare when the stamp is date-only.
    const iso = toIsoDateString(stamp);
    return Boolean(iso) && isDateInBounds(iso, bounds);
  }

  if (bounds.start && ms < bounds.start.getTime()) return false;
  if (bounds.end && ms > bounds.end.getTime()) return false;
  return true;
}

export type MixScheduleFilter = "all" | "scheduled" | "not_scheduled";

export type InfoFilter = "all" | "missing" | "complete";

export function hasMixStartDate(rec: MTDRecord): boolean {
  return Boolean(toIsoDateString(rec.mixStartDate));
}

export function matchesMixScheduleFilter(
  rec: MTDRecord,
  filter: MixScheduleFilter
): boolean {
  if (filter === "all") return true;
  const scheduled = hasMixStartDate(rec);
  if (filter === "scheduled") return scheduled;
  return !scheduled;
}

export function matchesInfoFilter(
  rec: MTDRecord,
  filter: InfoFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "missing") return rec.needsAttention;
  return !rec.needsAttention;
}

export function buildInfoOptions(records: MTDRecord[]) {
  let missing = 0;
  let complete = 0;
  for (const rec of records) {
    if (rec.needsAttention) missing += 1;
    else complete += 1;
  }

  return [
    { value: "all", label: "All", count: records.length },
    { value: "missing", label: "Missing info", count: missing },
    { value: "complete", label: "Complete", count: complete },
  ];
}

export function filterMTDRecords(
  records: MTDRecord[],
  options: {
    category?: string;
    producer?: string;
    assignedProducer?: string;
    requestedProducer?: string;
    packageTier?: string;
    timeLimit?: string;
    split?: SplitFilter;
    producers?: Producer[];
    dateFilter?: DateFilterValue;
    scheduleFilter?: MixScheduleFilter;
    infoFilter?: InfoFilter;
    form?: OrderFormType | "all";
    cheerSubtype?: CheerFormSubtypeFilter;
    danceSubtype?: DanceFormSubtypeFilter;
    orderById?: Map<string, Order>;
  }
): MTDRecord[] {
  const {
    category = "All",
    producer = "All",
    assignedProducer = producer,
    requestedProducer = "All",
    packageTier = "All",
    timeLimit = "All",
    split = "all",
    producers = [],
    dateFilter = { type: "all", value: null },
    scheduleFilter = "all",
    infoFilter = "all",
    form,
    cheerSubtype = DEFAULT_CHEER_SUBTYPE,
    danceSubtype = DEFAULT_DANCE_SUBTYPE,
    orderById,
  } = options;

  const orderMap = orderById ?? new Map<string, Order>();

  return records.filter((rec) => {
    if (!matchesCategoryFilter(rec, category)) return false;
    if (!matchesAssignedProducerFilter(rec, assignedProducer)) return false;
    if (
      !matchesRequestedProducerFilter(
        rec,
        requestedProducer,
        producers,
        orderMap
      )
    ) {
      return false;
    }
    if (!matchesPackageTierFilter(rec, packageTier)) return false;
    if (!matchesTimeLimitFilter(rec, timeLimit)) return false;
    if (!matchesSplitFilter(rec, split)) return false;
    if (!matchesDateFilter(rec, dateFilter, orderMap)) return false;
    if (!matchesMixScheduleFilter(rec, scheduleFilter)) return false;
    if (!matchesInfoFilter(rec, infoFilter)) return false;
    if (form && orderById) {
      if (!matchesFormFilter(rec, orderById, form, cheerSubtype, danceSubtype)) {
        return false;
      }
    }
    return true;
  });
}

export function matchesMTDSearch(
  rec: MTDRecord,
  query: string,
  linked?: Order | null
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const contact = (rec.contactName || rec.editorInitials || "").toLowerCase();
  const invoice = (rec.invoice || "").toLowerCase();
  const program = (rec.programName || "").toLowerCase();
  const team = (rec.teamName || "").toLowerCase();
  const id = (rec.id || rec.orderId || "").toLowerCase();
  // Orders table Coach / Gym columns read the linked Order — search those too.
  const coach = (
    linked?.coachName ||
    linked?.coachContactFullName ||
    linked?.musicContactName ||
    linked?.contactName ||
    linked?.customerName ||
    ""
  ).toLowerCase();
  const gym = (
    linked?.gymName ||
    linked?.schoolProgramName ||
    linked?.schoolName ||
    linked?.programName ||
    linked?.organizationName ||
    ""
  ).toLowerCase();

  return (
    contact.includes(q) ||
    invoice.includes(q) ||
    program.includes(q) ||
    team.includes(q) ||
    id.includes(q) ||
    coach.includes(q) ||
    gym.includes(q)
  );
}

export type MTDViewOrderMode = "sequence" | "by_producer";

export type MTDSortBy =
  | "none"
  | "name_az"
  | "name_za"
  | "oldest"
  | "newest"
  | "price_high"
  | "price_low"
  | "start_earliest"
  | "start_oldest"
  | "end_earliest"
  | "end_oldest"
  | "days_more"
  | "days_less";

export const MTD_SORT_BY_OPTIONS: { value: MTDSortBy; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "name_az", label: "A-Z" },
  { value: "name_za", label: "Z-A" },
  { value: "price_high", label: "Package price · High" },
  { value: "price_low", label: "Package price · Low" },
  { value: "start_earliest", label: "Start date · Earliest" },
  { value: "start_oldest", label: "Start date · Oldest" },
  { value: "end_earliest", label: "End date · Earliest" },
  { value: "end_oldest", label: "End date · Oldest" },
  { value: "days_more", label: "Days booked · More" },
  { value: "days_less", label: "Days booked · Less" },
];

function linkedSortOrder(
  rec: MTDRecord,
  orderById?: Map<string, Order> | null
): Order | null {
  if (!orderById) return null;
  return (
    (rec.orderId && orderById.get(rec.orderId)) ||
    orderById.get(rec.id) ||
    (rec.uuid && orderById.get(rec.uuid)) ||
    (rec.legacyId && orderById.get(rec.legacyId)) ||
    null
  );
}

/**
 * Orders/MTD Package Price chip: live rate card.
 * Payroll column: stored customer price (override, then system, then row).
 */
function recordPackagePrice(
  rec: MTDRecord,
  orderById?: Map<string, Order> | null,
  source: "rateCard" | "stored" = "rateCard"
): number {
  const order = linkedSortOrder(rec, orderById);
  if (source === "stored") {
    const value =
      order?.finalCustomerPrice ??
      order?.systemCalculatedCustomerPrice ??
      rec.finalCustomerPrice ??
      rec.price;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  const meta = resolveMTDFormMeta(rec, orderById ?? new Map());
  const shown = resolveOrderPackageDisplayPrice(
    rec,
    order,
    meta,
    orderById ?? undefined
  );
  return Number.isFinite(shown) ? shown : 0;
}

function recordCreatedMs(
  rec: MTDRecord,
  orderById?: Map<string, Order> | null
): number {
  // Same clock as the Timestamp column. Mix start/end is a different sort.
  const stamp = resolveMtdTimestamp(
    rec,
    orderById ? Array.from(orderById.values()) : []
  );
  if (!stamp) return 0;
  const ms = Date.parse(stamp);
  return Number.isNaN(ms) ? 0 : ms;
}

/** Calendar day for Mix start / Mix due. Null when the cell has no date. */
function mixDateMs(isoLike: string | undefined | null): number | null {
  const iso = toIsoDateString(isoLike || "");
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/** Dated rows in order; rows with no mix date stay at the bottom either way. */
function compareMixDates(
  a: number | null,
  b: number | null,
  direction: "asc" | "desc"
): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return direction === "asc" ? a - b : b - a;
}

function daysBookedSortKey(rec: MTDRecord, producers: Producer[]): number {
  const working = mixWorkDaysForRecord(rec, producers);
  if (typeof working === "number") return working;
  const start = toIsoDateString(rec.mixStartDate || "");
  const end = toIsoDateString(rec.mixEndDate || "");
  if (!start || !end || end < start) return -1;
  const a = Date.parse(start);
  const b = Date.parse(end);
  if (Number.isNaN(a) || Number.isNaN(b)) return -1;
  return Math.floor((b - a) / 86400000) + 1;
}

export type BoardSortOptions = {
  /**
   * rateCard = Orders/MTD Package Price chip.
   * stored = Payroll Package Price column.
   */
  packagePrice?: "rateCard" | "stored";
};

/** Apply Filters → Sort by (stable). */
export function sortMTDRecordsBySortKey(
  records: MTDRecord[],
  sortBy: MTDSortBy | string | undefined,
  producers: Producer[] = [],
  orderById?: Map<string, Order> | null,
  options?: BoardSortOptions
): MTDRecord[] {
  const mode = (sortBy || "newest") as MTDSortBy;
  // Legacy "none" keeps caller order; default sort is newest.
  if (mode === "none" || records.length < 2) return records;

  return records
    .map((rec, index) => ({ rec, index }))
    .sort((a, b) => {
      let cmp = 0;
      switch (mode) {
        case "name_az":
          cmp = (a.rec.programName || "").localeCompare(
            b.rec.programName || "",
            undefined,
            { sensitivity: "base" }
          );
          break;
        case "name_za":
          cmp = (b.rec.programName || "").localeCompare(
            a.rec.programName || "",
            undefined,
            { sensitivity: "base" }
          );
          break;
        case "oldest":
          cmp =
            recordCreatedMs(a.rec, orderById) -
            recordCreatedMs(b.rec, orderById);
          break;
        case "newest":
          cmp =
            recordCreatedMs(b.rec, orderById) -
            recordCreatedMs(a.rec, orderById);
          break;
        case "price_high":
          cmp =
            recordPackagePrice(b.rec, orderById, options?.packagePrice) -
            recordPackagePrice(a.rec, orderById, options?.packagePrice);
          break;
        case "price_low":
          cmp =
            recordPackagePrice(a.rec, orderById, options?.packagePrice) -
            recordPackagePrice(b.rec, orderById, options?.packagePrice);
          break;
        case "start_earliest":
          cmp = compareMixDates(
            mixDateMs(a.rec.mixStartDate),
            mixDateMs(b.rec.mixStartDate),
            "asc"
          );
          break;
        case "start_oldest":
          cmp = compareMixDates(
            mixDateMs(a.rec.mixStartDate),
            mixDateMs(b.rec.mixStartDate),
            "desc"
          );
          break;
        case "end_earliest":
          cmp = compareMixDates(
            mixDateMs(a.rec.mixEndDate),
            mixDateMs(b.rec.mixEndDate),
            "asc"
          );
          break;
        case "end_oldest":
          cmp = compareMixDates(
            mixDateMs(a.rec.mixEndDate),
            mixDateMs(b.rec.mixEndDate),
            "desc"
          );
          break;
        case "days_more":
          cmp =
            daysBookedSortKey(b.rec, producers) -
            daysBookedSortKey(a.rec, producers);
          break;
        case "days_less":
          cmp =
            daysBookedSortKey(a.rec, producers) -
            daysBookedSortKey(b.rec, producers);
          break;
        default:
          cmp = 0;
      }
      if (cmp !== 0) return cmp;
      return a.index - b.index;
    })
    .map(({ rec }) => rec);
}

/**
 * Sequence = preserve input order.
 * By producer = cluster same assigned producers together in first-seen order
 * (unassigned last). Does not alphabetize: use Filters → Sort by for that.
 */
export function sortMTDRecordsByViewOrder(
  records: MTDRecord[],
  mode: MTDViewOrderMode,
  producers: Producer[] = []
): MTDRecord[] {
  if (mode !== "by_producer" || records.length < 2) return records;

  const groupKeyFor = (rec: MTDRecord): string => {
    const raw = (rec.assignedProducer || "").trim();
    if (!raw) return "";
    const matched = findProducerByAssignmentKey(raw, producers);
    return matched
      ? producerAssignmentKey(matched)
      : raw.toLowerCase();
  };

  const firstSeen = new Map<string, number>();
  for (let i = 0; i < records.length; i++) {
    const key = groupKeyFor(records[i]);
    if (!key) continue;
    if (!firstSeen.has(key)) firstSeen.set(key, i);
  }

  return records
    .map((rec, index) => ({ rec, index, key: groupKeyFor(rec) }))
    .sort((a, b) => {
      const aUnassigned = !a.key;
      const bUnassigned = !b.key;
      if (aUnassigned !== bUnassigned) return aUnassigned ? 1 : -1;
      if (!aUnassigned && !bUnassigned) {
        const aOrd = firstSeen.get(a.key) ?? a.index;
        const bOrd = firstSeen.get(b.key) ?? b.index;
        if (aOrd !== bOrd) return aOrd - bOrd;
      }
      return a.index - b.index;
    })
    .map(({ rec }) => rec);
}

export function isOrderScheduledAndAssigned(rec: MTDRecord): boolean {
  return Boolean(
    rec.assignedProducer &&
    toIsoDateString(rec.mixStartDate) &&
    toIsoDateString(rec.mixEndDate)
  );
}

export function isMTDRecord(rec: MTDRecord): boolean {
  // Awaiting reassignment always lives on Orders. A stale SSE/peer payload can
  // flip inMTD back to true; isReassigned must still keep the row off MTD.
  if (rec.isReassigned) return false;
  // Outsourced mixes otherwise live on the MTD board by default.
  if (isOutsourcedRecord(rec)) return true;
  if (rec.inMTD === true) return true;
  if (rec.inMTD === false) return false;
  return Boolean(
    rec.assignedProducer &&
      toIsoDateString(rec.mixStartDate) &&
      toIsoDateString(rec.mixEndDate)
  );
}

export function isPreMTDOrderRecord(rec: MTDRecord): boolean {
  return !isMTDRecord(rec);
}

export type RecordMusicAffiliateInfo = {
  affiliate: string;
  compliance: "compliant" | "non-compliant";
};

export function getRecordMusicAffiliateInfo(
  rec: MTDRecord,
  orderById: Map<string, Order>,
  allOrders: Order[]
): RecordMusicAffiliateInfo | null {
  const linked = findLinkedOrder(rec, allOrders);
  const affiliate =
    linked?.musicAffiliate ??
    (rec as MTDRecord & { musicAffiliate?: string }).musicAffiliate;
  if (!affiliate?.trim()) return null;

  const meta = resolveMTDFormMeta(rec, orderById);
  const compliance = determineComplianceStatus(
    meta.formType === "school-all-star-dance"
      ? meta.danceFormSubtype
      : meta.cheerFormSubtype,
    affiliate
  );
  if (compliance === "unknown-no-affiliate-field") return null;

  return { affiliate: titleCase(affiliate), compliance };
}
