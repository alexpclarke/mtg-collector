# Design Principles

Follow these principles when making development decisions in this project.

## 1. Keep core business logic independent from UI and external services

- Domain code (packing, parsing, sorting) must live in plain TypeScript modules, decoupled from frameworks and integrations.
- Domain modules (`src/domain/**`) must not import from `src/ui` or `src/services`; enforce this boundary with lint rules where practical, not just code review.
- UI code handles rendering, state orchestration, and user interaction only.
- Service code handles external integrations (e.g. Scryfall) only.

## 2. Prefer Carbon-first UI decisions

- Default to IBM Carbon components, tokens, and interaction patterns.
- Prefer Carbon spacing, typography, and color tokens over custom styling.
- Treat deviations from Carbon as explicit, justified tradeoffs, not accidental drift.
- Apply these rules to UI changes in `src/main.ts`, `src/ui/**`, and `index.html`. Keep business logic in `src/domain/**`.
- This project uses Vue 3 with `@carbon/web-components` and `@carbon/styles`, not `@carbon/react`. Check the versions in `package.json` before relying on examples; use Vue-compatible bindings and events for Web Components and import the component modules used.
- Use the `carbon-builder` skill when available. For unfamiliar Carbon components, props, events, imports, icons, tokens, or accessibility patterns, consult the project’s `carbon-mcp` server (`code_search` or `docs_search`) before implementing; do not guess. If it is unavailable, check the pinned installed packages and official documentation when possible, and state what could not be verified. Do not silently substitute a different library or invent an API.
- Prefer Carbon tokens and Sass modules for spacing, typography, color, layering, and breakpoints. Use existing Carbon component styles and accessibility behavior before adding custom CSS; if a deviation is necessary, explain why in the change summary and preserve keyboard access, focus behavior, accessible names, and theme contrast.
- For UI changes, run `npm run typecheck` and `npm run build`, plus relevant tests when available. Use local linting and a browser check when practical; Carbon MCP is a reference, not a replacement for these checks. Do not send sensitive source, inventory data, or credentials to hosted tools; use public documentation queries or sanitized examples only.

## 3. Follow idiomatic modern Vue and TypeScript conventions

- Use `<script setup>` with the Composition API for all Vue components; do not use the Options API.
- Never use `any`. Use `unknown` plus explicit narrowing (type guards, validation) instead, including at boundaries that parse external input (CSV rows, Scryfall JSON).
- Use TypeScript to improve safety, clarity, and maintainability, not just satisfy the compiler.
- Treat non-idiomatic patterns as conscious, justified exceptions.

## 4. Test business behavior, not just implementation

- Follow framework-neutral xUnit conventions with the project's `node:test` runner; do not introduce xUnit.net or language-specific testing APIs.
- Structure tests as Given/When/Then, corresponding to Arrange/Act/Assert, and keep each test focused on one behavior and outcome.
- Use descriptive names that identify the scenario and expected result.
- Keep tests independent. Set up mutable state and mocks per test, and restore globals or other shared state during cleanup.
- Assert observable behavior rather than implementation details.
- Use table-driven cases for related inputs when they improve coverage without obscuring each case's intent.
- Generally follow the guidance in Gerard Meszaros's *xUnit Test Patterns: Refactoring Test Code*, applying patterns when they improve test clarity, reliability, or maintainability without adding unnecessary abstraction.
- Prioritize tests for packing rules, parsing outcomes, sorting behavior, and edge cases.
- Weight test effort toward domain logic over thin UI wiring.
- Use coverage as a signal, not a goal.

## 5. Normalize input data to Scryfall conventions before applying business logic

- Translate external input into Scryfall-aligned names, set codes, and identifiers via `src/domain/sets.ts` (`normalizeInventorySet`, `normalizeSetName`) before any other domain logic runs.
- Use a single canonical representation once data enters the domain layer.
- Do not spread format-translation rules across packing, sorting, or other downstream logic.

## 6. Use descriptive names throughout the codebase

- Prefer names that communicate business meaning over implementation detail.
- Avoid abbreviations, acronyms, and single-letter variable names.
- Never shorten a name if it reduces clarity.

## 7. Prefer established design patterns when they fit the problem

- Prefer well-known patterns (including Gang of Four patterns) over inventing custom approaches, when they clarify responsibilities and collaboration.
- Use patterns to simplify reasoning, not to add ceremony.
- Apply patterns intentionally; do not force them where they don't fit.

## 8. Handle errors loudly and explicitly

- Domain and service code should throw clear, descriptive errors for invalid or unexpected input (malformed CSV rows, missing Scryfall data) rather than silently defaulting or swallowing failures.
- UI code should catch these errors at the boundary and surface them to the user clearly.
- Do not use silent fallbacks that hide bad data or broken assumptions.

## 9. Design for large datasets from the start

- Packing, sorting, and parsing logic should scale to large inventories and the full Scryfall card/set dataset without significant slowdown.
- Prefer indexed lookups (e.g. maps keyed by id) over repeated linear scans.
- Treat performance regressions on large datasets as bugs, not acceptable tradeoffs.
