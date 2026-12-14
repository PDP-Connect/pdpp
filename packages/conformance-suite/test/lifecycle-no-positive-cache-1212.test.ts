// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7.23-8 (Core 1819): the case measures whether the RS authorizes any read from a cached positive result. A read
// after revocation that is refused every time, beside a served control, is Not applicable (measured); a served read
// shows a cache in use and decides nothing.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { LIFECYCLE_CACHE_CASES } from "../src/tests/lifecycle-cache.ts";
import { lifecycleTarget, runWithWireEdit, unchanged } from "./fixtures/lifecycle-target.ts";

const scenario = LIFECYCLE_CACHE_CASES.find(({ caseId }) => caseId.endsWith("/D1a-no-positive-cache-authorizes-after-revocation"));

/** An RS that keeps no positive result: a read is served exactly while its grant is unrevoked. */
const uncached = (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
  const tokens = new Map<string, string>();
  const revoked = new Set<string>();
  return {
    issue: async (grant) => {
      const issued = await fixture.issue(grant);
      if (issued) tokens.set(issued.accessToken, issued.grantId);
      return issued;
    },
    ownerEnd: async (ids, choices) => {
      const ended = await fixture.ownerEnd(ids, choices);
      if (ended.acknowledged) for (const id of ids) revoked.add(id);
      return ended;
    },
    introspectionProbe: {
      read: (token) => {
        const grantId = tokens.get(token);
        return Promise.resolve(
          grantId && !revoked.has(grantId) ? { status: 200, authorized: true } : { status: 403, authorized: false }
        );
      },
    },
  };
};

it("no cache: every read after revocation is refused beside a served control, so the case is Not applicable (measured)", async () => {
  assert.ok(scenario);
  const result = await runWithWireEdit(scenario, lifecycleTarget(uncached), unchanged);
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  assert.match(JSON.stringify(result), /1819/u);
});

it("a cache in use: a read of the revoked grant is served, so the case decides nothing", async () => {
  assert.ok(scenario);
  const result = await runWithWireEdit(scenario, lifecycleTarget(), unchanged);
  assert.notEqual(result.outcome, "not-applicable");
  assert.notEqual(result.outcome, "pass");
});

it("a refusal that is no decided refusal (503) decides nothing", async () => {
  assert.ok(scenario);
  const flaky = (fixture: LifecycleFixture): Partial<LifecycleFixture> => {
    const base = uncached(fixture);
    return {
      ...base,
      introspectionProbe: {
        read: async (token, surface) => {
          const read = await base.introspectionProbe?.read(token, surface);
          return read && !read.authorized ? { status: 503, authorized: false } : (read ?? { status: 500, authorized: false });
        },
      },
    };
  };
  const result = await runWithWireEdit(scenario, lifecycleTarget(flaky), unchanged);
  assert.notEqual(result.outcome, "not-applicable");
});
