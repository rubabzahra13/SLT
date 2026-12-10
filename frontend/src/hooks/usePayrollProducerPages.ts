"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchSendProducersApi,
  fetchSendRowsPageApi,
  type SendProducerSummary,
} from "@/lib/api/send-data";
import {
  MTD_BOARD_PATCH_EVENT,
  type MtdBoardPatchDetail,
} from "@/lib/mtd-board-cache";
import type { MTDRecord, Order } from "@/types";

/** Rows per table page on a producer card, and per request. */
export const PAYROLL_PRODUCER_PAGE_SIZE = 10;
/** Bigger pages when a whole producer is needed (filters, Mark all as paid). */
const FULL_LOAD_PAGE_SIZE = 500;

export type PayrollProducerStore = {
  records: MTDRecord[];
  nextPageToken: string | null;
  /** At least one page has arrived. */
  started: boolean;
  loading: boolean;
  error: string | null;
  /** Rows that left Payroll since the counts were read (paid, deleted). */
  removed: number;
};

const EMPTY_STORE: PayrollProducerStore = {
  records: [],
  nextPageToken: null,
  started: false,
  loading: false,
  error: null,
  removed: 0,
};

function sameRecord(rec: MTDRecord, id: string): boolean {
  return rec.id === id || rec.uuid === id;
}

/**
 * Unpaid Payroll, one producer at a time.
 *
 * The page reads only the producer list with counts. A producer's mixes load
 * 10 at a time when their card opens, and each further page loads when it is
 * reached, so the first rows show quickly however many mixes there are.
 */
export function usePayrollProducerPages({
  enabled,
  search,
}: {
  enabled: boolean;
  search: string;
}) {
  const [summaries, setSummaries] = useState<SendProducerSummary[] | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [stores, setStores] = useState<Record<string, PayrollProducerStore>>(
    {}
  );
  const [orders, setOrders] = useState<Order[]>([]);
  const [attempt, setAttempt] = useState(0);
  const storesRef = useRef(stores);
  storesRef.current = stores;
  /** Bumped on every reset so replies to an older search are dropped. */
  const generationRef = useRef(0);
  const inflightRef = useRef(new Map<string, Promise<void>>());

  const searchKey = search.trim();

  useEffect(() => {
    generationRef.current += 1;
    inflightRef.current = new Map();
    storesRef.current = {};
    setStores({});
    setOrders([]);
    if (!enabled) {
      setSummaries(null);
      return;
    }
    const generation = generationRef.current;
    setError(null);
    fetchSendProducersApi("payroll", [], {
      search: searchKey,
      includeUnassigned: true,
    }).then(
      (list) => {
        if (generation === generationRef.current) setSummaries(list);
      },
      (err) => {
        if (generation === generationRef.current) {
          setError(err instanceof Error ? err.message : "Request failed.");
        }
      }
    );
  }, [enabled, searchKey, attempt]);

  const patchStore = useCallback(
    (key: string, patch: Partial<PayrollProducerStore>) => {
      const next = {
        ...storesRef.current,
        [key]: { ...(storesRef.current[key] ?? EMPTY_STORE), ...patch },
      };
      storesRef.current = next;
      setStores(next);
    },
    []
  );

  /** Loads the producer's next page. Resolves at once when nothing is left. */
  const loadNext = useCallback(
    (key: string, pageSize = PAYROLL_PRODUCER_PAGE_SIZE): Promise<void> => {
      const pending = inflightRef.current.get(key);
      if (pending) return pending;
      const store = storesRef.current[key] ?? EMPTY_STORE;
      if (store.started && !store.nextPageToken) return Promise.resolve();
      const generation = generationRef.current;
      patchStore(key, { loading: true, error: null });
      const run = fetchSendRowsPageApi("payroll", key, {
        pageSize,
        pageToken: store.nextPageToken,
        search: searchKey,
      })
        .then(
          (page) => {
            if (generation !== generationRef.current) return;
            const current = storesRef.current[key] ?? EMPTY_STORE;
            const seen = new Set(current.records.map((r) => r.id));
            patchStore(key, {
              records: [
                ...current.records,
                ...page.records.filter((r) => !seen.has(r.id)),
              ],
              nextPageToken: page.nextPageToken,
              started: true,
              loading: false,
            });
            if (page.orders.length > 0) {
              setOrders((prev) => {
                const byId = new Map(prev.map((o) => [o.id, o]));
                for (const order of page.orders) byId.set(order.id, order);
                return [...byId.values()];
              });
            }
          },
          (err) => {
            if (generation !== generationRef.current) return;
            patchStore(key, {
              loading: false,
              error: err instanceof Error ? err.message : "Request failed.",
            });
          }
        )
        .finally(() => {
          if (inflightRef.current.get(key) === run) {
            inflightRef.current.delete(key);
          }
        });
      inflightRef.current.set(key, run);
      return run;
    },
    [patchStore, searchKey]
  );

  /** Loads every remaining page; resolves with all of the producer's rows. */
  const loadAll = useCallback(
    async (key: string): Promise<MTDRecord[]> => {
      const generation = generationRef.current;
      for (;;) {
        await loadNext(key, FULL_LOAD_PAGE_SIZE);
        if (generation !== generationRef.current) return [];
        const store = storesRef.current[key] ?? EMPTY_STORE;
        if (store.error) throw new Error(store.error);
        if (store.started && !store.nextPageToken) return store.records;
      }
    },
    [loadNext]
  );

  const storeFor = useCallback(
    (key: string): PayrollProducerStore => stores[key] ?? EMPTY_STORE,
    [stores]
  );

  // Keep loaded rows in step with edits made anywhere on the page.
  useEffect(() => {
    if (!enabled) return;
    const onPatch = (event: Event) => {
      const detail = (event as CustomEvent<MtdBoardPatchDetail>).detail;
      if (!detail?.id) return;
      let changed = false;
      const next: Record<string, PayrollProducerStore> = {};
      for (const [key, store] of Object.entries(storesRef.current)) {
        if (!store.records.some((r) => sameRecord(r, detail.id))) {
          next[key] = store;
          continue;
        }
        changed = true;
        next[key] = {
          ...store,
          removed: store.removed + (detail.removed ? 1 : 0),
          records: detail.removed
            ? store.records.filter((r) => !sameRecord(r, detail.id))
            : store.records.map((r) =>
                sameRecord(r, detail.id) ? { ...r, ...detail.patch } : r
              ),
        };
      }
      if (!changed) return;
      storesRef.current = next;
      setStores(next);
    };
    window.addEventListener(MTD_BOARD_PATCH_EVENT, onPatch);
    return () => window.removeEventListener(MTD_BOARD_PATCH_EVENT, onPatch);
  }, [enabled]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    summaries,
    error,
    stores,
    orders,
    storeFor,
    loadNext,
    loadAll,
    reload,
  };
}
