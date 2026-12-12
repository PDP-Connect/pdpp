// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";

const target = (defect?: LifecycleDefect): TargetAdapter => ({
  baseUrl: "https://fixture.invalid",
  targetId: "lifecycle-recovery",
  targetVersion: "1",
  roles: ["authorization-server"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: true,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: true,
    views: false,
  },
  lifecycleDeployment: createLifecycleDeployment(defect),
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
});

const discovery = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/advertises-lifecycle-recovery-authorization-detail")
);

it("the discovery pass cites the metadata exchange that decided it, and the seeded omission still fails", async () => {
  assert.ok(discovery);
  // Since a87682c53f every recorded exchange stays behind a verdict: the cited metadata read is the unmarked row, and
  // the lifecycle wrapper's own discovery read (src/tests/lifecycle-case.ts) is kept beside it, marked as appended.
  const cited = (result: Awaited<ReturnType<typeof runCase>>) => (result.evidence ?? []).filter((row) => !row.appended);
  const passing = await runCase(discovery, makeContext(target(), []));
  assert.equal(passing.outcome, "pass", passing.detail ?? "");
  assert.equal(cited(passing).length, 1);
  assert.equal(cited(passing)[0]?.response.status, 200);
  assert.equal(cited(passing)[0]?.request.method, "GET");
  assert.ok((passing.evidence ?? []).filter((row) => row.appended).every((row) => row.response.status === 200));

  const omitted = await runCase(discovery, makeContext(target("omit-recovery-discovery"), []));
  assert.equal(omitted.outcome, "fail", omitted.detail ?? "");
  assert.equal(cited(omitted).length, 1);
  assert.equal(cited(omitted)[0]?.response.status, 200);
});
