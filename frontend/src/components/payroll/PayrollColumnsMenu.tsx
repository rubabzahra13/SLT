"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { createPortal } from "react-dom";
import { Columns3, GripVertical } from "lucide-react";
import clsx from "clsx";
import {
  DEFAULT_PAYROLL_COLUMN_PREFS,
  movePayrollColumnOrder,
  orderedPayrollColumnMeta,
  writePayrollColumnPrefs,
  type PayrollColumnPrefs,
} from "@/lib/payroll-column-visibility";

type FloatingPanelPosition = {
  top: number;
  left: number;
  width: number;
};

function computeFloatingPanelPosition(
  trigger: HTMLElement,
  preferredWidth: number
): FloatingPanelPosition {
  const rect = trigger.getBoundingClientRect();
  const width = Math.min(window.innerWidth * 0.92, preferredWidth);
  const maxLeft = Math.max(8, window.innerWidth - width - 8);
  return {
    top: rect.bottom + 8,
    left: Math.min(Math.max(8, rect.left), maxLeft),
    width,
  };
}

type PayrollColumnsMenuProps = {
  userId?: string | null;
  prefs: PayrollColumnPrefs;
  onPrefsChange: (prefs: PayrollColumnPrefs) => void;
  grouped?: boolean;
  /**
   * Show another table's columns, hide/show only (no reorder). The caller
   * persists the change in `onPrefsChange`.
   */
  fixedColumns?: readonly { key: string; label: string; locked?: boolean }[];
};

export function PayrollColumnsMenu({
  userId,
  prefs,
  onPrefsChange,
  grouped = false,
  fixedColumns,
}: PayrollColumnsMenuProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState<FloatingPanelPosition | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const hiddenSet = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  const hiddenCount = prefs.hidden.length;
  const orderedMeta: readonly {
    key: string;
    label: string;
    locked?: boolean;
  }[] = useMemo(
    () =>
      fixedColumns ??
      orderedPayrollColumnMeta(prefs.order).filter(
        (col) => col.key !== "markPaid" && col.key !== "deleteForever"
      ),
    [fixedColumns, prefs.order]
  );
  const orderIsCustom = useMemo(() => {
    if (fixedColumns) return false;
    const defaultOrder = DEFAULT_PAYROLL_COLUMN_PREFS.order;
    if (prefs.order.length !== defaultOrder.length) return true;
    return prefs.order.some((key, i) => key !== defaultOrder[i]);
  }, [fixedColumns, prefs.order]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !buttonRef.current) return;
    const updatePosition = () => {
      if (!buttonRef.current) return;
      setPosition(computeFloatingPanelPosition(buttonRef.current, 280));
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function persist(next: PayrollColumnPrefs) {
    onPrefsChange(next);
    if (!fixedColumns) writePayrollColumnPrefs(userId, next);
  }

  function toggleKey(key: string, visible: boolean) {
    const nextHidden = visible
      ? prefs.hidden.filter((k) => k !== key)
      : prefs.hidden.includes(key)
        ? [...prefs.hidden]
        : [...prefs.hidden, key];
    persist({ ...prefs, hidden: nextHidden });
  }

  function showAll() {
    persist({ ...prefs, hidden: [] });
  }

  function resetOrder() {
    persist({
      ...prefs,
      order: [...DEFAULT_PAYROLL_COLUMN_PREFS.order],
    });
  }

  function onDragStart(key: string, locked: boolean) {
    if (locked) return;
    setDraggingKey(key);
  }

  function onDragOver(e: DragEvent, key: string, locked: boolean) {
    if (!draggingKey || locked || key === "rowId") return;
    e.preventDefault();
    if (dropTargetKey !== key) setDropTargetKey(key);
  }

  function onDrop(key: string, locked: boolean) {
    if (!draggingKey || locked) {
      setDraggingKey(null);
      setDropTargetKey(null);
      return;
    }
    const nextOrder = movePayrollColumnOrder(prefs.order, draggingKey, key);
    persist({ ...prefs, order: nextOrder });
    setDraggingKey(null);
    setDropTargetKey(null);
  }

  function onDragEnd() {
    setDraggingKey(null);
    setDropTargetKey(null);
  }

  const panel =
    mounted && open && position
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Choose Payroll columns"
            className="fixed max-h-[min(420px,70vh)] overflow-hidden rounded-xl border border-brand-line bg-brand-surface shadow-[var(--shadow-premium)]"
            style={{
              top: position.top,
              left: position.left,
              width: position.width,
              zIndex: 80,
            }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-brand-line/60 px-3 py-2">
              <p className="text-[12px] font-semibold text-brand-ink">
                Columns
              </p>
              <div className="flex items-center gap-2">
                {orderIsCustom ? (
                  <button
                    type="button"
                    onClick={resetOrder}
                    className="text-[11px] font-medium text-brand-ink-secondary hover:text-brand-ink"
                  >
                    Reset order
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={showAll}
                  disabled={hiddenCount === 0}
                  className="text-[11px] font-medium text-brand-blue disabled:opacity-40"
                >
                  Show all
                </button>
              </div>
            </div>
            <div className="max-h-[min(360px,60vh)] overflow-y-auto py-1">
              {orderedMeta.map((col) => {
                const locked = Boolean(col.locked);
                const draggable = !locked && !fixedColumns;
                const checked = locked || !hiddenSet.has(col.key);
                const isDragging = draggingKey === col.key;
                const isDropTarget =
                  dropTargetKey === col.key &&
                  draggingKey != null &&
                  draggingKey !== col.key;
                return (
                  <div
                    key={col.key}
                    draggable={draggable}
                    onDragStart={() => onDragStart(col.key, !draggable)}
                    onDragOver={(e) => onDragOver(e, col.key, !draggable)}
                    onDrop={() => onDrop(col.key, !draggable)}
                    onDragEnd={onDragEnd}
                    className={clsx(
                      "flex h-8 items-center gap-1.5 px-2 text-[12px] transition",
                      locked
                        ? "text-brand-ink-tertiary"
                        : draggable
                          ? "cursor-grab text-brand-ink-secondary active:cursor-grabbing"
                          : "text-brand-ink-secondary",
                      isDragging && "opacity-45",
                      isDropTarget && "bg-brand-blue-soft/55"
                    )}
                  >
                    <span
                      className={clsx(
                        "inline-flex h-6 w-5 shrink-0 items-center justify-center",
                        draggable ? "text-brand-ink-tertiary" : "opacity-0"
                      )}
                      aria-hidden={!draggable}
                    >
                      <GripVertical className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 rounded border-brand-line accent-brand-blue"
                        checked={checked}
                        disabled={locked}
                        onChange={(e) => toggleKey(col.key, e.target.checked)}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <span
                        className={clsx(
                          "min-w-0 truncate",
                          checked && !locked && "font-medium text-brand-ink"
                        )}
                      >
                        {col.label}
                        {locked ? (
                          <span className="ml-1 text-[10px] text-brand-ink-tertiary">
                            (pinned)
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
            <p className="border-t border-brand-line/60 px-3 pt-2 pb-1 text-[10px] leading-snug text-brand-ink-tertiary">
              {fixedColumns
                ? "Files and emails always include every column."
                : "Drag to reorder."}
            </p>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={clsx(
          "inline-flex h-8 items-center gap-1.5 text-[12px] font-medium transition",
          grouped
            ? clsx(
                "rounded-lg px-2.5",
                open && "bg-brand-elevated shadow-sm ring-1 ring-brand-line/35",
                open || hiddenCount > 0 || orderIsCustom
                  ? "bg-brand-blue-soft/70 font-semibold text-brand-ink"
                  : "text-brand-ink-secondary hover:bg-brand-elevated/90 hover:text-brand-ink",
                open && hiddenCount === 0 && !orderIsCustom && "text-brand-ink"
              )
            : clsx(
                "rounded-full border px-3 shadow-sm",
                open || hiddenCount > 0 || orderIsCustom
                  ? "border-brand-blue/35 bg-brand-blue-soft/45 text-brand-ink"
                  : "border-brand-line/55 bg-brand-elevated/90 text-brand-ink-secondary hover:border-brand-line-strong hover:bg-brand-elevated",
                open && "ring-2 ring-brand-blue/15"
              )
        )}
      >
        <Columns3 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        Columns
        {hiddenCount > 0 ? (
          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-blue-deep px-1 text-[10px] font-bold tabular-nums text-white">
            {hiddenCount}
          </span>
        ) : null}
      </button>
      {panel}
    </div>
  );
}
