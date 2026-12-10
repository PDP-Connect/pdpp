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
  const passing = await runCase(discovery, makeContext(target(), []));
  assert.equal(passing.outcome, "pass", passing.detail ?? "");
  assert.equal(passing.evidence?.length, 1);
  assert.equal(passing.evidence?.[0]?.response.status, 200);
  assert.equal(passing.evidence?.[0]?.request.method, "GET");

  const omitted = await runCase(discovery, makeContext(target("omit-recovery-discovery"), []));
  assert.equal(omitted.outcome, "fail", omitted.detail ?? "");
  assert.equal(omitted.evidence?.length, 1);
  assert.equal(omitted.evidence?.[0]?.response.status, 200);
  assert.equal(omitted.evidence?.[0]?.appended, undefined);
});
