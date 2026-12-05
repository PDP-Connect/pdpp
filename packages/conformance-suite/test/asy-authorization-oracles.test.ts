// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const lifecycleTarget = (
  defect: LifecycleDefect | undefined,
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>
): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "asy-proof",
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
    lifecycleDeployment: {
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

const recoveryIsolation = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/recovery-does-not-create-or-reopen-data-grant")
);

// Finding 1: only a confirmed reopening fails; a redirect or a missing response is not a decision.
for (const [name, status] of [
  ["a 302 with no disclosure", 302],
  ["no response (status 0)", 0],
] as const) {
  it(`recovery isolation: ${name} after recovery is Not verified, not a reopened read`, async () => {
    assert.ok(recoveryIsolation);
    const target = lifecycleTarget(undefined, (fixture) => {
      const { read } = fixture;
      return read ? { read: async (token, clientId) => ((await read(token, clientId)) === 401 ? status : 200) } : {};
    });
    const result = await runCase(recoveryIsolation, makeContext(target, []));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
}

it("recovery isolation: a live introspection of the recovery token fails even when reads refuse", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve({ active: true }) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("recovery isolation: an undecodable introspection of the recovery token is Not verified", async () => {
  assert.ok(recoveryIsolation);
  const target = lifecycleTarget(undefined, (fixture) => ({
    ...(fixture.introspect && { introspect: () => Promise.resolve(undefined) }),
  }));
  const result = await runCase(recoveryIsolation, makeContext(target, []));
  assert.equal(result.outcome, "not-verified", result.detail ?? "");
});
