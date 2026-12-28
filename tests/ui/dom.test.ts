import test from "node:test";
import assert from "node:assert/strict";
import { listenForOptionHelpEscape, trapModalFocus } from "../../src/ui/dom.ts";

test("given option help opened by hover when Escape is pressed elsewhere then it is dismissed without affecting other keys or closed tips", () => {
  const document = new EventTarget();
  let open = false;
  let dismissals = 0;
  const stopListening = listenForOptionHelpEscape(document, () => open, () => {
    open = false;
    dismissals++;
  });
  const keydown = (key: string) => document.dispatchEvent(Object.assign(new Event("keydown"), { key }));

  try {
    keydown("Escape");
    open = true;
    keydown("Enter");
    assert.equal(open, true);
    assert.equal(dismissals, 0);

    keydown("Escape");
    assert.equal(open, false);
    assert.equal(dismissals, 1);

    keydown("Escape");
    assert.equal(dismissals, 1);

    open = true;
    stopListening();
    keydown("Escape");
    assert.equal(open, true);
    assert.equal(dismissals, 1);
  } finally {
    stopListening();
  }
});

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
