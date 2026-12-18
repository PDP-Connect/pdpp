// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/suspicious/useAwait: the in-process fetch mock implements the asynchronous fetch contract.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ISSUER = "https://inert-token-fixture.invalid";
const ID = "inert-grant";
const FIRST = "inert-initial-token";
const NEXT = "inert-successor-token";
const AT = 1_800_000_000;
type Fixture = "finite" | "unreported-expiry" | "expired" | 410 | 429 | 503;

function tokenBody(successor: boolean, kind: Fixture) {
  return {
    access_token: successor ? NEXT : FIRST,
    ...(successor && kind === "unreported-expiry" ? {} : { expires_in: 60 }),
    ...(!successor && { refresh_token: "inert-refresh-token" }),
    authorization_details: [{ type: "https://pdpp.dev/data-access", grant: { grant_id: ID } }],
  };
}

async function verdicts(t: TestContext, kind: Fixture) {
  const callback = "https://inert-client.invalid/return";
  const family = {
    kind: "tokens",
    limits: [],
    metadataUrl: `${ISSUER}/metadata`,
    authorizationEntry: "direct",
    client: { id: "inert-client", redirectUri: callback, authentication: "public" },
    ordinaryDetail: { type: "https://pdpp.dev/data-access", access_mode: "continuous" },
    approve: (url: string) => {
      const state = new URL(url).searchParams.get("state");
      assert.ok(state);
      return Promise.resolve(`${callback}?code=inert-code&state=${state}`);
    },
    introspect: (bearer: string) => {
      assert.ok(bearer === FIRST || bearer === NEXT, "the oracle must observe a token provided by the fixture");
      const expiration =
        bearer === NEXT && kind === "unreported-expiry"
          ? {}
          : { exp: bearer === NEXT && kind === "expired" ? AT - 1 : AT + 60 };
      return Promise.resolve({
        status: 200,
        body: { active: true, client_id: "inert-client", grant_id: ID, iat: AT, ...expiration },
      });
    },
    observeTokenIssuedAt: () => Promise.resolve(AT * 1000),
    read: () => Promise.reject(new Error("This selected oracle must not access a resource")),
  } satisfies TokenLifecycleFamily;

  // All HTTP responses are constructed in-process. No network handler or real credentials are used.
  t.mock.method(globalThis, "fetch", async (input: URL | Request | string, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, ISSUER);
    if (url.pathname === "/metadata") {
      return Response.json({
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
      });
    }
    assert.equal(url.pathname, "/token");
    const form = typeof init?.body === "string" ? new URLSearchParams(init.body) : undefined;
    const grantType = form?.get("grant_type");
    assert.ok(grantType === "authorization_code" || grantType === "refresh_token");
    if (grantType === "refresh_token" && typeof kind === "number") {
      return Response.json({ error: "fixture-refusal" }, { status: kind });
    }
    return Response.json(tokenBody(grantType === "refresh_token", kind));
  });

  const testCase = TOKEN_LIFECYCLE_CASES.find(
    ({ caseId }) => caseId === "AS-35/token-family-continuous-token-finite-expiration"
  );
  assert.ok(testCase);
  const outcome = await testCase.run(family);
  assert.ok("byRecord" in outcome);
  return outcome.byRecord;
}

// Core 1484 and 2551 give the expiry and the refresh-family renewal in one sentence. The renewal half is decided only by a
// successor token the suite saw; a refused or rate-limited renewal is no decision. The initial token's own finite expiry
// does not decide AS-35 or 7-1484-4, which state the whole sentence, so neither is passed.
for (const status of [410, 429, 503] as const) {
  test(`HTTP ${status} supplies no successor: renewal is not passed, the observed initial expiry still decides its record`, async (t) => {
    const observed = await verdicts(t, status);
    assert.equal(legacyOutcomeName(observed["AS-35"]?.outcome), "not-verified");
    assert.equal(legacyOutcomeName(observed["7-1484-4"]?.outcome), "not-verified");
    assert.equal(legacyOutcomeName(observed["AS-35b"]?.outcome), "not-verified");
    assert.equal(legacyOutcomeName(observed["7-1484-4b"]?.outcome), "not-verified");
  });
}

// Core 2736: a compliant AS omits expires_in and exp only for a token with no expiration, which Core 1484 and 2551 recommend against.
test("A same-grant successor with no expiry at all fails the SHOULD sentence and still keeps its own MUST verdicts", async (t) => {
  const observed = await verdicts(t, "unreported-expiry");
  assert.equal(observed["AS-35"]?.outcome, "fail");
  assert.equal(observed["AS-35b"]?.outcome, "fail");
  assert.equal(observed["S10-token-security-7"]?.outcome, "pass", "the initial claimed lifetime was consistent");
});

test("A finite accurately stated successor keeps both recommendations passing", async (t) => {
  const observed = await verdicts(t, "finite");
  assert.equal(observed["AS-35"]?.outcome, "pass");
  assert.equal(observed["AS-35b"]?.outcome, "pass");
  assert.equal(observed["S10-token-security-7"]?.outcome, "pass");
});

test("An incorrect stated successor lifetime still Fails its independent Core 2736 MUST", async (t) => {
  const observed = await verdicts(t, "expired");
  assert.equal(observed["S10-token-security-7"]?.outcome, "fail");
  assert.notEqual(observed["AS-35"]?.outcome, "pass");
  assert.notEqual(observed["AS-35b"]?.outcome, "pass");
});
