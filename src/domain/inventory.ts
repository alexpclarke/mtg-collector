import Papa from "papaparse";
import { Language } from "./language.ts";
import { groupInventory, matchRows } from "./parsing.ts";
import type { InventoryCard, InventoryGroupingOptions, InventoryGroupingResult, InventoryMatches, InventorySet, UnmatchedInventoryCard } from "./parsing.ts";
import { buildSetMappings } from "./sets.ts";

export type { InventoryRow, InventoryCard, InventoryMatches, InventorySet, UnmatchedInventoryCard } from "./parsing.ts";
import type { InventoryRow } from "./parsing.ts";

export { groupInventory } from "./parsing.ts";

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

export interface InventoryMatchingOptions extends InventoryGroupingOptions {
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
  matches: InventoryMatches;
  initialMatches: InventoryMatches;
  groupingOptions: Required<InventoryGroupingOptions>;
  unresolvedIdentifiers: string[];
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
      error: (error) => reject(new Error(`Could not read inventory CSV: ${error?.message || "the file could not be read."}`)),
    });
  });
}

function summarizeResolution(firstCount: number, unmatchedCount: number, unresolvedIdentifiers: string[]) {
  if (!firstCount) return "";
  const resolvedCount = Math.max(0, firstCount - unmatchedCount);
  const unresolvedPart = unresolvedIdentifiers.length
    ? ` ${unresolvedIdentifiers.length} Scryfall ID lookups failed.`
    : "";
  return `Resolved ${resolvedCount} review cards by Scryfall ID (${firstCount} -> ${unmatchedCount}).${unresolvedPart}`;
}

export function groupMatchedInventory(
  matching: InventoryMatchingResult,
  options: InventoryGroupingOptions = {},
): InventoryGroupingResult & Pick<InventoryMatchingResult, "mappings" | "resolutionSummary"> {
  const separateForeignLanguage = options.separateForeignLanguage ?? true;
  const nativeLanguage = options.nativeLanguage ?? Language.English.name;
  if (matching.groupingOptions.separateForeignLanguage === separateForeignLanguage && matching.groupingOptions.nativeLanguage === nativeLanguage) {
    return matching;
  }

  const groupingOptions = { separateForeignLanguage, nativeLanguage };
  const grouped = groupInventory(matching.matches, groupingOptions);
  const firstCount = matching.matches === matching.initialMatches
    ? grouped.unmatchedCount
    : groupInventory(matching.initialMatches, groupingOptions).unmatchedCount;
  return {
    ...grouped,
    mappings: matching.mappings,
    resolutionSummary: summarizeResolution(firstCount, grouped.unmatchedCount, matching.unresolvedIdentifiers),
  };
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
  const initialMatches = matchRows(rows, mappings);
  let matches = initialMatches;
  const groupingOptions = { separateForeignLanguage, nativeLanguage };
  const firstPass = groupInventory(initialMatches, groupingOptions);

  let unresolvedIdentifiers: string[] = [];
  const identifiers = rows
    .map((row) => String(row["Scryfall ID"] || "").trim())
    .filter(Boolean);

  if (resolveScryfall && identifiers.length) {
    const resolution = await services.resolveIdentifiers(identifiers);
    unresolvedIdentifiers = resolution.unresolvedIdentifiers;
    if (Object.keys(resolution.resolvedByIdentifier).length) {
      matches = matchRows(services.applyResolution(rows, resolution.resolvedByIdentifier), mappings);
    }
  }

  const parsed = matches === initialMatches ? firstPass : groupInventory(matches, groupingOptions);
  const resolutionSummary = summarizeResolution(firstPass.unmatchedCount, parsed.unmatchedCount, unresolvedIdentifiers);
  return { ...parsed, matches, initialMatches, groupingOptions, unresolvedIdentifiers, mappings, resolutionSummary };
}
