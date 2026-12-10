import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findProducerByAssignmentKey } from "../editor-assignment";
import type { Producer } from "@/types";

const roster = [
  { id: "p-g", name: "Griffin", initials: "G" },
  { id: "p-gp", name: "Griffin Poole", initials: "GP" },
] as Producer[];

describe("producer keys with legacy look-alikes", () => {
  it("keeps Griffin and Griffin Poole apart", () => {
    assert.equal(findProducerByAssignmentKey("G", roster)?.name, "Griffin");
    assert.equal(findProducerByAssignmentKey("GP", roster)?.name, "Griffin Poole");
    assert.equal(findProducerByAssignmentKey("Griffin", roster)?.name, "Griffin");
    assert.equal(
      findProducerByAssignmentKey("Griffin Poole", roster)?.name,
      "Griffin Poole"
    );
  });

  it("still maps old spreadsheet codes to the producer with those initials", () => {
    assert.equal(findProducerByAssignmentKey("GRIF", roster)?.name, "Griffin Poole");
  });
});
