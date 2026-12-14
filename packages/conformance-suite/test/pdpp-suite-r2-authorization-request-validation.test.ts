// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Authorization request validation, stream-request shape: four authorization-server Core records that no case
// judged before. One pushed transcript judges each one by its own invalid stream list, so each record has its own
// seeded stand-in defect. A defect on one probe must flip only the record that probe contradicts.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const RECORDS = ["6.R1206-1", "6.R1206-2", "6.R1210-1", "6.R1187-1"] as const;
const CASE_ID = "6.R1206-1/authorization-family-stream-request-shape";

/** The stand-in, with the named seeded defect if one is given. */
function standIn(fault?: AuthorizationFault): AuthorizationFamily {
  const family = createAuthorizationStandIn(undefined, { supportsProcessingPermission: false });
  family.fault(fault);
  return family;
}

/** Each cited record's outcome in the stream-request case, keyed by record id. */
async function outcomes(family: AuthorizationFamily): Promise<Record<string, string>> {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase, `${CASE_ID} is registered`);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@").at(-1) ?? caseId, outcome]));
}

test("each record is judged by the stream-request case, and the plan no longer leaves it a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const id of RECORDS) {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);
    assert.ok(
      testCase?.requirements.some((record) => record.id === id),
      `${id} is cited by ${CASE_ID}`
    );
    const entry = plan.entries.find((planned) => "record" in planned && planned.record.id === id);
    assert.equal(entry?.kind, "cases", `${id} is decided by registered cases, not a suite gap`);
  }
});

test("the clean stand-in passes all four stream-request records", async () => {
  const out = await outcomes(standIn());
  for (const id of RECORDS) {
    assert.equal(out[id], "pass", `${id}: ${JSON.stringify(out)}`);
  }
});

test("each seeded defect fails only the record whose invalid stream list it accepts", async () => {
  const runs = await Promise.all(RECORDS.map(async (id) => ({ id, out: await outcomes(standIn(id)) })));
  for (const { id, out } of runs) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
    for (const other of RECORDS.filter((record) => record !== id)) {
      assert.equal(out[other], "pass", `${id} defect leaked to ${other}: ${JSON.stringify(out)}`);
    }
  }
});
