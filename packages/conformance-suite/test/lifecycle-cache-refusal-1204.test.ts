// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A cache or restore case passes only on a refusal the server decided and a live same-surface
// control after it. A blank redirect, an unavailable response or a read with no live control
// beside it decides nothing about the revoked grant, so the case is left not verified.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture, LifecycleIntrospectionProbe } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Read = Awaited<ReturnType<LifecycleIntrospectionProbe["read"]>>;
/** Decide what a read returns. `subject` is the first issued token; `controlReads` counts the earlier reads of any other token. */
type Override = (read: Read, who: { readonly subject: boolean; readonly controlReads: number }) => Read;

/** A probe for an RS that keeps no positive cache: the cache observation is absent, not zero. */
function withoutCached({ cached: _cached, ...rest }: LifecycleIntrospectionProbe): LifecycleIntrospectionProbe {
  return rest;
}

function targetWith(override: Override, defect?: LifecycleDefect, declaresNoCache = false): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-cache-refusal",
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
      ...(declaresNoCache
        ? { capabilities: { "introspection-cache": { supported: false, source: "unit test: the RS keeps no cache" } } }
        : {}),
      open: async (time) => {
        const fixture = await deployment.open(time);
        if (!fixture?.introspectionProbe) {
          return fixture;
        }
        const issued: string[] = [];
        let controlReads = 0;
        const probe = declaresNoCache ? withoutCached(fixture.introspectionProbe) : fixture.introspectionProbe;
        const wrapped: LifecycleFixture = {
          ...fixture,
          issue: async (options) => {
            const grant = await fixture.issue(options);
            if (grant) {
              issued.push(grant.accessToken);
            }
            return grant;
          },
          introspectionProbe: {
            ...probe,
            read: async (token, surface) => {
              const read = await probe.read(token, surface);
              const subject = token === issued[0];
              const who = { subject, controlReads };
              controlReads += subject ? 0 : 1;
              return override(read, who);
            },
          },
        };
        return wrapped;
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const outcomeOf = async (suffix: string, override: Override, defect?: LifecycleDefect) => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, suffix);
  return legacyOutcomeName((await runCase(scenario, makeContext(targetWith(override, defect), []))).outcome);
};

const unavailable: Override = (read) => (read.authorized ? read : { ...read, status: 503 });
const blankRedirect: Override = (read) => (read.authorized ? read : { ...read, status: 302 });
const CASES = [
  "D1a-restored-cache-keeps-original-lifetime",
  "D1a-restored-cache-honors-original-read-deadline",
  "D1-restored-records-refuse-revoked-grant-after-cache-bound",
  "D1a-positive-cache-expires-by-sixty-seconds",
  "D1a-positive-cache-never-outlives-token-exp",
  "D1a-late-positive-introspection-cannot-authorize-records",
  "D1a-clock-rollback-keeps-original-cache-lifetime",
] as const;

it("an unchanged fixture still passes every cache case", async () => {
  for (const suffix of CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
    assert.equal(await outcomeOf(suffix, (read) => read), "pass", suffix);
  }
});

it("a 503 or a blank redirect for the revoked grant is not a refusal the server decided", async () => {
  for (const suffix of CASES) {
    for (const override of [unavailable, blankRedirect]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
      assert.equal(await outcomeOf(suffix, override), "not-verified", suffix);
    }
  }
});

// A served revoked grant is the observed failure; a control that cannot be read after it only
// limits what the refusal side proves and must not hide the failure.
const noLiveControlFrom =
  (firstDenied: number): Override =>
  (read, { subject, controlReads }) =>
    subject || controlReads < firstDenied ? read : { ...read, authorized: false, status: 403 };
it("a served revoked grant fails even when the control grant cannot be read", async () => {
  for (const [suffix, defect, denyFrom] of [
    ["D1a-positive-cache-expires-by-sixty-seconds", "serve-cache-past-sixty-seconds", 0],
    ["D1a-positive-cache-never-outlives-token-exp", "cache-ignores-token-exp", 0],
    ["D1a-clock-rollback-keeps-original-cache-lifetime", "clock-rollback-extends-cache", 1],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each case opens and closes a separate test service.
    assert.equal(await outcomeOf(suffix, noLiveControlFrom(denyFrom), defect), "fail", suffix);
  }
});

// With no cache declared, the warm read is the first subject read; every later subject read is after the window.
const afterWindow = (served: boolean): Override => {
  let subjectReads = 0;
  return (read, { subject }) => {
    if (!subject) {
      return read;
    }
    subjectReads += 1;
    if (subjectReads === 1) {
      return read;
    }
    return served ? { ...read, authorized: true, status: 200 } : { ...read, authorized: false, status: 401 };
  };
};
const sixtySecondsWithoutCache = (override: Override) => {
  const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) =>
    caseId.endsWith("/D1a-positive-cache-expires-by-sixty-seconds")
  );
  assert.ok(scenario);
  return runCase(scenario, makeContext(targetWith(override, undefined, true), []));
};
it("D1a sixty-seconds is decided by the read after the window when the RS declares no introspection cache", async () => {
  const result = await sixtySecondsWithoutCache(afterWindow(false));
  assert.equal(legacyOutcomeName(result.outcome), "pass");
  assert.notEqual(result.reason?.code, "input:capability:introspection-cache");
});
it("D1a sixty-seconds is decided by the read after the window when the RS declares no introspection cache and serves the revoked grant after the window", async () => {
  const result = await sixtySecondsWithoutCache(afterWindow(true));
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});
