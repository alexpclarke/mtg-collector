import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compile, Logger } from "sass";

const css = compile("src/ui/styles.scss", {
  loadPaths: ["node_modules"],
  logger: Logger.silent,
}).css;

function declarations(selector: string) {
  return css.split(selector + " {")[1]?.split("}")[0] ?? "";
}

function color(block: string, property: string) {
  const value = block.match(new RegExp(`--${property}:\\s*(#[\\da-f]+);`))?.[1];
  assert.ok(value, `Missing ${property}`);
  return value;
}

function contrast(first: string, second: string) {
  function luminance(hex: string) {
    const channels = hex.slice(1).match(/../g)!.map((channel) => {
      const value = Number.parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }

  const values = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("given the global Sass setup when compiled then it emits bundled Plex fonts and the typography classes used by the template", () => {
  assert.match(css, /font-family: "IBM Plex Sans"/);
  assert.match(css, /font-family: "IBM Plex Mono"/);
  assert.match(css, /src: url\("@ibm\/plex\/IBM-Plex-Sans\/fonts\/split\/woff2\/IBMPlexSans-Regular-Latin1\.woff2"\)/);
  assert.doesNotMatch(css, /url\("~@ibm\/plex/);

  for (const token of ["productive-heading-03", "body-long-01", "body-compact-01", "helper-text-01"]) {
    assert.match(css, new RegExp(`\\.cds--type-${token} \\{\\s*font-size:`));
  }
});

test("given light and dark Carbon themes when primary buttons are enabled then their text meets AA contrast in every state", () => {
  const light = declarations(":root,\n.cds--white,\n.cds--g10");
  const dark = declarations(".cds--g90,\n.cds--g100");
  const lightTokens = declarations(".cds--white");
  const darkTokens = declarations(".cds--g100");

  assert.match(light, /--app-button-text: var\(--cds-text-on-color\)/);
  assert.match(dark, /--app-button-text: var\(--cds-text-inverse\)/);
  assert.match(css, /\.controls-run:not\(:disabled\) \{\s*color: var\(--app-button-text\)/);

  for (const state of ["app-accent", "app-accent-hover", "app-accent-active"]) {
    assert.ok(contrast(color(light, state), color(lightTokens, "cds-text-on-color")) >= 4.5, `Light ${state}`);
    assert.ok(contrast(color(dark, state), color(darkTokens, "cds-text-inverse")) >= 4.5, `Dark ${state}`);
  }
});

test("given the page shell when rendered then the skip link targets focusable content after navigation", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /import "@carbon\/web-components\/es\/components\/skip-to-content\/index\.js"/);
  assert.match(template, /<cds-skip-to-content href="#main-content">/);
  assert.match(template, /id="main-content"[^>]*tabindex="-1"/);
  assert.ok(template.indexOf('class="workflow-steps"') < template.indexOf('id="main-content"'));
  assert.match(css, /\.app-content:focus-visible \{\s*outline: 2px solid var\(--cds-focus\)/);
});

test("given workflow transitions when rendered then Carbon steps and headings provide focus and live status", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /<cds-progress-indicator[\s\S]*:onChange\.prop="onStepChange"/);
  assert.match(template, /<cds-progress-step[\s\S]*:state\.attr="stepState\(step\.number\)"/);
  assert.match(template, /async function navigateToStep\(step\) \{[\s\S]*?currentStep\.value = step;\s*await focusStepHeading\(\);/);
  assert.match(template, /function onStepChange\(event\) \{\s*navigateToStep\(event\.detail\.index \+ 1\);/);
  assert.equal((template.match(/ref="stepHeading" tabindex="-1"/g) ?? []).length, 3);
  assert.match(template, /role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(template, /<cds-inline-notification[\s\S]*kind="error"[\s\S]*role="alert"/);
  assert.match(template, /aria-labelledby="packing-error-title"[\s\S]*id="packing-error-title" slot="title"/);
});

test("given the upload control when keyboard focused then its visible drop zone receives a Carbon focus outline", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(css, /\.controls-upload \.cds--file-container:focus-within \.upload-dropzone \{\s*outline: 2px solid/);
  assert.match(template, /class="upload-copy" aria-live="polite" aria-atomic="true"/);
  assert.match(template, /v-if="file" type="button" class="cds--btn cds--btn--ghost upload-clear" @click="clearFile"/);
});

test("given Upload when a file is selected then matching starts automatically and gating, errors, and retry are exposed", () => {
  const template = readFileSync("src/main.ts", "utf8");
  const run = template.slice(template.indexOf("async function run()"), template.indexOf("return {", template.indexOf("async function run()")));

  assert.match(template, /function selectFile\(nextFile\) \{[\s\S]*?void uploadMatching\.select\(nextFile\)/);
  assert.match(template, /function onFileChange\(event\) \{\s*selectFile\(event\.target\.files/);
  assert.match(template, /function onFileDrop\(event\) \{[\s\S]*?selectFile\(event\.dataTransfer/);
  assert.match(template, /:disabled="loading \|\| uploadMatchState\.status !== 'ready'"/);
  assert.match(template, /v-if="uploadMatchState\.status === 'error'"[\s\S]*?title="Could not match inventory"[\s\S]*?role="alert"/);
  assert.match(template, /@click="retryUploadMatching">Retry matching/);
  assert.doesNotMatch(run, /inventoryMatchCache\.get|parseInventory\(/);
});

test("given Upload when matching finishes then it shows quantities and warns that unmatched cards will not be packed", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /<dl v-if="uploadReview" class="upload-counts">/);
  assert.match(template, /Matched cards[\s\S]*?uploadReview\.matchedCount\.toLocaleString\(\)/);
  assert.match(template, /Unmatched cards[\s\S]*?uploadReview\.unmatchedCount\.toLocaleString\(\)/);
  assert.match(template, /v-if="uploadReview\?\.unmatchedCount"[\s\S]*?class="upload-warning"[\s\S]*?kind="warning"[\s\S]*?title="Unmatched cards will be excluded"/);
  assert.match(css, /\.upload-counts \{\s*display: flex;/);
});

test("given Options when rendered then all settings are in one list and their labels include checkbox guidance", () => {
  const template = readFileSync("src/main.ts", "utf8");
  const options = template.slice(template.indexOf('id="options-heading"'), template.indexOf('class="controls-secondary"', template.indexOf('id="options-heading"')));

  assert.equal((options.match(/<fieldset/g) ?? []).length, 1);
  assert.match(options, /<legend class="cds--visually-hidden">Packing options<\/legend>/);
  assert.match(options, /<ul class="options-list cds--layer-two">/);
  assert.equal((options.match(/<li>/g) ?? []).length, 5);
  assert.equal((options.match(/class="cds--visually-hidden"/g) ?? []).length, 3);
  assert.equal((options.match(/class="option-checkbox-tile"/g) ?? []).length, 2);
  assert.equal((options.match(/class="option-checkbox-state"/g) ?? []).length, 2);
  assert.match(options, /<cds-number-input[\s\S]*label="Box capacity"/);
  assert.doesNotMatch(options, /helper-text=/);
  assert.doesNotMatch(options, /resolve-scryfall/);
  assert.match(css, /\.cds--layer-two \{/);
});

test("given the Options list when resizing then it uses one column below large and two equal columns with a wide gutter above", () => {
  assert.match(css, /\.options-list \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 2rem;/);
  assert.match(css, /@media \(min-width: 66rem\) \{\s*\.options-list \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.options-list > li \{\s*display: grid;\s*min-width: 0;/);
});

test("given Options tiles when rendered then each has a labeled information toggletip", () => {
  const template = readFileSync("src/main.ts", "utf8");
  const options = template.slice(template.indexOf('id="options-heading"'), template.indexOf('class="controls-secondary"', template.indexOf('id="options-heading"')));

  assert.equal((options.match(/<OptionHelp /g) ?? []).length, 5);
  assert.equal((options.match(/label="More about /g) ?? []).length, 5);
  assert.match(options, /id="box-capacity-help" label="More about box capacity"/);
  assert.match(options, /:text="optionDescriptions\['box-capacity'\]"/);
  assert.match(css, /\.option-help \{\s*position: absolute;\s*inset-block-start: 0\.5rem;\s*inset-inline-end: 0\.5rem;/);
});

test("given Output when rendered then chart segments are buttons and only foreign boxes duplicate their tab stop", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /<button\s+v-for="\(s, idx\) in box\.sets"[\s\S]*:tabindex="isForeignBoxLabel\(box\.label\) \? 0 : -1"[\s\S]*aria-haspopup="dialog"/);
  assert.match(template, /class="code-link cds--link"[\s\S]*:aria-label="\(s\.name \|\| formatSetCode\(s\.code\)\)/);
  assert.match(template, /id="segment-tooltip"[\s\S]*role="tooltip"[\s\S]*@mouseenter="onSegmentTooltipEnter"[\s\S]*@mouseleave="onSegmentTooltipLeave"/);
  assert.match(template, /:aria-describedby="isHoveredSegment\(i, idx\) \? 'segment-tooltip' : undefined"/);
  assert.match(css, /\.segment-tooltip-floating \{[\s\S]*?pointer-events: auto;/);
  assert.match(css, /\.code-link:hover,\s*\.active-code-link \{\s*color: var\(--cds-link-primary-hover\);/);
  assert.doesNotMatch(css, /var\(--set-code-color/);
});

test("given Output set codes when hovered or focused then their link color meets AA contrast in light and dark themes", () => {
  const light = declarations(":root,\n.cds--white,\n.cds--g10");
  const dark = declarations(".cds--g90,\n.cds--g100");
  const lightTokens = declarations(".cds--white");
  const darkTokens = declarations(".cds--g100");

  assert.ok(contrast(color(light, "app-accent-hover"), color(lightTokens, "cds-layer-01")) >= 4.5);
  assert.ok(contrast(color(dark, "app-accent-hover"), color(darkTokens, "cds-layer-01")) >= 4.5);
});

test("given Output when rendered then summary tiles are removed while the box breakdown and set-code spacing remain", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.doesNotMatch(template, /class="metrics"|class="metric-card|TOTAL INVENTORY|STORAGE PLAN|BOX CAPACITY/);
  assert.doesNotMatch(css, /\.metrics|\.metric-card|\.metric-kicker|\.metric-value|\.metric-footnote/);
  assert.match(template, /class="box-list-heading"[\s\S]*Box breakdown[\s\S]*\{\{ boxCount \}\}/);
  assert.match(css, /\.codes \{[\s\S]*?padding: 0\.75rem;/);
});

test("given an all-unmatched plan when rendered then Output explains the empty result and links to the current Upload review", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /activePlanHasOnlyUnmatched\.value = matching\.matched\.length === 0 && matching\.unmatched\.length > 0/);
  assert.match(template, /v-if="activePlanHasOnlyUnmatched"[\s\S]*?All cards in this inventory were unmatched and excluded from boxes/);
  assert.match(template, /v-if="hasCurrentPlan"[\s\S]*?@click="navigateToStep\(1\)">Review unmatched cards on Upload/);
  assert.match(template, /v-else class="cds--type-body-long-01">No boxes were created from this inventory/);
});

test("given Upload review rows when rendered then the table is open by default, scrolls inside a labeled region, and linked names are native anchors", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /const reviewOpen = ref\(true\)/);
  assert.match(template, /v-if="currentStep === 1 && uploadReview\?\.unmatchedCards\.length"/);
  assert.doesNotMatch(template, /v-if="currentStep === 3 &&/);
  assert.match(template, /v-for="m in uploadReview\.unmatchedCards"/);
  assert.match(template, /aria-controls="review-list-content"/);
  assert.match(template, /class="missing-table-scroll" role="region" aria-label="Unmatched cards table" :tabindex="reviewOpen \? 0 : -1"/);
  assert.match(template, /<component :is="m\.scryfallId \? 'a' : 'span'"[\s\S]*:target="m\.scryfallId \? '_blank' : undefined"[\s\S]*@click\.stop/);
  assert.doesNotMatch(template, /:tabindex="m\.scryfallId \? 0 : undefined"/);
  assert.doesNotMatch(template, /:tabindex="card\.scryfallId \? 0 : undefined"/);
  assert.match(css, /\.missing-table-scroll \{\s*max-width: 100%;\s*min-width: 0;\s*overflow-x: auto;/);
  assert.match(css, /#review-list-content \{\s*padding-inline-end: 0;/);
});

test("given a nested set dialog when open then the outer box is inert and hidden from assistive technology", () => {
  const template = readFileSync("src/main.ts", "utf8");

  assert.match(template, /ref="boxModalEl"[\s\S]*:aria-modal="selectedSetInfo \? undefined : 'true'"[\s\S]*:aria-hidden="selectedSetInfo \? 'true' : undefined"[\s\S]*:inert="Boolean\(selectedSetInfo\)"/);
  assert.match(template, /function openSet\(setInfo\) \{\s*setTrigger = document\.activeElement;/);
});
