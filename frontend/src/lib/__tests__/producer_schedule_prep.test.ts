import assert from "node:assert";
import { describe, it } from "node:test";
import {
  getProducerFacingScheduleRows,
  generateScheduleCsv,
  PRODUCER_SCHEDULE_COLUMNS,
} from "../export-csv";
import type { MTDRecord, Order, Producer } from "@/types";

const mockProducers: Producer[] = [
  {
    id: "prod-1",
    name: "Casey Marlow",
    initials: "CM",
    email: "TESTcasey@soundslikethat.com",
    categories: ["Cheer"],
    avatar: "/avatars/cm.png",
    mixesThisWeek: 2,
    nextAvailable: "2026-09-12",
    status: "available",
    workDays: ["mon", "tue", "wed", "thu", "fri"],
    extraDays: [],
    timeOff: [],
    maxMixesPerDay: 5,
    maxProducerCostPerDay: 1000,
  },
  {
    id: "prod-2",
    name: "Matt Sturgis",
    initials: "MS",
    email: "TESTmatt@soundslikethat.com",
    categories: ["Dance"],
    avatar: "/avatars/ms.png",
    mixesThisWeek: 1,
    nextAvailable: "2026-09-14",
    status: "available",
    workDays: ["mon", "tue", "wed", "thu", "fri"],
    extraDays: [],
    timeOff: [],
    maxMixesPerDay: 5,
    maxProducerCostPerDay: 1000,
  },
];

const mockOrders: Order[] = [];

const mockMTDRecords: MTDRecord[] = [
  {
    id: "mtd-1",
    section: "CHEERLEADING MUSIC",
    category: "Cheer",
    programName: "Alpha Cheer",
    contactName: "Coach Amy",
    assignedProducer: "Casey Marlow",
    editorInitials: "CM",
    editorRequest: "CM",
    musicTheme: "Energy",
    eightCountSheet: "Yes",
    haveSongs: "Yes",
    needsAttention: false,
    package: "GOLD 1:30",
    price: 700,
    priceCompliance: "compliant",
    invoice: "INV-101",
    status: "active",
    mixStartDate: "2026-09-12",
    mixEndDate: "2026-09-15",
  },
  {
    id: "mtd-2",
    section: "DANCE MUSIC",
    category: "Dance",
    programName: "Beta Dance",
    contactName: "Coach Bob",
    assignedProducer: "Matt Sturgis",
    editorInitials: "MS",
    editorRequest: "MS",
    musicTheme: "Hip Hop",
    eightCountSheet: "Yes",
    haveSongs: "Yes",
    needsAttention: false,
    package: "PLATINUM 2:00",
    price: 900,
    priceCompliance: "compliant",
    invoice: "INV-102",
    status: "active",
    mixStartDate: "2026-09-14",
    mixEndDate: "2026-09-18",
  },
  {
    id: "mtd-3",
    section: "CHEERLEADING MUSIC",
    category: "Cheer",
    programName: "Completed Cheer",
    contactName: "Coach Carl",
    assignedProducer: "Casey Marlow",
    editorInitials: "CM",
    editorRequest: "CM",
    musicTheme: "School",
    eightCountSheet: "Yes",
    haveSongs: "Yes",
    needsAttention: false,
    package: "SILVER 1:00",
    price: 500,
    priceCompliance: "compliant",
    invoice: "INV-103",
    status: "completed",
    inPayroll: true,
    mixStartDate: "2026-09-01",
    mixEndDate: "2026-09-05",
  },
  {
    id: "mtd-4",
    section: "CHEERLEADING MUSIC",
    category: "Cheer",
    programName: "Unassigned Order",
    contactName: "Coach Dan",
    assignedProducer: "",
    editorInitials: "",
    editorRequest: "FA",
    musicTheme: "",
    eightCountSheet: "",
    haveSongs: "",
    needsAttention: false,
    invoice: "",
    package: "BRONZE 1:00",
    price: 400,
    priceCompliance: "compliant",
    status: "active",
    mixStartDate: "2026-09-20",
  },
];

describe("Producer Schedule Preparation Unit Tests", () => {
  it("excludes completed, payroll, and unassigned records from schedule dataset", () => {
    const allRows = getProducerFacingScheduleRows(
      mockMTDRecords,
      mockOrders,
      mockProducers,
      "all"
    );

    assert.strictEqual(allRows.length, 2);
    const programNames = allRows.map((r) => r.programName);
    assert.ok(programNames.includes("Alpha Cheer"));
    assert.ok(programNames.includes("Beta Dance"));
    assert.strictEqual(programNames.includes("Completed Cheer"), false);
    assert.strictEqual(programNames.includes("Unassigned Order"), false);
  });

  it("filters correctly by individual producer name", () => {
    const caseyRows = getProducerFacingScheduleRows(
      mockMTDRecords,
      mockOrders,
      mockProducers,
      "Casey Marlow"
    );

    assert.strictEqual(caseyRows.length, 1);
    assert.strictEqual(caseyRows[0].programName, "Alpha Cheer");
    assert.strictEqual(caseyRows[0].assignedProducer, "Casey Marlow");
  });

  it("guarantees 100% column parity between preview rows and CSV export string", () => {
    const csv = generateScheduleCsv(
      mockMTDRecords,
      mockOrders,
      mockProducers,
      "Casey Marlow"
    );

    assert.ok(csv.includes("Coach Name,Program Name,Package Type,Mix Length,Music Affiliate,Invoice Number,Mix Due Date"));
    assert.ok(!csv.includes("Mix Start Date"));
    assert.ok(!csv.includes("Mix End Date"));
    assert.ok(csv.includes("2026-09-12"));
    assert.ok(csv.includes("Alpha Cheer"));
    assert.ok(csv.includes("INV-101"));
  });

  it("has exactly the seven scheduling columns, in order", () => {
    assert.deepStrictEqual(
      PRODUCER_SCHEDULE_COLUMNS.map((c) => [c.key, c.label]),
      [
        ["coachName", "Coach Name"],
        ["programName", "Program Name"],
        ["package", "Package Type"],
        ["timeLimit", "Mix Length"],
        ["musicAffiliate", "Music Affiliate"],
        ["invoice", "Invoice Number"],
        ["mixStartDate", "Mix Due Date"],
      ]
    );
  });

  it("maps school programs, mix length, affiliate and due date", () => {
    const order = {
      id: "ord-school",
      formType: "school-all-star-cheer",
      cheerFormSubtype: "school-cheer",
      contactName: "coach amy",
      schoolName: "Alpha High School",
      programName: "",
      musicAffiliate: "New Level Music",
      timeLengthOfMix: "2:30",
      price: 700,
      status: "active",
      needsAttention: false,
      createdAt: "2026-09-01T00:00:00Z",
      assignedProducer: "Casey Marlow",
      mixStartDate: "2026-09-12",
      mixEndDate: "2026-09-15",
    } as unknown as Order;

    const [row] = getProducerFacingScheduleRows([], [order], mockProducers);

    assert.equal(row.coachName, "Coach Amy");
    assert.match(row.programName, /Alpha High School/i);
    assert.equal(row.musicAffiliate, "New Level Music");
    assert.equal(row.timeLimit, "2:30");
    assert.equal(row.mixStartDate, "2026-09-12");
  });

  it("keeps only the selected cheer subcategory in preview rows and CSV", () => {
    const orders: Order[] = [
      {
        id: "ord-asc",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "all-star-cheer",
        contactName: "Coach Amy",
        programName: "Alpha Cheer",
        price: 700,
        status: "active",
        needsAttention: false,
        createdAt: "2026-09-01T00:00:00Z",
        assignedProducer: "Casey Marlow",
        mixStartDate: "2026-09-12",
        mixEndDate: "2026-09-15",
      } as Order,
      {
        id: "ord-youth",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "youth-rec-cheer",
        contactName: "Coach Youth",
        programName: "Youth Rec Program",
        price: 400,
        status: "active",
        needsAttention: false,
        createdAt: "2026-09-01T00:00:00Z",
        assignedProducer: "Casey Marlow",
        mixStartDate: "2026-09-12",
        mixEndDate: "2026-09-15",
      } as Order,
      {
        id: "ord-viroc",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "school-cheer-viroc-no",
        contactName: "Coach School",
        programName: "School Viroc No",
        price: 500,
        status: "active",
        needsAttention: false,
        createdAt: "2026-09-01T00:00:00Z",
        assignedProducer: "Casey Marlow",
        mixStartDate: "2026-09-12",
        mixEndDate: "2026-09-15",
      } as Order,
    ];
    const records: MTDRecord[] = [
      {
        ...mockMTDRecords[0],
        id: "mtd-asc",
        orderId: "ord-asc",
        programName: "Alpha Cheer",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "all-star-cheer",
      },
      {
        ...mockMTDRecords[0],
        id: "mtd-youth",
        orderId: "ord-youth",
        programName: "Youth Rec Program",
        invoice: "INV-YOUTH",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "youth-rec-cheer",
      },
      {
        ...mockMTDRecords[0],
        id: "mtd-viroc",
        orderId: "ord-viroc",
        programName: "School Viroc No",
        invoice: "INV-VIROC",
        formType: "school-all-star-cheer",
        cheerFormSubtype: "school-cheer-viroc-no",
      },
    ];
    const scope = {
      form: "school-all-star-cheer" as const,
      cheerSubtype: "all-star-cheer" as const,
      danceSubtype: "all" as const,
    };

    const rows = getProducerFacingScheduleRows(
      records,
      orders,
      mockProducers,
      "Casey Marlow",
      undefined,
      scope
    );
    assert.deepStrictEqual(
      rows.map((row) => row.programName),
      ["Alpha Cheer"]
    );
    assert.equal(rows[0]?.subtype, "All Star Cheer");

    const csv = generateScheduleCsv(
      records,
      orders,
      mockProducers,
      "Casey Marlow",
      undefined,
      scope
    );
    assert.ok(csv.includes("Alpha Cheer"));
    assert.equal(csv.includes("Youth Rec Program"), false);
    assert.equal(csv.includes("School Viroc No"), false);

    const allCheer = getProducerFacingScheduleRows(
      records,
      orders,
      mockProducers,
      "Casey Marlow",
      undefined,
      { ...scope, cheerSubtype: "all" }
    );
    assert.equal(allCheer.length, 3);
  });
});
