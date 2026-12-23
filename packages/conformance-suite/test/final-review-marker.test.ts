// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv from "ajv/dist/2020.js";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { finalReviewMarkerError } from "../src/harness/browser/final-review-marker.ts";
import { type PageCommand, runCommands, stageOwnerFinalReview } from "../src/harness/browser/owner-pages.ts";

test("final-review structure belongs only to one top-level marker on a review-changing task", () => {
  const marker = ["final-review"];
  for (const task of ["approve", "narrow", "set-expiry", "set-language"]) {
    assert.equal(finalReviewMarkerError(task, [["click", "id", "continue"], marker]), undefined);
  }
  for (const task of ["show", "deny", "choose-accounts", "sign-in"]) {
    assert.match(finalReviewMarkerError(task, [marker]) ?? "", /owner-choice task/u);
    assert.equal(finalReviewMarkerError(task, [["click", "id", "next"]]), undefined);
  }
  assert.match(finalReviewMarkerError("narrow", [marker, marker]) ?? "", /only once/u);
  assert.match(finalReviewMarkerError("narrow", [["final-review", "extra"]]) ?? "", /takes no arguments/u);
  assert.match(finalReviewMarkerError("narrow", [["each", "fixture", "item", [marker]]]) ?? "", /top-level/u);
});

test("the kit schema accepts exactly one argumentless marker on an owner-choice task", () => {
  const schema = JSON.parse(readFileSync(new URL("../schema/adapter-parameters-3.schema.json", import.meta.url), "utf8")) as { $id: string };
  const ajv = new Ajv({ strict: false });
  ajv.addSchema(schema);
  const pages = ajv.compile({ $ref: `${schema.$id}#/properties/pages` });
  const task = (name: string, commands: readonly unknown[]) => [{ task: name, match: "{as}/review/*", commands }];
  const mark = ["final-review"];
  assert.equal(pages(task("narrow", [["click", "id", "continue"], mark, ["click", "id", "allow"]])), true);
  assert.equal(pages(task("approve", [["click", "id", "continue"], mark, ["click", "id", "allow"]])), true);
  assert.equal(pages(task("set-language", [mark, mark])), false);
  assert.equal(pages(task("set-expiry", [["final-review", "extra"]])), false);
  assert.equal(pages(task("deny", [mark])), false);
  assert.equal(pages(task("narrow", [["each", "decision.dropFields", "item", [mark]]])), false);
});

test("the legacy command runner refuses an unsplit final-review task before observing or acting on the page", async () => {
  let observed = false;
  const page = { url: async () => { observed = true; return "https://fixture.invalid/review"; } } as unknown as BrowserPage;
  const raw = [["click", "id", "continue"], ["final-review"], ["click", "id", "allow"]];
  await assert.rejects(
    runCommands(page, raw as unknown as readonly PageCommand[], new Set(["https://fixture.invalid"]), {}, {}),
    /requires a separate final review/u
  );
  assert.equal(observed, false);
});

function fakeReview() {
  const origin = "https://fixture.invalid";
  let url = `${origin}/review/start`;
  let documentEpoch = 1;
  let didReturn = false;
  let cookies = "fixture-session=one; form=a";
  const calls: string[] = [];
  const page = {
    url: async () => url,
    cookieHeader: async () => cookies,
    pressing: () => undefined, loadedSincePress: () => false, waitForLoadAfterPress: async () => undefined, waitForLoad: async () => undefined,
    html: async () => "<p>Fixture review</p>",
    onEvent: () => () => undefined,
    send: async () => undefined,
    evaluate: async (expression: string) => {
      if (expression === "performance.timeOrigin") return documentEpoch;
      if (expression.includes(".click()") && expression.includes("continue-choice")) {
        calls.push("continue");
        url = `${origin}/review/final`;
        documentEpoch += 1;
      }
      if (expression.includes(".click()") && expression.includes("allow-choice")) {
        calls.push("allow");
        didReturn = true;
      }
      if (expression.includes("#final-summary")) {
        calls.push("show");
        return { found: true, text: "One field" };
      }
      return true;
    },
  } as unknown as BrowserPage;
  const prefix: PageCommand = ["click", "id", "continue-choice"];
  const allow: PageCommand = ["click", "id", "allow-choice"];
  const options = {
    page, origins: new Set([origin]), returned: () => didReturn, secrets: {}, values: {},
    script: [
      { match: `${origin}/review/*`, task: "narrow", commands: [prefix, ["final-review"] as const, allow] },
      { match: `${origin}/review/*`, task: "show", commands: [["capture", "summary", "#final-summary", "text"] as const] },
    ],
  };
  return { options, calls, prefix, allow, replaceDocument: () => { documentEpoch += 1; }, setCookies: (value: string) => { cookies = value; } };
}

test("a marked choice reads the second page and stops short of Allow", async () => {
  const { options, calls } = fakeReview();
  const staged = await stageOwnerFinalReview(options, "narrow");
  assert.equal(staged?.outcome.kind, "awaiting-decision");
  assert.deepEqual(calls, ["continue", "show"]);
  assert.equal(staged?.outcome.ran.at(-1)?.captured?.summary?.text, "One field");
  assert.equal((await staged?.resume?.())?.kind, "returned");
  assert.deepEqual(calls, ["continue", "show", "allow"]);
  assert.equal((await staged?.resume?.())?.kind, "stuck");
  assert.deepEqual(calls, ["continue", "show", "allow"]);
});

test("a staged continuation does not click in a replacement document at the same address", async () => {
  const { options, calls, replaceDocument } = fakeReview();
  const staged = await stageOwnerFinalReview(options, "narrow");
  assert.equal(staged?.outcome.kind, "awaiting-decision");
  replaceDocument();
  assert.equal((await staged?.resume?.())?.kind, "stuck");
  assert.deepEqual(calls, ["continue", "show"]);
});

test("a replaced form cookie leaves the owner signed in, and a replaced session does not", async () => {
  const outcomeAfter = async (cookies: string, name?: string) => {
    const { options, setCookies } = fakeReview();
    const staged = await stageOwnerFinalReview(options, "narrow", name);
    setCookies(cookies);
    return (await staged?.resume?.())?.kind;
  };
  assert.equal(await outcomeAfter("form=b; fixture-session=one", "fixture-session"), "returned");
  assert.equal(await outcomeAfter("form=a; fixture-session=two", "fixture-session"), "stuck");
  assert.equal(await outcomeAfter("form=a", "fixture-session"), "stuck");
  assert.equal(await outcomeAfter("form=b; fixture-session=one"), "stuck");
  assert.equal(await outcomeAfter("form=a; fixture-session=one"), "returned");
});

test("an unmarked legacy task keeps the same click order and a stage does not play it", async () => {
  const { options, calls, prefix, allow } = fakeReview();
  const legacy = { ...options, script: [{ ...options.script[0]!, commands: [prefix, allow] }] };
  assert.equal(await stageOwnerFinalReview(legacy, "narrow"), undefined);
  assert.deepEqual(calls, []);
  await runCommands(legacy.page, legacy.script[0]!.commands, legacy.origins, {}, {});
  assert.deepEqual(calls, ["continue", "allow"]);
});
