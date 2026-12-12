// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const PRIVATE_NOTICE = /keep using its existing copy|erasure exclusions|Bearer /u;
const cases = [
  ["7.12-1", "owner-revokes-before-narrower-grant"],
  ["7.12-2", "narrowing-explains-delete"],
  ["7.12-3", "narrowing-explains-keep"],
] as const;
const caseId = (id: string, suffix: string) => `${id}/authorization-family-${suffix}`;

for (const [id, suffix] of cases) {
  test(`${id} clean and isolated fault on the real owner narrowing route`, async () => {
    const check = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === caseId(id, suffix));
    assert.ok(check, "the suite must register the exact owner narrowing record");
    const clean = createAuthorizationStandIn();
    const passed = await runLegacyFamilyCase(check, { families: { authorization: clean } });
    assert.equal(passed.outcome, "pass", JSON.stringify(passed));
    assert.doesNotMatch(JSON.stringify(passed), PRIVATE_NOTICE);
    const faulty = createAuthorizationStandIn();
    faulty.fault(id);
    const failed = await runLegacyFamilyCase(check, { families: { authorization: faulty } });
    assert.equal(failed.outcome, "fail", JSON.stringify(failed));
  });
}

test("each narrowing record gets one deciding family case in place of a gap", () => {
  const roles = ["authorization-server"] as const;
  const current = buildAssessmentPlan({ roles });
  const ids = new Set(cases.map(([id, suffix]) => caseId(id, suffix)));
  const prior = buildAssessmentPlan({
    roles,
    cases: current.cases.filter(({ caseId: key, legacy }) => !ids.has(key) && legacy === undefined),
  });
  const gaps = (plan: typeof current) => plan.entries.filter(({ kind }) => kind === "gap").length;
  assert.equal(gaps(prior) - gaps(current), 3);
  for (const [id, suffix] of cases) {
    const entry = current.entries.find(({ record }) => record.id === id);
    assert.equal(entry?.kind, "cases");
    if (entry?.kind === "cases") {
      assert.deepEqual(
        entry.cases.map((x) => x.caseId),
        [caseId(id, suffix)]
      );
    }
  }
});

function contradictDisclosure(option: "keep" | "delete", text: string, reviewAvailable = true): AuthorizationFamily {
  const authorization = createAuthorizationStandIn();
  return {
    ...authorization,
    async reviewNarrowingDisclosure(grantId, shownOption, shownText) {
      if (shownOption === option && shownText === text) {
        return reviewAvailable ? false : null;
      }
      return (await authorization.reviewNarrowingDisclosure?.(grantId, shownOption, shownText)) ?? null;
    },
    async narrowing(grantId) {
      const review = await authorization.narrowing?.(grantId);
      return review ? { ...review, [option]: text } : null;
    },
  };
}

for (const [defect, option, text] of FAMILY_AUDIT_PROOFS.narrowingDisclosures) {
  test(`narrowing reports the ${defect} disclosure without failing the other option`, async () => {
    const authorization = contradictDisclosure(option, text);
    const results = new Map<string, string>();
    const ids = [
      ...cases.map(([id, suffix]) => caseId(id, suffix)),
      caseId("P3-1", "prefinal-narrowing-disposition-effects"),
    ];
    for (const id of ids) {
      const probe = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === id);
      assert.ok(probe, id);
      // biome-ignore lint/performance/noAwaitInLoops: keep one faulted owner surface for this run.
      results.set(id, (await runLegacyFamilyCase(probe, { families: { authorization } })).outcome);
    }
    assert.deepEqual(Object.fromEntries(results), {
      [ids[0] ?? ""]: "pass",
      [ids[1] ?? ""]: option === "delete" ? "fail" : "pass",
      [ids[2] ?? ""]: option === "keep" ? "fail" : "pass",
      [ids[3] ?? ""]: "fail",
    });
  });
}

test("unreviewed owner copy leaves the narrowing disclosure Not verified", async () => {
  const [, option, text] = FAMILY_AUDIT_PROOFS.narrowingDisclosures[0];
  const authorization = contradictDisclosure(option, text, false);
  const probe = AUTHORIZATION_CASES.find(({ caseId: id }) => id === caseId("7.12-3", "narrowing-explains-keep"));
  assert.ok(probe);
  const verdict = await runLegacyFamilyCase(probe, { families: { authorization } });
  assert.equal(verdict.outcome, "not-verified");
  if (verdict.outcome === "not-verified") {
    assert.ok(verdict.missingInput.includes("Independent review of the full owner-visible keep disclosure"));
  }
});
