import test from "node:test";
import assert from "node:assert/strict";
import { trapModalFocus } from "../../src/ui/dom.ts";

test("given focus on a modal root when tabbing then focus stays inside the dialog in either direction", () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  let active = null;
  const first = { hasAttribute: () => false, getAttribute: () => null, focus: () => { active = first; } };
  const last = { hasAttribute: () => false, getAttribute: () => null, focus: () => { active = last; } };
  const container = {
    querySelectorAll: () => [first, last],
    contains: (element) => element === first || element === last,
  };
  const root = { querySelector: () => container };
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    get: () => ({ activeElement: active }),
  });

  try {
    for (const [shiftKey, expected] of [[false, first], [true, last]]) {
      active = root;
      let prevented = false;
      trapModalFocus({ key: "Tab", shiftKey, currentTarget: root, preventDefault: () => { prevented = true; } });
      assert.equal(active, expected);
      assert.equal(prevented, true);
    }
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
