// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-25 / P5: a revocation leg is a product decision only with its status and request-bound exchange, and a
// contradiction already observed is not hidden by another leg's non-decision.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { json, lifecycleTarget, runWithWireEdit } from "./fixtures/lifecycle-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
  caseId.endsWith("/P5-standalone-access-without-disposition")
);

/** Introspection calls after the first (the live-grant prerequisite) are rewritten by `after`. */
const afterRevocation =
  (after: (fixture: LifecycleFixture, token: string) => Promise<unknown>) => (fixture: LifecycleFixture) => {
    let calls = 0;
    return {
      introspect: (token: string) => {
        calls += 1;
        return calls === 1 ? (fixture.introspect?.(token) as Promise<unknown>) : after(fixture, token);
      },
    };
  };

const run = async (patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>, lifecycleOutage = false) => {
  assert.ok(scenario);
  let revoked = false;
  const target = lifecycleTarget((fixture) => {
    const { revokeToken } = fixture;
    assert.ok(revokeToken);
    return {
      ...patch(fixture),
      async revokeToken(...args) {
        const status = await revokeToken(...args);
        revoked = true;
        return status;
      },
    };
  });
  const result = await runWithWireEdit(scenario, target, async (request, forward) =>
    lifecycleOutage && revoked && request.url.endsWith("/lifecycle")
      ? json(503, { error: "temporarily_unavailable" })
      : forward()
  );
  return { name: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
};

describe("P5 introspection leg needs status and request provenance", () => {
  it("control: the real introspection exchange lets the case pass", async () => {
    const { name, detail } = await run(() => ({}));
    assert.equal(name, "pass", detail);
  });

  it("a bare {active:false} with no recorded request is not a decision", async () => {
    const { name, detail } = await run(afterRevocation(() => Promise.resolve({ active: false })));
    assert.equal(name, "not-verified", detail);
  });

  it("a body-shaped reply whose recorded exchange was refused (401) is not a decision", async () => {
    const { name, detail } = await run((fixture) => ({
      ...afterRevocation(async (inner, token) => inner.introspect?.(token))(fixture),
      exchanges: () =>
        (fixture.exchanges?.() ?? []).map((e) => (e.operation === "introspect" ? { ...e, status: 401 } : e)),
    }));
    assert.equal(name, "not-verified", detail);
  });

  it("a recorded exchange with a non-POST request is not a decision", async () => {
    const { name, detail } = await run((fixture) => ({
      exchanges: () =>
        (fixture.exchanges?.() ?? []).map((e) =>
          e.operation === "introspect" ? { ...e, request: { ...e.request, method: "GET" } as typeof e.request } : e
        ),
    }));
    assert.equal(name, "not-verified", detail);
  });
});

describe("P5 independent contradiction survives another leg's non-decision", () => {
  const stillActive = afterRevocation(async (fixture, token) => {
    await fixture.introspect?.(token);
    return { active: true };
  });

  it("a decided active introspection fails even when the lifecycle query is 503", async () => {
    const { name, detail } = await run(stillActive, true);
    assert.equal(name, "fail", detail);
  });

  it("control: the same lifecycle outage with a correct introspection stays unverified", async () => {
    const { name, detail } = await run(() => ({}), true);
    assert.equal(name, "not-verified", detail);
  });
});
