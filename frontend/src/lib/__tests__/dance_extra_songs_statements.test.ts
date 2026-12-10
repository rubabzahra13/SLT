import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveDanceExtraSongsQuantity,
  resolveDanceExtraSongTimeQuantity,
} from "../export-csv";
import type { MTDRecord, Order } from "../../types";

describe("Dance extras → Send Statements", () => {
  it("reads qty from MTD board fields", () => {
    const rec = {
      extraSongsQuantity: 2,
      extraSongEditingTimeQuantity: 3,
    } as MTDRecord;
    assert.equal(resolveDanceExtraSongsQuantity(rec), 2);
    assert.equal(resolveDanceExtraSongTimeQuantity(rec), 3);
  });

  it("falls back to pricing_breakdown addons from complete-pricing", () => {
    const rec = {
      extraSongsQuantity: 0,
      extraSongEditingTimeQuantity: 0,
    } as MTDRecord;
    const order = {
      pricingBreakdown: {
        addons: [
          { addon_id: "extra_song", quantity: 2, payroll_amount: 30 },
          {
            addon_id: "extra_song_added_time_fee",
            quantity: 2,
            payroll_amount: 60,
          },
        ],
      },
    } as Order;
    assert.equal(resolveDanceExtraSongsQuantity(rec, order), 2);
    assert.equal(resolveDanceExtraSongTimeQuantity(rec, order), 2);
  });
});
