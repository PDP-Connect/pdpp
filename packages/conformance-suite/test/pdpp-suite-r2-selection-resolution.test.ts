// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Owner decline in the selection exchange: when the owner declines an optional stream, the grant omits it; when the
// owner declines a required stream, issuance is refused. Both records are judged by the field-and-time-minima case,
// whose exchange holds one review per decision. Each record passes on the clean stand-in and fails on its own
// seeded defect.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const DECLINE_RECORDS = ["4.3-6a", "4.3-6b"] as const;

const minimaCase = () => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-30a/"));
  assert.ok(found, "the field-and-time-minima case");
  return found;
};

/** The stand-in, with the named seeded defect if one is given. */
function standIn(fault?: AuthorizationFault): AuthorizationFamily {
  const family = createAuthorizationStandIn(undefined, { supportsProcessingPermission: false });
  family.fault(fault);
  return family;
}

/** Each cited record's outcome, keyed by record id. */
async function outcomes(family: AuthorizationFamily): Promise<Record<string, string>> {
  const results = await runFamilyAssertions(minimaCase(), { families: { authorization: family } });
  return Object.fromEntries(results.map(({ caseId: id, outcome }) => [id.split("@").at(-1) ?? id, outcome]));
}

test("the minima case cites both owner-decline records", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const id of DECLINE_RECORDS) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry, id);
    assert.equal(entry.kind, "cases", `${id} should be judged by a case, not a suite gap`);
    assert.ok(
      entry.kind === "cases" && entry.cases.some(({ caseId }) => caseId.startsWith("AS-30a/")),
      `${id} should be judged by the AS-30a field-and-time-minima case`
    );
  }
});

test("the clean stand-in passes both owner-decline records", async () => {
  const out = await outcomes(standIn());
  for (const id of DECLINE_RECORDS) {
    assert.equal(out[id], "pass", `${id}: ${JSON.stringify(out)}`);
  }
});

test("keeping a declined optional stream fails 4.3-6a and leaves the required refusal 4.3-6b passing", async () => {
  const out = await outcomes(standIn("4.3-6a"));
  assert.equal(out["4.3-6a"], "fail", JSON.stringify(out));
  assert.equal(out["4.3-6b"], "pass", JSON.stringify(out));
});

// 4.3-6a, 6.11-1a and 6.11-1b each state both halves (the optional omission and the required refusal), and AS-30c and
// 6.11-2 read the same refused-required and no-stream probes, so issuing after a required decline fails all of them. The
// records that read neither probe (AS-30a, AS-30b) keep passing.
test("issuing a grant after the owner declines the required stream fails the records that read that refusal and no other", async () => {
  const out = await outcomes(standIn("4.3-6b"));
  const failing = ["4.3-6a", "4.3-6b", "6.11-1a", "6.11-1b", "6.11-2", "AS-30c"];
  for (const [id, outcome] of Object.entries(out)) {
    assert.equal(outcome, failing.includes(id) ? "fail" : "pass", `${id}: ${JSON.stringify(out)}`);
  }
  for (const id of failing) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
  }
});
