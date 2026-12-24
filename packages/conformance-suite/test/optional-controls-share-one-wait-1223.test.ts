// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A page that lacks several optional controls costs the owner one wait, not one for each. A control the page draws a
// moment after another one appeared, or after a press, is still found and used.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { OPTIONAL_MS, PAGE_TAKES_ONE_CHOICE, runCommands } from "../src/harness/browser/owner-pages.ts";

const URL = "http://127.0.0.1:1/review";

/** A stand-in page on which each control appears at its own time after the start, or after another control was pressed. */
function pageWith(shows: Readonly<Record<string, { readonly afterMs: number; readonly pressed?: string }>>) {
  const pressed = new Map<string, number>();
  const start = Date.now();
  const shown = (name: string) => {
    const rule = shows[name];
    if (!rule) return false;
    const from = rule.pressed === undefined ? start : pressed.get(rule.pressed);
    return from !== undefined && Date.now() - from >= rule.afterMs;
  };
  const page = {
    evaluate: async (script: string) => {
      const name = /querySelector\("#([a-z0-9-]+)"\)/u.exec(script)?.[1] ?? "";
      if (script.endsWith(".click()")) {
        pressed.set(name, Date.now());
        return undefined;
      }
      return shown(name);
    },
    pressing: () => undefined,
    url: async () => URL,
  } as unknown as BrowserPage;
  return { page, pressed };
}

const optional = (name: string) => ["click", "css", `#${name}`, "if-offered"] as const;
const run = async (page: BrowserPage, commands: readonly unknown[]) => {
  const startedAt = Date.now();
  await runCommands(page, commands as never, new Set(["http://127.0.0.1:1"]), {}, {});
  return Date.now() - startedAt;
};

test("four optional controls the page lacks cost one wait", async () => {
  const { page, pressed } = pageWith({});
  const took = await run(page, ["a", "b", "c", "d"].map(optional));
  assert.ok(took >= OPTIONAL_MS && took < OPTIONAL_MS * 2, `took ${took} ms`);
  assert.equal(pressed.size, 0);
});

test("an optional control is found that the page draws shortly after a slow one, or after a press", async () => {
  const slow = pageWith({ list: { afterMs: OPTIONAL_MS + 500 }, choice: { afterMs: OPTIONAL_MS + 1_300 } });
  await run(slow.page, [["wait", "css", "#list", 10], optional("choice")]);
  assert.deepEqual([...slow.pressed.keys()], ["choice"]);

  const opened = pageWith({ summary: { afterMs: 0 }, field: { afterMs: 700, pressed: "summary" } });
  await run(opened.page, [optional("missing"), ["click", "css", "#summary"], optional("field")]);
  assert.deepEqual([...opened.pressed.keys()], ["summary", "field"]);
});

test("a page that keeps one of two chosen radio buttons is not sent with the wrong choice; checkboxes and one radio are", async () => {
  const pageOf = (type: "radio" | "checkbox") => {
    const checked = new Set<string>();
    let sent = false;
    const page = {
      evaluate: async (script: string) => {
        const name = /querySelector\("#([a-z0-9-]+)"\)/u.exec(script)?.[1] ?? "";
        if (script.endsWith(".click()")) {
          if (name === "continue") sent = true;
          else {
            if (type === "radio") checked.clear();
            checked.add(name);
          }
          return undefined;
        }
        if (script.includes("disabled:")) return { checked: checked.has(name), disabled: false };
        if (script.endsWith('.type === "radio"')) return type === "radio";
        if (script.endsWith(".checked === false")) return !checked.has(name);
        if (script.endsWith(".checked === true")) return checked.has(name);
        return true;
      },
      pressing: () => undefined,
      url: async () => URL,
    } as unknown as BrowserPage;
    return { page, sent: () => sent };
  };
  const choose = (...names: string[]) => [...names.map((name) => ["check", "css", `#${name}`]), ["click", "css", "#continue"]];
  const two = pageOf("radio");
  await assert.rejects(run(two.page, choose("a", "b")), (error: Error) => error.message.includes(PAGE_TAKES_ONE_CHOICE));
  assert.equal(two.sent(), false);
  for (const [type, names] of [["radio", ["a"]], ["checkbox", ["a", "b"]]] as const) {
    const fine = pageOf(type);
    await run(fine.page, choose(...names));
    assert.equal(fine.sent(), true);
  }
});
