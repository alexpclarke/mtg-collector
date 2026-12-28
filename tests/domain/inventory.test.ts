import test from "node:test";
import assert from "node:assert/strict";
import { matchInventory, readInventoryCsv } from "../../src/domain/inventory.ts";
import type { InventoryMatchingServices, ScryfallSet } from "../../src/domain/inventory.ts";
import { applyResolutionToInventoryRows } from "../../src/services/scryfall.ts";

const sets: ScryfallSet[] = [
  { code: "lea", name: "Limited Edition Alpha", released_at: "1993-08-05", set_type: "core" },
];

const header = "Name,Edition,Edition Code,Tradelist Count,Card Number,Language,Scryfall ID";

function services(overrides: Partial<InventoryMatchingServices> = {}): InventoryMatchingServices {
  return {
    loadSets: async () => ({ sets }),
    resolveIdentifiers: async () => ({ resolvedByIdentifier: {}, unresolvedIdentifiers: [] }),
    applyResolution: applyResolutionToInventoryRows,
    ...overrides,
  };
}

test("given matched and unmatched CSV rows when matching then quantities and cards are classified separately", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,English,",
    "Lightning Bolt,Limited Edition Alpha,lea,1,161,English,",
    "Unknown,Unknown,,3,9,English,",
    "Unknown,Unknown,,1,9,English,",
  ].join("\n");

  const result = await matchInventory(csv, {}, services());

  assert.equal(result.matchedCount, 3);
  assert.equal(result.unmatchedCount, 4);
  assert.deepEqual(result.matchedCards.map((card) => [card.name, card.count]), [["Lightning Bolt", 3]]);
  assert.deepEqual(result.unmatchedCards.map((card) => [card.name, card.count, card.reason]), [["Unknown", 4, "Missing edition code"]]);
  assert.deepEqual(result.packable.map((set) => [set.code, set.count]), [["lea", 3]]);
  assert.equal(result.mappings.yearByCode["lea"], 1993);
  assert.equal(result.resolutionSummary, "Resolved 0 review cards by Scryfall ID (4 -> 4).");
});

test("given a resolved identifier and a failed identifier when matching then only the resolved card is matched and the summary is retained", async () => {
  const csv = [
    header,
    "Lightning Bolt,,,2,161,English,found",
    "Unknown,,,1,9,English,missing",
  ].join("\n");
  let requested: string[] = [];
  const result = await matchInventory(csv, {}, services({
    resolveIdentifiers: async (identifiers) => {
      requested = identifiers;
      return {
        resolvedByIdentifier: { found: { code: "lea", name: "Limited Edition Alpha", collectorNumber: "161" } },
        unresolvedIdentifiers: ["missing"],
      };
    },
  }));

  assert.deepEqual(requested, ["found", "missing"]);
  assert.equal(result.matchedCount, 2);
  assert.equal(result.unmatchedCount, 1);
  assert.deepEqual(result.unmatchedCards.map((card) => [card.name, card.scryfallId]), [["Unknown", "missing"]]);
  assert.equal(result.resolutionSummary, "Resolved 2 review cards by Scryfall ID (3 -> 1). 1 Scryfall ID lookups failed.");
});

test("given resolution is disabled when matching then an identifier is not looked up and the existing classification is preserved", async () => {
  const csv = [
    header,
    "Lightning Bolt,,,2,161,English,found",
  ].join("\n");
  let lookups = 0;
  const result = await matchInventory(csv, { resolveScryfall: false }, services({
    resolveIdentifiers: async () => {
      lookups++;
      return { resolvedByIdentifier: {}, unresolvedIdentifiers: [] };
    },
  }));

  assert.equal(lookups, 0);
  assert.equal(result.matchedCount, 0);
  assert.equal(result.unmatchedCount, 2);
  assert.equal(result.resolutionSummary, "Resolved 0 review cards by Scryfall ID (2 -> 2).");
});

test("given a failed Scryfall data request when matching then the failure is propagated", async () => {
  const failure = new Error("Scryfall unavailable");

  await assert.rejects(matchInventory(header, {}, services({
    loadSets: async () => { throw failure; },
  })), failure);
});

test("given a malformed CSV when reading then the parser error is surfaced", async () => {
  const csv = `${header}\n"Unclosed,lea,1`;

  await assert.rejects(readInventoryCsv(csv), /Could not parse inventory CSV/);
});

test("given an uploaded File when reading then headers and empty lines are handled as for CSV text", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
  class FileReader {
    onload: ((_event: { target: { result: string } }) => void) | null = null;
    onerror: ((_event: Event) => void) | null = null;
    error: unknown = null;

    readAsText(blob: Blob) {
      blob.text().then(
        (result) => this.onload?.({ target: { result } }),
        (error: unknown) => {
          this.error = error;
          this.onerror?.(new Event("error"));
        },
      );
    }
  }
  Object.defineProperty(globalThis, "FileReader", { configurable: true, value: FileReader });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "FileReader", original);
    else Reflect.deleteProperty(globalThis, "FileReader");
  });

  const csv = `${header}\nLightning Bolt,Limited Edition Alpha,lea,2,161,English,\n\n`;
  const rows = await readInventoryCsv(new File([csv], "inventory.csv"));

  assert.equal(rows.length, 1);
  assert.equal(rows[0]["Tradelist Count"], "2");
  assert.equal(rows[0].Name, "Lightning Bolt");
});
