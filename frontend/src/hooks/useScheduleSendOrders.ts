"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchOrdersByIdsApi } from "@/lib/api/statement-data";
import type { MTDRecord, Order } from "@/types";

/**
 * Orders behind open MTD mixes that no loaded board holds. Without them a
 * schedule would be sent with Coach, Affiliate or Mix Length missing.
 */
export function useScheduleSendOrders(
  enabled: boolean,
  mtdRecords: MTDRecord[],
  loadedOrders: Order[]
) {
  const [result, setResult] = useState<{
    key: string;
    orders: Order[];
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const key = useMemo(() => {
    if (!enabled) return "";
    const loaded = new Set(
      loadedOrders.flatMap((o) => [o.id, o.uuid, o.legacyId])
    );
    const missing = mtdRecords
      .filter((r) => r.assignedProducer && !r.inPayroll && !r.completedAt)
      .map((r) => r.orderId ?? "")
      .filter((id) => id && !loaded.has(id));
    return [...new Set(missing)].sort().join(",");
  }, [enabled, mtdRecords, loadedOrders]);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetchOrdersByIdsApi(key.split(",")).then(
      (orders) => {
        if (!cancelled) setResult({ key, orders, error: null });
      },
      (err) => {
        if (!cancelled) {
          const error = err instanceof Error ? err.message : "Request failed.";
          setResult({ key, orders: [], error });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [key, attempt]);

  const retry = useCallback(() => {
    setResult(null);
    setAttempt((n) => n + 1);
  }, []);
  const current = result?.key === key ? result : null;
  return {
    orders: current?.orders ?? NO_ORDERS,
    ready: !key || Boolean(current && !current.error),
    error: current?.error ?? null,
    retry,
  };
}

const NO_ORDERS: Order[] = [];
