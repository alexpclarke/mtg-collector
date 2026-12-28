import test from "node:test";
import assert from "node:assert/strict";
import { resetRunOutputRefs, applyRunFailure, canNavigateWorkflowStep, workflowStepState, toRunErrorMessage, createInventoryMatchCache } from "../../src/ui/run-state.ts";

function ref(value) {
  return { value };
}

test("given prior run output state when resetting outputs then stale boxes and review data are cleared", () => {
  // Setup
  const refs = {
    boxes: ref([{ label: "2020", totalCount: 100, sets: [] }]),
    missingEditionList: ref([{ name: "Card" }]),
    missingEditionTotal: ref(7),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
  };

  // Exercise
  resetRunOutputRefs(refs);

  // Verify
  assert.deepEqual(refs.boxes.value, []);
  assert.deepEqual(refs.missingEditionList.value, []);
  assert.equal(refs.missingEditionTotal.value, 0);
  assert.equal(refs.selectedBoxIndex.value, null);
  assert.equal(refs.selectedSetInfo.value, null);
  assert.equal(refs.hoveredSegment.value, null);
});

test("given a run failure when applying failure state then outputs are cleared and error message is set", () => {
  // Setup
  const refs = {
    boxes: ref([{ label: "2020", totalCount: 100, sets: [] }]),
    missingEditionList: ref([{ name: "Card" }]),
    missingEditionTotal: ref(7),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
    error: ref(""),
  };

  // Exercise
  applyRunFailure(refs, new Error("network down"));

  // Verify
  assert.deepEqual(refs.boxes.value, []);
  assert.deepEqual(refs.missingEditionList.value, []);
  assert.equal(refs.missingEditionTotal.value, 0);
  assert.equal(refs.selectedBoxIndex.value, null);
  assert.equal(refs.selectedSetInfo.value, null);
  assert.equal(refs.hoveredSegment.value, null);
  assert.equal(refs.error.value, "network down");
});

test("given a previous plan when a rebuild fails then the output is preserved and transient selections are cleared", () => {
  const boxes = [{ label: "2020", totalCount: 100, sets: [] }];
  const refs = {
    boxes: ref(boxes),
    missingEditionList: ref([{ name: "Card" }]),
    missingEditionTotal: ref(7),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
    error: ref(""),
  };

  applyRunFailure(refs, new Error("Failed to fetch ./data/sets.json.gz: 503"), { preserveOutput: true });

  assert.equal(refs.boxes.value, boxes);
  assert.deepEqual(refs.missingEditionList.value, [{ name: "Card" }]);
  assert.equal(refs.missingEditionTotal.value, 7);
  assert.equal(refs.selectedBoxIndex.value, null);
  assert.equal(refs.selectedSetInfo.value, null);
  assert.equal(refs.hoveredSegment.value, null);
  assert.equal(refs.error.value, "Could not load the Scryfall data. Check your connection and try again.");
});

test("given a previous plan when inputs change then output remains navigable and completed steps retain their state", () => {
  assert.equal(canNavigateWorkflowStep(1, false, true), true);
  assert.equal(canNavigateWorkflowStep(2, false, true), false);
  assert.equal(canNavigateWorkflowStep(3, false, true), true);
  assert.equal(canNavigateWorkflowStep(3, true, false), false);
  assert.equal(workflowStepState(1, 2, true, true), "complete");
  assert.equal(workflowStepState(2, 2, true, true), "current");
  assert.equal(workflowStepState(3, 2, true, true), "complete");
  assert.equal(workflowStepState(3, 1, true, false), "incomplete");
});

test("given a packing error when displaying it then network failures are explained and validation errors stay specific", () => {
  assert.equal(toRunErrorMessage(new TypeError("Failed to fetch")), "Could not load the Scryfall data. Check your connection and try again.");
  assert.equal(toRunErrorMessage(new Error("Box capacity must be a positive number.")), "Box capacity must be a positive number.");
});

test("given repeated builds when only packing options change then matching is reused for the same file and matching setting", async () => {
  const cache = createInventoryMatchCache<number>();
  let matches = 0;
  const match = async () => ++matches;

  assert.equal(await cache.get("file", true, match), 1);
  assert.equal(await cache.get("file", true, match), 1);
  assert.equal(await cache.get("file", false, match), 2);
  assert.equal(await cache.get("another-file", false, match), 3);
  assert.equal(matches, 3);
});

test("given a failed match when retrying then the cache does not keep the rejection", async () => {
  const cache = createInventoryMatchCache<number>();
  const failure = new Error("matching failed");

  await assert.rejects(cache.get("file", true, async () => { throw failure; }), failure);
  assert.equal(await cache.get("file", true, async () => 2), 2);
});

test("given a clear while matching when an older request settles then it cannot replace a newer cached result", async () => {
  const cache = createInventoryMatchCache<number>();
  let resolveOld: (_value: number) => void = () => {};
  const old = cache.get("old", true, () => new Promise((resolve) => { resolveOld = resolve; }));
  const sameOld = cache.get("old", true, async () => 99);
  assert.equal(sameOld, old);

  cache.clear();
  assert.equal(await cache.get("new", true, async () => 2), 2);
  resolveOld(1);
  assert.equal(await old, 1);
  assert.equal(await cache.get("new", true, async () => 99), 2);
});
