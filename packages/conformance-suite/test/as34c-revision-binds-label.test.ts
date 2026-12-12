// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-34c (Core 2550, AS item 34): each declaration display value shown on final review is bound into the approval
// artifact, the review revision or digest, and retained consent evidence. The localized case approves the same request
// under different chosen labels, so a review revision that stays the same while the label changes fails the record.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("/authorization-family-localized-display-binding"));
assert.ok(found);
const localized = found;

async function outcomes(authorization: AuthorizationFamily) {
  const result = await runLegacyFamilyAssertions(localized, { families: { authorization } });
  const of = (id: string) => result.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  return { "AS-34c": of("AS-34c"), "7.2-12": of("7.2-12") };
}

test("AS-34c passes when each chosen label has its own review revision", async () => {
  assert.deepEqual(await outcomes(createAuthorizationStandIn()), { "AS-34c": "pass", "7.2-12": "pass" });
});

test("AS-34c fails when the review revision stays the same while the shown label changes", async () => {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      // The product reports one revision for every review; approval still goes through the real one.
      return observed && { ...observed, revision: "one-revision-for-every-label", finish: (decision) => observed.finish(decision, observed.revision) };
    },
  };
  // 7.2-12 judges the chosen tag on the artifact and retained record, not the revision, so it keeps its verdict.
  assert.deepEqual(await outcomes(authorization), { "AS-34c": "fail", "7.2-12": "pass" });
});

function reading(declarationText: "name-only" | "more-shown" | undefined): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      if (!observed) return observed;
      const { declarationText: _, ...rest } = observed.semanticReview ?? {};
      return { ...observed, semanticReview: declarationText === undefined ? rest : { ...rest, declarationText } };
    },
  };
}

test("AS-34c rests on the name's binding only where a reader found no other declaration text on the page", async () => {
  assert.deepEqual(await outcomes(reading("name-only")), { "AS-34c": "pass", "7.2-12": "pass" });
});

test("AS-34c is not run when the page shows declaration values these vectors do not change", async () => {
  assert.deepEqual(await outcomes(reading("more-shown")), { "AS-34c": "not-verified", "7.2-12": "pass" });
});

test("AS-34c is not run, never passed, when no reading of the page is recorded", async () => {
  assert.deepEqual(await outcomes(reading(undefined)), { "AS-34c": "not-verified", "7.2-12": "pass" });
});
