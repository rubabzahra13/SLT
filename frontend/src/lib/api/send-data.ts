import type { MTDRecord, Order } from "@/types";
import { apiClient } from "./client";
import { transformMTDRecord, type BackendMTDRecord } from "./mtd";
import { transformOrder, type BackendOrder } from "./orders";

export type SendKind = "payroll" | "schedule";

/** A producer on the Send page, before any of their rows are loaded. */
export type SendProducerSummary = {
  /** Producer id, or "raw:<text>" for rows on initials no producer has. */
  key: string;
  name: string;
  /** Rows in the period. Approximate: the page filters exactly once loaded. */
  count: number;
};

export async function fetchSendProducersApi(
  kind: SendKind,
  ranges: readonly { start: string; end: string }[],
  opts: {
    search?: string;
    includeUnassigned?: boolean;
    includePaid?: boolean;
  } = {}
): Promise<SendProducerSummary[]> {
  const qs = new URLSearchParams({ kind });
  if (ranges.length > 0) {
    qs.set("ranges", ranges.map((r) => `${r.start}_${r.end}`).join(","));
  }
  if (opts.search?.trim()) qs.set("search", opts.search.trim());
  if (opts.includeUnassigned) qs.set("include_unassigned", "true");
  if (opts.includePaid) qs.set("include_paid", "true");
  const res = await apiClient.get<{ producers: SendProducerSummary[] }>(
    `/api/send/producers?${qs}`
  );
  return res.producers;
}

type RowsKind = "payroll" | "schedule" | "schedule_orders";

/** Every row of one producer, page by page, each page carrying its orders. */
export async function fetchSendRowsApi(
  kind: RowsKind,
  producerKey: string,
  /** Also return paid mixes completed on or after this day. */
  opts: { paidSince?: string } = {}
): Promise<{ records: MTDRecord[]; orders: Order[] }> {
  const records: MTDRecord[] = [];
  const orders: Order[] = [];
  let token: string | null = null;
  do {
    const qs = new URLSearchParams({ kind, producer: producerKey });
    if (token) qs.set("page_token", token);
    if (opts.paidSince) {
      qs.set("include_paid", "true");
      qs.set("paid_since", opts.paidSince);
    }
    const page: {
      mtd: BackendMTDRecord[];
      orders: BackendOrder[];
      next_page_token: string | null;
    } = await apiClient.get(`/api/send/rows?${qs}`);
    records.push(...page.mtd.map(transformMTDRecord));
    orders.push(...page.orders.map((o) => transformOrder(o)));
    token = page.next_page_token;
  } while (token);
  return { records, orders };
}

/** One page of a producer's rows. */
export async function fetchSendRowsPageApi(
  kind: RowsKind,
  producerKey: string,
  opts: { pageSize?: number; pageToken?: string | null; search?: string } = {}
): Promise<{ records: MTDRecord[]; orders: Order[]; nextPageToken: string | null }> {
  const qs = new URLSearchParams({ kind, producer: producerKey });
  if (opts.pageSize) qs.set("page_size", String(opts.pageSize));
  if (opts.pageToken) qs.set("page_token", opts.pageToken);
  if (opts.search?.trim()) qs.set("search", opts.search.trim());
  const page: {
    mtd: BackendMTDRecord[];
    orders: BackendOrder[];
    next_page_token: string | null;
  } = await apiClient.get(`/api/send/rows?${qs}`);
  return {
    records: page.mtd.map(transformMTDRecord),
    orders: page.orders.map((o) => transformOrder(o)),
    nextPageToken: page.next_page_token,
  };
}
