"use client";

import { PayrollColumnsMenu } from "@/components/payroll/PayrollColumnsMenu";
import { MTDSortMenu } from "@/components/mtd/MTDTableFilters";
import { ProducerSelect } from "@/components/ui/ProducerSelect";
import { PRODUCER_SCHEDULE_COLUMNS } from "@/lib/export-csv";
import type { MTDSortBy } from "@/lib/mtd-filters";
import type { Producer } from "@/types";

type ScheduleSendToolbarProps = {
  producers: Producer[];
  selectedSendEditor: string;
  onSelectedSendEditorChange: (editor: string) => void;
  sortBy: MTDSortBy;
  onSortByChange: (sortBy: MTDSortBy) => void;
  hiddenColumns: string[];
  onHiddenColumnsChange: (hidden: string[]) => void;
};

export function ScheduleSendToolbar({
  producers,
  selectedSendEditor,
  onSelectedSendEditorChange,
  sortBy,
  onSortByChange,
  hiddenColumns,
  onHiddenColumnsChange,
}: ScheduleSendToolbarProps) {
  return (
    <div
      className="flex flex-col gap-3.5"
      role="toolbar"
      aria-label="Send schedule filters"
    >
      <div className="relative z-40 inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-brand-elevated/80 p-0.5 ring-1 ring-inset ring-brand-line/40">
        <div className="px-1.5 py-0.5">
          <ProducerSelect
            producers={producers}
            value={selectedSendEditor}
            onChange={onSelectedSendEditorChange}
            label="Producer:"
            allLabel="All producers"
            searchable
            searchPlaceholder="Search producers…"
          />
        </div>
        <span
          className="mx-0.5 hidden h-5 w-px shrink-0 bg-brand-line/45 sm:block"
          aria-hidden
        />
        <MTDSortMenu grouped value={sortBy} onChange={onSortByChange} />
        <PayrollColumnsMenu
          grouped
          fixedColumns={PRODUCER_SCHEDULE_COLUMNS}
          prefs={{ hidden: hiddenColumns, order: [] }}
          onPrefsChange={({ hidden }) => onHiddenColumnsChange(hidden)}
        />
      </div>
    </div>
  );
}
