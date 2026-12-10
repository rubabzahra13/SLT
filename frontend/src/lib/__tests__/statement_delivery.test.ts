import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { XLSX_MIME } from "../excel-xlsx";
import type { ProducerFacingPayrollRow } from "../export-csv";
import {
  buildPayrollMailDraft,
  generatePayrollExcelAttachment,
  MAIL_TEASER_ROW_CAP,
  renderPayrollMailHtml,
  renderPayrollMailPlainText,
} from "../producer-payroll-mail";
import { ApiClientError } from "../api/client";
import {
  isStatementStorageFallbackable,
  StatementStorageUnavailableError,
} from "../api/statement-files";
import {
  packStatementFile,
  sha256Hex,
  StatementZipBundle,
  statementPeriodEndDate,
  statementPeriodFileSlug,
  statementPeriodKey,
  STATEMENT_ZIP_THRESHOLD_BYTES,
  ZIP_MIME,
} from "../statement-delivery";
import { buildZipDeflate } from "../zip-deflate";
import { crc32 } from "../zip-store";
import type { Producer } from "../../types";

type ParsedEntry = { name: string; method: number; data: Uint8Array };

/** Minimal central-directory reader so tests check real ZIP structure. */
function readZip(bytes: Uint8Array): ParsedEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const out: ParsedEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(pos, true), 0x02014b50);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    const localNameLen = view.getUint16(localOffset + 26, true);
    const start = localOffset + 30 + localNameLen;
    const raw = bytes.subarray(start, start + compressedSize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    assert.equal(data.length, size, `${name} size`);
    assert.equal(crc32(data), crc, `${name} crc`);
    out.push({ name, method, data });
    pos += 46 + nameLen;
  }
  return out;
}

function row(index: number): ProducerFacingPayrollRow {
  return {
    completedDate: `2026-03-${String((index % 28) + 1).padStart(2, "0")}`,
    coachName: "Coach",
    musicAffiliate: "Power Music Covers",
    invoice: `INV-${index}`,
    mixStartDate: "Mar 1, 2026",
    mixCompletedDate: "Mar 2, 2026",
    rushOrder: "No",
    programName: `Program ${index} Allstars Elite Cheer Squad`,
    category: "All Star Cheer",
    subtype: "Level 3",
    package: "Premium Mix",
    timeLimit: "2:30",
    voiceoverAddon: "$25",
    rushFee: "",
    danceExtraSongs: "",
    danceExtraSongTime: "",
    producerRate: "$120",
    voiceoverPayout: "$10",
    rushPayout: "",
    miscellaneousAdjustment: "",
    danceExtraSongsPayout: "",
    danceExtraSongTimePayout: "",
    totalPayout: "$130",
    producerName: "Casey",
    voProducer: "",
    originalProducer: "",
    recId: `rec-${index}`,
    rawTotalPayout: 130,
  };
}

const PRODUCER = { name: "Casey Rivers", email: "casey@example.com" } as Producer;

describe("zip-deflate", () => {
  it("writes a valid compressed zip with UTF-8 names", async () => {
    const big = new TextEncoder().encode("<row>repeat</row>".repeat(5000));
    const zip = await buildZipDeflate([
      { path: "Statement_Zoë.xlsx", data: big },
      { path: "empty.txt", data: new Uint8Array(0) },
    ]);
    const entries = readZip(zip);
    assert.deepEqual(entries.map((e) => e.name), ["Statement_Zoë.xlsx", "empty.txt"]);
    assert.equal(entries[0].method, 8);
    assert.ok(zip.length < big.length / 10, "XML-like content compresses well");
    assert.deepEqual(entries[0].data, big);
  });

  it("is deterministic for the same input and date", async () => {
    const data = new TextEncoder().encode("same bytes ".repeat(500));
    const when = new Date(2026, 11, 9, 12);
    const a = await buildZipDeflate([{ path: "a.xlsx", data }], when);
    const b = await buildZipDeflate([{ path: "a.xlsx", data }], when);
    assert.deepEqual(a, b);
  });
});

describe("statement-delivery packing", () => {
  it("keeps small statements as plain .xlsx", async () => {
    const excel = generatePayrollExcelAttachment([row(1), row(2)], { producerName: "Casey" });
    const file = await packStatementFile(excel, "Payroll_Statement_Casey_2026-12-09.xlsx");
    assert.equal(file.zipped, false);
    assert.equal(file.contentType, XLSX_MIME);
    assert.equal(file.filename, "Payroll_Statement_Casey_2026-12-09.xlsx");
    assert.equal(file.bytes, excel);
  });

  it("zips statements over the threshold and shrinks them", async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => row(i));
    const excel = generatePayrollExcelAttachment(rows, { producerName: "Casey" });
    assert.ok(excel.length > STATEMENT_ZIP_THRESHOLD_BYTES);
    const file = await packStatementFile(excel, "Payroll_Statement_Casey_2026-12-09.xlsx");
    assert.equal(file.zipped, true);
    assert.equal(file.contentType, ZIP_MIME);
    assert.equal(file.filename, "Payroll_Statement_Casey_2026-12-09.zip");
    assert.ok(file.bytes.length < excel.length / 4);
    const [inner] = readZip(file.bytes);
    assert.equal(inner.name, "Payroll_Statement_Casey_2026-12-09.xlsx");
    assert.deepEqual(inner.data, excel);
  });

  it("bundles many statements into one zip with unique names", async () => {
    const bundle = new StatementZipBundle();
    await bundle.add("Casey.xlsx", new TextEncoder().encode("a".repeat(100)));
    await bundle.add("casey.xlsx", new TextEncoder().encode("b".repeat(100)));
    await bundle.add("Anne.xlsx", new TextEncoder().encode("c".repeat(100)));
    assert.equal(bundle.count, 3);
    const names = readZip(bundle.build()).map((e) => e.name);
    assert.deepEqual(names, ["Casey.xlsx", "casey_2.xlsx", "Anne.xlsx"]);
  });

  it("derives a Storage-safe period key and file slug", () => {
    const year = {
      mode: "year" as const,
      ranges: [{ start: "2026-01-01", end: "2026-12-09" }],
    };
    const twoWeeks = {
      mode: "two_weeks" as const,
      ranges: [
        { start: "2026-11-23", end: "2026-11-29" },
        { start: "2026-11-30", end: "2026-12-06" },
      ],
    };
    assert.equal(statementPeriodKey(year), "y_20260101_20261209");
    assert.equal(statementPeriodKey(twoWeeks), "w_20261123_20261129_20261130_20261206");
    assert.match(statementPeriodKey(twoWeeks), /^[A-Za-z0-9_-]{1,64}$/);
    assert.equal(statementPeriodFileSlug(twoWeeks), "2026-11-23_to_2026-12-06");
    assert.equal(statementPeriodEndDate(year)?.getDate(), 9);
  });

  it("hashes bytes with SHA-256", async () => {
    const bytes = new TextEncoder().encode("statement");
    const expected = createHash("sha256").update(bytes).digest("hex");
    assert.equal(await sha256Hex(bytes), expected);
  });

  it("treats storage missing and full as fallbackable", () => {
    assert.equal(
      isStatementStorageFallbackable(new ApiClientError("no storage", 503)),
      true
    );
    assert.equal(
      isStatementStorageFallbackable(new ApiClientError("full", 507)),
      true
    );
    assert.equal(
      isStatementStorageFallbackable(
        new StatementStorageUnavailableError("full", 507)
      ),
      true
    );
    assert.equal(
      isStatementStorageFallbackable(new ApiClientError("boom", 502)),
      false
    );
  });
});

describe("payroll link emails", () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(i));
  const draft = buildPayrollMailDraft(PRODUCER, rows.length, "Jan 1 – Dec 9, 2026");
  const download = {
    url: "https://example.supabase.co/storage/v1/object/sign/x?token=t&download=a.zip",
    filename: "Payroll_Statement_Casey_Rivers_2026-12-09.zip",
    expiresAt: "2027-01-08T12:00:00+00:00",
  };

  it("shows a 5-row teaser and the download button", () => {
    const html = renderPayrollMailHtml(draft, rows, download);
    assert.ok(html.includes("Download full statement"));
    assert.ok(html.includes(download.url.replace(/&/g, "&amp;")));
    assert.ok(html.includes(`${MAIL_TEASER_ROW_CAP} of ${rows.length}`));
    assert.ok(html.includes("Program 4 Allstars"));
    assert.ok(!html.includes("Program 5 Allstars"));
    assert.ok(!html.includes("attached Excel"));
  });

  it("puts the link in the plain-text body", () => {
    const text = renderPayrollMailPlainText(draft, rows, download);
    assert.ok(text.includes(download.url));
    assert.ok(text.includes("Showing 5 of 12 line items"));
    assert.ok(text.includes("This link works until Jan 8, 2027."));
    assert.ok(!text.includes("Mix 6"));
  });

  it("keeps the attachment wording when no link is given", () => {
    const many = Array.from({ length: 40 }, (_, i) => row(i));
    assert.ok(renderPayrollMailHtml(draft, many).includes("attached Excel"));
    assert.ok(renderPayrollMailPlainText(draft, many).includes("attached Excel"));
  });
});
