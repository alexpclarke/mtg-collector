// CSV row parsing and box packing orchestration.
// Transforms raw inventory rows into grouped, sorted sets and packed boxes.
// Also provides formatting helpers for foreign-language set display.

import { compareCollectorNumbers, sortCardsForDisplay, sortNeedsReviewRows } from "./sorting.ts";
import { splitSetIntoCapacityChunks } from "./packing.ts";
import { normalizeInventorySet, normalizeSetName } from "./sets.ts";
import { Language } from "./language.ts";
import { FOREIGN_BOX_LABEL } from "./constants.ts";

export type InventoryRow = Record<string, string | undefined>;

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

export interface InventorySetMetadata {
  code: string;
  name: string;
  year: number | null;
  releasedAt: string | null;
  setType: string;
  hasParentSet: boolean;
  root?: { code: string; name: string; setType: string };
}

export interface MatchedInventoryCard {
  name: string;
  count: number;
  collectorNumber: string;
  foil: boolean;
  scryfallId: string | null;
  language: string;
  set: InventorySetMetadata;
}

export interface InventorySet extends InventorySetMetadata {
  count: number;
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

export interface InventoryCardMatch {
  card: InventoryCard;
  set: InventorySetMetadata | null;
  edition: string;
  rowIndex: number;
}

export interface InventoryMatches {
  rows: InventoryCardMatch[];
}

export interface InventoryGroupingOptions {
  separateForeignLanguage?: boolean;
  nativeLanguage?: string;
}

export interface InventoryGroupingResult {
  packable: InventorySet[];
  matchedCards: InventoryCard[];
  unmatchedCards: UnmatchedInventoryCard[];
  matchedCount: number;
  unmatchedCount: number;
}

export interface InventoryPackingOptions {
  firstBoxStartYear?: number | null;
  packingStrategy?: "optimized" | "chronological";
  separateForeignLanguage?: boolean;
  nativeLanguage?: string;
}

const FOREIGN_LANGUAGE_ENGLISH = "English";
const SPECIAL_BOX_LABEL = "misc.";
const SPECIAL_BOX_CODES = ["sld"];
const SPECIAL_BOX_KEYWORDS = ["the list", "mystery booster", "memorabilia"];
const PROMO_FAMILY_KEYWORDS = [
  "promo",
  "standard showdown",
  "grand prix",
  "magic fest",
  "command fest",
  "wpn",
  "gateway",
  "intro pack alternate art",
  "launch parties",
  "friday night magic",
  "love your lgs",
];

// Returns true if the row's Tags column contains the given tag
// (case-insensitive, comma-delimited).
export function rowHasTag(row, tag) {
  const tags = (row.Tags || "").trim();
  const normalizedTag = String(tag || "").trim().toLowerCase();
  if (!normalizedTag) return false;
  if (!tags) return false;
  return tags
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .includes(normalizedTag);
}

// Returns the 2-3 character display abbreviation for a language (e.g. "JP").
// Falls back to the first two characters of the language name if the language
// isn’t in the LANGUAGES constant (handles future/unknown languages gracefully).
export function languageAbbreviation(language) {
  return Language.fromName(language)?.abbreviation || (language || "UN").slice(0, 2).toUpperCase();
}

// Uppercases a set code for consistent display (e.g. "lea" → "LEA").
// Centralised here so all display-facing code uses the same format.
export function formatSetCode(code) {
  return String(code || "").toUpperCase();
}

// Extracts the first 4-digit year (1900s or 2000s) from an arbitrary string.
// Used as a last-resort release year fallback when Scryfall metadata is absent,
// by scanning the "Printing Note" column or the set/edition name.
export function extractYear(text) {
  const m = /\b(19|20)\d{2}\b/.exec(String(text || ""));
  return m ? Number(m[0]) : null;
}

// Determines whether a set should be routed to the "misc." box rather than
// a year-labelled box. Catches Secret Lair, memorabilia, standalone promos,
// and sets whose names contain well-known special-product keywords.
export function isSpecialSet(setInfo, mappings = null) {
  const resolved = mappings ? resolveRootSet(setInfo, mappings) : setInfo;
  const codeLower = String(resolved.code || "").toLowerCase();
  if (SPECIAL_BOX_CODES.includes(codeLower)) return true;
  const nameLower = String(resolved.name || resolved.code || "").toLowerCase();
  if (SPECIAL_BOX_KEYWORDS.some((k) => nameLower.includes(k))) return true;
  const setType = String(resolved.setType || "").toLowerCase();
  if (["memorabilia", "spellbook", "promo"].includes(setType)) return true;
  if (!setType && PROMO_FAMILY_KEYWORDS.some((k) => nameLower.includes(k))) return true;
  return false;
}

// Walks the parent_set_code chain in mappings and returns a setInfo-shaped
// object for the root ancestor of the given set. Throws if a cycle is detected
// (i.e. the same code appears twice during traversal).
export function resolveRootSet(setInfo, mappings) {
  const seen = new Set();
  let code = String(setInfo.code || "").toLowerCase().replace(/@\d+$/, "");

  while (true) {
    if (seen.has(code)) {
      throw new Error(`Circular parent set reference detected at code: "${code}"`);
    }
    seen.add(code);
    const parent = mappings.parentCodeByAlias[code];
    if (!parent || parent === code) break;
    code = parent;
  }

  const meta = mappings.metaByCode[code] || { setType: "" };
  return {
    code,
    name: mappings.setNameByCode[code] || setInfo.name || code,
    setType: meta.setType,
  };
}

// Produces a lexicographically sortable string key for a set so that sets
// are ordered by their exact release date when available, falling back to
// year-end ("YYYY-12-31") and then a far-future sentinel for unknowns.
// The set code is appended as a tiebreaker for same-day releases.
export function releaseSortKey(setInfo) {
  const releasedAt = String(setInfo.releasedAt || "");
  if (releasedAt.length === 10) return `${releasedAt}|${setInfo.code}`;
  if (setInfo.year) return `${String(setInfo.year).padStart(4, "0")}-12-31|${setInfo.code}`;
  return `9999-12-31|${setInfo.code}`;
}

// Accumulates a card into a set entry’s temporary cardMap, merging duplicate
// rows (same name + foil + set code + collector number + language) by summing their counts.
// The cardMap is a staging structure — finalizeCardList() converts it to a
// sorted array once all rows for a set have been processed.
export function addCardToEntry(
  entry,
  cardName,
  count,
  collectorNumber,
  foil,
  scryfallId = null,
  setCode = "",
  setName = "",
  setReleasedAt = null,
  language = ""
) {
  if (!entry.cardMap) entry.cardMap = new Map();
  const cardNameTrimmed = String(cardName || "(unknown card)").trim() || "(unknown card)";
  const normalizedSetCode = String(setCode || "").trim().toUpperCase();
  const normalizedCollectorNumber = String(collectorNumber || "").trim();
  const normalizedLanguage = String(language || "").trim();
  const key = `${cardNameTrimmed}|foil:${foil}|set:${normalizedSetCode}|collector:${normalizedCollectorNumber}|lang:${normalizedLanguage}`;
  const existing = entry.cardMap.get(key) || {
    name: cardNameTrimmed,
    count: 0,
    collectorNumber: normalizedCollectorNumber,
    foil,
    scryfallId: String(scryfallId || "").trim() || null,
    setCode: normalizedSetCode,
    setName: String(setName || "").trim() || "",
    setReleasedAt: String(setReleasedAt || "").trim() || null,
    language: normalizedLanguage,
  };
  existing.count += count;
  if (!existing.scryfallId) existing.scryfallId = String(scryfallId || "").trim() || null;
  if (!existing.setReleasedAt) existing.setReleasedAt = String(setReleasedAt || "").trim() || null;
  entry.cardMap.set(key, existing);
}

// Converts a set entry’s temporary cardMap into a sorted cards array and
// deletes the map. Called once per set after all its rows have been accumulated.
export function finalizeCardList(entry) {
  const map = entry.cardMap || new Map();
  entry.cards = sortCardsForDisplay([...map.values()]);
  delete entry.cardMap;
}

export function inventoryQuantity(row: InventoryRow): number {
  const raw = String(row["Tradelist Count"] || "").trim();
  const quantity = raw ? Number(raw) : 0;
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
}

// Normalizes inventory and set metadata without applying packing options.
export function matchRows(rows: InventoryRow[], mappings): InventoryMatches {
  const matches: InventoryCardMatch[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    const count = inventoryQuantity(row);
    if (!count) continue;

    const cardName = String(row.Name || "").trim();
    const editionCodeRaw = String(row["Edition Code"] || "").trim();
    const editionNameRaw = String(row.Edition || "").trim();
    const language = String(row.Language || "").trim();
    const collectorNumber = String(row["Card Number"] || "").trim();
    const scryfallId = String(row["Scryfall ID"] || "").trim() || null;
    const foil = Boolean(String(row.Foil || "").trim());
    const card: InventoryCard = {
      name: cardName,
      count,
      collectorNumber,
      foil,
      scryfallId,
      setCode: "",
      setName: "",
      setReleasedAt: null,
      language,
    };

    if (!editionCodeRaw) {
      matches.push({ card, set: null, edition: editionNameRaw, rowIndex });
      continue;
    }

    const normalized = normalizeInventorySet(
      editionCodeRaw,
      editionNameRaw,
      mappings.parentCodeByAlias,
      mappings.setNameByCode,
      mappings.codeByNormalizedName
    );

    const code = normalized.code;
    const name = normalized.name;

    const nameMatch = mappings.metaByName[normalizeSetName(editionNameRaw)] || null;
    const releaseYear =
      mappings.yearByCode[code] ||
      nameMatch?.year ||
      (extractYear(row["Printing Note"]) || extractYear(name) || extractYear(editionNameRaw));

    const releasedAt =
      mappings.dateByCode[code] ||
      nameMatch?.releasedAt ||
      (releaseYear ? `${String(releaseYear).padStart(4, "0")}-12-31` : null);

    const meta = mappings.metaByCode[code] || nameMatch || { setType: "", hasParentSet: false };
    card.setCode = formatSetCode(code);
    card.setName = name;
    card.setReleasedAt = releasedAt;
    if (!card.name) card.name = "(unknown card)";
    const setType = meta.setType || "";
    const root = meta.hasParentSet && mappings.parentCodeByAlias && mappings.metaByCode && mappings.setNameByCode
      ? resolveRootSet({ code, name, setType }, mappings)
      : undefined;
    matches.push({
      card,
      set: {
        code,
        name,
        year: releaseYear || null,
        releasedAt,
        setType,
        hasParentSet: Boolean(meta.hasParentSet),
        ...(root ? { root } : {}),
      },
      edition: editionNameRaw,
      rowIndex,
    });
  }

  return { rows: matches };
}

// Groups already-matched rows without rereading the CSV or resolving Scryfall IDs.
export function groupInventory(matches: InventoryMatches, options: InventoryGroupingOptions = {}): InventoryGroupingResult {
  const separateForeignLanguage = options.separateForeignLanguage ?? true;
  const nativeLanguage = options.nativeLanguage ?? FOREIGN_LANGUAGE_ENGLISH;
  const grouped = new Map();
  const yearsPerCode = new Map();
  const foreign = new Map();
  const unmatched = new Map<string, UnmatchedInventoryCard>();

  function addUnmatched(match: InventoryCardMatch, reason: string) {
    const { card, set } = match;
    const language = card.language || nativeLanguage;
    const code = set ? formatSetCode(set.code) : "";
    const edition = match.edition || (set?.name ?? "");
    const key = JSON.stringify([card.name, edition, code, language, reason]);
    const existing = unmatched.get(key) || { name: card.name, edition, language, code, collectorNumber: "", reason, count: 0, scryfallId: null };
    existing.count += card.count;
    if (!existing.collectorNumber || compareCollectorNumbers(card.collectorNumber, existing.collectorNumber) < 0) {
      existing.collectorNumber = card.collectorNumber;
    }
    if (!existing.scryfallId) existing.scryfallId = card.scryfallId;
    unmatched.set(key, existing);
  }

  for (const match of matches.rows) {
    const { card, set } = match;
    if (!set) {
      addUnmatched(match, "Missing edition code");
      continue;
    }

    const language = card.language || nativeLanguage;
    if (separateForeignLanguage && language !== nativeLanguage) {
      const key = language;
      const existing = foreign.get(key) || {
        code: `lang-${languageAbbreviation(language).toLowerCase()}`,
        name: `${language} (Foreign)`,
        count: 0,
        year: null,
        language,
        releasedAt: null,
        setType: "foreign-language",
        hasParentSet: false,
        codes: [],
      };
      existing.count += card.count;
      existing.codes.push(formatSetCode(set.code));
      addCardToEntry(existing, card.name, card.count, card.collectorNumber, card.foil, card.scryfallId, card.setCode, card.setName, card.setReleasedAt, language);
      foreign.set(key, existing);
      continue;
    }

    if (!set.year) {
      addUnmatched(match, "Unresolved set metadata");
      continue;
    }

    const yset = yearsPerCode.get(set.code) || new Set();
    yset.add(set.year);
    yearsPerCode.set(set.code, yset);

    const key = `${set.code}|${set.year}`;
    const existing = grouped.get(key) || {
      code: set.code,
      name: set.name,
      year: set.year,
      releasedAt: set.releasedAt,
      setType: set.setType,
      hasParentSet: set.hasParentSet,
      count: 0,
    };
    existing.count += card.count;
    addCardToEntry(existing, card.name, card.count, card.collectorNumber, card.foil, card.scryfallId, card.setCode, card.setName, card.setReleasedAt, language);
    grouped.set(key, existing);
  }

  const packable: InventorySet[] = [];

  [...grouped.values()]
    .sort((a, b) => a.code.localeCompare(b.code) || a.year - b.year)
    .forEach((s) => {
      const years = yearsPerCode.get(s.code) || new Set();
      const codeLabel = years.size <= 1 ? s.code : `${s.code}@${s.year}`;
      const next = { ...s, code: codeLabel };
      finalizeCardList(next);
      packable.push(next);
    });

  [...foreign.values()]
    .sort((a, b) => a.language.localeCompare(b.language) || a.code.localeCompare(b.code))
    .forEach((s) => {
      s.codes = [...new Set<string>(s.codes)].sort((a, b) => a.localeCompare(b));
      finalizeCardList(s);
      packable.push(s);
    });

  const matchedCards = packable.flatMap((set) => set.cards);
  const unmatchedCards = sortNeedsReviewRows([...unmatched.values()]);
  return {
    packable,
    matchedCards,
    unmatchedCards,
    matchedCount: matchedCards.reduce((total, card) => total + card.count, 0),
    unmatchedCount: unmatchedCards.reduce((total, card) => total + card.count, 0),
  };
}

export function parseRows(rows, mappings, separateForeignLanguage = true, nativeLanguage = FOREIGN_LANGUAGE_ENGLISH) {
  const grouped = groupInventory(matchRows(rows, mappings), { separateForeignLanguage, nativeLanguage });
  return {
    packable: grouped.packable,
    missingEditionList: grouped.unmatchedCards,
    missingEditionTotal: grouped.unmatchedCount,
  };
}

export function packInventoryCards(cards: MatchedInventoryCard[], boxCapacity: number, options: InventoryPackingOptions = {}) {
  const mappings: {
    parentCodeByAlias: Record<string, string>;
    setNameByCode: Record<string, string>;
    metaByCode: Record<string, { setType: string }>;
  } = { parentCodeByAlias: {}, setNameByCode: {}, metaByCode: {} };
  const matches: InventoryMatches = { rows: [] };

  for (const { set, ...card } of cards) {
    const root = set.root || { code: set.code, name: set.name, setType: set.setType };
    mappings.parentCodeByAlias[set.code] = root.code;
    mappings.parentCodeByAlias[root.code] = root.code;
    mappings.setNameByCode[set.code] = set.name;
    mappings.setNameByCode[root.code] = root.name;
    mappings.metaByCode[set.code] = { setType: set.setType };
    mappings.metaByCode[root.code] = { setType: root.setType };
    matches.rows.push({
      card: { ...card, setCode: formatSetCode(set.code), setName: set.name, setReleasedAt: set.releasedAt },
      set,
      edition: set.name,
      rowIndex: matches.rows.length,
    });
  }

  const grouped = groupInventory(matches, options);
  return packSetsIntoBoxes(grouped.packable, boxCapacity, { ...options, mappings });
}

// Arranges parsed sets into labelled boxes respecting boxCapacity.
// Processing order:
//   1. Split any set that exceeds capacity into sub-chunks (via packing.ts)
//   2. Route foreign-language sets to Foreign boxes at the end
//   3. Route special sets (SLD, misc keywords) to misc. boxes after year boxes
//   4. Group remaining sets by year and fill boxes chronologically
//   5. Sort each box’s contents by release date for display
// Returns an array of box objects: { label, totalCount, sets[] }.
export function packSetsIntoBoxes(sets, boxCapacity, options = {}) {
  if (!Number.isFinite(boxCapacity) || boxCapacity <= 0) {
    throw new Error(`Invalid boxCapacity: expected a positive finite number, got ${boxCapacity}`);
  }

  const {
    firstBoxStartYear = null,
    packingStrategy = "optimized",
    separateForeignLanguage = true,
    mappings = null,
    nativeLanguage = FOREIGN_LANGUAGE_ENGLISH,
  } = options as {
    firstBoxStartYear?: number | null;
      packingStrategy?: "optimized" | "chronological";
    separateForeignLanguage?: boolean;
    mappings?: {
      parentCodeByAlias: Record<string, string>;
      setNameByCode: Record<string, string>;
      metaByCode: Record<string, { setType?: string }>;
    } | null;
    nativeLanguage?: string;
  };
  if (packingStrategy !== "optimized" && packingStrategy !== "chronological") {
    throw new Error(`Invalid packingStrategy: expected "optimized" or "chronological", got "${packingStrategy}"`);
  }
  const optimizePacking = packingStrategy === "optimized";
  function closeBox(contents, total, labelOverride = null) {
    if (labelOverride) return { label: labelOverride, totalCount: total, sets: contents };
    const years = contents.map((x) => x.year).filter(Boolean);
    const start = Math.min(...years);
    const end = Math.max(...years);
    return { label: start === end ? String(start) : `${start}-${end}`, totalCount: total, sets: contents };
  }

  // Scans queue[1..] (queue[0] is assumed to already not fit) for the largest
  // item that still fits in remainingSpace, so a box can be topped off with a
  // smaller upcoming item instead of closing early with wasted space.
  function findBestFitIndex(queue, remainingSpace) {
    let bestIndex = -1;
    let bestCount = -1;
    for (let i = 1; i < queue.length; i += 1) {
      const count = queue[i].count;
      if (count <= remainingSpace && count > bestCount) {
        bestCount = count;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  function packGroup(groupSets, label, numberWhenMultiple = false) {
    const queue = [...groupSets];
    const out = [];
    let current = [];
    let total = 0;
    while (queue.length) {
      const next = queue[0];
      if (total + next.count <= boxCapacity) {
        current.push(next);
        total += next.count;
        queue.shift();
        continue;
      }
      const bestFitIndex = optimizePacking ? findBestFitIndex(queue, boxCapacity - total) : -1;
      if (bestFitIndex !== -1) {
        const [item] = queue.splice(bestFitIndex, 1);
        current.push(item);
        total += item.count;
        continue;
      }
      out.push(closeBox(current, total, label));
      current = [];
      total = 0;
    }
    if (current.length) out.push(closeBox(current, total, label));

    if (numberWhenMultiple && out.length > 1) {
      for (let i = 0; i < out.length; i += 1) {
        out[i].label = `${label} ${i + 1}`;
      }
    }

    return out;
  }

  const capacityAdjustedSets = sets.flatMap((s) => splitSetIntoCapacityChunks(s, boxCapacity));

  const isForeignSet = (s) => separateForeignLanguage && s.language && s.language !== nativeLanguage;
  const foreign = capacityAdjustedSets.filter(isForeignSet);
  let remaining = capacityAdjustedSets.filter((s) => !isForeignSet(s));

  const special = remaining.filter((s) => isSpecialSet(s, mappings));
  remaining = remaining.filter((s) => !isSpecialSet(s, mappings));

  const unresolvedYearSets = remaining.filter((s) => !s.year);
  if (unresolvedYearSets.length) {
    const codes = unresolvedYearSets.map((s) => s.code).join(", ");
    throw new Error(`Cannot pack sets with unresolved year: ${codes}`);
  }

  const known = remaining;

  const byYear = new Map();
  for (const s of known) {
    const y = s.year;
    const list = byYear.get(y) || [];
    list.push(s);
    byYear.set(y, list);
  }

  // Fills boxes chronologically (year ascending), same as before, but within
  // each year's queue uses a bounded best-fit lookahead: when the next set in
  // sorted order doesn't fit the remaining space, a smaller upcoming set from
  // later in the SAME year is pulled forward to top off the box instead of
  // closing it early. This never reorders sets across a year boundary, so a
  // box's year range still always contains every set from its interior years.
  const boxes = [];
  let current = [];
  let total = 0;
  if (optimizePacking) {
    for (const year of [...byYear.keys()].sort((a, b) => a - b)) {
      const yearQueue = byYear.get(year).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
      while (yearQueue.length) {
        const next = yearQueue[0];
        if (total + next.count <= boxCapacity) {
          current.push(next);
          total += next.count;
          yearQueue.shift();
          continue;
        }
        const bestFitIndex = findBestFitIndex(yearQueue, boxCapacity - total);
        if (bestFitIndex !== -1) {
          const [item] = yearQueue.splice(bestFitIndex, 1);
          current.push(item);
          total += item.count;
          continue;
        }
        boxes.push(closeBox(current, total));
        current = [];
        total = 0;
      }
    }
  } else {
    const chronologicalQueue = [...known].sort((a, b) => releaseSortKey(a).localeCompare(releaseSortKey(b)));
    for (const set of chronologicalQueue) {
      if (total + set.count > boxCapacity) {
        boxes.push(closeBox(current, total));
        current = [];
        total = 0;
      }
      current.push(set);
      total += set.count;
    }
  }
  if (current.length) boxes.push(closeBox(current, total));


  if (boxes.length && boxes[0].sets.length) {
    const firstBoxYears = boxes[0].sets.map((x) => x.year).filter(Boolean);
    const startYear =
      Number.isFinite(firstBoxStartYear) && firstBoxStartYear > 0
        ? firstBoxStartYear
        : Math.min(...firstBoxYears);
    const endYear = Math.max(...firstBoxYears);
    boxes[0].label = startYear === endYear ? String(startYear) : `${startYear}-${endYear}`;
  }

  if (special.length) {
    special.sort(optimizePacking
      ? (a, b) => (a.year || 9999) - (b.year || 9999) || b.count - a.count || a.code.localeCompare(b.code)
      : (a, b) => releaseSortKey(a).localeCompare(releaseSortKey(b)));
    boxes.push(...packGroup(special, SPECIAL_BOX_LABEL, true));
  }
  if (foreign.length) {
    foreign.sort(optimizePacking
      ? (a, b) => a.language.localeCompare(b.language) || a.code.localeCompare(b.code)
      : (a, b) => releaseSortKey(a).localeCompare(releaseSortKey(b)) || a.language.localeCompare(b.language));
    boxes.push(...packGroup(foreign, FOREIGN_BOX_LABEL, true));
  }
  for (const box of boxes) {
    box.sets.sort((a, b) => releaseSortKey(a).localeCompare(releaseSortKey(b)));
  }

  return boxes;
}

// Returns true when a box label begins with the Foreign prefix.
// Used in the template to apply different styling/rendering to Foreign boxes.
export function isForeignBoxLabel(label) {
  return String(label || "").startsWith(FOREIGN_BOX_LABEL);
}

// Formats a foreign set’s set codes as a compact display string grouped by
// language, e.g. "FR: LEB, LEA  |  JP: PJJT". Used in the Foreign box
// segment tooltip and set detail modal.
export function formatForeignCodes(sets: { language?: string; codes?: string[]; code?: string }[]) {
  return Object.entries(
    sets.reduce((acc, s) => {
      const lang = s.language || "Unknown";
      if (!acc[lang]) acc[lang] = [];
      const codes = Array.isArray(s.codes) && s.codes.length ? s.codes : [s.code];
      acc[lang].push(...codes.map((c) => formatSetCode(c)));
      return acc;
    }, {})
  )
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([lang, codes]) => {
      const deduped = [...new Set(codes)].sort((a, b) => a.localeCompare(b));
      return `${languageAbbreviation(lang)}: ${deduped.join(", ")}`;
    })
    .join("  |  ");
}

// Groups the individual cards within a Foreign set entry by their source
// set code, sorts each group by collector number, and sorts the groups by
// release date. Used by the Foreign set modal to display cards organised
// by the original set they came from rather than a flat list.
export function foreignCardsBySet(setInfo) {
  const groups = new Map();
  for (const card of setInfo?.cards || []) {
    const code = formatSetCode(card.setCode || "");
    const name = String(card.setName || code || "Unknown Set").trim();
    const key = code || name;
    if (!groups.has(key)) {
      groups.set(key, { code: code || "-", name, releasedAt: null, cards: [] });
    }
    const group = groups.get(key);
    group.cards.push(card);
    const candidateDate = String(card.setReleasedAt || "").trim();
    if (candidateDate.length === 10) {
      if (!group.releasedAt || candidateDate < group.releasedAt) {
        group.releasedAt = candidateDate;
      }
    }
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      cards: [...group.cards].sort((a, b) => {
        const collectorOrder = compareCollectorNumbers(a.collectorNumber, b.collectorNumber);
        if (collectorOrder !== 0) return collectorOrder;
        const nameOrder = a.name.localeCompare(b.name);
        if (nameOrder !== 0) return nameOrder;
        return a.foil ? 1 : -1;
      }),
    }))
    .sort(
      (a, b) =>
        releaseSortKey({ releasedAt: a.releasedAt, year: null, code: a.code }).localeCompare(
          releaseSortKey({ releasedAt: b.releasedAt, year: null, code: b.code })
        ) || a.name.localeCompare(b.name)
    );
}
