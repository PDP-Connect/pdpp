// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import userEvent from "@testing-library/user-event";
import { JSDOM } from "jsdom";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CopyMono } from "./copy-mono";

interface BrowserGlobals {
  dom: JSDOM;
  host: HTMLDivElement;
  restore: () => void;
  root: Root;
}

let browser: BrowserGlobals | undefined;

const noop = () => false;

function globalValue(name: string, dom: JSDOM, windowObject: Record<string, unknown>) {
  if (name === "window" || name === "self") {
    return dom.window;
  }
  if (name === "document") {
    return dom.window.document;
  }
  if (name === "IS_REACT_ACT_ENVIRONMENT") {
    return true;
  }
  return windowObject[name];
}

function installBrowserGlobals(): BrowserGlobals {
  const dom = new JSDOM("<!doctype html><html data-theme=dark><body></body></html>", {
    url: "http://localhost/",
  });
  const style = dom.window.document.createElement("style");
  // shell.css shows the menu button only at <=860px, and jsdom does not re-evaluate @media on resize.
  // jsdom >= 30.1.2 refuses to focus display:none elements, so apply the mobile rule explicitly.
  style.textContent = `${readFileSync(new URL("./shell.css", import.meta.url), "utf8")}\n.rr-menu-btn { display: inline-flex; }`;
  dom.window.document.head.append(style);
  const host = dom.window.document.createElement("div");
  dom.window.document.body.append(host);

  const globalObject = globalThis as Record<string, unknown>;
  const windowObject = dom.window as unknown as Record<string, unknown>;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  dom.window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion: reduce"),
      media: query,
      onchange: null,
      addListener: noop,
      removeListener: noop,
      addEventListener: noop,
      removeEventListener: noop,
      dispatchEvent() {
        return false;
      },
    }) as MediaQueryList;
  dom.window.requestAnimationFrame = (callback: FrameRequestCallback) =>
    dom.window.setTimeout(() => callback(Date.now()), 0);
  dom.window.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id);
  const globals = [
    "window",
    "self",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Text",
    "Event",
    "KeyboardEvent",
    "MouseEvent",
    "CustomEvent",
    "MutationObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "IS_REACT_ACT_ENVIRONMENT",
  ];
  for (const name of globals) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalObject, name));
    Object.defineProperty(globalObject, name, {
      configurable: true,
      value: globalValue(name, dom, windowObject),
      writable: true,
    });
  }

  const restore = () => {
    browser = undefined;
    for (const [name, descriptor] of previous) {
      if (descriptor === undefined) {
        delete globalObject[name];
      } else {
        Object.defineProperty(globalObject, name, descriptor);
      }
    }
    dom.window.close();
  };

  const root = createRoot(host);
  browser = { dom, host, restore, root };
  return browser;
}

async function settle() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function app(children: ReactNode) {
  return createElement(PathnameContext.Provider, { value: "/" }, children);
}

// Tab moves focus after user.tab() resolves, so poll for the element the caller asserts next.
async function pressTab(user: ReturnType<typeof userEvent.setup>, expected: Element, options?: { shift?: boolean }) {
  await user.tab(options);
  const deadline = Date.now() + 1000;
  while (expected.ownerDocument.activeElement !== expected) {
    assert.ok(Date.now() < deadline, "Tab did not move focus to the expected element within 1000 ms");
    // biome-ignore lint/performance/noAwaitInLoops: each poll must yield to the event loop before the next check.
    await settle();
  }
}

afterEach(async () => {
  if (!browser) {
    return;
  }
  await act(async () => browser?.root.unmount());
  browser.restore();
});

test("mobile drawer opens as a named dialog, traps focus, and restores the trigger", async () => {
  const { host } = installBrowserGlobals();
  const currentBrowser = browser;
  assert.ok(currentBrowser);
  const user = userEvent.setup({ delay: null, document: currentBrowser.dom.window.document });
  const { RecordroomShell } = await import("./shell-frame.tsx");
  act(() => {
    currentBrowser.root.render(
      app(createElement(RecordroomShell, null, createElement("button", { type: "button" }, "Outside action")))
    );
  });

  const trigger = host.querySelector<HTMLButtonElement>(".rr-menu-btn");
  assert.ok(trigger);
  trigger.focus();
  act(() => trigger.click());
  await settle();

  const dialog = currentBrowser.dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.getAttribute("aria-label"), "Primary navigation");
  assert.equal(currentBrowser.dom.window.document.activeElement?.closest('[role="dialog"]'), dialog);

  const dialogStyle = currentBrowser.dom.window.getComputedStyle(dialog);
  assert.equal(dialogStyle.position, "fixed");
  assert.equal(dialogStyle.left, "0px");
  assert.equal(dialogStyle.top, "0px");
  assert.equal(dialogStyle.right, "auto");
  assert.equal(dialogStyle.maxWidth, "none");
  assert.equal(dialogStyle.zIndex, "71");
  assert.equal(dialogStyle.transform, "none");

  const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close navigation"]');
  assert.ok(close);
  const firstNavItem = dialog.querySelector<HTMLAnchorElement>('.rr-nav-item[href="/"]');
  assert.ok(firstNavItem);
  const themeToggle = dialog.querySelector<HTMLButtonElement>(".rr-side__theme");
  assert.ok(themeToggle);
  const outside = host.querySelector<HTMLButtonElement>(".rr-content button");
  assert.ok(outside);
  assert.equal(outside.closest('[role="dialog"]'), null);

  close.focus();
  await settle();
  assert.equal(currentBrowser.dom.window.document.activeElement, close);
  await pressTab(user, themeToggle, { shift: true });
  assert.equal(currentBrowser.dom.window.document.activeElement, themeToggle);
  assert.equal(currentBrowser.dom.window.document.activeElement?.closest('[role="dialog"]'), dialog);

  close.focus();
  await settle();
  assert.equal(currentBrowser.dom.window.document.activeElement, close);
  await pressTab(user, firstNavItem);
  assert.equal(currentBrowser.dom.window.document.activeElement, firstNavItem);
  assert.equal(currentBrowser.dom.window.document.activeElement?.closest('[role="dialog"]'), dialog);

  themeToggle.focus();
  await settle();
  assert.equal(currentBrowser.dom.window.document.activeElement, themeToggle);
  await pressTab(user, close);
  assert.equal(currentBrowser.dom.window.document.activeElement, close);
  assert.equal(currentBrowser.dom.window.document.activeElement?.closest('[role="dialog"]'), dialog);
  assert.notEqual(currentBrowser.dom.window.document.activeElement, outside);

  act(() => {
    dialog.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });
  await settle();
  assert.equal(currentBrowser.dom.window.document.querySelector('[role="dialog"]'), null);
  assert.equal(currentBrowser.dom.window.document.activeElement, trigger);
});

test("backdrop and close button dismiss the drawer", async () => {
  const { host } = installBrowserGlobals();
  const currentBrowser = browser;
  assert.ok(currentBrowser);
  const { RecordroomShell } = await import("./shell-frame.tsx");
  act(() => {
    currentBrowser.root.render(app(createElement(RecordroomShell, null, createElement("p", null, "Content"))));
  });

  const trigger = host.querySelector<HTMLButtonElement>(".rr-menu-btn");
  assert.ok(trigger);
  act(() => trigger.click());
  await settle();

  const backdrop = currentBrowser.dom.window.document.querySelector<HTMLElement>(".rr-drawer-overlay");
  assert.ok(backdrop);
  act(() => {
    backdrop.click();
  });
  await settle();
  assert.equal(currentBrowser.dom.window.document.querySelector('[role="dialog"]'), null);

  act(() => trigger.click());
  await settle();
  const close = currentBrowser.dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Close navigation"]');
  assert.ok(close);
  act(() => {
    close.click();
  });
  await settle();
  assert.equal(currentBrowser.dom.window.document.querySelector('[role="dialog"]'), null);
});

for (const fixture of ["denied", "unavailable"] as const) {
  test(`CopyMono does not claim success when clipboard is ${fixture}`, async () => {
    const { root, host, dom } = installBrowserGlobals();
    let attempts = 0;
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value:
        fixture === "denied"
          ? {
              writeText: () => {
                attempts += 1;
                return Promise.reject(new Error("synthetic clipboard denial"));
              },
            }
          : undefined,
    });
    await act(async () => root.render(createElement(CopyMono, { text: "fixture-id", feedbackMs: 1000 })));
    const button = host.querySelector("button");
    assert.ok(button);
    // biome-ignore lint/suspicious/useAwait: async act flushes the microtasks the click schedules
    await act(async () => {
      button.click();
    });
    assert.equal(button.textContent, "fixture-id");
    assert.equal(attempts, fixture === "denied" ? 1 : 0);
  });
}

function deferredClipboard(dom: JSDOM) {
  const writes: string[] = [];
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        writes.push(text);
        return pending;
      },
    },
  });
  return { writes, resolve };
}

test("CopyMono does not show copied for a changed identifier after a late write", async () => {
  const { root, host, dom } = installBrowserGlobals();
  const clipboard = deferredClipboard(dom);
  await act(async () => root.render(createElement(CopyMono, { text: "fixture-a" })));
  const button = host.querySelector("button");
  assert.ok(button);
  // biome-ignore lint/suspicious/useAwait: async act flushes the microtasks the click schedules
  await act(async () => {
    button.click();
  });
  await act(async () => root.render(createElement(CopyMono, { text: "fixture-b" })));
  // biome-ignore lint/suspicious/useAwait: async act flushes the microtasks the click schedules
  await act(async () => {
    clipboard.resolve();
  });
  assert.deepEqual(clipboard.writes, ["fixture-a"]);
  assert.equal(button.textContent, "fixture-b");
});

test("CopyMono ignores a clipboard write that resolves after unmount", async (t) => {
  const { root, host, dom } = installBrowserGlobals();
  const clipboard = deferredClipboard(dom);
  const feedbackMs = 1234;
  const timeouts = t.mock.method(globalThis, "setTimeout");
  const consoleErrors = t.mock.method(console, "error");
  await act(async () => root.render(createElement(CopyMono, { text: "fixture-a", feedbackMs })));
  const button = host.querySelector("button");
  assert.ok(button);
  // biome-ignore lint/suspicious/useAwait: async act flushes the microtasks the click schedules
  await act(async () => {
    button.click();
  });
  await act(async () => root.render(null));
  // biome-ignore lint/suspicious/useAwait: async act flushes the microtasks the click schedules
  await act(async () => {
    clipboard.resolve();
  });
  assert.deepEqual(clipboard.writes, ["fixture-a"]);
  assert.equal(host.querySelector("button"), null);
  assert.equal(
    timeouts.mock.calls.filter((call) => call.arguments[1] === feedbackMs).length,
    0,
    "a stale completion must not schedule state feedback"
  );
  assert.equal(consoleErrors.mock.callCount(), 0);
});
