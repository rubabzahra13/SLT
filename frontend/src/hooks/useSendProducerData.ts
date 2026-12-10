"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchSendProducersApi,
  fetchSendRowsApi,
  type SendKind,
  type SendProducerSummary,
} from "@/lib/api/send-data";
import type { MTDRecord, Order } from "@/types";

export type SendProducerData = { records: MTDRecord[]; orders: Order[] };

const NONE: SendProducerData = { records: [], orders: [] };

/**
 * Send Statements / Send Schedule data, loaded one producer at a time.
 *
 * Opening the page reads only the producer list. A producer's rows load when
 * their card opens or when they are downloaded or sent, so the page stays
 * quick however many rows there are, and there is no row cap.
 */
export function useSendProducerData(
  kind: SendKind,
  ranges: readonly { start: string; end: string }[] | null
) {
  const enabled = ranges !== null;
  const rangesKey = (ranges ?? []).map((r) => `${r.start}_${r.end}`).join(",");
  const [summaries, setSummaries] = useState<SendProducerSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);
  const loadedRef = useRef(new Map<string, SendProducerData>());
  const inflightRef = useRef(new Map<string, Promise<SendProducerData>>());
  const failedRef = useRef(new Map<string, string>());

  // Rows are not period-filtered on the server, so they survive a new period.
  // Leaving the page drops them: the next visit reads fresh data.
  useEffect(() => {
    if (enabled) return;
    loadedRef.current = new Map();
    inflightRef.current = new Map();
    failedRef.current = new Map();
    setSummaries(null);
    setVersion((v) => v + 1);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setSummaries(null);
    setError(null);
    fetchSendProducersApi(kind, ranges ?? []).then(
      (list) => {
        if (!cancelled) setSummaries(list);
      },
      (err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Request failed.");
        }
      }
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by rangesKey
  }, [enabled, kind, rangesKey, attempt]);

  const keyByName = useMemo(
    () => new Map((summaries ?? []).map((s) => [s.name, s.key])),
    [summaries]
  );

  const loadProducer = useCallback(
    (name: string): Promise<SendProducerData> => {
      const done = loadedRef.current.get(name);
      if (done) return Promise.resolve(done);
      const pending = inflightRef.current.get(name);
      if (pending) return pending;
      const key = keyByName.get(name);
      // Not in the server list (e.g. voiceovers only): no mixes to load.
      if (!key) return Promise.resolve(NONE);
      const job = (async () => {
        const parts =
          kind === "payroll"
            ? [await fetchSendRowsApi("payroll", key)]
            : await Promise.all([
                fetchSendRowsApi("schedule", key),
                fetchSendRowsApi("schedule_orders", key),
              ]);
        const records = parts.flatMap((p) => p.records);
        const orders = parts.flatMap((p) => p.orders);
        // The server matched these rows by producer id; label them with the
        // card's name so the statement builder files them under it.
        if (!key.startsWith("raw:")) {
          for (const rec of records) rec.assignedProducer = name;
          if (kind === "schedule") {
            for (const order of parts[1]?.orders ?? []) order.assignedProducer = name;
          }
        }
        const data = { records, orders };
        loadedRef.current.set(name, data);
        failedRef.current.delete(name);
        return data;
      })();
      inflightRef.current.set(name, job);
      job.then(
        () => {
          inflightRef.current.delete(name);
          setVersion((v) => v + 1);
        },
        (err) => {
          inflightRef.current.delete(name);
          failedRef.current.set(
            name,
            err instanceof Error ? err.message : "Request failed."
          );
          setVersion((v) => v + 1);
        }
      );
      return job;
    },
    [keyByName, kind]
  );

  const requestProducers = useCallback(
    (names: readonly string[]) => {
      for (const name of names) {
        if (!failedRef.current.has(name)) void loadProducer(name).catch(() => {});
      }
    },
    [loadProducer]
  );

  const retryProducer = useCallback(
    (name: string) => {
      failedRef.current.delete(name);
      // Back to the spinner while the retry runs.
      setVersion((v) => v + 1);
      void loadProducer(name).catch(() => {});
    },
    [loadProducer]
  );

  const { records, orders, ready } = useMemo(() => {
    const all = [...loadedRef.current.entries()];
    return {
      records: all.flatMap(([, d]) => d.records),
      orders: all.flatMap(([, d]) => d.orders),
      ready: new Set(all.map(([name]) => name)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks the ref
  }, [version]);

  // Names the server does not list (voiceovers only) have no mixes to wait for.
  const isReady = useCallback(
    (name: string) => ready.has(name) || !keyByName.has(name),
    [ready, keyByName]
  );

  /** One producer's loaded rows; the same object until they reload. */
  const dataFor = useCallback(
    (name: string): SendProducerData | undefined => loadedRef.current.get(name),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks the ref
    [version]
  );

  const counts = useMemo(
    () => new Map((summaries ?? []).map((s) => [s.name, s.count])),
    [summaries]
  );

  return {
    summaries,
    error,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
    records,
    orders,
    ready,
    isReady,
    dataFor,
    counts,
    failed: failedRef.current,
    version,
    loadProducer,
    requestProducers,
    retryProducer,
  };
}
