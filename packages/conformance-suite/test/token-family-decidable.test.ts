// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { repeatPause, TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const LIFECYCLE = "7-1720-0/token-family-lifecycle-answer-shape-and-first-ending";
const BINDING = "AS-9/token-family-one-grant-token-binding";
const REFRESH = "AS-20/token-family-no-single-use-refresh-token";
const CLOCK = Date.parse("2026-12-01T00:00:00Z");
repeatPause.ms = 0;

async function run(caseId: string, tokens: TokenLifecycleFamily) {
  const targetCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(targetCase, caseId);
  const rows = await runFamilyAssertions(targetCase, { families: { tokens } });
  return Object.fromEntries(
    rows.map(({ caseId: result, outcome }) => [
      result.includes("@") ? result.split("@").at(-1) : result.split("/")[0],
      outcome,
    ])
  );
}

const confidential = { clientId: "fixture-client", clientSecret: "synthetic + secret" };

test("lifecycle answer shape and request order are decided without a controlled clock or owner action", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    const { controls: _unavailable, ...noControls } = fixture.tokenLifecycle;
    const clean = await run(LIFECYCLE, noControls);
    assert.equal(clean["7-1720-0"], "pass");
    assert.equal(clean["7-1720-1"], "pass");
    assert.equal(legacyOutcomeName(clean["7-1731-0"]), "not-verified");
    assert.equal(legacyOutcomeName(clean["7-1731-3"]), "not-verified");
    assert.equal(legacyOutcomeName(clean["7-1748-6"]), "not-verified");

    // The later attempts run on the product's real clock: no advanceTo control is needed or called.
    const { controls } = fixture.tokenLifecycle;
    assert.ok(controls);
    const { advanceTo: _moved, ...withoutClock } = controls;
    const realClock = await run(LIFECYCLE, {
      ...fixture.tokenLifecycle,
      controls: {
        ...withoutClock,
        advanceTo: () => Promise.reject(new Error("The case must not move a clock")),
      },
    });
    assert.equal(realClock["7-1720-0"], "pass");
    assert.equal(realClock["7-1720-1"], "pass");
    assert.equal(realClock["7-1731-0"], "pass");
    assert.equal(realClock["7-1731-3"], "pass");

    fixture.tokenLifecycle.fault("7-1720-1");
    const reversed = await run(LIFECYCLE, noControls);
    assert.equal(reversed["7-1720-0"], "pass");
    assert.equal(reversed["7-1720-1"], "fail");

    fixture.tokenLifecycle.fault("7-1720-0");
    const uncached = await run(LIFECYCLE, noControls);
    assert.equal(uncached["7-1720-0"], "fail");
    assert.equal(uncached["7-1720-1"], "pass");
  } finally {
    await fixture.close();
  }
});

test("a disposition that moves an ended grant's ending fails the first-ending records on a ticking clock", async () => {
  let ticks = 0;
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, {
    clock: () => {
      ticks += 1;
      return CLOCK + 50 * ticks;
    },
  });
  try {
    for (const fault of ["S10-revocation-12a", "7-1731-0"] as const) {
      fixture.tokenLifecycle.fault(fault);
      // biome-ignore lint/performance/noAwaitInLoops: the two faults share one fixture and run in order.
      const moved = await run(LIFECYCLE, fixture.tokenLifecycle);
      assert.equal(moved["7-1720-0"], "pass", fault);
      assert.equal(moved["7-1731-0"], "fail", fault);
    }
  } finally {
    await fixture.close();
  }
});

test("lifecycle answer headers are parsed, not matched as substrings", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    const { controls: _unavailable, ...noControls } = fixture.tokenLifecycle;
    const original = globalThis.fetch;
    const rewrite = (headers: Record<string, string>) => async (input: string | URL | Request, init?: RequestInit) => {
      const response = await original(input, init);
      if (!String(input).includes("lifecycle")) {
        return response;
      }
      const copy = new Headers(response.headers);
      for (const [name, value] of Object.entries(headers)) {
        copy.set(name, value);
      }
      return new Response(await response.text(), { status: response.status, headers: copy });
    };
    try {
      globalThis.fetch = rewrite({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
      });
      assert.equal((await run(LIFECYCLE, noControls))["7-1720-0"], "pass");
      globalThis.fetch = rewrite({ "Content-Type": "application/jsonx" });
      assert.equal((await run(LIFECYCLE, noControls))["7-1720-0"], "fail");
      globalThis.fetch = rewrite({ "Cache-Control": "no-store-not" });
      assert.equal((await run(LIFECYCLE, noControls))["7-1720-0"], "fail");
    } finally {
      globalThis.fetch = original;
    }
  } finally {
    await fixture.close();
  }
});

test("a wrong token kind in the second exchange fails binding even without companion evidence", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    // Core 1333 requires a refusal of two data-access details without a companion credential, and nothing requires one
    // that has a companion to accept, so the refusal decides AS-9 on its own (the case's comment cites 23b4c66995).
    assert.equal((await run(BINDING, fixture.tokenLifecycle))["AS-9"], "pass");
    let received = 0;
    const altered: TokenLifecycleFamily = {
      ...fixture.tokenLifecycle,
      async introspect(token) {
        received += 1;
        const corruptSecond = received === 2;
        const captured = await fixture.tokenLifecycle.introspect(token);
        if (corruptSecond) {
          return { ...(captured as Record<string, unknown>), pdpp_token_kind: "owner" };
        }
        return captured;
      },
    };
    assert.equal((await run(BINDING, altered))["AS-9"], "fail");
  } finally {
    await fixture.close();
  }
});

test("refresh eligibility reads the observed grant mode without imposing unrelated grant fields", async (context) => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  const original = globalThis.fetch;
  const metadata = (await (await original(fixture.tokenLifecycle.metadataUrl)).json()) as { token_endpoint: string };
  let omitContinuousMode = false;
  let undecodableExpiry = false;
  context.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const response = await original(input, init);
    if (String(input) !== metadata.token_endpoint || response.status !== 200 || typeof init?.body !== "string") {
      return response;
    }
    if (new URLSearchParams(init.body).get("grant_type") !== "authorization_code") {
      return response;
    }
    const body = (await response.json()) as Record<string, unknown>;
    const [detail] = body.authorization_details as Array<{
      type: string;
      grant: { grant_id: string; access_mode: "continuous" | "single_use" };
    }>;
    assert.ok(detail);
    const { grant_id, access_mode } = detail.grant;
    body.authorization_details = [
      {
        type: detail.type,
        grant: {
          grant_id,
          ...(omitContinuousMode && access_mode === "continuous" ? {} : { access_mode }),
          ...(undecodableExpiry && access_mode === "continuous" ? { expires_at: "unknown" } : {}),
        },
      },
    ];
    return Response.json(body, { status: response.status, headers: response.headers });
  });
  try {
    const decided = await run(REFRESH, fixture.tokenLifecycle);
    assert.equal(decided["S10-token-security-18"], "pass");
    assert.equal(decided["AS-20"], "pass");

    undecodableExpiry = true;
    const missingExpiry = await run(REFRESH, fixture.tokenLifecycle);
    assert.equal(missingExpiry["AS-20"], "pass");
    assert.equal(legacyOutcomeName(missingExpiry["S10-token-security-6"]), "not-verified");

    omitContinuousMode = true;
    const missingControl = await run(REFRESH, fixture.tokenLifecycle);
    assert.equal(missingControl["S10-token-security-18"], "pass");
    assert.equal(legacyOutcomeName(missingControl["AS-20"]), "not-verified");
  } finally {
    await fixture.close();
  }
});

test("a public client's family asks about two grants as the confidential client the target offers", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    const { controls: _unavailable, ...noControls } = fixture.tokenLifecycle;
    const confidentialClient = noControls.client;
    const publicOnly = { ...noControls, client: { ...confidentialClient, authentication: "public" as const } };
    assert.equal((await run(LIFECYCLE, publicOnly))["7-1720-1"], "inconclusive");
    const offered = await run(LIFECYCLE, { ...publicOnly, confidentialClient: async () => confidentialClient });
    assert.equal(offered["7-1720-1"], "pass");
  } finally {
    await fixture.close();
  }
});
