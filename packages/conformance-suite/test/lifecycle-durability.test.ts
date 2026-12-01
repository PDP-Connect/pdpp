// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "../src/tests/lifecycle-retention-reports.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";
import { LIFECYCLE_PROOFS } from "./fixtures/lifecycle-deployment-proofs.ts";

const CASE_THREW = /Case threw/u;

const createTarget = (defect?: LifecycleDefect): TargetAdapter => ({
  baseUrl: "https://fixture.invalid",
  targetId: "lifecycle-proof",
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

// Retiring a token, restoring acknowledged history, and returning a lifecycle
// result are distinct boundaries. The fixture returns actual protocol replies
// over loopback while each defect changes one target behavior.
for (const scenario of [
  ...LIFECYCLE_DURABILITY_CASES,
  ...LIFECYCLE_CACHE_CASES,
  ...LIFECYCLE_ISSUANCE_CASES,
  ...LIFECYCLE_REVOCATION_CASES,
  ...LIFECYCLE_RETENTION_REPORT_CASES,
]) {
  it(`${scenario.caseId} observes a passing fixture and catches the controlled lifecycle defect`, async () => {
    const proof = LIFECYCLE_PROOFS.find(([suffix]) => scenario.caseId.endsWith(`/${suffix}`));
    assert.ok(proof, "missing targeted defect");
    const normal = await runCase(scenario, makeContext(createTarget(), []));
    assert.equal(normal.outcome, "pass", normal.detail ?? "");
    assert.ok(normal.observation?.deployment?.failureDomains.length);
    const defective = await runCase(scenario, makeContext(createTarget(proof[1]), []));
    assert.equal(defective.outcome, "fail", defective.detail ?? "");
    assert.doesNotMatch(defective.detail ?? "", CASE_THREW);
  });
}
