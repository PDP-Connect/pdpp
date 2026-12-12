// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Recovery isolation: an observed reopening or inventory change fails; a post-recovery lifecycle answer that
// is missing or undecodable is unknown state, not a reopened grant.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/recovery-does-not-create-or-reopen-data-grant")
);

function targetWith(
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>,
  defect?: LifecycleDefect
): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-recovery-observed",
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
}

/** The recovery answer is genuine, but its credential is one the lifecycle endpoint never issued. */
function unrecognizedToken(fixture: LifecycleFixture): Partial<LifecycleFixture> {
  const { recover } = fixture;
  assert.ok(recover);
  return {
    recover: async (client, ids, options) => {
      const answer = await recover(client, ids, options);
      return { ...answer, body: { ...(answer.body as object), access_token: "token-the-endpoint-never-saw" } };
    },
  };
}

async function run(target: TargetAdapter) {
  assert.ok(scenario);
  return await runCase(scenario, makeContext(target, []));
}

it("recovery isolation passes the clean fixture", async () => {
  const result = await run(targetWith(() => ({})));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a recovery credential the lifecycle endpoint cannot answer for is unknown state, not a reopened grant", async () => {
  const result = await run(targetWith(unrecognizedToken));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an observed reopened credential still fails", async () => {
  const result = await run(targetWith(() => ({}), "recovery-token-reads"));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an observed new data grant still fails although the lifecycle answers are undecodable", async () => {
  const result = await run(targetWith(unrecognizedToken, "recovery-creates-data-grant"));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("recovery isolation cannot pass on status-only reads", async () => {
  const result = await run(
    targetWith((fixture) => {
      const { read } = fixture;
      assert.ok(read);
      return { readObservation: async (token) => ({ status: await read(token), decodedDecision: false }) };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
