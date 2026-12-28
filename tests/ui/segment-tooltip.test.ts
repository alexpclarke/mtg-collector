import test from "node:test";
import assert from "node:assert/strict";
import { createSegmentTooltipVisibility } from "../../src/ui/segment-tooltip.ts";

const first = { boxIndex: 0, segmentIndex: 0 };
const second = { boxIndex: 0, segmentIndex: 1 };
const waitForClose = () => new Promise((resolve) => setTimeout(resolve, 20));

test("given a hovered segment when the pointer moves onto its tooltip then it stays open until the pointer leaves both", async () => {
  let closed = 0;
  const tooltip = createSegmentTooltipVisibility(() => { closed++; }, 5);

  assert.equal(tooltip.enter(first, "pointer"), true);
  tooltip.leave(first, "pointer");
  tooltip.enterTooltip();
  await waitForClose();
  assert.equal(closed, 0);

  tooltip.leaveTooltip();
  await waitForClose();
  assert.equal(closed, 1);
});

test("given a focused segment when focus moves away then it closes unless the pointer is still on the same segment", async () => {
  let closed = 0;
  const tooltip = createSegmentTooltipVisibility(() => { closed++; }, 5);

  tooltip.enter(first, "focus");
  tooltip.enter(first, "pointer");
  tooltip.leave(first, "focus");
  await waitForClose();
  assert.equal(closed, 0);

  tooltip.leave(first, "pointer");
  await waitForClose();
  assert.equal(closed, 1);
});

test("given Escape dismisses a hovered segment when it remains hovered then it does not reopen until it is left or another segment is entered", async () => {
  let closed = 0;
  const tooltip = createSegmentTooltipVisibility(() => { closed++; }, 5);

  tooltip.enter(first, "pointer");
  tooltip.dismiss();
  assert.equal(closed, 1);
  assert.equal(tooltip.enter(first, "pointer"), false);
  await waitForClose();
  assert.equal(closed, 1);

  assert.equal(tooltip.enter(second, "pointer"), true);
  tooltip.leave(first, "pointer");
  await waitForClose();
  assert.equal(closed, 1);

  tooltip.leave(second, "pointer");
  await waitForClose();
  assert.equal(closed, 2);
  assert.equal(tooltip.enter(first, "pointer"), true);
});

test("given an open tooltip when the output is reset then pending close work cannot dismiss a later segment", async () => {
  let closed = 0;
  const tooltip = createSegmentTooltipVisibility(() => { closed++; }, 5);

  tooltip.enter(first, "pointer");
  tooltip.leave(first, "pointer");
  tooltip.reset();
  tooltip.enter(second, "focus");
  await waitForClose();

  assert.equal(closed, 0);
  tooltip.leave(second, "focus");
  await waitForClose();
  assert.equal(closed, 1);
});
