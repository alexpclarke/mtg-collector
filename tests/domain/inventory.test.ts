import test from "node:test";
import assert from "node:assert/strict";
import { readInventoryCsv } from "../../src/domain/inventory.ts";
import { packInventoryCards } from "../../src/domain/parsing.ts";
import { parseInventory } from "../../src/services/inventory.ts";

const foundId = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const missingId = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const unknownSetId = "c3d4e5f6-a7b8-4c9d-ae0f-2a3b4c5d6e7f";
const sets = [
  { code: "lea", name: "Limited Edition Alpha", released_at: "1993-08-05", set_type: "core" },
  { code: "sld", name: "Secret Lair Drop", released_at: "2019-12-02", set_type: "masterpiece" },
  { code: "child", name: "Child Set", parent_set_code: "sld", released_at: "2020-01-01", set_type: "promo" },
];
const cards = {
  [foundId]: { code: "lea", name: "Limited Edition Alpha", collectorNumber: "161", language: "en" },
  [unknownSetId]: { code: "zzz", name: "Unknown Set", collectorNumber: "7", language: "en" },
};
const header = "Name,Edition,Edition Code,Tradelist Count,Card Number,Language,Scryfall ID";
const originalFetch = globalThis.fetch;
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function mockFetch(input: string | URL | Request) {
  const url = String(input);
  if (url.includes("sets.json.gz")) {
    return Promise.resolve(new Response(JSON.stringify(sets), { headers: { "Content-Encoding": "gzip" } }));
  }
  if (url.includes("cards.json.gz")) {
    return Promise.resolve(new Response(JSON.stringify(cards), { headers: { "Content-Encoding": "gzip" } }));
  }
  return Promise.reject(new Error(`Unexpected request: ${url}`));
}

test.before(() => {
  globalThis.fetch = mockFetch;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null, setItem: () => {} },
  });
});

test.after(() => {
  globalThis.fetch = originalFetch;
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

test("given CSV input when parsing then only matched and unchanged unmatched lists are returned", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,English,",
    "Lightning Bolt,Limited Edition Alpha,lea,1,161,English,",
    "Unknown,Unknown,,3,9,English,",
    "Unknown,Unknown,,1,9,English,",
  ].join("\n");

  const result = await parseInventory(csv);
  const raw = await readInventoryCsv(csv);

  assert.deepEqual(Object.keys(result), ["matched", "unmatched"]);
  assert.deepEqual(result.matched.map((card) => [card.name, card.count, card.set.code, card.set.year]), [
    ["Lightning Bolt", 2, "lea", 1993],
    ["Lightning Bolt", 1, "lea", 1993],
  ]);
  assert.equal("setCode" in result.matched[0], false);
  assert.equal("root" in result.matched[0].set, false);
  assert.deepEqual(result.unmatched, raw.slice(2));
  assert.deepEqual(packInventoryCards(result.matched, 1100)[0].sets[0].cards.map((card) => card.count), [3]);
});

test("given zero or invalid tradelist quantities when parsing then only positive quantities are returned", async () => {
  const csv = [
    `Count,${header}`,
    "99,Included,Limited Edition Alpha,lea,2,161,English,",
    "99,Zero,Limited Edition Alpha,lea,0,162,English,",
    "99,Negative,Limited Edition Alpha,lea,-1,163,English,",
    "99,Invalid,Limited Edition Alpha,lea,invalid,164,English,",
    "99,Blank,Limited Edition Alpha,lea,,165,English,",
    "99,Unmatched,Unknown,,3,9,English,",
  ].join("\n");

  const result = await parseInventory(csv);

  assert.deepEqual(result.matched.map((card) => card.name), ["Included"]);
  assert.deepEqual(result.unmatched.map((row) => row.Name), ["Unmatched"]);
});

test("given mixed matched and unmatched rows when packing then only matched quantities enter boxes", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,English,",
    "Unknown,Unknown,,3,9,English,",
  ].join("\n");
  const parsed = await parseInventory(csv);

  const boxes = packInventoryCards(parsed.matched, 1100);

  assert.equal(parsed.unmatched.length, 1);
  assert.deepEqual(boxes.map((box) => [box.totalCount, box.sets.flatMap((set) => set.cards.map((card) => card.name))]), [[2, ["Lightning Bolt"]]]);
});

test("given only unmatched rows when packing then no boxes are created and raw rows remain available", async () => {
  const csv = [
    header,
    "Unknown,Unknown,,3,9,English,",
  ].join("\n");
  const parsed = await parseInventory(csv);

  assert.deepEqual(packInventoryCards(parsed.matched, 1100), []);
  assert.equal(parsed.unmatched[0]["Tradelist Count"], "3");
});

test("given valid and missing identifiers when parsing then Scryfall resolution is applied without changing unmatched input", async () => {
  const csv = [
    header,
    `Lightning Bolt,,,2,161,English,${foundId}`,
    `Unknown,,,1,9,English,${missingId}`,
  ].join("\n");
  const raw = await readInventoryCsv(csv);

  const parsed = await parseInventory(csv);

  assert.deepEqual(parsed.matched.map((card) => [card.name, card.set.code, card.collectorNumber]), [["Lightning Bolt", "lea", "161"]]);
  assert.deepEqual(parsed.unmatched, [raw[1]]);
});

test("given a resolved identifier with unknown set metadata when parsing then the original row is returned unchanged", async () => {
  const csv = `${header}\nUnknown,Original Edition,original,3,9,English,${unknownSetId}`;
  const raw = await readInventoryCsv(csv);

  const parsed = await parseInventory(csv);

  assert.deepEqual(parsed.matched, []);
  assert.deepEqual(parsed.unmatched, raw);
});

test("given missing optional trailing columns when parsing then the row remains usable", async () => {
  const csv = `${header}\nLightning Bolt,Limited Edition Alpha,lea,2`;

  const parsed = await parseInventory(csv);

  assert.equal(parsed.matched[0].name, "Lightning Bolt");
  assert.equal(parsed.matched[0].count, 2);
  assert.deepEqual(parsed.unmatched, []);
});

test("given an unknown set year when parsing then the row is unmatched regardless of packing language", async () => {
  const csv = [
    header,
    "Unknown Year,Unknown Set,zzz,3,7,Japanese,",
  ].join("\n");
  const raw = await readInventoryCsv(csv);

  const parsed = await parseInventory(csv);

  assert.deepEqual(parsed.matched, []);
  assert.deepEqual(parsed.unmatched, raw);
});

test("given matched cards when packing options change then grouping can change without reparsing", async () => {
  const csv = [
    header,
    "Lightning Bolt,Limited Edition Alpha,lea,2,161,Japanese,",
    "Blank Language,Limited Edition Alpha,lea,1,1,,",
  ].join("\n");
  const parsed = await parseInventory(csv);

  const separated = packInventoryCards(parsed.matched, 1100);
  const integrated = packInventoryCards(parsed.matched, 1100, { separateForeignLanguage: false });
  const japanese = packInventoryCards(parsed.matched, 1100, { nativeLanguage: "Japanese" });

  assert.deepEqual(separated.map((box) => box.label), ["1993", "Foreign"]);
  assert.deepEqual(integrated.map((box) => [box.label, box.totalCount]), [["1993", 3]]);
  assert.deepEqual(japanese.map((box) => [box.label, box.totalCount]), [["1993", 3]]);
  assert.equal(parsed.matched[1].language, "");
});

test("given a parent special set when packing matched cards then the root metadata is preserved without separate mappings", async () => {
  const csv = `${header}\nChild Card,Child Set,child,1,1,English,`;
  const parsed = await parseInventory(csv);

  const boxes = packInventoryCards(parsed.matched, 1100);

  assert.equal(parsed.matched[0].set.code, "sld");
  assert.equal(parsed.matched[0].set.root, undefined);
  assert.deepEqual(boxes.map((box) => box.label), ["misc."]);
});

test("given a failed Scryfall data request when parsing then the failure is propagated", async () => {
  const failure = new Error("Scryfall unavailable");
  globalThis.fetch = async () => { throw failure; };
  try {
    await assert.rejects(parseInventory(header), failure);
  } finally {
    globalThis.fetch = mockFetch;
  }
});

test("given malformed CSV when reading then the parser error is surfaced", async () => {
  await assert.rejects(readInventoryCsv(`${header}\n"Unclosed,lea,1`), /Could not parse inventory CSV/);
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
