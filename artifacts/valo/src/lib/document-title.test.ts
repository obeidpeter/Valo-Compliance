import assert from "node:assert/strict";
import { test } from "node:test";
import { holdDocumentTitle } from "./document-title";

type FakeTitle = { textContent: string };

test("holdDocumentTitle prepends a title inside document.head when metadata streamed only into document.body", () => {
  const previousDocument = globalThis.document;
  const previousObserver = globalThis.MutationObserver;

  const headTitles: FakeTitle[] = [];
  let bodyTitle = "Page unavailable or private — Valo";
  let observerCallback: (() => void) | undefined;
  let observedTarget: unknown;
  let disconnected = false;

  const fakeHead = {
    querySelector(selector: string) {
      return selector === "title" ? (headTitles[0] ?? null) : null;
    },
    prepend(el: FakeTitle) {
      headTitles.unshift(el);
    },
  };

  class FakeMutationObserver {
    constructor(cb: () => void) {
      observerCallback = cb;
    }
    observe(target: unknown) {
      observedTarget = target;
    }
    disconnect() {
      disconnected = true;
    }
  }

  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    value: FakeMutationObserver,
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      head: fakeHead,
      createElement(tag: string) {
        assert.equal(tag, "title");
        return { textContent: "" };
      },
      get title() {
        return headTitles[0]?.textContent ?? bodyTitle;
      },
      set title(value: string) {
        if (headTitles[0]) headTitles[0].textContent = value;
        else bodyTitle = value;
      },
    },
  });

  try {
    const release = holdDocumentTitle("Create account — Valo");
    assert.equal(observedTarget, fakeHead);
    assert.equal(headTitles.length, 1, "created a dedicated <title> inside document.head");
    assert.equal(document.title, "Create account — Valo");

    // Mutating a streamed <title> in document.body cannot override document.head's title.
    bodyTitle = "Page unavailable or private — Valo";
    assert.equal(document.title, "Create account — Valo");

    // If Next.js hoists or overwrites a <title> inside document.head, the observer restores it.
    headTitles.unshift({ textContent: "Page unavailable or private — Valo" });
    assert.equal(document.title, "Page unavailable or private — Valo");
    observerCallback?.();
    assert.equal(document.title, "Create account — Valo");

    release();
    assert.equal(disconnected, true);
  } finally {
    Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
    Object.defineProperty(globalThis, "MutationObserver", { configurable: true, value: previousObserver });
  }
});
