// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a resource server that serves data for a page cursor or changes_since token it must refuse (Core 2413,
// "malformed or unrecognized, or used with a different grant, owner scope, or query context") passes the suite. The case
// sends the three refusals to the target under test: a malformed cursor, a cursor issued for another grant of the same
// test owner, and a cursor reused with another stream or filter. Each must be 400 `invalid_cursor` of type
// `invalid_request_error`. A 429 or 5xx decides nothing.

// biome-ignore-all lint/suspicious/useAwait: The scripted fronts implement async request handlers.
// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import { runOnStandIn, through } from "./fixtures/resource-fault-matrix.ts";

const CASE_ID = "8.16-8/invalid-cursor-refusals";
const invalidCursor = RESOURCE_CASES.find(({ caseId }) => caseId === CASE_ID);

function theCase() {
  assert.ok(invalidCursor, `${CASE_ID} is registered with the resource family`);
  return invalidCursor;
}

test("the case asserts the 8.16-8 record and nothing else", () => {
  assert.deepEqual(
    theCase().requirements.map(({ id }) => id),
    ["8.16-8"]
  );
});

test("a conforming resource server refuses every foreign cursor and passes", async () => {
  const result = await runOnStandIn(theCase());
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("a server that serves a cursor under another filter fails, and only this case fails", async () => {
  const fault: ResourceFault = "8.16-8";
  const results = await Promise.all(RESOURCE_CASES.map((testCase) => runOnStandIn(testCase, fault)));
  assert.deepEqual(
    results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId),
    [CASE_ID],
    JSON.stringify(results.filter(({ outcome }) => outcome !== "pass").map(({ caseId, outcome }) => [caseId, outcome]))
  );
});

type Edit = Parameters<typeof through>[1];

/** The conforming stand-in behind a front that rewrites one kind of request, as a defective server would. */
async function frontedOutcome(edit: Edit) {
  const peer = await startResourceStandIn();
  const front = await through(peer, edit);
  try {
    return await collapsedFamilyCase(theCase(), { families: { resources: front.family } });
  } finally {
    await front.close();
    await peer.close();
  }
}

test("a server that ignores a malformed cursor and serves the first page fails", async () => {
  const result = await frontedOutcome({
    url: (url) => {
      if (url.searchParams.get("cursor") === "not-a-cursor") {
        url.searchParams.delete("cursor");
      }
      return url;
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a server that honors a cursor under another grant fails (the page-context fault)", async () => {
  const result = await runOnStandIn(theCase(), "RS-21a");
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

for (const status of [429, 503]) {
  test(`an HTTP ${status} in place of a refusal decides nothing`, async () => {
    const result = await frontedOutcome({
      request: (url) =>
        url.searchParams.get("cursor") === "not-a-cursor"
          ? new Response(JSON.stringify({ error: { code: "api_error", type: "api_error", message: "busy" } }), {
              status,
            })
          : undefined,
    });
    assert.equal(result.outcome, "inconclusive", JSON.stringify(result));
  });
}

test("the fault's failure names the filter leg and no other", async () => {
  const result = await runOnStandIn(theCase(), "8.16-8");
  assert.equal(result.outcome, "fail");
  const text = JSON.stringify(result);
  assert.match(text, /a page cursor under an owner filter/u);
  assert.doesNotMatch(text, /malformed|another grant|another stream|other fields/u);
});

test("a server that refuses the optional owner exact filter is judged on the legs it offers", async () => {
  const peer = await startResourceStandIn();
  const front = await through(peer, {
    request: (url) =>
      [...url.searchParams.keys()].some((key) => key.startsWith("filter["))
        ? new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_request" } }), {
            status: 400,
          })
        : undefined,
  });
  try {
    const result = await collapsedFamilyCase(theCase(), { families: { resources: front.family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});
