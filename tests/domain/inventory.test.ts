import test from "node:test";
import assert from "node:assert/strict";
import { groupInventory, groupMatchedInventory, matchInventory, readInventoryCsv } from "../../src/domain/inventory.ts";
import type { InventoryMatchingServices, ScryfallSet } from "../../src/domain/inventory.ts";
import { packSetsIntoBoxes, parseRows } from "../../src/domain/parsing.ts";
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

test("given zero or invalid tradelist quantities when matching then only positive tradelist quantities contribute to totals", async () => {
  const csv = [
    `Count,${header}`,
    "99,Included,Limited Edition Alpha,lea,2,161,English,",
    "99,Zero,Limited Edition Alpha,lea,0,162,English,",
    "99,Negative,Limited Edition Alpha,lea,-1,163,English,",
    "99,Invalid,Limited Edition Alpha,lea,invalid,164,English,",
    "99,Blank,Limited Edition Alpha,lea,,165,English,",
    "99,Unmatched,Unknown,,3,9,English,",
  ].join("\n");

  const matching = await matchInventory(csv, {}, services());

  assert.equal(matching.matchedCount, 2);
  assert.equal(matching.unmatchedCount, 3);
  assert.deepEqual(matching.matchedCards.map((card) => card.name), ["Included"]);
});

test("given mixed matched and unmatched rows when packing then only matched quantities enter boxes", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,English,",
    "Unknown,Unknown,,3,9,English,",
  ].join("\n");
  const matching = await matchInventory(csv, {}, services());

  const boxes = packSetsIntoBoxes(matching.packable, 1100, { mappings: matching.mappings });

  assert.equal(matching.unmatchedCount, 3);
  assert.deepEqual(boxes.map((box) => [box.totalCount, box.sets.flatMap((set) => set.cards.map((card) => card.name))]), [[2, ["Lightning Bolt"]]]);
});

test("given only unmatched rows when packing then no boxes are created and the unmatched quantity remains available", async () => {
  const csv = [
    header,
    "Unknown,Unknown,,3,9,English,",
  ].join("\n");
  const matching = await matchInventory(csv, {}, services());

  const boxes = packSetsIntoBoxes(matching.packable, 1100, { mappings: matching.mappings });

  assert.equal(matching.matchedCount, 0);
  assert.equal(matching.unmatchedCount, 3);
  assert.deepEqual(boxes, []);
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

test("given an identifier when matching then Scryfall is always consulted without an opt-out", async () => {
  const csv = [
    header,
    "Lightning Bolt,,,2,161,English,found",
  ].join("\n");
  let lookups = 0;
  const result = await matchInventory(csv, {}, services({
    resolveIdentifiers: async () => {
      lookups++;
      return {
        resolvedByIdentifier: { found: { code: "lea", name: "Limited Edition Alpha", collectorNumber: "161" } },
        unresolvedIdentifiers: [],
      };
    },
  }));

  assert.equal(lookups, 1);
  assert.equal(result.matchedCount, 2);
  assert.equal(result.unmatchedCount, 0);
  assert.equal(result.resolutionSummary, "Resolved 2 review cards by Scryfall ID (2 -> 0).");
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

test("given cached matching when packing options change then grouping can change without rereading or resolving cards", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,Japanese,",
    "Blank Language,Limited Edition Alpha,lea,1,1,,",
    "Unknown Year,Unknown Set,zzz,3,7,Japanese,",
    "Missing Edition,Unknown,,4,8,English,",
  ].join("\n");
  let loads = 0;
  const matching = await matchInventory(csv, {}, services({
    loadSets: async () => {
      loads++;
      return { sets };
    },
  }));
  const initial = groupInventory(matching.matches);
  const integrated = groupMatchedInventory(matching, { separateForeignLanguage: false });
  const japaneseNative = groupMatchedInventory(matching, { nativeLanguage: "Japanese" });
  const groupedAgain = groupInventory(matching.matches);

  assert.equal(loads, 1);
  assert.equal(initial.matchedCount, 6);
  assert.equal(initial.unmatchedCount, 4);
  assert.deepEqual(initial.packable.find((set) => set.language === "Japanese")?.codes, ["LEA", "ZZZ"]);
  assert.equal(integrated.matchedCount, 3);
  assert.equal(integrated.unmatchedCount, 7);
  assert.deepEqual(integrated.packable.map((set) => [set.code, set.count]), [["lea", 3]]);
  assert.equal(japaneseNative.matchedCount, 3);
  assert.equal(japaneseNative.unmatchedCount, 7);
  assert.equal(japaneseNative.matchedCards.find((card) => card.name === "Blank Language")?.language, "Japanese");
  assert.equal(integrated.mappings, matching.mappings);
  assert.equal(japaneseNative.resolutionSummary, "Resolved 0 review cards by Scryfall ID (7 -> 7).");
  assert.deepEqual(groupedAgain, initial);
  assert.equal(matching.matches.rows.find((match) => match.card.name === "Blank Language")?.card.language, "");
});

test("given legacy parsing options when grouping cached matches then the existing parsing results are preserved", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,Japanese,",
    "Unknown Year,Unknown Set,zzz,3,7,Japanese,",
    "Missing Edition,Unknown,,4,8,English,",
  ].join("\n");
  const matching = await matchInventory(csv, {}, services());
  const rows = await readInventoryCsv(csv);

  for (const options of [{}, { separateForeignLanguage: false }, { nativeLanguage: "Japanese" }]) {
    const grouped = groupMatchedInventory(matching, options);
    const legacy = parseRows(rows, matching.mappings, options.separateForeignLanguage ?? true, options.nativeLanguage ?? "English");
    assert.deepEqual(grouped.packable, legacy.packable);
    assert.deepEqual(grouped.unmatchedCards, legacy.missingEditionList);
    assert.equal(grouped.unmatchedCount, legacy.missingEditionTotal);
  }
});

test("given resolved cards and an unknown-year foreign card when regrouping then the resolution summary reflects the new options", async () => {
  const csv = [
    header,
    "Lightning Bolt,,,2,161,English,found",
    "Unknown Year,Unknown Set,zzz,3,7,Japanese,",
  ].join("\n");
  let lookups = 0;
  const matching = await matchInventory(csv, {}, services({
    resolveIdentifiers: async () => {
      lookups++;
      return {
        resolvedByIdentifier: { found: { code: "lea", name: "Limited Edition Alpha", collectorNumber: "161" } },
        unresolvedIdentifiers: [],
      };
    },
  }));

  assert.equal(matching.resolutionSummary, "Resolved 2 review cards by Scryfall ID (2 -> 0).");
  const regrouped = groupMatchedInventory(matching, { separateForeignLanguage: false });

  assert.equal(regrouped.unmatchedCount, 3);
  assert.equal(regrouped.resolutionSummary, "Resolved 2 review cards by Scryfall ID (5 -> 3).");
  assert.equal(lookups, 1);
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

test("given an unreadable uploaded File when reading then the file error is surfaced", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
  class FileReader {
    onerror: ((_event: Event) => void) | null = null;
    error = new Error("access denied");

    readAsText() {
      this.onerror?.(new Event("error"));
    }
  }
  Object.defineProperty(globalThis, "FileReader", { configurable: true, value: FileReader });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "FileReader", original);
    else Reflect.deleteProperty(globalThis, "FileReader");
  });

  await assert.rejects(readInventoryCsv(new File(["inventory"], "inventory.csv")), /Could not read inventory CSV: access denied/);
});
