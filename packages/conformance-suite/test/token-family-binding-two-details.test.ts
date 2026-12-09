// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { CapturedTokenIntrospectionLifecycle, TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

// The AS-9 binding case sends a two-detail request (the ordinary detail twice). When the target accepts it at the first step,
// the case follows it through owner approval and the token exchange and decides on what the product does there (Core 1333, 2522).
const CASE = "AS-9/token-family-one-grant-token-binding";
const now = Date.parse("2026-12-01T00:00:00Z");
const core = "https://pdpp.dev/data-access";
const noCompanion: CapturedTokenIntrospectionLifecycle = {
  companion: { kind: "known-absent", inventoryObserved: true },
};

type Approve = NonNullable<TokenLifecycleFamily["approve"]>;
/** The owner step for the followed request, given the state that request carried. The ordinary approvals stay the stand-in's. */
type OwnerStep = (state: string) => Approve;

/**
 * Accepts the first two PAR requests that carry two details (the first-step probe and the follow-through) so the stand-in's
 * own refusal does not hide the later steps, and answers the token exchange for `issueFor` with a token covering two details.
 */
async function run(options: { owner?: OwnerStep; inventory?: boolean; issuedCode?: string; issuedDetails?: number }) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === CASE);
  assert.ok(testCase);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  const realFetch = globalThis.fetch;
  let accepted = 0;
  let state = "";
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const fields = request.method === "POST" ? new URLSearchParams(await request.clone().text()) : undefined;
    const details = fields?.get("authorization_details");
    if (details && (JSON.parse(details) as unknown[]).length === 2 && accepted < 2) {
      accepted += 1;
      state = fields?.get("state") ?? "";
      return Response.json({ request_uri: "urn:synthetic:accepted", expires_in: 60 }, { status: 201 });
    }
    const response = await realFetch(input, init);
    if (options.issuedCode && fields?.get("code") === options.issuedCode) {
      const detail = { type: core, grant: { grant_id: "grt_second" } };
      return Response.json(
        {
          access_token: "synthetic",
          token_type: "Bearer",
          authorization_details: new Array(options.issuedDetails ?? 2).fill(detail),
        },
        { status: 200 }
      );
    }
    return response;
  };
  try {
    const family: TokenLifecycleFamily = {
      ...peer.tokenLifecycle,
      ...(options.owner && {
        approve: ((url, choice) =>
          accepted >= 2 ? options.owner?.(state)(url, choice) : peer.tokenLifecycle.approve?.(url, choice)) as Approve,
      }),
      ...(options.inventory && { capturedIntrospectionLifecycle: () => Promise.resolve(noCompanion) }),
    };
    const [result] = await runFamilyAssertions(testCase, { families: { tokens: family } });
    return { name: result?.outcome, result };
  } finally {
    globalThis.fetch = realFetch;
    await peer.close();
  }
}

const refusal =
  (status: number, error: string): OwnerStep =>
  () =>
  () =>
    Promise.reject(new ProductAnswer("authorization.submit", { status, body: { error } }));
const callback =
  (query: string): OwnerStep =>
  (state) =>
  () =>
    Promise.resolve(`https://client.invalid/callback?${query}&state=${state}`);

test("a two-detail request refused at owner review as invalid_authorization_details passes, with or without an inventory", async () => {
  const owner = refusal(400, "invalid_authorization_details");
  assert.equal((await run({ owner, inventory: true })).name, "pass");
  assert.equal((await run({ owner, inventory: false })).name, "pass");
});

test("a different refusal at owner review fails only when the inventory declares no companion binding", async () => {
  assert.equal((await run({ owner: refusal(400, "invalid_request"), inventory: true })).name, "fail");
  assert.equal((await run({ owner: refusal(400, "invalid_request"), inventory: false })).name, "inconclusive");
});

test("an owner-session refusal that is not a decoded answer to the request is not a decision", async () => {
  const { result } = await run({ owner: refusal(401, "invalid_token"), inventory: true });
  assert.notEqual(result?.outcome, "pass");
  assert.notEqual(result?.outcome, "fail");
});

test("an owner step that never reaches a callback is not a decision", async () => {
  assert.equal((await run({ owner: () => () => Promise.resolve(null), inventory: true })).name, "inconclusive");
});

test("a callback error of invalid_authorization_details passes and any other is judged against the inventory", async () => {
  assert.equal((await run({ owner: callback("error=invalid_authorization_details"), inventory: true })).name, "pass");
  assert.equal((await run({ owner: callback("error=access_denied"), inventory: true })).name, "fail");
  assert.equal((await run({ owner: callback("error=access_denied"), inventory: false })).name, "inconclusive");
});

test("a token covering two Core details with no companion binding fails; without an inventory it is not decided", async () => {
  const owner = callback("code=two-details");
  assert.equal((await run({ owner, inventory: true, issuedCode: "two-details" })).name, "fail");
  assert.equal((await run({ owner, inventory: false, issuedCode: "two-details" })).name, "inconclusive");
});

test("a token that covers one detail for a two-detail request is still not a refusal", async () => {
  const owner = callback("code=one-detail");
  assert.equal((await run({ owner, inventory: true, issuedCode: "one-detail", issuedDetails: 1 })).name, "fail");
});
