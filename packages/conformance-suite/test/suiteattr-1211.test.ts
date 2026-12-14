// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two answers a product may give that the suite used to turn into "not run": the owner review refusing a selection below a
// required minimum with 400 access_denied (AS-30d, Core 1250 and 6.15-12), and the authorization server refusing a grant
// over two instances of one stream with unsupported_instance_fan_in (7-1398-7; Core 1398 does not oblige fan-in).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationOwnerChoice } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const UNMET_MINIMUM_CASE = "AS-30d/authorization-family-unmet-minimum-is-access-denied";

/** A selection the owner narrows below the required minimum: the minimum field dropped, or the time minimum cut. */
const belowMinimum = (choice?: AuthorizationOwnerChoice): boolean => {
  const chosen = choice?.streams?.[FIXTURE.stream];
  return (
    !!chosen &&
    ((Array.isArray(chosen.fields) && !chosen.fields.includes(FIXTURE.minimum)) ||
      chosen.timeRange?.since === "2026-01-11")
  );
};

/** A product whose owner review refuses a below-minimum selection itself, with the given 400 answer. */
function reviewRefusing(error: string) {
  const stand = createAuthorizationStandIn();
  const review: NonNullable<typeof stand.review> = (location, choice) =>
    belowMinimum(choice)
      ? Promise.reject(new ProductAnswer("authorization.review", { status: 400, body: { error } }))
      : (stand.review?.(location, choice) ?? Promise.resolve(null));
  return new Proxy(stand, { get: (target, name) => (name === "review" ? review : Reflect.get(target, name)) });
}

async function unmetMinimum(authorization: ReturnType<typeof createAuthorizationStandIn>) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === UNMET_MINIMUM_CASE);
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  return Object.fromEntries(results.map((row) => [row.caseId.split("@").at(-1), row]));
}

test("AS-30d: the owner review answering 400 access_denied to a below-minimum selection passes AS-30d and 6.15-12", async () => {
  const byRecord = await unmetMinimum(reviewRefusing("access_denied"));
  for (const id of ["AS-30d", "6.15-12"]) {
    assert.equal(legacyOutcomeName(byRecord[id]?.outcome), "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("AS-30d: the owner review answering a below-minimum selection with another error code is not a pass", async () => {
  const byRecord = await unmetMinimum(reviewRefusing("invalid_authorization_details"));
  for (const id of ["AS-30d", "6.15-12"]) {
    assert.notEqual(legacyOutcomeName(byRecord[id]?.outcome), "pass", `${id}: ${JSON.stringify(byRecord[id])}`);
    assert.notEqual(legacyOutcomeName(byRecord[id]?.outcome), "fail", `${id}: ${JSON.stringify(byRecord[id])}`);
  }
});

test("AS-30d: the owner review answering 400 invalid_request is not run, naming the owner's narrowing", async () => {
  const byRecord = await unmetMinimum(reviewRefusing("invalid_request"));
  for (const id of ["AS-30d", "6.15-12"]) {
    assert.notEqual(legacyOutcomeName(byRecord[id]?.outcome), "pass", id);
    assert.notEqual(legacyOutcomeName(byRecord[id]?.outcome), "fail", id);
    assert.match(JSON.stringify(byRecord[id]), /owner's narrowing is the subject/u, id);
  }
});

const FAN_IN_CASE = "7-1398-7/fan-in-requires-explicit-handles";

/** A product that issues grants over one instance of a stream and refuses a grant over two with the named code. */
async function fanInRun(options: { readonly refuseFanIn: boolean; readonly fault?: "7-1398-7" }) {
  const candidate = RESOURCE_CASES.find((item) => item.caseId === FAN_IN_CASE);
  assert.ok(candidate);
  const peer = await startResourceStandIn();
  try {
    if (options.fault) {
      peer.fault(options.fault);
    }
    const grant: typeof peer.grant = (selections) =>
      options.refuseFanIn && selections.some(({ instanceIds }) => instanceIds.length > 1)
        ? Promise.reject(
            new ProductAnswer("authorization.review", { status: 400, body: { error: "unsupported_instance_fan_in" } })
          )
        : peer.grant(selections);
    const family = new Proxy(peer, { get: (target, name) => (name === "grant" ? grant : Reflect.get(target, name)) });
    return (await runFamilyAssertions(candidate, { families: { resources: family } })).find(
      (item) => item.caseId === FAN_IN_CASE
    );
  } finally {
    await peer.close();
  }
}

test("7-1398-7: a product that refuses fan-in is judged on each instance's own grant and passes, citing Core 1398", async () => {
  const result = await fanInRun({ refuseFanIn: true });
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
  assert.match(JSON.stringify(result), /unsupported_instance_fan_in/u);
  assert.match(JSON.stringify(result), /Multiple handles authorize fan-in only when explicitly listed/u);
});

test("7-1398-7: a product that refuses fan-in but serves an unlisted instance still fails", async () => {
  const result = await fanInRun({ refuseFanIn: true, fault: "7-1398-7" });
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
});

test("7-1398-7: a product that offers fan-in is judged on the broad grant as before", async () => {
  assert.equal((await fanInRun({ refuseFanIn: false }))?.outcome, "pass");
  assert.equal((await fanInRun({ refuseFanIn: false, fault: "7-1398-7" }))?.outcome, "fail");
});
