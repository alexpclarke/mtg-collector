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
