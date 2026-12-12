// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-51b reads the floor from the requested stream's row on each surface, not from whichever row comes first.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

type Artifact = NonNullable<AuthorizationReview["artifact"]>;

function reviewing(change: (review: AuthorizationReview) => AuthorizationReview): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location, choice) => {
      const observed = await review(location, choice);
      return observed && change(observed);
    },
  };
}

async function as51b(family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-51a/authorization-family-"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith("@AS-51b"));
  assert.ok(own);
  return own.outcome;
}

/** The requested row loses its floor; an unrelated row placed first carries it. */
function decoyFirst(artifact: Artifact): Artifact {
  const [requested, ...rest] = artifact.streams;
  assert.ok(requested);
  const decoy = { ...requested, name: "unrelated_stream" };
  return { ...artifact, streams: [decoy, { ...requested, required_fields: [] }, ...rest] };
}

test("AS-51b: the stand-in's review still passes", async () => {
  assert.equal(await as51b(reviewing((review) => review)), "pass");
});

test("AS-51b: the floor on an unrelated first row does not stand for the requested stream's row", async () => {
  const family = reviewing((review) => ({ ...review, artifact: review.artifact && decoyFirst(review.artifact) }));
  assert.equal(await as51b(family), "fail");
});
