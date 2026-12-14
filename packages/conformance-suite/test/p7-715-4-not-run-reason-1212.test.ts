// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-46a (Core 2777) is the AS's optional security ending; 7.15-4 (Core 1572) is any ending the owner did not ask for. They
// are judged by separate cases. When the deployment's digest-matched declaration says it never ends a grant for a security
// reason, AS-46a is Not run with that reason, and 7.15-4 is judged on the ending its own case makes (the client revoking its
// credential), so the declaration does not decide it.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
  caseId.endsWith("/P7-security-revocation-offers-later-disposition")
);
assert.ok(scenario);
const ending = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
  caseId.endsWith("/P7-ending-not-asked-for-shows-reason-and-offers-disposition")
);
assert.ok(ending);
const subject = { id: "as", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };

const declaredAbsent = () => {
  const document = JSON.stringify({ "security-ending": false });
  return {
    supported: false,
    observedSupported: false,
    kind: "role-manifest" as const,
    source: "Assessed deployment manifest",
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

test("a declared-absent security ending leaves AS-46a Not run with its reason and 7.15-4 judged on its own ending", async () => {
  const target = lifecycleTarget(() => ({}));
  const context = () => makeContext({ ...target, applicability: { securityEnding: declaredAbsent() } }, []);
  const result = (await runCase(scenario, context())) as unknown as CaseResult;
  const endingResult = (await runCase(ending, context())) as unknown as CaseResult;
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [],
    records: ["AS-46a", "7.15-4"].map(requirementRecord),
  });
  const assertions = legacyAssertionResults(plan, [result, endingResult]);
  const parent = assertions.find(({ caseId }) => caseId.endsWith("@AS-46a"));
  assert.equal(parent?.outcome, "not-run", JSON.stringify(parent));
  assert.ok(parent && "reason" in parent && /security/u.test(parent.reason.text), JSON.stringify(parent));
  const own = assertions.find(({ caseId }) => caseId.endsWith("@7.15-4"));
  assert.equal(own?.outcome, "pass", JSON.stringify(own));
  const report = assessPlan({ subject, plan, results: assertions, suite });
  const row = report.records.find(({ record }) => record.id === "7.15-4");
  assert.ok(row?.state === "selected" && row.verdict === "pass", JSON.stringify(row));
});
