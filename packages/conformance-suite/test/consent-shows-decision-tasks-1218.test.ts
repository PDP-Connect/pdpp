// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { playOwner, type PageDecision } from "../src/harness/browser/owner-pages.ts";
import { finalConsentProblem } from "../src/harness/journey/authorization-journey.ts";
import { SuiteStepError } from "../src/harness/published-failure.ts";

const origin = "https://owner.example";
const url = `${origin}/consent`;
const html = '<main data-source-id="src">Share <b>notes</b> from src</main>';

async function decide(decision: PageDecision | "none", visibleAfterChoice: string) {
  const events: string[] = [];
  let prepared = false;
  let returned = false;
  const page = {
    url: async () => url,
    html: async () => html,
    onEvent: () => () => undefined,
    waitForLoad: async () => undefined,
    evaluate: async (script: string) => {
      if (script.endsWith(" !== null")) return true;
      if (script.includes('getElementById("prepare").click()')) {
        prepared = true;
        events.push("prepare");
        return;
      }
      if (script.includes('getElementById("commit").click()')) {
        returned = true;
        events.push("commit");
        return;
      }
      if (script.includes("const bindings =")) {
        events.push("read");
        return { html, visible: prepared ? visibleAfterChoice : "Initial view" };
      }
      if (script === "document.body ? document.body.innerText : ''") return "";
      throw new Error("Unexpected browser evaluation");
    },
  } as unknown as BrowserPage;
  const outcome = await playOwner({
    decision,
    page,
    returned: () => returned,
    origins: new Set([origin]),
    secrets: {},
    values: {},
    script: [
      { task: "show", match: url, commands: [["wait", "id", "commit"]] },
      ...(decision === "none"
        ? []
        : [{ task: decision, match: url, commands: [["click", "id", "prepare"], ["click", "id", "commit"]] } as const]),
    ],
    ...(decision !== "deny" && {
      decisionEvidence: { streams: ["notes"], check: (observed) => {
        const problem = finalConsentProblem(observed, ["notes"], "src", "src");
        if (problem !== undefined) throw new SuiteStepError(problem);
      } },
    }),
  });
  return { outcome, events };
}

for (const task of ["approve", "narrow", "set-expiry", "set-language", "elect-identifier", "approve-as-grantor"] as const) {
  it(`checks the visible decision page immediately before ${task} commits`, async () => {
    const { outcome, events } = await decide(task, "Share notes from src");
    assert.equal(outcome.kind, "returned");
    assert.deepEqual(events, ["prepare", "read", "commit"]);
  });
}

it("does not click the final approval if a stream appears only in markup", async () => {
  const { outcome, events } = await decide("approve", "Share something from src");
  assert.equal(outcome.kind, "stuck");
  assert.match(outcome.reason, /did not show a label for every requested stream/u);
  assert.deepEqual(events, ["prepare", "read"]);
});

it("runs denial without requiring evidence for an approval", async () => {
  const { outcome, events } = await decide("deny", "Nothing shown");
  assert.equal(outcome.kind, "returned");
  assert.deepEqual(events, ["prepare", "commit"]);
});

it("does not treat a display task as a decision", async () => {
  const { outcome, events } = await decide("none", "Share notes from src");
  assert.equal(outcome.kind, "awaiting-decision");
  assert.deepEqual(events, []);
});
