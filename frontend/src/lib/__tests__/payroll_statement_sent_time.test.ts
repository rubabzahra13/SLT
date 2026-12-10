import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addStatementSends,
  markStatementRowsSent,
  producerStatementSendChipStatus,
  producerStatementSentAt,
} from "../payroll-statement-sent";
import { formatDisplayDateTime } from "../dates";

const FIRST = "2026-12-10T13:30:00+00:00";
const LATER = "2026-12-11T15:00:00+00:00";

describe("statement sent time", () => {
  it("is empty until a send succeeds", () => {
    assert.equal(producerStatementSentAt("Casey", ["a"]), null);
    assert.equal(producerStatementSendChipStatus("u", "Casey", ["a"]), null);
  });

  it("keeps each row's first send time on a re-send", () => {
    markStatementRowsSent("Casey", ["a"], FIRST);
    markStatementRowsSent("Casey", ["a"], LATER);
    assert.equal(producerStatementSentAt("Casey", ["a"]), FIRST);
    markStatementRowsSent("Casey", ["a", "b"], LATER);
    assert.equal(producerStatementSentAt("Casey", ["a"]), FIRST);
    assert.equal(producerStatementSentAt("Casey", ["a", "b"]), LATER);
  });

  it("takes send times saved by another user, earliest first", () => {
    addStatementSends({ RILEY: { x: LATER } });
    addStatementSends({ RILEY: { x: FIRST } });
    assert.equal(producerStatementSentAt("  riley ", ["x"]), FIRST);
    assert.equal(producerStatementSendChipStatus("u", "Riley", ["x"]), "sent");
    assert.equal(producerStatementSendChipStatus("u", "Riley", ["y"]), "new");
  });

  it("formats in Central Time like the Orders Timestamp", () => {
    assert.equal(formatDisplayDateTime(FIRST), "Dec 10, 2026, 7:30 AM");
  });
});
