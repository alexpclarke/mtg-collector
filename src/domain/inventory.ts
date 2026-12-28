import Papa from "papaparse";
import { Language } from "./language.ts";
import { parseRows } from "./parsing.ts";
import { buildSetMappings } from "./sets.ts";

export type InventoryRow = Record<string, string>;

export interface InventoryCard {
  name: string;
  count: number;
  collectorNumber: string;
  foil: boolean;
  scryfallId: string | null;
  setCode: string;
  setName: string;
  setReleasedAt: string | null;
  language: string;
}

export interface InventorySet {
  code: string;
  name: string;
  count: number;
  year: number | null;
  releasedAt: string | null;
  setType: string;
  hasParentSet: boolean;
  cards: InventoryCard[];
  language?: string;
  codes?: string[];
}

export interface UnmatchedInventoryCard {
  name: string;
  edition: string;
  language: string;
  code: string;
  collectorNumber: string;
  reason: string;
  count: number;
  scryfallId: string | null;
}

export interface ScryfallSet {
  code?: string;
  name?: string;
  parent_set_code?: string;
  released_at?: string;
  set_type?: string;
  mtgo_code?: string;
  arena_code?: string;
}

export interface ScryfallResolution {
  code: string;
  name: string;
  collectorNumber?: string;
  language?: string;
}

export interface InventoryMatchingOptions {
  separateForeignLanguage?: boolean;
  nativeLanguage?: string;
  resolveScryfall?: boolean;
}

export interface InventoryMatchingServices {
  loadSets: () => Promise<{ sets: ScryfallSet[] }>;
  resolveIdentifiers: (_identifiers: string[]) => Promise<{
    resolvedByIdentifier: Record<string, ScryfallResolution>;
    unresolvedIdentifiers: string[];
  }>;
  applyResolution: (_rows: InventoryRow[], _resolvedByIdentifier: Record<string, ScryfallResolution>) => InventoryRow[];
}

export interface InventoryMatchingResult {
  matchedCards: InventoryCard[];
  unmatchedCards: UnmatchedInventoryCard[];
  matchedCount: number;
  unmatchedCount: number;
  packable: InventorySet[];
  mappings: ReturnType<typeof buildSetMappings>;
  resolutionSummary: string;
}

const csvOptions = { header: true, skipEmptyLines: true };

function rowsFromCsv(result: Papa.ParseResult<InventoryRow>): InventoryRow[] {
  const failure = result.errors.find((error) => error.code !== "UndetectableDelimiter");
  if (failure) throw new Error(`Could not parse inventory CSV: ${failure.message}`);
  return result.data;
}

export async function readInventoryCsv(input: File | string): Promise<InventoryRow[]> {
  if (typeof input === "string") return rowsFromCsv(Papa.parse<InventoryRow>(input, csvOptions));

  return new Promise((resolve, reject) => {
    Papa.parse<InventoryRow>(input, {
      ...csvOptions,
      complete: (result) => {
        try {
          resolve(rowsFromCsv(result));
        } catch (error) {
          reject(error);
        }
      },
      error: reject,
    });
  });
}

export async function matchInventory(
  input: File | string,
  options: InventoryMatchingOptions,
  services: InventoryMatchingServices,
): Promise<InventoryMatchingResult> {
  const separateForeignLanguage = options.separateForeignLanguage ?? true;
  const nativeLanguage = options.nativeLanguage ?? Language.English.name;
  const resolveScryfall = options.resolveScryfall ?? true;
  const [{ sets }, rows] = await Promise.all([services.loadSets(), readInventoryCsv(input)]);
  const mappings = buildSetMappings(sets);
  const firstPass = parseRows(rows, mappings, separateForeignLanguage, nativeLanguage);

  let rowsToParse = rows;
  let unresolvedIdentifiers: string[] = [];
  const identifiers = rows
    .map((row) => String(row["Scryfall ID"] || "").trim())
    .filter(Boolean);

  if (resolveScryfall && identifiers.length) {
    const resolution = await services.resolveIdentifiers(identifiers);
    unresolvedIdentifiers = resolution.unresolvedIdentifiers;
    if (Object.keys(resolution.resolvedByIdentifier).length) {
      rowsToParse = services.applyResolution(rows, resolution.resolvedByIdentifier);
    }
  }

  const parsed = parseRows(rowsToParse, mappings, separateForeignLanguage, nativeLanguage);
  const packable: InventorySet[] = parsed.packable;
  const matchedCards = packable.flatMap((set) => set.cards);
  const unmatchedCards: UnmatchedInventoryCard[] = parsed.missingEditionList;
  const matchedCount = matchedCards.reduce((total, card) => total + card.count, 0);
  const unmatchedCount = unmatchedCards.reduce((total, card) => total + card.count, 0);
  let resolutionSummary = "";

  const firstCount = firstPass.missingEditionTotal;
  const resolvedCount = Math.max(0, firstCount - unmatchedCount);
  if (firstCount > 0) {
    const unresolvedPart = unresolvedIdentifiers.length
      ? ` ${unresolvedIdentifiers.length} Scryfall ID lookups failed.`
      : "";
    resolutionSummary = `Resolved ${resolvedCount} review cards by Scryfall ID (${firstCount} -> ${unmatchedCount}).${unresolvedPart}`;
  }

  return { matchedCards, unmatchedCards, matchedCount, unmatchedCount, packable, mappings, resolutionSummary };
}
