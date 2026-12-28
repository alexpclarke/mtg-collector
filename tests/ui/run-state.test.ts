import test from "node:test";
import assert from "node:assert/strict";
import { resetRunOutputRefs, applyRunFailure, canNavigateWorkflowStep, workflowStepState, toRunErrorMessage, createInventoryMatchCache, createUploadMatching } from "../../src/ui/run-state.ts";
import type { UploadMatchingState } from "../../src/ui/run-state.ts";

function ref(value) {
  return { value };
}

test("given prior run output state when resetting outputs then stale boxes and transient selections are cleared", () => {
  // Setup
  const refs = {
    boxes: ref([{ label: "2020", totalCount: 100, sets: [] }]),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
  };

  // Exercise
  resetRunOutputRefs(refs);

  // Verify
  assert.deepEqual(refs.boxes.value, []);
  assert.equal(refs.selectedBoxIndex.value, null);
  assert.equal(refs.selectedSetInfo.value, null);
  assert.equal(refs.hoveredSegment.value, null);
});

test("given a run failure when applying failure state then outputs are cleared and error message is set", () => {
  // Setup
  const refs = {
    boxes: ref([{ label: "2020", totalCount: 100, sets: [] }]),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
    error: ref(""),
  };

  // Exercise
  applyRunFailure(refs, new Error("network down"));

  // Verify
  assert.deepEqual(refs.boxes.value, []);
  assert.equal(refs.selectedBoxIndex.value, null);
  assert.equal(refs.selectedSetInfo.value, null);
  assert.equal(refs.hoveredSegment.value, null);
  assert.equal(refs.error.value, "network down");
});

test("given a previous plan when a rebuild fails then the output is preserved and transient selections are cleared", () => {
  const boxes = [{ label: "2020", totalCount: 100, sets: [] }];
  const refs = {
    boxes: ref(boxes),
    selectedBoxIndex: ref(2),
    selectedSetInfo: ref({ code: "abc" }),
    hoveredSegment: ref({ boxIndex: 1 }),
    error: ref(""),
  };

  applyRunFailure(refs, new Error("Failed to fetch ./data/sets.json.gz: 503"), { preserveOutput: true });

  assert.equal(refs.boxes.value, boxes);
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

test("given repeated builds when only packing options change then matching is reused for the same file", async () => {
  const cache = createInventoryMatchCache<number>();
  let matches = 0;
  const match = async () => ++matches;

  assert.equal(await cache.get("file", match), 1);
  assert.equal(await cache.get("file", match), 1);
  assert.equal(await cache.get("another-file", match), 2);
  assert.equal(matches, 2);
});

test("given a failed match when retrying then the cache does not keep the rejection", async () => {
  const cache = createInventoryMatchCache<number>();
  const failure = new Error("matching failed");

  await assert.rejects(cache.get("file", async () => { throw failure; }), failure);
  assert.equal(await cache.get("file", async () => 2), 2);
});

test("given a clear while matching when an older request settles then it cannot replace a newer cached result", async () => {
  const cache = createInventoryMatchCache<number>();
  let resolveOld: (_value: number) => void = () => {};
  const old = cache.get("old", () => new Promise((resolve) => { resolveOld = resolve; }));
  const sameOld = cache.get("old", async () => 99);
  assert.equal(sameOld, old);

  cache.clear();
  assert.equal(await cache.get("new", async () => 2), 2);
  resolveOld(1);
  assert.equal(await old, 1);
  assert.equal(await cache.get("new", async () => 99), 2);
});

test("given a selected file when upload matching starts then loading and ready states are published", async () => {
  const states: UploadMatchingState<number>[] = [];
  const upload = createUploadMatching<string, number>(async (input) => input.length, (state) => states.push(state));

  await upload.select("inventory");

  assert.deepEqual(states, [{ status: "loading" }, { status: "ready", result: 9 }]);
});

test("given failed upload matching when retrying then the same input is matched again", async () => {
  const states: UploadMatchingState<number>[] = [];
  let attempts = 0;
  const upload = createUploadMatching<string, number>(async (input) => {
    attempts++;
    if (attempts === 1) throw new TypeError("Failed to fetch");
    return input.length;
  }, (state) => states.push(state));

  await upload.select("inventory");
  assert.deepEqual(states[states.length - 1], { status: "error", message: "Could not load the Scryfall data. Check your connection and try again." });

  await upload.retry();
  assert.deepEqual(states[states.length - 1], { status: "ready", result: 9 });
  assert.equal(attempts, 2);
});

test("given an older upload match when another file is selected then its completion cannot replace the newer result", async () => {
  const states: UploadMatchingState<string>[] = [];
  let resolveOld: (_value: string) => void = () => {};
  const upload = createUploadMatching<string, string>((input) => input === "old"
    ? new Promise((resolve) => { resolveOld = resolve; })
    : Promise.resolve(input), (state) => states.push(state));

  const old = upload.select("old");
  await upload.select("new");
  resolveOld("old");
  await old;

  assert.deepEqual(states, [{ status: "loading" }, { status: "loading" }, { status: "ready", result: "new" }]);
});

test("given a ready upload when a new file is selected then the previous result is cleared before the new match completes", async () => {
  const states: UploadMatchingState<string>[] = [];
  let resolveNew: (_value: string) => void = () => {};
  const upload = createUploadMatching<string, string>((input) => input === "old"
    ? Promise.resolve(input)
    : new Promise((resolve) => { resolveNew = resolve; }), (state) => states.push(state));

  await upload.select("old");
  const pending = upload.select("new");
  assert.deepEqual(states[states.length - 1], { status: "loading" });
  resolveNew("new");
  await pending;

  assert.deepEqual(states, [{ status: "loading" }, { status: "ready", result: "old" }, { status: "loading" }, { status: "ready", result: "new" }]);
});

test("given removal during a pending match when it fails then the idle state is preserved and retry has no input", async () => {
  const states: UploadMatchingState<string>[] = [];
  let rejectOld: (_error: Error) => void = () => {};
  const upload = createUploadMatching<string, string>(() => new Promise((_resolve, reject) => { rejectOld = reject; }), (state) => states.push(state));

  const pending = upload.select("old");
  await upload.select(null);
  rejectOld(new Error("failed"));
  await pending;
  await upload.retry();

  assert.deepEqual(states, [{ status: "loading" }, { status: "idle" }]);
});
