// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The requester-attribution case gives each record its own verdict. A reader of Vana's results sees which part of the
// consent review failed, not that all of a family of records failed together.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { verdictOver } from "../src/tests/authorization-family-review.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) =>
  caseId.endsWith("/authorization-family-attributed-claims-and-requester-display")
);
assert.ok(found);
const attributed = found;

const SPLIT: readonly string[] = [
  "6.R1030-1",
  "6.R1030-2",
  "6.R1029-1",
  "AS-7b",
  "AS-7b-mn",
  "6.R1051-1",
  "6.R1051-2",
  "AS-7c",
  "6.R1053-1",
  "6.R1053-2",
  "7.2-9",
  "7.2-10",
  "7-1379-5",
  "7-1379-7",
  "AS-7a",
  "6.R1034-2",
] as const;

async function judged(change?: (review: AuthorizationReview) => AuthorizationReview) {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const seen = await review(...args);
      return seen && change ? change(seen) : seen;
    },
  };
  const results = await runLegacyFamilyAssertions(attributed, { families: { authorization } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? "", result])) as Record<
    string,
    { outcome: string; detail?: string }
  >;
}

const failing = (found: Record<string, { outcome: string }>) => SPLIT.filter((id) => found[id]?.outcome === "fail");

test("every split record passes on a product that shows and keeps everything", async () => {
  const found = await judged();
  assert.deepEqual(
    SPLIT.filter((id) => found[id]?.outcome !== "pass"),
    []
  );
});

test("identical presentation treatments fail only the records that judge the register, and the detail names the condition", async () => {
  const found = await judged((review) => {
    const presentation = review.shown?.claimPresentation;
    if (!(review.shown && presentation)) {
      return review;
    }
    const same = {
      ...presentation,
      claimTreatment: "x",
      declarationTreatment: "x",
      fieldTreatment: "x",
      purposeTreatment: "x",
    };
    return { ...review, shown: { ...review.shown, claimPresentation: same } };
  });
  // The retained read of the stand-in still shows the original presentation, so the retained binding differs too.
  assert.deepEqual(
    failing(found).filter((id) => !["6.R1053-2"].includes(id)),
    ["6.R1051-2"]
  );
  assert.match(found["6.R1051-2"]?.detail ?? "", /four distinct presentation treatments/u);
  assert.match(found["6.R1051-2"]?.detail ?? "", /observed .*expected /u);
});

test("a wrong claim attribution fails the attribution records and not the register or the label records", async () => {
  const found = await judged((review) => {
    const presentation = review.shown?.claimPresentation;
    if (!(review.shown && presentation)) {
      return review;
    }
    return {
      ...review,
      shown: { ...review.shown, claimPresentation: { ...presentation, attributedTo: "someone-else" } },
    };
  });
  const failed = failing(found);
  for (const id of ["AS-7b", "AS-7b-mn", "6.R1051-1"]) {
    assert.ok(failed.includes(id), id);
    assert.match(found[id]?.detail ?? "", /attribution of the claims on the final review/u);
  }
  for (const id of ["6.R1030-1", "6.R1030-2", "6.R1051-2", "AS-7a", "6.R1034-2", "AS-7c"]) {
    assert.equal(found[id]?.outcome, "pass", id);
  }
});

test("a retained record that was not read leaves the retained records unobserved, never failed", async () => {
  const found = await judged((review) => ({ ...review, retained: () => Promise.resolve(null) }));
  assert.equal(found["6.R1053-2"]?.outcome, "not-verified");
  assert.equal(found["7.2-9"]?.outcome, "not-verified");
  // The issued grant is the read for the retained client_display.
  assert.equal(found["7-1379-5"]?.outcome, "pass");
  assert.equal(found["AS-7c"]?.outcome, "pass");
  assert.deepEqual(failing(found), []);
});

test("a changed retained client display fails only the records that read it", async () => {
  const found = await judged((review) => ({
    ...review,
    retained: async () => {
      const kept = await review.retained();
      return kept && { ...kept, clientClaims: ["Another claim."] };
    },
  }));
  // The exact binding (6.R1053-1, 7.2-10) also compares the retained claims where they were read.
  assert.deepEqual(failing(found), ["6.R1053-1", "6.R1053-2", "7.2-9", "7.2-10"]);
  assert.match(found["6.R1053-2"]?.detail ?? "", /retained client claims: observed \["Another claim\."\], expected/u);
});

test("verdictOver names each failed condition with the value seen beside the value expected", () => {
  const verdict = verdictOver(
    "source",
    [
      { name: "a", ok: true, observed: 1, expected: 1 },
      { name: "artifact client id", ok: false, observed: "wrong", expected: "right" },
      { name: "retained x", ok: undefined, observed: undefined, expected: 1 },
    ],
    "fine",
    { code: "c", need: "n" }
  );
  assert.equal(verdict.outcome, "fail");
  assert.match((verdict as { detail: string }).detail, /artifact client id: observed "wrong", expected "right"/u);
  assert.doesNotMatch((verdict as { detail: string }).detail, /\ba:/u);
});

test("the data-container records are a human reading of the page, never a pass on an HTML element difference", async () => {
  const found = await judged();
  for (const id of ["6.R1069-1", "6.R1069-2"]) {
    assert.equal(found[id]?.outcome, "not-verified", id);
    assert.match(JSON.stringify(found[id]), /Human reading of data container/u);
  }
});

test("claims sent and bound in decomposed Unicode form pass: the binding is exact, and no normalization form is imposed", async () => {
  const found = await judged();
  assert.equal(found["6.R1053-1"]?.outcome, "pass");
  assert.equal(found["7.2-10"]?.outcome, "pass");
});

test("claims bound into the artifact in a different Unicode form than sent fail only the binding record, and the detail shows the rule and the form", async () => {
  const found = await judged((review) => ({
    ...review,
    artifact: review.artifact && {
      ...review.artifact,
      clientClaims: (review.artifact.clientClaims ?? []).map((claim) => claim.normalize("NFC")),
    },
  }));
  assert.equal(found["6.R1053-1"]?.outcome, "fail");
  assert.match(found["6.R1053-1"]?.detail ?? "", /code-point equality with the claims sent/u);
  assert.match(found["6.R1053-1"]?.detail ?? "", /\\u0301/u);
  assert.equal(found["AS-7b"]?.outcome, "pass");
  assert.equal(found["6.R1051-1"]?.outcome, "pass");
});

test("a review revision and artifact that do not move when the claims change fail 7.2-10 and name the condition", async () => {
  const found = await judged((review) => ({ ...review, revision: "fixed-revision" }));
  assert.equal(found["7.2-10"]?.outcome, "fail");
  assert.match(
    found["7.2-10"]?.detail ?? "",
    /review revision after only the claims changed .*observed "fixed-revision", expected "a value other than fixed-revision"/u
  );
  assert.doesNotMatch(found["7.2-10"]?.detail ?? "", /NFC|normaliz/u);
});

test("a retained client_display member the page did not present fails 7-1379-5 and names it, even a logo the page replaced with a monogram", async () => {
  const logo = "https://logo.conformance.invalid/uncached.png";
  const found = await judged((review) => ({
    ...review,
    retained: async () => {
      const kept = await review.retained();
      return kept && { ...kept, clientDisplay: { ...kept.clientDisplay, logo_uri: logo } };
    },
  }));
  assert.equal(found["7-1379-5"]?.outcome, "fail");
  assert.match(
    found["7-1379-5"]?.detail ?? "",
    /retained client_display\.logo_uri: observed "https:\/\/logo\.conformance\.invalid\/uncached\.png", expected absent/u
  );
  assert.equal(found["7-1379-7"]?.outcome, "pass");
});

test("direction isolation is a SHOULD, so a failing observation folds into a warning that does not decide the verdict", () => {
  assert.equal(CORE_RECORDS.find(({ id }) => id === "6.5-5")?.level, "should");
});
