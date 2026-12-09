import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyOrdersColumnPrefs,
  DEFAULT_ORDERS_COLUMN_PREFS,
  isOrdersColumnVisible,
  moveOrdersColumnOrder,
  ORDERS_LOCKED_COLUMN_KEYS,
} from "../orders-column-visibility";

describe("orders column visibility", () => {
  it("keeps locked columns visible even when listed hidden", () => {
    for (const key of ORDERS_LOCKED_COLUMN_KEYS) {
      assert.equal(isOrdersColumnVisible(key, [key]), true);
    }
  });

  it("hides toggleable columns when listed", () => {
    assert.equal(isOrdersColumnVisible("couponCodeCol", ["couponCodeCol"]), false);
    assert.equal(isOrdersColumnVisible("createdAt", []), true);
  });

  it("reorders middle columns and keeps ID/Actions pinned", () => {
    const next = moveOrdersColumnOrder(
      DEFAULT_ORDERS_COLUMN_PREFS.order,
      "email",
      "createdAt"
    );
    assert.equal(next[0], "rowId");
    assert.equal(next[next.length - 1], "actions");
    assert.equal(next[1], "email");
    assert.ok(next.indexOf("createdAt") > next.indexOf("email"));
  });

  it("applies hide + order to column defs", () => {
    const cols = [
      { key: "rowId", sticky: "left" as const },
      { key: "createdAt", sticky: "left" as const },
      { key: "email" },
      { key: "actions", sticky: "right" as const },
    ];
    const next = applyOrdersColumnPrefs(cols, {
      hidden: ["createdAt"],
      order: ["rowId", "email", "createdAt", "actions"],
    });
    assert.deepEqual(
      next.map((c) => c.key),
      ["rowId", "email", "actions"]
    );
  });

  it("keeps the first 6 visible columns sticky after reorder", () => {
    const cols = [
      { key: "rowId" },
      { key: "createdAt" },
      { key: "orderSource" },
      { key: "contact" },
      { key: "program" },
      { key: "package" },
      { key: "email" },
      { key: "actions", sticky: "right" as const },
    ];
    const next = applyOrdersColumnPrefs(cols, {
      hidden: [],
      order: [
        "rowId",
        "email",
        "createdAt",
        "orderSource",
        "contact",
        "program",
        "package",
        "actions",
      ],
    });
    assert.deepEqual(
      next.slice(0, 6).map((c) => c.key),
      ["rowId", "email", "createdAt", "orderSource", "contact", "program"]
    );
    for (let i = 0; i < 6; i += 1) {
      assert.equal(next[i]?.sticky, "left");
    }
    assert.equal(next[6]?.key, "package");
    assert.equal(next[6]?.sticky, undefined);
    assert.equal(next[7]?.sticky, "right");
  });
});
