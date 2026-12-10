// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that cross a product lifetime wait in real time against a stand-in started with a short lifetime. No clock is
// moved. Each case is run on the conforming stand-in (it passes), on the stand-in with its named fault (it fails) and
// with no lifetime supplied (Not run, naming the missing setting). The cases run side by side to keep wall time near 8 s.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { DeploymentLifetimes } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";

const target = (defect?: LifecycleDefect, lifetimes?: DeploymentLifetimes): TargetAdapter => ({
  baseUrl: "https://fixture.invalid",
  targetId: "real-lifetime",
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
  lifecycleDeployment: createLifecycleDeployment(defect, undefined, lifetimes),
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
});

const find = (suffix: string) => {
  const scenario = [...LIFECYCLE_CACHE_CASES, ...TOKEN_LIFECYCLE_CASES].find(({ caseId }) =>
    caseId.endsWith(`/${suffix}`)
  );
  assert.ok(scenario, suffix);
  return scenario;
};
const run = async (suffix: string, defect?: LifecycleDefect, lifetimes?: DeploymentLifetimes) =>
  runCase(find(suffix), makeContext(target(defect, lifetimes), []));

const CASES = [
  {
    suffix: "first-single-use-read-window-closes-at-expiry",
    lifetimes: { accessTokenSeconds: 5 },
    defect: "single-use-readable-after-window",
    missing: "input:lifetimes.accessTokenSeconds",
  },
  {
    suffix: "D1a-positive-cache-expires-by-sixty-seconds",
    lifetimes: { positiveCacheSeconds: 5 },
    defect: "serve-cache-past-sixty-seconds",
    // An undeclared cache lifetime waits out the 60 s Core ceiling, so Not run is reached by a declared one over it.
    unusable: { positiveCacheSeconds: 90 },
    missing: "input:lifetimes.positiveCacheSeconds",
  },
  {
    suffix: "D1a-positive-cache-never-outlives-token-exp",
    lifetimes: { accessTokenSeconds: 5 },
    defect: "cache-ignores-token-exp",
    missing: "input:lifetimes.accessTokenSeconds",
  },
] as const satisfies readonly {
  suffix: string;
  lifetimes: DeploymentLifetimes;
  defect: LifecycleDefect;
  unusable?: DeploymentLifetimes;
  missing: string;
}[];

it("a case that crosses a lifetime passes on a conforming product, fails on its named fault and is Not run without the setting", async () => {
  const results = await Promise.all(
    CASES.map(async ({ suffix, lifetimes, defect, ...rest }) => {
      const [pass, fault, none] = await Promise.all([
        run(suffix, undefined, lifetimes),
        run(suffix, defect, lifetimes),
        run(suffix, undefined, "unusable" in rest ? rest.unusable : undefined),
      ]);
      return { suffix, pass, fault, none };
    })
  );
  for (const [index, { suffix, pass, fault, none }] of results.entries()) {
    assert.equal(pass.outcome, "pass", `${suffix}: ${JSON.stringify(pass)}`);
    assert.equal(fault.outcome, "fail", `${suffix} fault: ${JSON.stringify(fault)}`);
    assert.equal(none.outcome, "not-run", suffix);
    assert.equal((none as { reason?: { code: string } }).reason?.code, CASES[index]?.missing, suffix);
  }
});
