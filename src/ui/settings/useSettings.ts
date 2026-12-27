// Composable that owns all advanced-settings state and behaviour.
// Keeps reactive values, snapshot management, UI event handlers, and
// the SETTINGS definition out of main.ts.

import { ref, reactive } from "vue";
import { Language } from "../../domain/language.ts";
import type { AdvancedSetting } from "../../domain/settings/AdvancedSetting.ts";
import { CheckboxSetting } from "../../domain/settings/CheckboxSetting.ts";

import { IntegerSetting } from "../../domain/settings/IntegerSetting.ts";
import { TextSetting } from "../../domain/settings/TextSetting.ts";
import { DropdownSetting } from "../../domain/settings/DropdownSetting.ts";

export const SETTINGS = [
  new CheckboxSetting(
    "start-at-1993",
    "Start at 1993",
    "Start the first box at 1993, or use your oldest year.",
    true,
  ),
  new DropdownSetting(
    "packing-strategy",
    "Packing strategy",
    "Optimized uses the current box-filling algorithm; chronological packs sets by release date.",
    "optimized",
    [
      { value: "optimized", label: "Optimized packing" },
      { value: "chronological", label: "Chronological order" },
    ],
  ),
  new IntegerSetting(
    "box-capacity",
    "Box capacity",
    "Maximum cards per box. Default: 1100.",
    1100,
    1,
    null,
  ),
  new CheckboxSetting(
    "separate-foreign",
    "Separate foreign language cards",
    "When enabled, non-native cards go into dedicated Foreign boxes; otherwise, they stay with their sets.",
    true,
  ),
  new DropdownSetting(
    "native-language",
    "Native language",
    "Cards in this language are native; other languages go to Foreign boxes when separation is enabled.",
    Language.English.name,
    Language.getNames().map((n) => ({ value: n, label: n })),
  ),
  new CheckboxSetting(
    "resolve-scryfall",
    "Resolve collector numbers from Scryfall",
    "Use Scryfall to resolve collector numbers; otherwise, keep the CSV values as-is.",
    true,
  ),
];

export const SETTINGS_BY_ID = Object.fromEntries(SETTINGS.map((s) => [s.id, s]));

export function useSettings() {
  const settingRefs = reactive(Object.fromEntries(SETTINGS.map((s) => [s.id, s.defaultValue])));
  const activeSettings = ref(Object.fromEntries(SETTINGS.map((s) => [s.id, s.defaultValue])));

  // Copies current live values into the snapshot, called after a successful run.
  function snapshotSettings() {
    activeSettings.value = Object.fromEntries(SETTINGS.map((s) => [s.id, settingRefs[s.id]]));
  }

  // Delegates blur normalisation to the setting's own normalize() method.
  function normalizeSettingValue(settingId: string) {
    const setting = SETTINGS_BY_ID[settingId] as AdvancedSetting<string | number | boolean>;
    if (setting?.normalize) {
      settingRefs[settingId] = setting.normalize(settingRefs[settingId]);
    }
  }

  return {
    // State
    SETTINGS,
    SETTINGS_BY_ID,
    settingRefs,
    activeSettings,
    // Setting class constructors (needed for template instanceof checks)
    CheckboxSetting,
    IntegerSetting,
    TextSetting,
    DropdownSetting,
    // Methods
    snapshotSettings,
    normalizeSettingValue,
  };
}
