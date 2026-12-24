// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1818 and 2560 on the device-code exchange.
// Protected risk: a product that does not check the grant's ending at a device code's first exchange passes, because the
// code was already spent once before the grant ended and its later refusal only shows that a code works once.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { tokensFamilyFromKit } from "../src/harness/families/tokens-from-kit.ts";
import { kitTokenOwnerControls } from "../src/harness/families/tokens-owner-controls.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { requestedGrantEnding } from "../src/tests/real-grant-expiry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";

/** A product with a device flow: each approval adds `perApproval` grants to the owner's list; every exchange is counted. */
async function deviceProduct(perApproval = 1, paged = false) {
  let exchanges = 0;
  const grants = [{ grant_id: "grt_old" }];
  const server = createServer((incoming, outgoing) => {
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const bodies: Readonly<Record<string, unknown>> = {
      "/device": { device_code: "code-1", verification_uri: `${origin}/verify` },
      "/.well-known/oauth-authorization-server": { token_endpoint: `${origin}/token` },
      "/grants": paged ? { grants: grants.slice(0, 1), has_more: true, next_cursor: "page 2" } : { grants },
      "/grants?cursor=page%202": { grants: grants.slice(1), has_more: false },
      "/token": { access_token: "device-token", grant_id: "grt_new_0" },
    };
    if (incoming.url === "/token") exchanges += 1;
    incoming.resume();
    incoming.on("end", () => {
      outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(bodies[incoming.url ?? ""] ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const approve = () => {
    for (let index = 0; index < perApproval; index += 1) grants.push({ grant_id: `grt_new_${index}` });
    return Promise.resolve({ outcome: { kind: "returned" } });
  };
  const family = (listed: boolean) => {
    const base = runFor(origin);
    const run = {
      ...base,
      bases: { ...base.bases, as: origin },
      parameters: {
        ...base.parameters,
        routes: {
          ...base.parameters.routes,
          deviceAuthorization: {
            method: "POST",
            url: "{as}/device",
            as: "none" as const,
            body: { client_id: "{clientId}" },
            returns: { deviceCode: "$.device_code", verificationUri: "$.verification_uri" },
          },
          ...(listed && { ownerGrants: { method: "GET", url: "{as}/grants", as: "owner" as const } }),
        },
        ownerLifecycleView: [{ url: "{as}/grants", grants: { path: "grants", facts: { grantId: "grant_id" } } }],
      },
    };
    return tokensFamilyFromKit({
      journey: { client: () => ({ id: "client_1", redirectUri: "http://127.0.0.1/callback" }), otherClient: () => undefined, openReview: approve } as never,
      metadataUrl: `${origin}/.well-known/oauth-authorization-server`,
      queryBase: `${origin}/v1`,
      fixture: { fields: ["id"], sourceId: "https://fixture.invalid/source", stream: "items" },
      run,
      ownerControls: kitTokenOwnerControls(run, async () => ({})),
    });
  };
  return { family, exchanged: () => exchanges, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test("the kit's device grant is approved, named from the owner's grant list and not yet exchanged", async () => {
  const product = await deviceProduct();
  try {
    const device = await product.family(true).deviceGrant?.([{}], "client_1");
    assert.equal(product.exchanged(), 0);
    assert.equal(device?.grantId, "grt_new_0");
    await device?.redeem();
    assert.equal(product.exchanged(), 1);
  } finally {
    await product.close();
  }
});

test("the kit names no grant for a device code without an owner grant list, or when the list shows more than one new grant", async () => {
  for (const [listed, perApproval] of [[false, 1], [true, 2], [true, 0]] as const) {
    const product = await deviceProduct(perApproval);
    try {
      const device = await product.family(listed).deviceGrant?.([{}], "client_1");
      assert.ok(device, `${listed} ${perApproval}`);
      assert.equal(device.grantId, undefined, `${listed} ${perApproval}`);
      assert.equal(product.exchanged(), 0);
    } finally {
      await product.close();
    }
  }
});

test("the kit reads every page of the owner's grant list, and says when the grant comes only with the exchange", async () => {
  const paged = await deviceProduct(1, true);
  const late = await deviceProduct(0);
  try {
    assert.equal((await paged.family(true).deviceGrant?.([{}], "client_1"))?.grantId, "grt_new_0");
    const device = await late.family(true).deviceGrant?.([{}], "client_1");
    assert.match(device?.unnamed ?? "", /creates the grant only at the exchange/u);
    const result = await judge(OWNER_ENDING, () => ({ deviceGrant: () => Promise.resolve(device) }));
    assert.equal(result.outcome, "not-verified");
    assert.match(JSON.stringify(result), /creates the grant only at the exchange/u);
  } finally {
    await paged.close();
    await late.close();
  }
});

const OWNER_ENDING = "AS-44c/token-family-owner-ending-yields-no-token";
const EXPIRY = "AS-44c/token-family-expiry-yields-no-token";
const DEVICE_ID = "grant-of-the-device-code";

type Reply = { readonly status: number; readonly body: unknown };
const REFUSED: Reply = { status: 400, body: { error: "invalid_grant" } };
const ISSUED: Reply = { status: 200, body: { access_token: "device-token" } };

async function judge(caseId: string, change: (family: TokenLifecycleFamily) => Partial<TokenLifecycleFamily>) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, caseId === EXPIRY ? {} : { clock: () => Date.parse("2026-12-01T00:00:00Z") });
  try {
    const family = peer.tokenLifecycle;
    const results = await runFamilyAssertions(testCase, { families: { tokens: { ...family, ...change(family) } } });
    const [result] = results;
    assert.ok(result);
    return legacyAssertion(result);
  } finally {
    await peer.close();
  }
}

/** A device flow whose first exchange answers `reply`, with its grant named or not. */
async function ownerEnding(reply: Reply, grantId: string | null = DEVICE_ID) {
  const ended: string[] = [];
  let exchanges = 0;
  const result = await judge(OWNER_ENDING, (family) => ({
    deviceGrant: () =>
      Promise.resolve({
        ...(grantId !== null && { grantId }),
        redeem: () => {
          exchanges += 1;
          assert.ok(ended.includes(DEVICE_ID), "the code is first exchanged after its grant ended");
          return Promise.resolve(reply);
        },
      }),
    controls: {
      ...(family.controls as NonNullable<TokenLifecycleFamily["controls"]>),
      endGrant: async (id, disposition) => {
        ended.push(id);
        if (id && id !== DEVICE_ID) await family.controls?.endGrant?.(id, disposition);
      },
    },
  }));
  return { result, exchanges };
}

test("the owner ending judges a device code first exchanged after the grant ended", async () => {
  assert.equal((await ownerEnding(ISSUED)).result.outcome, "fail");
  assert.equal((await ownerEnding(REFUSED)).result.outcome, "pass");
  const pending = await ownerEnding({ status: 400, body: { error: "authorization_pending" } });
  assert.equal(pending.result.outcome, "not-verified");
});

test("a device code whose grant cannot be named is left open, never counted as refused", async () => {
  const { result, exchanges } = await ownerEnding(REFUSED, null);
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /device-code exchange \(.*owner's grant list/u);
  assert.equal(exchanges, 0);
});

/** A target whose second client's grants end by themselves a few seconds after approval, or at the end the owner sets. */
async function expiry(reply: Reply, ownerSets = false) {
  let exchangedAt = 0;
  let endsAt = 0;
  const result = await judge(EXPIRY, (family) => ({
    expiryClient: family.client,
    ...(ownerSets && { expiryClientChoice: () => ({ expiresAt: new Date(Math.floor(Date.now() / 1000 + 3) * 1000).toISOString() }) }),
    approve: (url, choice, callback) => {
      endsAt = Date.parse(choice?.expiresAt ?? requestedGrantEnding());
      return family.approve!(url, { expiresAt: new Date(endsAt).toISOString() }, callback);
    },
    deviceGrant: (_details, _client, choice) => {
      endsAt = Date.parse(choice?.expiresAt ?? requestedGrantEnding());
      return Promise.resolve({
        redeem: () => {
          exchangedAt = Date.now();
          return Promise.resolve(reply);
        },
      });
    },
  }));
  return { result, afterEnding: exchangedAt > endsAt };
}

// Each run waits for a real grant to end, so the runs go side by side.
test("expiry judges a device code first exchanged after the grant's end", async () => {
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const ending = (expires_at: string) => ({ status: 200, body: { access_token: "device-token", authorization_details: [{ grant: { expires_at } }] } });
  const [issued, unstated, refused, ownerIssued, ownerRefused, stillRuns] = await Promise.all([
    // With no end chosen by the owner, the reply has to name an end that has passed.
    expiry(ending(new Date(Date.now() - 1000).toISOString())),
    expiry(ISSUED),
    expiry(REFUSED),
    expiry(ISSUED, true),
    expiry(REFUSED, true),
    // The token's own reply says the grant has not ended, so it is not counted against the product.
    expiry(ending(later)),
  ]);
  for (const [{ result, afterEnding }, outcome] of [
    [issued, "fail"],
    [unstated, "not-verified"],
    [refused, "pass"],
    [ownerIssued, "fail"],
    [ownerRefused, "pass"],
    [stillRuns, "not-verified"],
  ] as const) {
    assert.equal(result.outcome, outcome, JSON.stringify(result));
    assert.ok(afterEnding);
  }
});
