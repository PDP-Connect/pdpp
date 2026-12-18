// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Consent review display: the Core records that the final owner review must show, and the cases that decide them.
//
// A user of the suite reads one verdict per record. Before this change these display records had no case, so the
// report said "suite gap" for each of them. Each record below is now cited by a case whose one exchange observes it,
// and each seeded fault makes that case fail while the stand-in with no fault passes.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { CASE_JUDGEMENTS } from "../src/tests/case-judgements.ts";

const ATTRIBUTED = "AS-7a/authorization-family-attributed-claims-and-requester-display";
const LOCALIZED = "AS-34a/authorization-family-localized-display-binding";
const PURPOSE = "AS-6a/authorization-family-extension-purpose";

// Each closed record, with the case whose exchange decides it.
const CLOSED: readonly (readonly [string, string])[] = [
  ["6.R1029-1", ATTRIBUTED],
  ["6.R1034-2", ATTRIBUTED],
  ["6.R1053-1", ATTRIBUTED],
  ["6.5-5", ATTRIBUTED],
  ["7-1379-5", ATTRIBUTED],
  ["7-1379-7", ATTRIBUTED],
  ["6.R1080-1", LOCALIZED],
  ["6.5-5", LOCALIZED],
  ["6.R1091-2", PURPOSE],
];

// Each seeded fault, with every case it must flip to fail. A fault fails the cases that cite it and no others.
const FAULTS: readonly (readonly [AuthorizationFault, readonly string[], string])[] = [
  ["6.R1029-1", [ATTRIBUTED], "6.R1029-1"],
  ["6.R1034-2", [ATTRIBUTED], "6.R1034-2"],
  ["6.R1053-1", [ATTRIBUTED], "6.R1053-1"],
  ["6.5-5", [ATTRIBUTED, LOCALIZED], "6.5-5"],
  ["7-1379-5", [ATTRIBUTED], "7-1379-5"],
  ["7-1379-7", [ATTRIBUTED], "7-1379-7"],
  ["6.R1080-1", [LOCALIZED], "6.R1080-1"],
  ["6.R1091-2", [PURPOSE], "6.R1091-2"],
];

const caseById = (caseId: string) => {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, `${caseId} is registered`);
  return found;
};

// A record is judged by a case when the case is per-record, or its judgement does not leave the record unjudged.
const judged = (caseId: string, recordId: string) => {
  const testCase = caseById(caseId);
  const cited = testCase.requirements.some(({ id }) => id === recordId);
  const unjudged = (CASE_JUDGEMENTS as Readonly<Record<string, Readonly<Record<string, string>>>>)[caseId] ?? {};
  return cited && (testCase.verdict === "per-record" || !(recordId in unjudged));
};

async function outcomesFor(caseId: string, fault?: AuthorizationFault) {
  const authorization = createAuthorizationStandIn(undefined, {});
  authorization.fault(fault);
  const results = await runFamilyAssertions(caseById(caseId), { families: { authorization } });
  return Object.fromEntries(results.map(({ caseId: id, outcome }) => [id.split("@").at(-1), outcome]));
}

test("localized approval does not compare retained display after a non-deciding finish", async () => {
  const standIn = createAuthorizationStandIn(undefined, {});
  const review = standIn.review;
  assert.ok(review);
  let retainedReads = 0;
  const authorization = {
    ...standIn,
    async review(...args: Parameters<typeof review>) {
      const observed = await review(...args);
      if (observed === null || observed instanceof Response) {
        return observed;
      }
      return {
        ...observed,
        async finish() {
          return new Response(null, { status: 429 });
        },
        async retained() {
          retainedReads += 1;
          return observed.retained();
        },
      };
    },
  };
  const results = await runFamilyAssertions(caseById(LOCALIZED), { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@6.R1080-1"))?.outcome, "inconclusive");
  assert.equal(retainedReads, 0);
});

for (const [recordId, caseId] of CLOSED) {
  test(`${recordId} is judged by ${caseId.split("/")[0]}`, () => {
    assert.ok(judged(caseId, recordId), `${recordId} is cited and judged by ${caseId}`);
  });
}

for (const [fault, caseIds, recordId] of FAULTS) {
  test(`the ${fault} fault flips ${recordId} to fail in ${caseIds.map((id) => id.split("/")[0]).join(", ")}`, async () => {
    for (const caseId of caseIds) {
      // biome-ignore lint/performance/noAwaitInLoops: each iteration is a clean-versus-faulted comparison on its own stand-in; running them in order keeps the first failure deterministic
      const clean = await outcomesFor(caseId);
      const seeded = await outcomesFor(caseId, fault);
      assert.equal(clean[recordId], "pass", `${recordId} passes in ${caseId} with the fault off`);
      assert.equal(seeded[recordId], "fail", `${recordId} fails in ${caseId} with the ${fault} fault on`);
    }
  });
}

test("6.5-5: every rendered submitted value on every captured review is judged; one bare value on a second review fails", async () => {
  const { directionOverRendered } = await import("../src/tests/authorization-family-review.ts");
  const isolated = '<p dir="auto">Fixture Reader</p><p dir="auto">A promise</p>';
  assert.equal(directionOverRendered([{ label: "a", html: isolated, values: ["Fixture Reader", "A promise", "not shown"] }]).outcome, "pass");
  const bare = '<p dir="auto">Fixture Reader</p><p>A promise</p>';
  assert.equal(
    directionOverRendered([
      { label: "a", html: isolated, values: ["Fixture Reader", "A promise"] },
      { label: "b", html: bare, values: ["Fixture Reader", "A promise"] },
    ]).outcome,
    "fail"
  );
  assert.equal(directionOverRendered([{ label: "a", html: undefined, values: ["x"] }]).outcome, "not-run");
});
