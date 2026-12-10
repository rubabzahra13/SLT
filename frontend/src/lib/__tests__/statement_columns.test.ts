import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MTDRecord, Order, PayrollAddon, Producer } from "@/types";
import {
  getProducerFacingPayrollRows,
  producerFacingPayrollRowsToCsv,
} from "../export-csv";
import { generatePayrollExcelAttachment } from "../producer-payroll-mail";
import { STATEMENT_COLUMNS, statementCellText } from "../statement-columns";

const HEADERS = [
  "Coach Name",
  "Program Name",
  "Package Type",
  "Mix Length",
  "Music Affiliate",
  "Producer Payout",
  "Invoice Number",
  "Mix Start Date",
  "Mix Completed Date",
  "Rush Order",
  "Miscellaneous Adjustments",
  "Rush Fee",
];

/** Cell grid of a workbook written by buildXlsx (STORED zip, shared strings). */
function readSheet(bytes: Uint8Array): string[][] {
  const xml = Buffer.from(bytes).toString("utf8");
  const shared = [...xml.matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/g)].map(
    (m) => m[1]
  );
  return [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((row) =>
    [...row[1].matchAll(/<c [^>]*?(?:\/>|><v>(\d+)<\/v><\/c>)/g)].map((c) =>
      c[1] === undefined ? "" : shared[Number(c[1])]
    )
  );
}

const producers = [
  { id: "p1", name: "Casey", initials: "CM", email: "c@example.com" },
] as unknown as Producer[];

const base = {
  assignedProducer: "Casey",
  status: "completed",
  inPayroll: true,
  price: 500,
  completedAt: "2026-09-05T12:00:00Z",
  mixStartDate: "2026-09-01",
};
const records = [
  {
    ...base,
    id: "m1",
    orderId: "o1",
    invoice: "INV-1",
    package: "GOLD",
    programName: "Lions",
    contactName: "x",
    paidAt: "2026-09-07T00:00:00Z",
  },
  {
    ...base,
    id: "m2",
    orderId: "o2",
    invoice: "INV-2",
    package: "POM",
    programName: "Tiger High",
    contactName: "y",
  },
] as unknown as MTDRecord[];

const orders = [
  {
    id: "o1",
    formType: "school-all-star-cheer",
    cheerFormSubtype: "all-star-cheer",
    gymName: "Lions Gym",
    coachName: "pat lee",
    musicAffiliate: "Power Music Covers",
    timeLengthOfMix: "2:30",
  },
  {
    id: "o2",
    formType: "school-all-star-dance",
    danceFormSubtype: "pom",
    schoolName: "Tiger High School",
    schoolProgramName: "Tiger High School",
    programName: "Tiger High School",
    coachName: "Sam Roe",
    timeLengthOfMix: "1:45",
  },
] as unknown as Order[];

const rows = getProducerFacingPayrollRows(records, orders, producers, "Casey");
const byInvoice = (invoice: string) => rows.find((r) => r.invoice === invoice)!;

describe("Send Statements columns", () => {
  it("defines exactly the 12 columns in order, with no Paid", () => {
    assert.deepEqual(
      STATEMENT_COLUMNS.map((c) => c.label),
      HEADERS
    );
  });

  it("maps values from the record and its order", () => {
    const cheer = byInvoice("INV-1");
    assert.equal(cheer.coachName, "Pat Lee");
    assert.equal(cheer.programName, "Lions Gym");
    assert.equal(cheer.timeLimit, "2:30");
    assert.equal(cheer.musicAffiliate, "Power Music Covers");
    assert.equal(cheer.rushOrder, "No");
    const dance = byInvoice("INV-2");
    assert.equal(dance.programName, "Tiger High School");
    assert.equal(dance.timeLimit, "1:45");
    assert.equal(statementCellText(dance, "musicAffiliate"), "");
  });

  it("writes an .xlsx holding only the table, even for a paid record", () => {
    const [header, ...body] = readSheet(generatePayrollExcelAttachment(rows));
    assert.deepEqual(header, HEADERS);
    assert.equal(body.length, rows.length);
    body.forEach((cells, i) => {
      assert.deepEqual(
        cells,
        STATEMENT_COLUMNS.map((c) => statementCellText(rows[i], c.key))
      );
      assert.equal(cells.length, 12);
    });
  });

  it("fills Rush Order, Rush Fee and Miscellaneous Adjustments", () => {
    const rushOrders = [
      { ...orders[1], isRushOrder: "yes" } as unknown as Order,
    ];
    const addon = (addonType: string, extra: object) => ({
      id: addonType,
      addonType,
      mtdId: "m2",
      producerId: "p1",
      producerInitials: "CM",
      ...extra,
    });
    const build = (addons: object[]) =>
      getProducerFacingPayrollRows(
        [records[1]],
        rushOrders,
        producers,
        "Casey",
        undefined,
        addons as unknown as PayrollAddon[]
      )[0];

    // Rush flagged but no fee chosen yet: no amount to show.
    assert.equal(build([]).rushOrder, "Yes");

    const row = build([
      addon("rush_fee", { quantity: 1, unitAmount: 150, amount: 150 }),
      addon("misc_adjustment", { amount: -25 }),
    ]);
    assert.equal(row.rushFee, "$150");
    assert.equal(row.rushOrder, "Yes ($150)");
    assert.match(row.miscellaneousAdjustment, /25/);
  });

  it("uses the same headers in the CSV fallback", () => {
    assert.equal(
      producerFacingPayrollRowsToCsv(rows).split("\r\n")[0],
      HEADERS.join(",")
    );
  });
});
