import type { InventoryParsingResult } from "../domain/inventory.ts";
import { inventoryQuantity } from "../domain/parsing.ts";

export function summarizeInventory(result: InventoryParsingResult) {
  const unmatchedCards = result.unmatched.map((row, index) => {
    const code = String(row["Edition Code"] || "").trim();
    return {
      key: index,
      name: String(row.Name || ""),
      edition: String(row.Edition || ""),
      language: String(row.Language || ""),
      code,
      collectorNumber: String(row["Card Number"] || ""),
      reason: code ? "Unresolved set metadata" : "Missing edition code",
      count: inventoryQuantity(row),
      scryfallId: String(row["Scryfall ID"] || "").trim() || null,
    };
  });

  return {
    matchedCount: result.matched.reduce((total, card) => total + card.count, 0),
    unmatchedCount: unmatchedCards.reduce((total, card) => total + card.count, 0),
    unmatchedCards,
  };
}
