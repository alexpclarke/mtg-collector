# Box Packer

[![CI](https://github.com/alexpclarke/mtg-collector/actions/workflows/ci.yml/badge.svg)](https://github.com/alexpclarke/mtg-collector/actions/workflows/ci.yml)
[![Deploy to GitHub Pages](https://github.com/alexpclarke/mtg-collector/actions/workflows/deploy.yml/badge.svg)](https://github.com/alexpclarke/mtg-collector/actions/workflows/deploy.yml)
[![Scryfall data updated](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Falexpclarke.github.io%2Fmtg-collector%2Fdata%2Fdata-updated-at.json&query=%24.updatedAt&label=scryfall%20data%20updated)](https://alexpclarke.github.io/mtg-collector/)

A browser-based Vue app for matching MTG inventory CSV data against Scryfall and packing matched cards into box groups.

## Requirements

- Node.js 24+ (latest LTS; for tests and build scripts)
- A modern browser

## Project Layout

- `index.html` - App entry page
- `src/main.ts` - App composition and Vue template
- `src/domain/` - Pure business logic (parsing, packing, sorting, sets, language)
- `src/domain/inventory.ts` - CSV ingestion and the two-list parsing result types
- `src/services/inventory.ts` - CSV-only parsing API; Scryfall operations are wired internally
- `src/services/scryfall.ts` - Scryfall fetch/cache helpers
- `src/ui/run-state.ts` - Run/reset failure-state helpers
- `src/ui/styles.scss` - App styles source (Sass)
- `scripts/build.js` - Scryfall data sync script (`public/data/` output)
- `tests/domain/` - Domain-level unit tests
- `tests/ui/` - UI state and Vue template-rendering tests
- `tests/resources/` - CSV fixture resources (gitignored)

## Install

This project uses npm-managed frontend dependencies (including Carbon styles).

Install all dependencies:

```bash
npm ci
```

### Carbon guidance in Copilot

The repository includes Carbon-first UI instructions in `.github/copilot-instructions.md` and a hosted Carbon MCP configuration in `.mcp.json`. The connection is for design-system reference; it is not required to install, build, or run the app.

1. Open this repository in VS Code and select **Copilot** in the chat session target.
2. Open the Command Palette (`Shift+Cmd+P` on macOS) and run **Chat: Open Customizations**. Open **MCP Servers** and check for `carbon-mcp`. If it is missing, use **MCP: Add Server**, choose **HTTP**, enter `https://mcp.carbondesignsystem.com/mcp`, name it `carbon-mcp`, and choose the workspace destination if offered.
3. Review the server trust prompt and sign in with your IBMid when asked. Each contributor authenticates separately; never commit tokens or session IDs.
4. Start a new chat and ask: `Use Carbon MCP to find the official Web Components documentation for cds-checkbox and show the Vue event binding. Do not change files.` Expand the tool call to confirm it used `carbon-mcp` and returned documentation. A plausible answer without a tool call does not verify the connection.
5. IBM's Carbon Builder skill is installed in this repository under `.agents/skills/carbon-builder/`, with its source and revision recorded in `skills-lock.json`. Restart VS Code if needed and check **Chat: Open Customizations > Skills** for `carbon-builder`. To install it globally for your other local Copilot projects too, run `npx skills add https://github.com/carbon-design-system/carbon-mcp/tree/main/public/skills/carbon-builder -g -a github-copilot`.

The MCP supplies live reference data; the skill guides when to look it up and how to apply it. Project instructions still apply without the skill. When using a hosted tool, ask for public documentation or send sanitized examples only, never private source, inventory data, or credentials. Check results against the versions pinned in `package.json` and run the project checks; MCP guidance does not replace tests or a browser check.

The app uses Carbon Web Components and Sass; keep `@carbon/styles` aligned with the version required by `@carbon/web-components`. Global setup lives in `src/ui/styles.scss`: it emits the Carbon type utility classes (for example, `cds--type-productive-heading-03`), loads self-hosted IBM Plex, and provides the responsive CSS grid. The page shell uses full-width grid columns; the options screen nests its own grid. The skip link targets the workflow content after the navigation.

## Run Locally

Start the Vite dev server:

```bash
npm run dev
```

Then open the URL printed in the terminal.

## Test

Run all unit tests:

```bash
npm test
```

Run TypeScript and lint checks separately:

```bash
npm run typecheck
npm run lint
```

Current tests cover:

- Collector and review sorting behavior
- Oversized set chunking behavior
- Inventory matching, cached regrouping, and unmatched-card packing
- Upload loading, errors, retry, and stale-request handling
- Rendered Upload, Options, and Output states
- Run output reset and failure behavior

## Build / Compile

Generate a static `dist/` output:

```bash
npm run build
```

Preview built output locally:

```bash
npm run preview
```

Clean build output:

```bash
npm run clean
```

Vite bundles and minifies all TypeScript, compiles Sass, and produces content-hashed assets in `dist/`.

### Scryfall data

Scryfall bulk data files (sets + card index) are not bundled — they live in `public/data/` and are synced separately:

```bash
npm run sync:data
```

## CI/CD

- `.github/workflows/ci.yml` runs on push to `main` and pull requests:
	- `npm ci`
	- `npm run lint`
	- `npm test`
	- `npm run build`
- `.github/workflows/deploy.yml` deploys to GitHub Pages using official Pages actions:
	- Triggered after CI completes successfully on `main`
	- Also supports manual `workflow_dispatch`
	- Uploads `dist/` as a Pages artifact and publishes with `actions/deploy-pages`

## Usage

1. Open the app.
2. Choose an inventory CSV file. Matching starts automatically; wait for it to finish before continuing. Upload shows matched and unmatched card counts plus details for unmatched cards. If matching fails, retry or choose another file.
3. Continue to Options and set box capacity.
4. Click Build packing plan. Unmatched cards are excluded from boxes.

The step navigation lets you return to Upload or Options. Matching results stay available when navigating back to Upload for the same file; changing packing options does not reread the CSV or repeat Scryfall lookups. After a successful run, Output remains available if you change the file or settings; it shows the previous plan until you rebuild it. A failed rebuild preserves that previous plan. If every card is unmatched, Output confirms that no boxes were created and links back to Upload for the current file.

The parser accepts only the CSV. It returns two lists: normalized individual matched cards and the original unmatched CSV rows. Packing receives the matched list and owns grouping and packing options:

```ts
const { matched, unmatched } = await parseInventory(file);
const boxes = packInventoryCards(matched, boxCapacity, packingOptions);
```

The app will:

- Parse CSV rows
- Fetch Scryfall set metadata and cache card ID resolutions in browser localStorage
- Always attempt Scryfall ID-based resolution
- Produce packed boxes and show unmatched cards on Upload

## Notes

- Scryfall cache is stored in browser localStorage, not in repository JSON files.
- Matched and unmatched totals use positive `Tradelist Count` values, not distinct CSV rows or the separate `Count` column.
- CSV files under `tests/resources/` are ignored by git.
