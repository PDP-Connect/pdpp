// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-10 first-single-use-read-window-closes-at-expiry waits in real time past a short access-token lifetime. These
// scenarios replace the ones that moved the stand-in clock. Each answer the case must not misjudge is injected at the
// read it names, counted from the case's own order of reads of the first token: initial, inside the window, after expiry.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SUFFIX = "first-single-use-read-window-closes-at-expiry";
const FIRST = "access-1";
const unavailable = { status: 503, decodedDecision: false };

const target = (
  defect: LifecycleDefect | undefined,
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>
): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect, undefined, { accessTokenSeconds: 5 });
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-real-time",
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

/** Decide what the nth read or introspection of the first token returns; any other token passes through. */
const nth = (fixture: LifecycleFixture, handlers: {
  readonly introspect?: Record<number, unknown>;
  readonly read?: Record<number, "throw" | typeof unavailable>;
}): Partial<LifecycleFixture> => {
  let introspections = 0;
  let reads = 0;
  return {
    introspect: async (token) => {
      const status = await fixture.introspect?.(token);
      if (token !== FIRST) {
        return status;
      }
      introspections += 1;
      return handlers.introspect && introspections in handlers.introspect ? handlers.introspect[introspections] : status;
    },
    readObservation: async (token) => {
      if (token === FIRST) {
        reads += 1;
        const decided = handlers.read?.[reads];
        if (decided === "throw") {
          throw new Error("read unavailable");
        }
        if (decided) {
          return decided;
        }
      }
      return (await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false };
    },
  };
};

const SCENARIOS: readonly {
  readonly name: string;
  readonly defect?: LifecycleDefect;
  readonly patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>;
  readonly outcome: string;
}[] = [
  {
    name: "keeps an observed inactive decision when the inside-window read is unavailable",
    patch: (fixture) => nth(fixture, { introspect: { 2: { active: false, grant_id: "grant-1" } }, read: { 2: unavailable } }),
    outcome: "fail",
  },
  {
    name: "treats a service error inside the read window as unavailable evidence",
    patch: (fixture) => nth(fixture, { read: { 2: unavailable } }),
    outcome: "not-verified",
  },
  {
    name: "treats a service error after expiry as unavailable evidence",
    patch: (fixture) => nth(fixture, { read: { 3: unavailable } }),
    outcome: "not-verified",
  },
  {
    name: "keeps an observed active token failure when the read after expiry throws",
    patch: (fixture) => nth(fixture, { introspect: { 3: { active: true, grant_id: "grant-1" } }, read: { 3: "throw" } }),
    outcome: "fail",
  },
  {
    name: "fails a first token readable after expiry when the continuous control stops answering",
    defect: "single-use-readable-after-window",
    patch: (fixture) => ({
      readObservation: async (token) =>
        token === FIRST ? ((await fixture.readObservation?.(token)) ?? unavailable) : unavailable,
    }),
    outcome: "fail",
  },
  { name: "passes a conforming product", patch: () => ({}), outcome: "pass" },
];

it("AS-10 waits past a real access-token lifetime and decides from the answers read after it", async () => {
  const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(SUFFIX));
  assert.ok(scenario);
  const results = await Promise.all(
    SCENARIOS.map(({ defect, patch }) => runCase(scenario, makeContext(target(defect, patch), [])))
  );
  for (const [index, result] of results.entries()) {
    assert.equal(legacyOutcomeName(result.outcome), SCENARIOS[index]?.outcome, `${SCENARIOS[index]?.name}: ${legacyDetail(result)}`);
  }
});
