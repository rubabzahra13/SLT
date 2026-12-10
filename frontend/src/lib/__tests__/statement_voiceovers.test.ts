import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MTDRecord, Order, PayrollAddon, Producer } from "@/types";
import {
  getProducerFacingPayrollRows,
  producerFacingPayrollRowsToCsv,
} from "../export-csv";
import {
  buildPayrollMailDraft,
  generatePayrollExcelAttachment,
  renderPayrollRowsPlainText,
} from "../producer-payroll-mail";
import { STATEMENT_COLUMNS, statementSections } from "../statement-columns";

const VOICEOVER_HEADERS = [
  "VO Producer",
  "Original Producer",
  "School / Program Name",
  "Category",
  "Amount",
  "Added At Date",
];

const producers = [
  { id: "p1", name: "Casey", initials: "CM", email: "c@example.com" },
  { id: "p2", name: "Anne", initials: "AJ", email: "a@example.com" },
] as unknown as Producer[];

const mix = (n: number) =>
  ({
    id: `m${n}`,
    orderId: `o${n}`,
    invoice: `INV-${n}`,
    package: "GOLD",
    programName: `Gym ${n}`,
    contactName: "Coach",
    assignedProducer: "Casey",
    status: "completed",
    inPayroll: true,
    price: 500,
    completedAt: "2026-09-05T12:00:00Z",
  }) as unknown as MTDRecord;

const voiceover = (id: string, extra: object = {}) =>
  ({
    id,
    addonType: "voiceover",
    producerId: "p1",
    producerInitials: "CM",
    originalProducerId: "p2",
    amount: 20,
    category: "Cheer",
    formType: "school-all-star-cheer",
    cheerFormSubtype: "all-star-cheer",
    // Same program as a mix, which must not leak into the voiceover.
    programName: "Gym 1",
    createdAt: "2026-12-10T03:00:00Z",
    ...extra,
  }) as unknown as PayrollAddon;

const build = (addons: PayrollAddon[], period?: { start: string; end: string }) =>
  getProducerFacingPayrollRows(
    [mix(1), mix(2)],
    [] as Order[],
    producers,
    "Casey",
    period,
    addons
  );

/** Sheet names and cell grids of a workbook written by buildXlsxWorkbook. */
function readWorkbook(bytes: Uint8Array) {
  const xml = Buffer.from(bytes).toString("utf8");
  const names = [...xml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  const shared = [...xml.matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/g)].map(
    (m) => m[1]
  );
  const sheets = [...xml.matchAll(/<sheetData>([\s\S]*?)<\/sheetData>/g)].map((s) =>
    [...s[1].matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((row) =>
      [...row[1].matchAll(/<c [^>]*?(?:\/>|><v>(\d+)<\/v><\/c>)/g)].map((c) =>
        c[1] === undefined ? "" : shared[Number(c[1])]
      )
    )
  );
  return { names, sheets };
}

describe("Voiceovers on Send Statements", () => {
  const rows = build([voiceover("v1"), voiceover("v2", { amount: 25 })]);

  it("writes two sheets: untouched mix columns, then the six voiceover fields", () => {
    const { names, sheets } = readWorkbook(generatePayrollExcelAttachment(rows));
    assert.deepEqual(names, ["Mix Orders (2)", "Voiceovers (2)"]);
    assert.deepEqual(
      sheets[0][0],
      STATEMENT_COLUMNS.map((c) => c.label)
    );
    assert.equal(sheets[0].length, 3);
    assert.deepEqual(sheets[1][0], VOICEOVER_HEADERS);
    assert.deepEqual(sheets[1][1], [
      "Casey",
      "Anne",
      "Gym 1",
      "All Star Cheer",
      "$20",
      // 03:00 UTC is still the previous day in Central time.
      "Dec 9, 2026",
    ]);
  });

  it("keeps totals over both and leaves out an empty sheet", () => {
    assert.equal(
      rows.reduce((sum, r) => sum + r.rawTotalPayout, 0),
      build([]).reduce((sum, r) => sum + r.rawTotalPayout, 0) + 45
    );
    assert.deepEqual(
      statementSections(build([])).map((s) => s.id),
      ["mixes"]
    );
    assert.deepEqual(
      statementSections(rows.filter((r) => r.voiceover)).map((s) => s.id),
      ["voiceovers"]
    );
  });

  it("picks the pay period by the voiceover's own date", () => {
    const december = build([voiceover("v1")], {
      start: "2026-12-01",
      end: "2026-12-31",
    });
    assert.deepEqual(
      december.map((r) => r.recId),
      ["v1"]
    );
    const september = build([voiceover("v1")], {
      start: "2026-09-01",
      end: "2026-09-30",
    });
    assert.ok(september.every((r) => !r.voiceover));
  });

  it("shows both blocks in the CSV fallback and email text", () => {
    for (const text of [
      producerFacingPayrollRowsToCsv(rows),
      renderPayrollRowsPlainText(rows),
    ]) {
      assert.ok(text.includes("Voiceovers (2)"));
      assert.ok(text.includes("VO Producer"));
    }
    const draft = buildPayrollMailDraft(
      producers[0],
      4,
      "September",
      "",
      { subject: "", greeting: "", intro: "{{mixLabel}}", footer: "", signature: "" },
      2
    );
    assert.equal(draft.intro, "2 completed mixes and 2 voiceovers");
  });
});
