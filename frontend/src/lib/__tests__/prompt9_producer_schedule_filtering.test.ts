import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getData } from "../data";
import { doDateRangesOverlap } from "../dates";
import {
  generateScheduleCsv,
  getProducerFacingScheduleRows,
} from "../export-csv";

describe("Prompt 9: Producer Schedule Filtering & Individual Download Tests", () => {
  const { mtdRecords, orders: allOrders, producers } = getData();

  it("1. Generating schedule CSV for 'All Editors' returns records across assigned producers", () => {
    const csv = generateScheduleCsv(mtdRecords, allOrders, producers, "all");
    assert.ok(csv.length > 0, "Schedule CSV should be non-empty");

    const lines = csv.trim().split("\n");
    assert.ok(lines.length > 1, "Should contain header + rows");
    assert.ok(lines[0].includes("Mix Due Date"));
    assert.ok(!lines[0].includes("Mix Start Date"));
    assert.ok(!lines[0].includes("Mix End Date"));
    assert.ok(!lines[0].includes("Producer"));
  });

  it("2. Producer 1 (Nick) gets only Nick's mixes", () => {
    const rows = getProducerFacingScheduleRows(mtdRecords, allOrders, producers, "Nick");
    rows.forEach((row) => assert.match(row.assignedProducer, /Nick/));
  });

  it("3. Producer 2 (Andrea) gets only Andrea's mixes", () => {
    const rows = getProducerFacingScheduleRows(mtdRecords, allOrders, producers, "Andrea");
    rows.forEach((row) => assert.match(row.assignedProducer, /Andrea/));
  });

  it("4. Multi-day mix range overlap filtering correctly includes overlapping mixes", () => {
    // Test date window spanning Sept 10 to Sept 20, 2026
    const filterPeriod = { start: "2026-09-10", end: "2026-09-20" };

    const rows = getProducerFacingScheduleRows(
      mtdRecords,
      allOrders,
      producers,
      "all",
      filterPeriod
    );

    rows.forEach((row) => {
      const range = { start: row.mixStartDate, end: row.mixEndDate };
      assert.ok(
        doDateRangesOverlap(range, filterPeriod),
        `Mix range ${range.start} - ${range.end} must overlap the filter period`
      );
    });
  });
});
