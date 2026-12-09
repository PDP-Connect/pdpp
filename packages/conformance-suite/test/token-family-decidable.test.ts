// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const LIFECYCLE = "7-1720-0/token-family-lifecycle-answer-shape-and-first-ending";
const BINDING = "AS-9/token-family-one-grant-token-binding";
const REFRESH = "AS-20/token-family-no-single-use-refresh-token";
const CLOCK = Date.parse("2026-12-01T00:00:00Z");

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
    // These three records stop on a missing control, a stable property of the target: not-run naming the control,
    // never an inconclusive "rerun". Without any controls the owner revocation is the first one needed.
    const targetCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === LIFECYCLE);
    assert.ok(targetCase);
    const laterRecords = async (tokens: TokenLifecycleFamily) => {
      const rows = await runFamilyAssertions(targetCase, { families: { tokens } });
      return ["7-1731-0", "7-1731-3", "7-1748-6"].map((id) => rows.find((row) => row.caseId.endsWith(`@${id}`)));
    };
    for (const row of await laterRecords(noControls)) {
      assert.equal(row?.outcome, "not-run", String(row?.caseId));
      assert.equal(row?.reason?.code, "control:tokens.controls.endGrant", String(row?.caseId));
    }
    // The Vana shape: the owner ending member exists, the clock does not. The clock is then the named control.
    const { controls: owned } = fixture.tokenLifecycle;
    assert.ok(owned?.endGrant);
    for (const row of await laterRecords({ ...fixture.tokenLifecycle, controls: { endGrant: owned.endGrant } })) {
      assert.equal(row?.outcome, "not-run", String(row?.caseId));
      assert.equal(row?.reason?.code, "control:tokens.controls.advanceTo", String(row?.caseId));
    }

    const { controls } = fixture.tokenLifecycle;
    assert.ok(controls);
    const brokenClock = await run(LIFECYCLE, {
      ...fixture.tokenLifecycle,
      controls: {
        ...controls,
        advanceTo: () => Promise.reject(new Error("The synthetic clock could not advance")),
      },
    });
    assert.equal(brokenClock["7-1720-0"], "pass");
    assert.equal(brokenClock["7-1720-1"], "pass");
    assert.equal(legacyOutcomeName(brokenClock["7-1731-0"]), "not-verified");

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

test("a wrong token kind in the second exchange fails binding even without companion evidence", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    // Clean stand-in: both tokens bound and the two-detail request refused as invalid_authorization_details, so the case
    // decides without a companion inventory (Core 1333, 2522).
    assert.equal(legacyOutcomeName((await run(BINDING, fixture.tokenLifecycle))["AS-9"]), "pass");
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
