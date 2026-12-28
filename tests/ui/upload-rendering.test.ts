import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

const source = readFileSync("src/main.ts", "utf8");

function section(start: string, end: string) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1);
  assert.notEqual(endIndex, -1);
  return source.slice(startIndex, end.startsWith("</") ? endIndex + end.length : endIndex);
}

const upload = section('<section v-if="currentStep === 1"', '<section v-else-if="currentStep === 2"');
const options = section('<section v-else-if="currentStep === 2"', '<section v-if="currentStep === 3"').replace("v-else-if=", "v-if=");
const review = section('<section v-if="currentStep === 1 && uploadReview', "</section>");
const emptyOutput = section('<div v-if="!boxes.length" class="results-empty', "</div>");

function render(template: string, context: Record<string, unknown>) {
  const app = createSSRApp({
    template,
    setup: () => context,
    components: { OptionHelp: { render: () => null } },
  });
  app.config.compilerOptions.isCustomElement = (tag) => tag.startsWith("cds-");
  return renderToString(app);
}

const uploadContext = {
  currentStep: 1,
  file: { name: "inventory.csv" },
  loading: false,
  isFileDragOver: false,
  uploadHint: "Matching complete. Ready to continue.",
  uploadMatchState: { status: "ready" },
  uploadReview: { matchedCount: 2, unmatchedCount: 3 },
  onFileDragOver: () => {},
  onFileDragLeave: () => {},
  onFileDrop: () => {},
  onFileChange: () => {},
  clearFile: () => {},
  retryUploadMatching: () => {},
  navigateToStep: () => {},
};

test("given Upload matching states when rendered then only a ready file enables continuing and errors expose retry", async () => {
  const ready = await render(upload, uploadContext);
  assert.match(ready, /Matched cards<\/dt><dd[^>]*>2<\/dd>/);
  assert.match(ready, /Unmatched cards<\/dt><dd[^>]*>3<\/dd>/);
  assert.match(ready, /title="Unmatched cards will be excluded"/);
  assert.doesNotMatch(ready, /controls-run"[^>]*disabled/);

  const loading = await render(upload, { ...uploadContext, uploadMatchState: { status: "loading" }, uploadHint: "Matching cards with Scryfall...", uploadReview: null });
  assert.match(loading, /Matching cards with Scryfall/);
  assert.match(loading, /controls-run"[^>]*disabled/);
  assert.doesNotMatch(loading, /upload-counts/);

  const failure = await render(upload, {
    ...uploadContext,
    uploadMatchState: { status: "error", message: "access denied" },
    uploadHint: "Matching failed.",
    uploadReview: null,
  });
  assert.match(failure, /Could not match inventory/);
  assert.match(failure, /subtitle="access denied"/);
  assert.match(failure, /Retry matching/);
  assert.match(failure, /controls-run"[^>]*disabled/);
});

test("given unmatched review data when rendered then the table is visible only on Upload and keeps native linked names", async () => {
  const context = {
    currentStep: 1,
    uploadReview: {
      unmatchedCount: 3,
      unmatchedCards: [{ name: "Unknown", edition: "Unknown", language: "English", code: "", reason: "Missing edition code", count: 3, collectorNumber: "9", scryfallId: "card-id" }],
      resolutionSummary: "Resolved 0 review cards",
    },
    reviewOpen: true,
    buildScryfallCardUrl: () => "https://scryfall.com/card/card-id",
    openExternalLink: () => {},
  };

  const html = await render(review, context);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /3x/);
  assert.match(html, /<a[^>]*href="https:\/\/scryfall\.com\/card\/card-id"[^>]*>Unknown<\/a>/);
  assert.match(html, /Missing edition code/);
  assert.equal(await render(review, { ...context, currentStep: 3 }), "<!---->");
});

test("given an all-unmatched plan when rendered then the empty Output links back only for the current file", async () => {
  const context = { boxes: [], activePlanHasOnlyUnmatched: true, hasCurrentPlan: true, navigateToStep: () => {} };

  const current = await render(emptyOutput, context);
  assert.match(current, /All cards in this inventory were unmatched and excluded from boxes/);
  assert.match(current, /Review unmatched cards on Upload/);

  const stale = await render(emptyOutput, { ...context, hasCurrentPlan: false });
  assert.match(stale, /All cards in this inventory were unmatched and excluded from boxes/);
  assert.doesNotMatch(stale, /Review unmatched cards on Upload/);
  assert.match(await render(emptyOutput, { ...context, activePlanHasOnlyUnmatched: false }), /Go back to review the file or adjust your options/);
});

test("given Options when rendered then Scryfall matching cannot be disabled", async () => {
  const html = await render(options, {
    currentStep: 2,
    settingRefs: { "start-at-1993": true, "packing-strategy": "optimized", "separate-foreign": true, "native-language": "English" },
    optionDescriptions: {},
    languageOptions: ["English"],
    boxCapacityInput: "1100",
    hasCurrentPlan: false,
    canRun: true,
    loading: false,
    error: "",
    normalizeBoxCapacity: () => {},
    onBoxCapacityInput: () => {},
    run: () => {},
  });

  assert.equal((html.match(/<cds-tile/g) ?? []).length, 5);
  assert.doesNotMatch(html, /resolve-scryfall|Resolve collector numbers/);
});
