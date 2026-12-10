// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core says every inactive access token produces HTTP 401 with a Bearer `invalid_token`
// challenge (RS item 19, "Inactive tokens"). A resource server that answers 403 for such a
// token violates that, so the deployment cases must not read 403 as a refusal.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { DeploymentLifetimes, LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

function targetWithRefusalStatus(status: number, lifetimes?: DeploymentLifetimes): TargetAdapter {
  const deployment = createLifecycleDeployment(undefined, undefined, lifetimes);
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
        const readObservation = fixture?.readObservation;
        return fixture && read && readObservation
          ? {
              ...fixture,
              read: async (token) => {
                const answered = await read(token);
                return answered === 401 ? status : answered;
              },
              readObservation: async (token) => {
                const observation = await readObservation(token);
                return observation.status === 401 ? { ...observation, status } : observation;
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

function runWithFixtureChange(
  suffix: string,
  change: (fixture: LifecycleFixture) => LifecycleFixture
): Promise<ReturnType<typeof runCase> extends Promise<infer T> ? T : never> {
  const deployment = createLifecycleDeployment();
  const lifecycleDeployment = {
    ...deployment,
    open: async (time: number) => {
      const fixture = await deployment.open(time);
      return fixture ? change(fixture) : fixture;
    },
  };
  const adapter: TargetAdapter = {
    ...targetWithRefusalStatus(401),
    lifecycleDeployment,
  };
  const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(scenario, suffix);
  return runCase(scenario, makeContext(adapter, []));
}

// A reader-surface probe that sees a 403 stopped the caller but did not observe the required 401, so it
// is Not verified rather than a pass. The other two cases judge the status directly.
// The AS-10 window case waits in real time (about 7 s) past a 5 second access-token lifetime.
const WINDOW = "first-single-use-read-window-closes-at-expiry";
const EXPECTED = [
  [WINDOW, "fail"],
  ["upgrade-requires-fresh-consent-for-unlinked-family", "fail"],
  ["unknown-version", "not-verified"],
  ["unsupported-shape", "not-verified"],
  ["missing-binding", "not-verified"],
] as const;

for (const [suffix, outcome] of EXPECTED) {
  it(`${suffix} does not accept HTTP 403 as the refusal of an inactive token`, async () => {
    const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(scenario, suffix);
    const result = await runCase(scenario, makeContext(
        targetWithRefusalStatus(403, suffix === WINDOW ? { accessTokenSeconds: 5 } : undefined),
        []
      ));
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
  });
}

it("AS-20 treats a null refresh_token member as an omitted token", async () => {
  const result = await runWithFixtureChange("single-use-only-response-omits-refresh-token", (fixture) => ({
    ...fixture,
    async issue(options) {
      const grant = await fixture.issue(options);
      if (!grant) {
        return grant;
      }
      const tokenBody = grant.tokenResponseBody as
        | { authorization_details?: readonly { grant?: { access_mode?: unknown } }[] }
        | undefined;
      if (tokenBody?.authorization_details?.[0]?.grant?.access_mode !== "single_use") {
        return grant;
      }
      return { ...grant, tokenResponseBody: { ...(grant.tokenResponseBody as object), refresh_token: null } };
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("AS-25 fails when a disposition leaves its refresh family usable", async () => {
  const result = await runWithFixtureChange("revocation-validates-disposition", (fixture) => ({
    ...fixture,
    exchangeRefresh: async () => ({ status: 200, accessToken: "revived-access", refreshToken: "revived-refresh" }),
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-25 fails when an unknown disposition also kills the refresh family", async () => {
  let refreshCount = 0;
  const result = await runWithFixtureChange("revocation-validates-disposition", (fixture) => ({
    ...fixture,
    exchangeRefresh: async (token) => {
      refreshCount += 1;
      if (refreshCount === 6) {
        return await Promise.resolve({ status: 400, tokenResponseBody: { error: "invalid_grant" } });
      }
      return fixture.exchangeRefresh ? await fixture.exchangeRefresh(token) : { status: 503 };
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
