"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchStatementDataApi } from "@/lib/api/statement-data";
import type { MTDRecord, Order } from "@/types";

type StatementData = { records: MTDRecord[]; orders: Order[] };

/**
 * Every unpaid payroll row plus its order, loaded fresh each time Send
 * Statements opens. The board itself only holds a page of rows and no orders,
 * which would leave statements short or half-filled.
 */
export function useStatementData(enabled: boolean) {
  const [data, setData] = useState<StatementData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setError(null);
    fetchStatementDataApi().then(
      (next) => {
        if (!cancelled) setData(next);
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
  }, [enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data: enabled ? data : null, error, retry };
}
