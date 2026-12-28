import { readInventoryCsv } from "../domain/inventory.ts";
import type { InventoryParsingResult } from "../domain/inventory.ts";
import { inventoryQuantity, matchRows } from "../domain/parsing.ts";
import type { InventoryRow } from "../domain/parsing.ts";
import { buildSetMappings } from "../domain/sets.ts";
import { applyResolutionToInventoryRows, loadScryfallSets, resolveCardsByIdentifier } from "./scryfall.ts";

export async function parseInventory(input: File | string): Promise<InventoryParsingResult> {
  const [{ sets }, rows] = await Promise.all([loadScryfallSets(), readInventoryCsv(input)]);
  const mappings = buildSetMappings(sets);
  const identifiers = rows
    .filter((row) => inventoryQuantity(row) > 0)
    .map((row) => String(row["Scryfall ID"] || "").trim())
    .filter(Boolean);

  let rowsToMatch: InventoryRow[] = rows;
  if (identifiers.length) {
    const { resolvedByIdentifier } = await resolveCardsByIdentifier(identifiers);
    if (Object.keys(resolvedByIdentifier).length) {
      rowsToMatch = applyResolutionToInventoryRows(rows, resolvedByIdentifier);
    }
  }

  const matched: InventoryParsingResult["matched"] = [];
  const unmatched: InventoryRow[] = [];
  for (const match of matchRows(rowsToMatch, mappings).rows) {
    if (!match.set?.year) {
      unmatched.push(rows[match.rowIndex]);
      continue;
    }
    matched.push({
      name: match.card.name,
      count: match.card.count,
      collectorNumber: match.card.collectorNumber,
      foil: match.card.foil,
      scryfallId: match.card.scryfallId,
      language: match.card.language,
      set: match.set,
    });
  }

  return { matched, unmatched };
}
