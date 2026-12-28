import Papa from "papaparse";
import type { InventoryRow, MatchedInventoryCard } from "./parsing.ts";

export type { InventoryRow, MatchedInventoryCard } from "./parsing.ts";

export interface InventoryParsingResult {
  matched: MatchedInventoryCard[];
  unmatched: InventoryRow[];
}

const csvOptions = { header: true, skipEmptyLines: true };

function rowsFromCsv(result: Papa.ParseResult<InventoryRow>): InventoryRow[] {
  const failure = result.errors.find((error) => error.code !== "UndetectableDelimiter" && error.code !== "TooFewFields");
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
