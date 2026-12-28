import test from "node:test";
import assert from "node:assert/strict";
import { summarizeInventory } from "../../src/ui/inventory-review.ts";

test("given raw unmatched rows when summarizing for Upload then quantities and display fields are derived without changing the rows", () => {
  const unmatched = [
    { Name: "Unknown", Edition: "Original", "Edition Code": "", "Tradelist Count": "3", Language: "English" },
    { Name: "Unknown", Edition: "Original", "Edition Code": "", "Tradelist Count": "1", Language: "English" },
  ];
  const original = structuredClone(unmatched);

  const review = summarizeInventory({ matched: [], unmatched });

  assert.equal(review.matchedCount, 0);
  assert.equal(review.unmatchedCount, 4);
  assert.deepEqual(review.unmatchedCards.map((card) => [card.key, card.name, card.count, card.reason]), [
    [0, "Unknown", 3, "Missing edition code"],
    [1, "Unknown", 1, "Missing edition code"],
  ]);
  assert.deepEqual(unmatched, original);
});
