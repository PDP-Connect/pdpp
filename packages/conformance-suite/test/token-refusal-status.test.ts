// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core says every inactive access token produces HTTP 401 with a Bearer `invalid_token`
// challenge (RS item 19, "Inactive tokens"). A resource server that answers 403 for such a
// token violates that, so the deployment cases must not read 403 as a refusal.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

function targetWithRefusalStatus(status: number): TargetAdapter {
  const deployment = createLifecycleDeployment();
  return {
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
    lifecycleDeployment: {
      ...deployment,
      open: async (time) => {
        const fixture = await deployment.open(time);
        const read = fixture?.read;
        return fixture && read
          ? {
              ...fixture,
              read: async (token) => {
                const answered = await read(token);
                return answered === 401 ? status : answered;
              },
            }
          : fixture;
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

// A reader-surface probe that sees a 403 stopped the caller but did not observe the required 401, so it
// is Not verified rather than a pass. The other two cases judge the status directly.
const EXPECTED = [
  ["first-single-use-read-window-closes-at-expiry", "fail"],
  ["upgrade-requires-fresh-consent-for-unlinked-family", "fail"],
  ["unknown-version", "not-verified"],
  ["unsupported-shape", "not-verified"],
  ["missing-binding", "not-verified"],
] as const;

for (const [suffix, outcome] of EXPECTED) {
  it(`${suffix} does not accept HTTP 403 as the refusal of an inactive token`, async () => {
    const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(scenario, suffix);
    const result = await runCase(scenario, makeContext(targetWithRefusalStatus(403), []));
    assert.equal(result.outcome, outcome, result.detail ?? "");
  });
}
