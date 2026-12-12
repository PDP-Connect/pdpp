// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { fail, notApplicable, notRun, pass, suiteError } from "../src/harness/runner.ts";
import { selectionSubmissionOutcome } from "../src/harness/selection-fixture.ts";
import { reason } from "../src/report/verdict.ts";
import { AUTHORIZATION_GRANT_CASES } from "../src/tests/authorization-family-grants.ts";
import { LIFECYCLE_DURABILITY_CASES, withWithdrawalRecordOutcomes } from "../src/tests/lifecycle-durability.ts";
import { RESOURCE_SERVER_CASES, withBlobRedirectCacheOutcome } from "../src/tests/resource-server.ts";

// No target or fixture transport is used by these tests. The empty adapter has none of the required controls.
const noControls = { adapter: {} as TargetAdapter } as CaseContext;

test("AS-29a has its own typed outcome when the pairwise control is unavailable", async () => {
  const probe = AUTHORIZATION_GRANT_CASES.find(
    ({ caseId }) => caseId === "AS-29a/authorization-family-pairwise-identifiers"
  );
  assert.ok(probe);
  const result = await probe.run({} as AuthorizationFamily);
  assert.ok("byRecord" in result);
  assert.deepEqual(result.byRecord["AS-29a"], {
    outcome: "not-run",
    reason: reason.control("otherClient", "A second synthetic client for the same owner and instance"),
  });
});

test("the blob byte case emits an explicit cache-control record even without a blob fixture", async () => {
  const probe = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-1/get-blob-bytes");
  assert.ok(probe);
  const verdict = await probe.run(noControls);
  assert.equal(verdict.outcome, "not-run");
  assert.equal(verdict.byRecord?.["8.L2374a"]?.outcome, "not-run");
});

test("a direct blob pass does not become a redirect pass, and an observed redirect failure survives", () => {
  assert.equal(withBlobRedirectCacheOutcome(pass()).byRecord?.["8.L2374a"]?.outcome, "not-run");
  const known = fail("A recorded redirect lacked the required directive.");
  assert.equal(
    withBlobRedirectCacheOutcome({ ...fail("Redirect check failed."), byRecord: { "8.L2374a": known } }).byRecord?.[
      "8.L2374a"
    ],
    known
  );
});

test("AS-26 always names both P2 records and keeps a previously decided sibling verdict", async () => {
  const probe = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId === "AS-26/P2-package-sibling-remains-readable");
  assert.ok(probe);
  const verdict = await probe.run(noControls);
  assert.equal(verdict.byRecord?.["P2-1"]?.outcome, "not-run");
  assert.equal(verdict.byRecord?.["P2-2"]?.outcome, "not-run");

  const earlier = fail("The recorded withdrawn child did not answer erase.");
  const completed = withWithdrawalRecordOutcomes({
    ...suiteError("Missing sibling observation."),
    byRecord: { "P2-1": earlier },
  });
  assert.equal(completed.byRecord?.["P2-1"], earlier);
  assert.deepEqual(completed.byRecord?.["P2-2"], suiteError("Missing sibling observation."));

  const preflight = notRun(reason.fixture("package-not-observed", "No package was observed."));
  assert.deepEqual(withWithdrawalRecordOutcomes(preflight).byRecord?.["P2-2"], preflight);
});

test("AS-26 gives both P2 records the case's Not applicable verdict when the deployment has no packages", () => {
  const absent = notApplicable("No grant packages declared or advertised.", {
    condition: { coreLine: 1987, condition: "The optional extended access profile defines grant packages" },
    evidence: [{ source: "capabilities.packages", observation: "declared absent" }],
  });
  const verdict = withWithdrawalRecordOutcomes(absent);
  assert.equal(verdict.outcome, "not-applicable");
  // The runner takes a record's verdict from `byRecord` for a case that decides per record, so each record carries it.
  assert.equal(verdict.byRecord?.["P2-1"]?.outcome, "not-applicable");
  assert.equal(verdict.byRecord?.["P2-2"]?.outcome, "not-applicable");
});

test("a recorded selection request survives without inventing one for older adapters", () => {
  const outcome = { status: 200 };
  const sent = { method: "POST", url: "https://example.invalid/selection", headerNames: ["content-type"] };
  assert.equal(selectionSubmissionOutcome({ outcome }), outcome);
  assert.deepEqual(selectionSubmissionOutcome({ outcome, sent }), { ...outcome, request: sent });

  const previouslyCaptured = { ...outcome, request: { ...sent, url: "https://example.invalid/old-selection" } };
  assert.equal(selectionSubmissionOutcome({ outcome: previouslyCaptured, sent }), previouslyCaptured);
});
