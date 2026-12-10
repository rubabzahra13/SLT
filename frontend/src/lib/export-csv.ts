import type {
  CheerFormSubtypeFilter,
  DanceFormSubtypeFilter,
  MTDRecord,
  Order,
  OrderFormType,
  PayrollAddon,
  Producer,
} from "@/types";
import { formatPrice, titleCase } from "./data";
import { formatMusicAffiliateDisplay } from "./affiliate-flag";
import {
  overlapsAnyStatementPeriod,
  type StatementDateRange,
} from "./date-filters";
import {
  doDateRangesOverlap,
  formatDisplayDate,
  formatDisplayDateTime,
  toIsoDateString,
} from "./dates";
import {
  findLinkedOrder,
  findProducerByAssignmentKey,
  formatRequestedEditorLabel,
  producerDisplayName,
} from "./editor-assignment";
import { resolveMtdTimestamp } from "./mtd-timestamp";
import {
  isPreMTDOrderRecord,
  matchesFormFilter,
  recordMixLength,
  resolveMTDFormMeta,
} from "./mtd-filters";
import { orderFromMTDRecord } from "./order-detail-fields";
import {
  getOrderDetailSections,
  getFormTypeLabel,
  getOrderContactPersonName,
  getOrderIdentityName,
} from "./order-detail-sections";
import { magentoPackageBoardLabel } from "@/components/mtd/PackageTypeField";
import { displayMixLengthLabel } from "./mix-duration";
import {
  statementSections,
  type VoiceoverStatementFields,
} from "./statement-columns";
import { portalIsoDate } from "./dates";
import { scheduleFormFilterLabel } from "./schedule-filters";
import { parsePackage } from "./package";
import { payrollAmountsForRow } from "./order-package-price";
import {
  getOrderRequirements,
  mergeOrderFormFieldsForRequirements,
} from "./order-requirements";
import { triggerBlobDownload, withCsvBom } from "./csv-download";
import {
  computeClientPayroll,
  finalizedPayrollRate,
  getSubtypeLabel,
  packagePayoutMatchingCompliance,
} from "./pricing-display";
import { formatCompensationPercent } from "./producers";
import { payrollRowIsRushOrder } from "./forward-order-mail";
import { voiceoverMatchesFormFilter } from "./payroll-send-filters";
import {
  finalizeMixPayout,
  resolveRushFeeSelection,
  rushFeeAddonForRecord,
  sportsEntertainmentIncludedRushFeeAmount,
} from "./rush-fee";
import {
  applyMiscAdjustmentToPayout,
  formatSignedMiscAdjustment,
  miscAdjustmentAmount,
} from "./misc-payroll-adjustment";

import { inferMTDRecordStatus } from "./mtd-status";
import { collectOpenAssignedMixRecords } from "./producer-assigned-mixes";

/**
 * Dance Extra Songs qty — MTD board toggle, order mirror, or pricing_breakdown
 * from Complete-to-Payroll (addon_id extra_song / extra_songs).
 */
export function resolveDanceExtraSongsQuantity(
  rec: Pick<MTDRecord, "extraSongsQuantity">,
  order?: Order | null
): number {
  const fromRec = Math.max(0, Math.floor(Number(rec.extraSongsQuantity) || 0));
  if (fromRec > 0) return fromRec;
  const fromOrder = Math.max(
    0,
    Math.floor(Number(order?.extraSongsQuantity) || 0)
  );
  if (fromOrder > 0) return fromOrder;
  const addons = (
    order as { pricingBreakdown?: { addons?: Array<{ addon_id?: string; quantity?: number }> } } | null
  )?.pricingBreakdown?.addons;
  if (Array.isArray(addons)) {
    for (const a of addons) {
      const id = String(a?.addon_id || "");
      if (
        (id === "extra_song" || id === "extra_songs") &&
        Number(a.quantity) > 0
      ) {
        return Math.floor(Number(a.quantity));
      }
    }
  }
  return 0;
}

/** Dance Extra Song Editing Time qty ($30/unit). */
export function resolveDanceExtraSongTimeQuantity(
  rec: Pick<MTDRecord, "extraSongEditingTimeQuantity">,
  order?: Order | null
): number {
  const fromRec = Math.max(
    0,
    Math.floor(Number(rec.extraSongEditingTimeQuantity) || 0)
  );
  if (fromRec > 0) return fromRec;
  const fromOrder = Math.max(
    0,
    Math.floor(Number(order?.extraSongEditingTimeQuantity) || 0)
  );
  if (fromOrder > 0) return fromOrder;
  const addons = (
    order as { pricingBreakdown?: { addons?: Array<{ addon_id?: string; quantity?: number }> } } | null
  )?.pricingBreakdown?.addons;
  if (Array.isArray(addons)) {
    for (const a of addons) {
      const id = String(a?.addon_id || "");
      if (
        (id === "extra_song_added_time_fee" ||
          id === "extra_song_editing_time") &&
        Number(a.quantity) > 0
      ) {
        return Math.floor(Number(a.quantity));
      }
    }
  }
  return 0;
}

export function isEligibleProducerScheduleRecord(rec: MTDRecord): boolean {
  if (!rec) return false;

  // 1. Must have an assigned producer/editor
  if (!rec.assignedProducer || !rec.assignedProducer.trim()) {
    return false;
  }

  // 2. Completed / Payroll never fill the schedule
  const isCompleted =
    rec.status === "completed" ||
    (rec.status as string) === "Completed" ||
    (rec as any).recordStatus === "completed" ||
    (rec as any).recordStatus === "Completed" ||
    Boolean(rec.inPayroll) ||
    Boolean((rec as any).in_payroll) ||
    Boolean(rec.completedAt);
  if (isCompleted) return false;

  // 3. Must have a valid Mix Start Date and Mix End Date
  const startDate = toIsoDateString(rec.mixStartDate);
  if (!startDate) return false;
  const endDate = toIsoDateString(rec.mixEndDate);
  if (!endDate) return false;

  // 4. Orders tab: assigned + dated (pre-MTD) fills capacity as soon as Assign saves
  if (isPreMTDOrderRecord(rec)) return true;

  // 5. MTD tab: Ongoing and Outsourced both fill capacity
  const mtdStatus = inferMTDRecordStatus(rec);
  return mtdStatus === "Ongoing" || mtdStatus === "Outsourced";
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Display datetime for CSV — blank when missing (no "-" placeholders). */
function csvDisplayDateTime(value?: string | null): string {
  const formatted = formatDisplayDateTime(value);
  return !formatted || formatted === "-" ? "" : formatted;
}

export function buildCsvString(
  headers: { key: string; label: string }[],
  rows: Record<string, unknown>[]
): string {
  const headerRow = headers.map((h) => escapeCsvCell(h.label)).join(",");
  const dataRows = rows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h.key])).join(",")
  );
  return [headerRow, ...dataRows].join("\r\n");
}

export function triggerCsvDownload(filename: string, csvText: string): void {
  if (typeof window === "undefined") return;
  // BOM once — Excel-friendly UTF-8 without rewriting row data.
  const blob = new Blob([withCsvBom(csvText)], {
    type: "text/csv;charset=utf-8;",
  });
  triggerBlobDownload(blob, filename);
}

function extractDetailFieldsMap(order: Order): Map<string, { label: string; value: string }> {
  const map = new Map<string, { label: string; value: string }>();
  const sections = getOrderDetailSections(order);

  for (const section of sections) {
    for (const field of section.fields) {
      if (field.value && field.value !== "-") {
        map.set(field.key, { label: field.label, value: field.value });
      }
    }
  }

  return map;
}

export function generateOrdersCsv(records: MTDRecord[], allOrders: Order[]): string {
  const orderById = new Map(allOrders.map((o) => [o.id, o]));

  const baseHeaders = [
    { key: "id", label: "Order ID" },
    { key: "createdAt", label: "Timestamp" },
    { key: "formType", label: "Category" },
    { key: "subtype", label: "Subtype" },
    { key: "contactName", label: "Contact Name" },
    { key: "programName", label: "Program Name" },
    { key: "assignedProducer", label: "Assigned Producer" },
    { key: "mixStartDate", label: "Mix Start Date" },
    { key: "mixEndDate", label: "Mix Due Date" },
    { key: "status", label: "Status" },
  ];

  const detailFieldHeadersMap = new Map<string, string>();
  const preparedRows: Record<string, unknown>[] = [];

  for (const rec of records) {
    const linked = findLinkedOrder(rec, allOrders);
    const order = orderFromMTDRecord(rec, linked, orderById);
    const meta = resolveMTDFormMeta(rec, orderById);
    const detailsMap = extractDetailFieldsMap(order);

    for (const [key, { label }] of detailsMap.entries()) {
      if (!detailFieldHeadersMap.has(key)) {
        detailFieldHeadersMap.set(key, label);
      }
    }

    const row: Record<string, unknown> = {
      id: rec.orderId || rec.id,
      createdAt: csvDisplayDateTime(
        resolveMtdTimestamp(rec, allOrders) ||
          linked?.createdAt ||
          order.createdAt ||
          ""
      ),
      formType: getFormTypeLabel(meta.formType),
      subtype: getSubtypeLabel(meta.canonicalSubtypeId) || "",
      contactName: rec.contactName || order.contactName || "",
      programName: rec.programName || order.programName || "",
      assignedProducer: rec.assignedProducer?.trim() || "",
      mixStartDate: toIsoDateString(rec.mixStartDate) || "",
      mixEndDate: toIsoDateString(rec.mixEndDate) || "",
      status: isPreMTDOrderRecord(rec) ? "Pre-MTD Orders" : rec.status,
    };

    for (const [key, { value }] of detailsMap.entries()) {
      row[key] = value;
    }

    preparedRows.push(row);
  }

  const detailHeaders = Array.from(detailFieldHeadersMap.entries()).map(([key, label]) => ({
    key,
    label,
  }));

  return buildCsvString([...baseHeaders, ...detailHeaders], preparedRows);
}

export function generateMTDCsv(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[]
): string {
  const orderById = new Map(allOrders.map((o) => [o.id, o]));

  const baseHeaders = [
    { key: "id", label: "Record ID" },
    { key: "createdAt", label: "Timestamp" },
    { key: "formType", label: "Category" },
    { key: "subtype", label: "Subtype" },
    { key: "contactName", label: "Contact Name" },
    { key: "programName", label: "Program Name" },
    { key: "invoice", label: "Invoice #" },
    { key: "package", label: "Package" },
    { key: "packageTier", label: "Package Tier" },
    { key: "timeLimit", label: "Mix Length" },
    { key: "split", label: "Split / No Split" },
    { key: "price", label: "Customer Price" },
    { key: "priceCompliance", label: "Price Compliance" },
    { key: "assignedProducer", label: "Assigned Producer" },
    { key: "requestedProducer", label: "Requested Producer" },
    { key: "mixStartDate", label: "Mix Start Date" },
    { key: "mixEndDate", label: "Mix Due Date" },
    { key: "rushFee", label: "Rush Fee Option" },
    { key: "danceExtraSongs", label: "Dance Extra Songs ($15/ea)" },
    { key: "danceExtraSongTime", label: "Dance Extra Song Time ($30/ea)" },
    { key: "voiceover", label: "Voiceover Selection" },
    { key: "eightCountSheet", label: "8-Count Sheet Checklist" },
    { key: "haveSongs", label: "Have Songs Checklist" },
    { key: "status", label: "Status" },
  ];

  const detailFieldHeadersMap = new Map<string, string>();
  const preparedRows: Record<string, unknown>[] = [];

  for (const rec of records) {
    const linked = findLinkedOrder(rec, allOrders);
    const order = orderFromMTDRecord(rec, linked, orderById);
    const meta = resolveMTDFormMeta(rec, orderById);
    const detailsMap = extractDetailFieldsMap(order);
    const parsedPkg = parsePackage(rec.package);

    for (const [key, { label }] of detailsMap.entries()) {
      if (!detailFieldHeadersMap.has(key)) {
        detailFieldHeadersMap.set(key, label);
      }
    }

    const rushQty =
      typeof rec.rushFeeQuantity === "number"
        ? rec.rushFeeQuantity
        : rec.rushFeeOption === "double"
        ? 2
        : rec.rushFeeOption === "single" || rec.isRushOrder === "yes" || rec.isRushOrder === true
        ? 1
        : 0;

    const isDance = meta.formType === "school-all-star-dance";

    const row: Record<string, unknown> = {
      id: rec.id,
      createdAt: csvDisplayDateTime(
        resolveMtdTimestamp(rec, allOrders) ||
          linked?.createdAt ||
          order.createdAt ||
          ""
      ),
      formType: getFormTypeLabel(meta.formType),
      subtype: getSubtypeLabel(meta.canonicalSubtypeId) || "",
      contactName: rec.contactName,
      programName: rec.programName,
      invoice: rec.invoice || "",
      package: rec.package,
      packageTier: parsedPkg.tier,
      timeLimit: parsedPkg.limit,
      split: parsedPkg.split,
      price: formatPrice(rec.finalCustomerPrice ?? rec.price),
      priceCompliance: rec.priceCompliance || "Compliant",
      assignedProducer: rec.assignedProducer || "",
      requestedProducer: formatRequestedEditorLabel(rec, producers, linked),
      mixStartDate: toIsoDateString(rec.mixStartDate) || "",
      mixEndDate: toIsoDateString(rec.mixEndDate) || "",
      rushFee:
        rushQty === 2 ? "Double Rush ($300)" : rushQty === 1 ? "Rush Fee ($150)" : "None",
      danceExtraSongs: isDance
        ? (() => {
            const qty = resolveDanceExtraSongsQuantity(rec, linked ?? order);
            return qty > 0 ? `${qty} ($${qty * 15})` : "0";
          })()
        : "",
      danceExtraSongTime: isDance
        ? (() => {
            const qty = resolveDanceExtraSongTimeQuantity(rec, linked ?? order);
            return qty > 0 ? `${qty} ($${qty * 30})` : "0";
          })()
        : "",
      voiceover:
        rec.danceVoiceover ||
        (rec.cheerVoiceover40
          ? "Cheer $40 VO"
          : rec.cheerVoiceover20
          ? "Cheer $20 VO"
          : "None"),
      eightCountSheet: rec.eightCountSheet || "Missing",
      haveSongs: rec.haveSongs || "Missing",
      status: rec.status,
    };

    for (const [key, { value }] of detailsMap.entries()) {
      row[key] = value;
    }

    preparedRows.push(row);
  }

  const detailHeaders = Array.from(detailFieldHeadersMap.entries()).map(([key, label]) => ({
    key,
    label,
  }));

  return buildCsvString([...baseHeaders, ...detailHeaders], preparedRows);
}

export function generatePayrollCsv(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[],
  payrollAddons: PayrollAddon[] = []
): string {
  const orderById = new Map(allOrders.map((o) => [o.id, o]));

  const baseHeaders = [
    { key: "id", label: "Record ID" },
    { key: "createdAt", label: "Timestamp" },
    { key: "completedDate", label: "Completed Date" },
    { key: "formType", label: "Category" },
    { key: "subtype", label: "Subtype" },
    { key: "contactName", label: "Contact Name" },
    { key: "programName", label: "Program Name" },
    { key: "assignedProducer", label: "Assigned Producer" },
    { key: "voProducer", label: "VO Producer" },
    { key: "originalProducer", label: "Original Producer" },
    { key: "customerPrice", label: "Customer Price" },
    { key: "payrollBasePrice", label: "Payroll Base Price" },
    { key: "producerRate", label: "Producer Rate" },
    { key: "voiceoverPayout", label: "Voiceover Payout" },
    { key: "rushPayout", label: "Rush Fee Payout" },
    { key: "miscellaneousAdjustment", label: "Miscellaneous Adjustment" },
    { key: "danceExtraSongsPayout", label: "Dance Extra Songs Payout" },
    { key: "danceExtraSongTimePayout", label: "Dance Extra Song Time Payout" },
    { key: "totalProducerPayout", label: "Total Producer Payout" },
    { key: "couponCode", label: "Coupon Code" },
  ];

  const detailFieldHeadersMap = new Map<string, string>();
  const preparedRows: Record<string, unknown>[] = [];

  for (const rec of records) {
    const linked = findLinkedOrder(rec, allOrders);
    const order = orderFromMTDRecord(rec, linked, orderById);
    const meta = resolveMTDFormMeta(rec, orderById);
    const detailsMap = extractDetailFieldsMap(order);
    const producerObj = findProducerByAssignmentKey(rec.assignedProducer, producers);

    for (const [key, { label }] of detailsMap.entries()) {
      if (!detailFieldHeadersMap.has(key)) {
        detailFieldHeadersMap.set(key, label);
      }
    }

    const priced = payrollAmountsForRow(rec, order, meta, orderById);
    const custPrice = priced.customerPrice;
    const payrollPrice = priced.payrollPrice;
    const rush = resolveRushFeeSelection({
      isRush: payrollRowIsRushOrder(rec, linked),
      producerRate: producerObj?.rushFeeRate,
      producerId: producerObj?.id,
      addon: rushFeeAddonForRecord(rec.id, rec.orderId, payrollAddons),
    });

    // Mix editor CSV rows: package (+ SE Magento rush × rushFeeRate). Cheer
    // Rushby and VO addons are listed separately.
    const seRushFee =
      meta.formType === "sports-entertainment"
        ? sportsEntertainmentIncludedRushFeeAmount({
            isRush: payrollRowIsRushOrder(rec, linked),
            formType: meta.formType,
            category: linked?.category || rec.category,
            finalCustomerPrice: custPrice,
            finalPayrollPrice: payrollPrice,
          })
        : 0;
    const calc = computeClientPayroll(
      producerObj,
      custPrice,
      null,
      finalizedPayrollRate(order) ?? order?.rateUsed ?? null,
      rec.manualPayoutInput ?? null,
      meta.canonicalSubtypeId,
      payrollPrice,
      {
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

    const isDance = meta.formType === "school-all-star-dance";
    const basePayout =
      packagePayoutMatchingCompliance(
        order,
        calc.producerPayout,
        priced.savedPayrollPrice,
        payrollPrice,
        meta.formType
      ) ?? 0;
    const rushPayout = rush.compensation;
    const withRush = finalizeMixPayout(basePayout, calc.status, rush) ?? basePayout;
    const miscAdj = miscAdjustmentAmount(rec.id, rec.orderId, payrollAddons);
    const payoutTotal =
      applyMiscAdjustmentToPayout(withRush, miscAdj) ?? withRush;

    const row: Record<string, unknown> = {
      id: rec.id,
      createdAt: csvDisplayDateTime(
        resolveMtdTimestamp(rec, allOrders) ||
          linked?.createdAt ||
          order.createdAt ||
          ""
      ),
      completedDate:
        toIsoDateString(rec.completedAt) || toIsoDateString(rec.mixEndDate) || "",
      formType: getFormTypeLabel(meta.formType),
      subtype: getSubtypeLabel(meta.canonicalSubtypeId) || "",
      contactName: rec.contactName,
      programName: rec.programName,
      assignedProducer: rec.assignedProducer || "",
      voProducer: "",
      originalProducer: "",
      customerPrice: formatPrice(custPrice),
      payrollBasePrice: formatPrice(payrollPrice),
      producerRate:
        formatCompensationPercent(
          finalizedPayrollRate(order) ?? order?.rateUsed ?? calc.rateUsed
        ) || "",
      voiceoverPayout: formatPrice(0),
      rushPayout: formatPrice(rushPayout),
      miscellaneousAdjustment:
        miscAdj !== 0 ? formatSignedMiscAdjustment(miscAdj) : "",
      danceExtraSongsPayout: isDance
        ? formatPrice(
            resolveDanceExtraSongsQuantity(rec, linked ?? order) * 15
          )
        : "",
      danceExtraSongTimePayout: isDance
        ? formatPrice(
            resolveDanceExtraSongTimeQuantity(rec, linked ?? order) * 30
          )
        : "",
      totalProducerPayout: formatPrice(payoutTotal),
      couponCode: rec.couponCode || order?.couponCode || "",
    };

    for (const [key, { value }] of detailsMap.entries()) {
      row[key] = value;
    }

    preparedRows.push(row);
  }

  // VO addons as separate rows attributed to the VO producer
  for (const addon of payrollAddons) {
    if (addon.addonType !== "voiceover") continue;
    const voProducerName = producerDisplayName(
      producers,
      addon.producerId,
      addon.producerInitials
    );
    preparedRows.push({
      id: addon.id,
      completedDate: toIsoDateString(addon.createdAt) || addon.createdAt,
      formType: addon.category,
      subtype: "Voiceover Add-on",
      contactName: addon.contactName || "",
      programName: addon.teamName
        ? `${addon.programName} (${addon.teamName})`
        : addon.programName,
      assignedProducer: voProducerName,
      voProducer: voProducerName,
      originalProducer: producerDisplayName(
        producers,
        addon.originalProducerId,
        addon.originalProducerInitials
      ),
      customerPrice: "",
      payrollBasePrice: "",
      producerRate: "",
      voiceoverPayout: formatPrice(addon.amount),
      rushPayout: formatPrice(0),
      miscellaneousAdjustment: "",
      danceExtraSongsPayout: "",
      danceExtraSongTimePayout: "",
      totalProducerPayout: formatPrice(addon.amount),
      couponCode: "",
    });
  }

  const detailHeaders = Array.from(detailFieldHeadersMap.entries()).map(([key, label]) => ({
    key,
    label,
  }));

  return buildCsvString([...baseHeaders, ...detailHeaders], preparedRows);
}

export type ProducerFacingPayrollRow = {
  completedDate: string;
  programName: string;
  category: string;
  subtype: string;
  package: string;
  timeLimit: string;
  voiceoverAddon: string;
  rushFee: string;
  danceExtraSongs: string;
  danceExtraSongTime: string;
  producerRate: string;
  voiceoverPayout: string;
  rushPayout: string;
  miscellaneousAdjustment: string;
  danceExtraSongsPayout: string;
  danceExtraSongTimePayout: string;
  totalPayout: string;
  producerName: string;
  /** Voiceover payment recipient. Empty on mix rows. */
  voProducer: string;
  /** Mix producer the voiceover was made for. Empty when unset. Not paid. */
  originalProducer: string;
  recId: string;
  rawTotalPayout: number;
  /** Set on voiceover lines only: what their own sheet shows. */
  voiceover?: VoiceoverStatementFields;
  coachName: string;
  musicAffiliate: string;
  invoice: string;
  mixStartDate: string;
  /** Display form of `completedDate` (which stays ISO for sorting). */
  mixCompletedDate: string;
  rushOrder: string;
};

/**
 * Mix Length for producer statements: same applicability as Orders Mix / Time of
 * Mix collection pill. When applicable, prefer Length of Mix field (MTD + linked
 * order), then package limit — same sources as Orders Length of Mix / recordMixLength.
 */
export function resolveProducerStatementMixLength(
  rec: MTDRecord,
  order: Order | null | undefined,
  linked: Order | null | undefined,
  orderById?: Map<string, Order>
): string {
  const meta = resolveMTDFormMeta(rec, orderById ?? new Map());
  const source = linked
    ? mergeOrderFormFieldsForRequirements(rec, linked)
    : order || orderFromMTDRecord(rec, null, orderById);
  const formType = String(
    (source as Order).formType || meta.formType || ""
  ).toLowerCase();
  const category = String(
    (source as Order).category || rec.category || ""
  ).toLowerCase();
  const isAnthem =
    formType.includes("anthem") || category.includes("anthem");
  const isMixCategory =
    formType.includes("cheer") ||
    formType.includes("dance") ||
    formType.includes("band") ||
    formType.includes("sports") ||
    category.includes("cheer") ||
    category.includes("dance") ||
    category.includes("band") ||
    category.includes("sports");

  // Cheer/dance/band/sports always show Mix Length; do not let a false Magento
  // form-key miss mark the column N/A ("-") for cheer.
  const mixReq = getOrderRequirements(source).all.find(
    (item) => item.id === "mix" || item.id === "time_of_mix"
  );
  const mixApplicable = isAnthem
    ? false
    : isMixCategory || mixReq?.isApplicable === true;
  if (!mixApplicable) return "";

  // Canonical MTD length (field first, then legacy "GOLD 2:30" package).
  const fromMtd = recordMixLength(rec);
  if (fromMtd) return fromMtd;

  // Linked Magento Length of Mix when MTD staging is empty.
  for (const raw of [
    linked?.timeLengthOfMix,
    order?.timeLengthOfMix,
    (source as Order).timeLengthOfMix,
  ]) {
    const label = displayMixLengthLabel(String(raw ?? ""));
    if (label && label !== "-") return label;
  }

  // Legacy composed package ("PLATINUM 2:30") or linked Magento package string.
  const fromPackage = parsePackage(
    String(linked?.package || order?.package || rec.package || "")
  ).limit;
  let limit =
    fromPackage && fromPackage !== "-"
      ? displayMixLengthLabel(fromPackage) || fromPackage
      : "";
  if (meta.cheerFormSubtype === "youth-rec-cheer" && limit === "2:15") {
    limit = "2:30";
  }
  return limit || "";
}

/**
 * Package Type for producer statements — same board label as Payroll/Orders
 * Package type column (tier / Magento SoftSelect wording, no leaked mix length).
 */
export function resolveProducerStatementPackageType(
  rec: MTDRecord,
  linked: Order | null | undefined,
  orderById?: Map<string, Order>
): string {
  const meta = resolveMTDFormMeta(rec, orderById ?? new Map());
  const raw =
    (linked as { packageType?: string } | null | undefined)?.packageType ||
    linked?.package ||
    rec.package ||
    "";
  const label = magentoPackageBoardLabel(
    meta.formType,
    String(raw),
    meta.danceFormSubtype,
    meta.cheerFormSubtype
  );
  return label || String(raw).trim() || "";
}

export function isVoiceoverStatementRow(row: ProducerFacingPayrollRow): boolean {
  return Boolean(row.voiceover);
}

export function isVoiceoverOnlyStatement(
  rows: ProducerFacingPayrollRow[]
): boolean {
  return rows.length > 0 && rows.every(isVoiceoverStatementRow);
}

/** Coach / Program / Affiliate, mapped the same way as the Payroll table. */
function statementIdentityFields(
  rec: MTDRecord | null | undefined,
  linked: Order | null | undefined,
  orderById: Map<string, Order>
): { coachName: string; programName: string; musicAffiliate: string } {
  if (!rec) return { coachName: "", programName: "", musicAffiliate: "" };
  const order = linked || orderFromMTDRecord(rec, null, orderById);
  return {
    coachName: titleCase(
      getOrderContactPersonName(order, rec.contactName, rec.programName)
    ).trim(),
    programName: getOrderIdentityName(order).trim() || rec.programName || "",
    // Real order only: the synthesized fallback carries a default affiliate.
    musicAffiliate: formatMusicAffiliateDisplay(linked, rec),
  };
}

function statementDate(value?: string | null): string {
  const iso = toIsoDateString(value);
  return iso ? formatDisplayDate(iso) : "";
}

/** "No", or "Yes" with the rush amount when there is one. */
function statementRushOrder(isRush: boolean, amount: number): string {
  if (!isRush) return "No";
  return amount > 0 ? `Yes (${formatPrice(amount)})` : "Yes";
}

function orderLookupMap(allOrders: Order[]): Map<string, Order> {
  const map = new Map<string, Order>();
  for (const order of allOrders) {
    if (order.id) map.set(order.id, order);
    if (order.uuid) map.set(order.uuid, order);
    if (order.legacyId) map.set(order.legacyId, order);
  }
  return map;
}

export function isCompletedMix(rec: MTDRecord): boolean {
  if (!rec) return false;
  return (
    rec.status === "completed" ||
    (rec.status as string) === "Completed" ||
    (rec as any).recordStatus === "completed" ||
    (rec as any).recordStatus === "Completed" ||
    Boolean(rec.inPayroll) ||
    Boolean((rec as any).in_payroll)
  );
}

/** Resolve the payroll mix/order a VO or rush addon is for (same order, any producer). */
export function findMixForPayrollAddon(
  addon: PayrollAddon,
  records: MTDRecord[]
): MTDRecord | null {
  const aMtd = addon.mtdId ? String(addon.mtdId).trim() : "";
  const aOrd = addon.orderId ? String(addon.orderId).trim() : "";

  if (aMtd) {
    const byMtd = records.find(
      (r) =>
        String(r.id).trim() === aMtd ||
        String(r.orderId || "").trim() === aMtd
    );
    if (byMtd) return byMtd;
  }
  if (aOrd) {
    const byOrd = records.find(
      (r) =>
        String(r.orderId || "").trim() === aOrd ||
        String(r.id).trim() === aOrd
    );
    if (byOrd) return byOrd;
  }

  // Fallback: same program name (VO created before mix-id linking)
  const prog = addon.programName?.trim().toUpperCase();
  if (prog) {
    return (
      records.find(
        (r) => r.programName?.trim().toUpperCase() === prog
      ) ?? null
    );
  }
  return null;
}

export function matchAddonToRecord(
  addon: PayrollAddon,
  rec: MTDRecord,
  addonType: "voiceover" | "rush_fee" | "misc_adjustment",
  producerObj?: Producer | null
): boolean {
  if (addon.addonType !== addonType) return false;

  const aMtd = addon.mtdId ? String(addon.mtdId).trim() : null;
  const aOrd = addon.orderId ? String(addon.orderId).trim() : null;
  const rId = rec.id ? String(rec.id).trim() : null;
  const rOrd = rec.orderId ? String(rec.orderId).trim() : null;

  // 1. Direct ID matching (handling String conversion & nulls)
  if (aMtd && (aMtd === rId || aMtd === rOrd)) return true;
  if (aOrd && (aOrd === rOrd || aOrd === rId)) return true;

  // 2. Program Name & Producer matching fallback (when mtdId/orderId were stripped/null or non-UUID)
  if (addon.programName && rec.programName) {
    const normAddonProg = addon.programName.trim().toUpperCase();
    const normRecProg = rec.programName.trim().toUpperCase();
    if (normAddonProg === normRecProg) {
      const recProdName = rec.assignedProducer?.trim().toUpperCase() || "";
      const prodName = producerObj?.name?.trim().toUpperCase() || "";
      const prodInitials = producerObj?.initials?.trim().toUpperCase() || "";

      const addonProdId = addon.producerId ? String(addon.producerId).trim().toUpperCase() : "";
      const addonInitials = addon.producerInitials ? addon.producerInitials.trim().toUpperCase() : "";

      const producerMatches =
        !addonInitials && !addonProdId
          ? true
          : (addonInitials && (addonInitials === prodInitials || addonInitials === recProdName)) ||
            (addonProdId && (addonProdId === producerObj?.id.toUpperCase() || addonProdId === recProdName));

      if (producerMatches) {
        if (addon.teamName && (rec as any).teamName) {
          return (
            addon.teamName.trim().toUpperCase() ===
            String((rec as any).teamName).trim().toUpperCase()
          );
        }
        return true;
      }
    }
  }

  return false;
}

/** Send Schedule / Send Statements form + subcategory. Omit to keep every mix. */
export type ScheduleSendFormScope = {
  form: OrderFormType;
  cheerSubtype?: CheerFormSubtypeFilter;
  danceSubtype?: DanceFormSubtypeFilter;
};

export function getProducerFacingPayrollRows(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[],
  targetProducerName: string,
  filterPeriod?: StatementDateRange | StatementDateRange[],
  payrollAddons?: PayrollAddon[],
  /** Reuse across producers on Send — avoids rebuilding Map per call. */
  orderById?: Map<string, Order>,
  /** Selected form + subcategory. Omit to keep every completed mix. */
  formScope?: ScheduleSendFormScope
): ProducerFacingPayrollRow[] {
  const orderMap = orderById ?? orderLookupMap(allOrders);

  // Filter for completed mixes assigned to target producer
  let filtered = records.filter((rec) => {
    if (!isCompletedMix(rec)) return false;
    if (!rec.assignedProducer) return false;
    const prodObj = findProducerByAssignmentKey(rec.assignedProducer, producers);
    const resolvedName = prodObj?.name || rec.assignedProducer;
    return (
      resolvedName.trim().toUpperCase() === targetProducerName.trim().toUpperCase() ||
      rec.assignedProducer.trim().toUpperCase() === targetProducerName.trim().toUpperCase()
    );
  });

  if (filterPeriod) {
    filtered = filtered.filter((rec) => {
      const recStart = rec.completedAt || rec.mixStartDate || "";
      const recEnd = rec.completedAt || rec.mixEndDate || rec.mixStartDate || "";
      return overlapsAnyStatementPeriod(recStart, recEnd, filterPeriod);
    });
  }

  if (formScope?.form) {
    filtered = filtered.filter((rec) =>
      matchesFormFilter(
        rec,
        orderMap,
        formScope.form,
        formScope.cheerSubtype ?? "all",
        formScope.danceSubtype ?? "all"
      )
    );
  }

  const preparedRows: ProducerFacingPayrollRow[] = [];
  const usedAddonIds = new Set<string>();

  for (const rec of filtered) {
    const linked = findLinkedOrder(rec, allOrders);
    const order = orderFromMTDRecord(rec, linked, orderMap);
    const meta = resolveMTDFormMeta(rec, orderMap);
    const producerObj = findProducerByAssignmentKey(rec.assignedProducer, producers);

    const priced = payrollAmountsForRow(rec, order, meta, orderMap);
    const custPrice = priced.customerPrice;
    const payrollPrice = priced.payrollPrice;
    const rowRushAddon = payrollAddons?.find((a) =>
      matchAddonToRecord(a, rec, "rush_fee", producerObj)
    );
    const rush = resolveRushFeeSelection({
      isRush: payrollRowIsRushOrder(rec, linked),
      producerRate: producerObj?.rushFeeRate,
      producerId: producerObj?.id,
      addon: rowRushAddon,
    });

    // Mix editor rows: package (+ SE Magento rush × rushFeeRate). Cheer Rushby
    // and VO pay separately.
    const seRushFee =
      meta.formType === "sports-entertainment"
        ? sportsEntertainmentIncludedRushFeeAmount({
            isRush: payrollRowIsRushOrder(rec, linked),
            formType: meta.formType,
            category: linked?.category || rec.category,
            finalCustomerPrice: custPrice,
            finalPayrollPrice: payrollPrice,
          })
        : 0;
    const calc = computeClientPayroll(
      producerObj,
      custPrice,
      null,
      finalizedPayrollRate(order) ?? order?.rateUsed ?? null,
      rec.manualPayoutInput ?? null,
      meta.canonicalSubtypeId,
      payrollPrice,
      {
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

    const isDance = meta.formType === "school-all-star-dance";

    if (rowRushAddon && rush.quantity > 0) usedAddonIds.add(rowRushAddon.id);

    const basePayout =
      packagePayoutMatchingCompliance(
        order,
        calc.producerPayout,
        priced.savedPayrollPrice,
        payrollPrice,
        meta.formType
      ) ?? 0;
    const rushPayout = rush.compensation;
    const withRush = finalizeMixPayout(basePayout, calc.status, rush) ?? basePayout;
    const miscAdj = miscAdjustmentAmount(
      rec.id,
      rec.orderId,
      payrollAddons ?? []
    );
    const payoutTotal =
      applyMiscAdjustmentToPayout(withRush, miscAdj) ?? withRush;

    const rushLabel =
      rush.quantity > 0 ? formatPrice(rush.total) : "None";

    const completedDate =
      toIsoDateString(rec.completedAt) || toIsoDateString(rec.mixEndDate) || "";
    const isRush = payrollRowIsRushOrder(rec, linked);

    const row: ProducerFacingPayrollRow = {
      completedDate,
      ...statementIdentityFields(rec, linked, orderMap),
      invoice: rec.invoice || "",
      mixStartDate: statementDate(rec.mixStartDate),
      mixCompletedDate: statementDate(completedDate),
      rushOrder: statementRushOrder(
        isRush,
        seRushFee > 0 ? rushPayout : rush.total
      ),
      category: getFormTypeLabel(meta.formType),
      subtype: getSubtypeLabel(meta.canonicalSubtypeId) || "-",
      package: resolveProducerStatementPackageType(rec, linked, orderMap),
      timeLimit: resolveProducerStatementMixLength(
        rec,
        order,
        linked,
        orderMap
      ),
      voiceoverAddon: "None",
      rushFee: rushLabel,
      danceExtraSongs: isDance
        ? String(resolveDanceExtraSongsQuantity(rec, linked ?? order))
        : "",
      danceExtraSongTime: isDance
        ? String(resolveDanceExtraSongTimeQuantity(rec, linked ?? order))
        : "",
      producerRate:
        formatCompensationPercent(
          finalizedPayrollRate(order) ?? order?.rateUsed ?? calc.rateUsed
        ) ?? "Default",
      voiceoverPayout: formatPrice(0),
      rushPayout: formatPrice(rushPayout),
      miscellaneousAdjustment:
        miscAdj !== 0 ? formatSignedMiscAdjustment(miscAdj) : "",
      danceExtraSongsPayout: isDance
        ? formatPrice(
            resolveDanceExtraSongsQuantity(rec, linked ?? order) * 15
          )
        : "",
      danceExtraSongTimePayout: isDance
        ? formatPrice(
            resolveDanceExtraSongTimeQuantity(rec, linked ?? order) * 30
          )
        : "",
      totalPayout: formatPrice(payoutTotal),
      producerName: producerObj?.name || rec.assignedProducer || "Unassigned",
      voProducer: "",
      originalProducer: "",
      recId: rec.id,
      rawTotalPayout: payoutTotal,
    };

    preparedRows.push(row);
  }

  // Append add-ons attributed to this producer:
  // - Voiceovers: pay ONLY the VO producer (producerId). originalProducerId
  //   is printed on the row and never selects the statement recipient.
  // - Rush fees: only standalone (unlinked) rows; mix-linked rush is on the mix row.
  if (payrollAddons && payrollAddons.length > 0) {
    const targetUpper = targetProducerName.trim().toUpperCase();
    const producerObj =
      producers.find((p) => p.name.toUpperCase() === targetUpper) ||
      producers.find((p) => p.initials.toUpperCase() === targetUpper) ||
      findProducerByAssignmentKey(targetProducerName, producers) ||
      null;

    const addonRows = payrollAddons.filter((addon) => {
      if (usedAddonIds.has(addon.id)) return false;
      if (!addon.producerInitials && !addon.producerId) return false;

      // Prefer producerId so mix-editor initials never steal a VO payout.
      // When the target is unresolved initials, still match by initials/name
      // so VO rows are not dropped (empty "CH"/"DP" statement cards).
      const paysThisProducer = (() => {
        if (addon.producerId) {
          if (producerObj) return addon.producerId === producerObj.id;
          return false;
        }
        const key = addon.producerInitials?.trim().toUpperCase() || "";
        if (!key) return false;
        if (producerObj) {
          return (
            key === producerObj.initials.toUpperCase() ||
            key === producerObj.name.toUpperCase() ||
            key === targetUpper
          );
        }
        return key === targetUpper;
      })();
      if (!paysThisProducer) return false;

      if (
        formScope?.form &&
        addon.addonType === "voiceover" &&
        !voiceoverMatchesFormFilter(
          addon,
          formScope.form,
          formScope.cheerSubtype ?? "all",
          formScope.danceSubtype ?? "all",
          records,
          orderMap
        )
      ) {
        return false;
      }

      if (filterPeriod && addon.addonType === "voiceover") {
        const day = portalIsoDate(addon.createdAt);
        if (!overlapsAnyStatementPeriod(day, day, filterPeriod)) return false;
      } else if (filterPeriod) {
        const linked = findMixForPayrollAddon(addon, records);
        const rangeStart =
          linked?.completedAt ||
          linked?.mixStartDate ||
          addon.createdAt ||
          "";
        const rangeEnd =
          linked?.completedAt ||
          linked?.mixEndDate ||
          linked?.mixStartDate ||
          addon.createdAt ||
          "";
        if (!overlapsAnyStatementPeriod(rangeStart, rangeEnd, filterPeriod)) {
          return false;
        }
      }

      // Misc adjustments stay on the mix row: never emit a second line.
      if (addon.addonType === "misc_adjustment") return false;
      if (addon.addonType === "voiceover") return true;
      // Rush: standalone only
      return !addon.mtdId && !addon.orderId;
    });

    for (const addon of addonRows) {
      const typeLabel =
        addon.addonType === "voiceover" ? "Voiceover" : "Rush Fee";
      const voProducer =
        producers.find((p) => p.id === addon.producerId) ||
        findProducerByAssignmentKey(addon.producerInitials, producers);

      // Rush rows borrow package & dates from their mix. A voiceover is its own
      // line item and never takes another record's data.
      const isVoiceover = addon.addonType === "voiceover";
      const linkedMix = isVoiceover
        ? null
        : findMixForPayrollAddon(addon, records);
      const mixMeta = linkedMix
        ? resolveMTDFormMeta(linkedMix, orderMap)
        : null;
      const linkedMixOrder = linkedMix
        ? findLinkedOrder(linkedMix, allOrders)
        : null;
      const standaloneRush =
        addon.addonType === "rush_fee"
          ? resolveRushFeeSelection({
              isRush: true,
              producerRate: voProducer?.rushFeeRate,
              producerId: voProducer?.id ?? addon.producerId,
              addon,
            })
          : null;
      const standaloneAmount = standaloneRush
        ? standaloneRush.compensation
        : addon.amount;

      const completedDate = isVoiceover
        ? portalIsoDate(addon.createdAt)
        : toIsoDateString(linkedMix?.completedAt) ||
        toIsoDateString(linkedMix?.mixEndDate) ||
        toIsoDateString(addon.createdAt) ||
        addon.createdAt;
      const identity = statementIdentityFields(linkedMix, linkedMixOrder, orderMap);

      const addonRow: ProducerFacingPayrollRow = {
        completedDate,
        voiceover: isVoiceover
          ? {
              voProducer: producerDisplayName(
                producers,
                addon.producerId,
                addon.producerInitials
              ),
              originalProducer:
                producerDisplayName(
                  producers,
                  addon.originalProducerId,
                  addon.originalProducerInitials
                ) || "",
              programName: titleCase(addon.programName),
              category: addon.formType
                ? scheduleFormFilterLabel(
                    addon.formType as OrderFormType,
                    (addon.cheerFormSubtype as CheerFormSubtypeFilter) || "all",
                    (addon.danceFormSubtype as DanceFormSubtypeFilter) || "all"
                  )
                : addon.category,
              amount: formatPrice(addon.amount),
              addedAtDate: statementDate(completedDate),
            }
          : undefined,
        coachName: identity.coachName,
        programName: identity.programName || addon.programName,
        musicAffiliate: identity.musicAffiliate,
        invoice: linkedMix?.invoice || "",
        mixStartDate: statementDate(linkedMix?.mixStartDate),
        mixCompletedDate: isVoiceover ? "" : statementDate(completedDate),
        // Rush belongs to the mix editor row; VO rows leave it blank.
        rushOrder: standaloneRush
          ? statementRushOrder(true, standaloneRush.total)
          : "",
          category: mixMeta
          ? getFormTypeLabel(mixMeta.formType)
          : addon.category,
        subtype: mixMeta
          ? `${getSubtypeLabel(mixMeta.canonicalSubtypeId) || "-"} · ${typeLabel}`
          : `${typeLabel} Add-on`,
        package: linkedMix
          ? resolveProducerStatementPackageType(
              linkedMix,
              linkedMixOrder,
              orderMap
            )
          : "",
        timeLimit: linkedMix
          ? resolveProducerStatementMixLength(
              linkedMix,
              linkedMixOrder
                ? orderFromMTDRecord(linkedMix, linkedMixOrder, orderMap)
                : null,
              linkedMixOrder,
              orderMap
            )
          : "",
        voiceoverAddon:
          addon.addonType === "voiceover" ? formatPrice(addon.amount) : "",
        // Rush is for mix editors only: leave blank on VO rows
        rushFee: standaloneRush ? formatPrice(standaloneRush.total) : "",
        // Mix-editor fields: not used on VO statement columns
        danceExtraSongs: "",
        danceExtraSongTime: "",
        producerRate: addon.addonType === "voiceover" ? "VO" : "",
        voiceoverPayout:
          addon.addonType === "voiceover"
            ? formatPrice(addon.amount)
            : "",
        rushPayout: standaloneRush ? formatPrice(standaloneRush.compensation) : "",
        miscellaneousAdjustment: "",
        danceExtraSongsPayout: "",
        danceExtraSongTimePayout: "",
        totalPayout: formatPrice(standaloneAmount),
        producerName:
          voProducer?.name ?? addon.producerInitials ?? targetProducerName,
        voProducer:
          addon.addonType === "voiceover"
            ? producerDisplayName(
                producers,
                addon.producerId,
                addon.producerInitials
              )
            : "",
        originalProducer:
          addon.addonType === "voiceover"
            ? producerDisplayName(
                producers,
                addon.originalProducerId,
                addon.originalProducerInitials
              )
            : "",
        recId: addon.id,
        rawTotalPayout: standaloneAmount,
      };
      preparedRows.push(addonRow);
    }
  }

  return preparedRows;
}

/** CSV from already-built statement rows (bulk download — no re-scan). */
export function producerFacingPayrollRowsToCsv(
  rows: ProducerFacingPayrollRow[]
): string {
  const sections = statementSections(rows);
  // A CSV has no sheets: title the blocks once voiceovers are involved.
  const titled = sections.some((section) => section.id === "voiceovers");
  return sections
    .map((section) => {
      const table = buildCsvString(section.columns, section.rows);
      return titled ? `${escapeCsvCell(section.title)}\r\n${table}` : table;
    })
    .join("\r\n\r\n");
}

export function generateProducerFacingPayrollCsv(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[],
  targetProducerName: string,
  filterPeriod?: StatementDateRange | StatementDateRange[],
  payrollAddons?: PayrollAddon[],
  formScope?: ScheduleSendFormScope
): string {
  const rows = getProducerFacingPayrollRows(
    records,
    allOrders,
    producers,
    targetProducerName,
    filterPeriod,
    payrollAddons,
    undefined,
    formScope
  );
  return producerFacingPayrollRowsToCsv(rows);
}

export type ProducerFacingScheduleRow = {
  mixStartDate: string;
  mixEndDate: string;
  assignedProducer: string;
  programName: string;
  coachName: string;
  musicAffiliate: string;
  timeLimit: string;
  invoice: string;
  category: string;
  subtype: string;
  package: string;
  status: string;
  recId: string;
  [key: string]: unknown;
};

/**
 * The one definition of the Send Schedule columns: table, Excel, CSV fallback,
 * email body and previews all render from here. Scheduling only, no payments.
 * Mix Due Date reads mixStartDate; mix end is never exposed to producers.
 * Rows carry more fields for grouping and sorting; only these are shown.
 */
export const PRODUCER_SCHEDULE_COLUMNS = [
  { key: "coachName", label: "Coach Name", widthChars: 22 },
  { key: "programName", label: "Program Name", widthChars: 28 },
  { key: "package", label: "Package Type", widthChars: 18 },
  { key: "timeLimit", label: "Mix Length", widthChars: 12 },
  { key: "musicAffiliate", label: "Music Affiliate", widthChars: 30 },
  { key: "invoice", label: "Invoice Number", widthChars: 16 },
  { key: "mixStartDate", label: "Mix Due Date", widthChars: 16 },
];

/** Cell text shared by every schedule surface. Placeholders read as blank. */
export function scheduleCellText(
  row: ProducerFacingScheduleRow,
  key: string
): string {
  const text = String(row[key] ?? "").trim();
  return !text || text === "-" || text === "None" ? "" : text;
}

export function getProducerFacingScheduleRows(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[],
  targetProducerName?: string,
  filterPeriod?: { start?: string; end?: string },
  formScope?: ScheduleSendFormScope
): ProducerFacingScheduleRow[] {
  const orderById = orderLookupMap(allOrders);

  // Merge Orders Assigned (order SoT) with MTD board rows, then apply
  // schedule eligibility (dates + Ongoing/Outsourced / pre-MTD Assigned).
  const activeLike = allOrders.filter((order) => order.status !== "completed");
  let filtered = collectOpenAssignedMixRecords(activeLike, records).filter(
    isEligibleProducerScheduleRecord
  );

  if (targetProducerName && targetProducerName !== "all" && targetProducerName !== "All Editors") {
    filtered = filtered.filter((rec) => {
      if (!rec.assignedProducer) return false;
      const prodObj = findProducerByAssignmentKey(rec.assignedProducer, producers);
      const resolvedName = prodObj?.name || rec.assignedProducer;
      return (
        resolvedName.trim().toUpperCase() === targetProducerName.trim().toUpperCase() ||
        rec.assignedProducer.trim().toUpperCase() === targetProducerName.trim().toUpperCase()
      );
    });
  }

  if (filterPeriod && (filterPeriod.start || filterPeriod.end)) {
    filtered = filtered.filter((rec) => {
      const recStart = rec.mixStartDate || rec.completedAt || "";
      const recEnd = rec.mixEndDate || rec.mixStartDate || rec.completedAt || "";
      return doDateRangesOverlap({ start: recStart, end: recEnd }, filterPeriod);
    });
  }

  if (formScope?.form) {
    filtered = filtered.filter((rec) =>
      matchesFormFilter(
        rec,
        orderById,
        formScope.form,
        formScope.cheerSubtype ?? "all",
        formScope.danceSubtype ?? "all"
      )
    );
  }

  const preparedRows: ProducerFacingScheduleRow[] = [];

  for (const rec of filtered) {
    const meta = resolveMTDFormMeta(rec, orderById);
    const prodObj = findProducerByAssignmentKey(rec.assignedProducer, producers);
    const prodName = prodObj?.name || rec.assignedProducer || "Unassigned";

    const scheduleStatus = isPreMTDOrderRecord(rec)
      ? "Scheduled"
      : inferMTDRecordStatus(rec) === "Outsourced"
        ? "Outsourced"
        : "Ongoing";
    const linked = findLinkedOrder(rec, allOrders);
    const order = orderFromMTDRecord(rec, linked, orderById);
    const identity = statementIdentityFields(rec, linked, orderById);

    preparedRows.push({
      mixStartDate: toIsoDateString(rec.mixStartDate) || "-",
      mixEndDate: toIsoDateString(rec.mixEndDate ?? rec.mixStartDate) || "-",
      assignedProducer: prodName,
      programName: identity.programName || "-",
      coachName: identity.coachName || "-",
      musicAffiliate: identity.musicAffiliate || "-",
      timeLimit:
        resolveProducerStatementMixLength(rec, order, linked, orderById) || "-",
      invoice: rec.invoice || "-",
      category: getFormTypeLabel(meta.formType),
      subtype: getSubtypeLabel(meta.canonicalSubtypeId) || "-",
      package: resolveProducerStatementPackageType(rec, linked, orderById),
      status: scheduleStatus,
      recId: rec.id,
    });
  }

  return preparedRows;
}

/** CSV from already-built schedule rows (bulk download — no re-scan). */
export function producerFacingScheduleRowsToCsv(
  rows: ProducerFacingScheduleRow[]
): string {
  return buildCsvString(PRODUCER_SCHEDULE_COLUMNS, rows);
}

export function generateScheduleCsv(
  records: MTDRecord[],
  allOrders: Order[],
  producers: Producer[],
  targetProducerName?: string,
  filterPeriod?: { start?: string; end?: string },
  formScope?: ScheduleSendFormScope
): string {
  const rows = getProducerFacingScheduleRows(
    records,
    allOrders,
    producers,
    targetProducerName,
    filterPeriod,
    formScope
  );
  return producerFacingScheduleRowsToCsv(rows);
}

