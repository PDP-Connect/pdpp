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

function withoutStreamControl(base: AuthorizationFamily): AuthorizationFamily {
  const source = base.controls;
  assert.ok(source);
  const { setLocalizedStreamLabel: _omitted, ...controls } = source;
  return { ...base, controls };
}

test("AS-34c is not run for a multi-value name review if the stream control is missing", async () => {
  const result = await outcomes(withoutStreamControl(reading("more-shown")));
  assert.deepEqual(result, { "AS-34c": "not-verified", "7.2-12": "pass" });
});

test("AS-34c is not run, never passed, when no reading of the page is recorded", async () => {
  assert.deepEqual(await outcomes(reading(undefined)), { "AS-34c": "not-verified", "7.2-12": "pass" });
});

type Review = NonNullable<Awaited<ReturnType<NonNullable<AuthorizationFamily["review"]>>>>;
const isStream = (row: { readonly member: string }) => row.member.endsWith(".display.label");

function streamArm(change: (review: Review) => Review, nameReading: "name-only" | "more-shown" = "more-shown"): AuthorizationFamily {
  const base = reading(nameReading);
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    async review(...args) {
      const observed = await review(...args);
      return observed?.artifact?.declarationDisplayValues?.some(isStream) ? change(observed) : observed;
    },
  };
}

test("AS-34c passes a shown and independently bound stream label", async () => {
  assert.deepEqual(await outcomes(streamArm((observed) => observed)), { "AS-34c": "pass", "7.2-12": "pass" });
});

test("AS-34c fails a revision that ignores the stream label even though both records bind it", async () => {
  const result = await outcomes(streamArm((observed) => ({
    ...observed,
    revision: "one-revision-for-every-stream-label",
    finish: (decision) => observed.finish(decision, observed.revision),
  })));
  assert.deepEqual(result, { "AS-34c": "fail", "7.2-12": "pass" });
});

function dropFromArtifact(observed: Review): Review {
  const artifact = observed.artifact;
  assert.ok(artifact);
  return {
    ...observed,
    artifact: { ...artifact, declarationDisplayValues: artifact.declarationDisplayValues?.filter((row) => !isStream(row)) ?? [] },
  };
}

for (const [label, change] of [
  ["missing from the approval artifact", dropFromArtifact],
  ["missing from retained consent", (observed: Review): Review => ({
    ...observed,
    retained: async () => {
      const retained = await observed.retained();
      return retained && {
        ...retained,
        declarationDisplayValues: retained.declarationDisplayValues?.filter((row) => !isStream(row)) ?? [],
      };
    },
  })],
  ["tagged with the wrong language", (observed: Review): Review => {
    const artifact = observed.artifact;
    assert.ok(artifact);
    return {
      ...observed,
      artifact: {
        ...artifact,
        declarationDisplayValues: artifact.declarationDisplayValues?.map((row) =>
          isStream(row) ? { ...row, language: "unsupported" } : row
        ) ?? [],
      },
    };
  }],
  ["absent from the captured review", (observed: Review): Review => ({
    ...observed,
    renderedHtml: (observed.renderedHtml ?? "").replaceAll(/<p data-kind="declared-stream-label"[^>]*>.*?<\/p>/gu, ""),
  })],
] as const) {
  test(`AS-34c fails when the stream label is ${label}`, async () => {
    assert.equal((await outcomes(streamArm(change)))["AS-34c"], "fail");
  });
}

for (const value of ["more-shown", undefined] as const) {
  test(`AS-34c does not pass with additional or unread declaration text: ${String(value)}`, async () => {
    const family = streamArm((observed) => {
      const { declarationTextBeyondNameAndStreamLabel: _old, ...rest } = observed.semanticReview ?? {};
      return {
        ...observed,
        semanticReview: value === undefined ? rest : { ...rest, declarationTextBeyondNameAndStreamLabel: value },
      };
    });
    assert.equal((await outcomes(family))["AS-34c"], "not-verified");
  });
}

test("an observed stream-label failure wins over a name-only reading", async () => {
  assert.deepEqual(await outcomes(streamArm(dropFromArtifact, "name-only")), { "AS-34c": "fail", "7.2-12": "pass" });
});
