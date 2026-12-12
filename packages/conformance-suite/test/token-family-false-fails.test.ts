// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { GRANT_LIFECYCLE_CASES } from "../src/tests/grant-lifecycle.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const at = Date.parse("2026-12-01T00:00:00Z");
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const core = "https://pdpp.dev/data-access";

async function verdicts(
  prefix: string,
  change: (family: TokenLifecycleFamily) => TokenLifecycleFamily = (family) => family
) {
  const probe = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.startsWith(`${prefix}/`));
  assert.ok(probe, prefix);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => at });
  try {
    const results = await runFamilyAssertions(probe, { families: { tokens: change(peer.tokenLifecycle) } });
    return Object.fromEntries(results.map((result) => [result.caseId.split("@")[1] ?? prefix, result]));
  } finally {
    await peer.close();
  }
}

function introspection(change: (raw: Record<string, unknown>) => unknown) {
  return (family: TokenLifecycleFamily): TokenLifecycleFamily => ({
    ...family,
    introspect: async (token) => change(object(await family.introspect(token))),
  });
}

function rewriteInitialToken(t: TestContext, edit: (body: Record<string, unknown>) => Record<string, unknown>) {
  const actual = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const req = new Request(input, init);
    const res = await actual(input, init);
    if (!new URL(req.url).pathname.endsWith("/token") || req.method !== "POST" || res.status !== 200) {
      return res;
    }
    if (new URLSearchParams(await req.text()).get("grant_type") !== "authorization_code") {
      return res;
    }
    return Response.json(edit(object(await res.json())), { status: res.status, headers: res.headers });
  });
}

test("a malformed same-grant detail does not become a token binding failure", async () => {
  const result = await verdicts(
    "AS-9",
    introspection((raw) => ({ ...raw, authorization_details: [{ type: core, grant: {} }] }))
  );
  assert.equal(legacyOutcomeName(result["AS-9"]?.outcome), "not-verified");
});

test("a positively wrong grant binding still fails AS-9", async () => {
  const result = await verdicts(
    "AS-9",
    introspection((raw) => ({ ...raw, grant_id: "not-the-issued-grant" }))
  );
  assert.equal(result["AS-9"]?.outcome, "fail");
});

test("Core stream field sets have no authorization change when reordered", async () => {
  let checked = false;
  const result = await verdicts(
    "AS-32",
    introspection((raw) => {
      const details = raw.authorization_details as { grant: { streams: { fields: string[] }[] } }[];
      assert.ok(details[0]?.grant.streams[0]?.fields.length);
      checked = details[0].grant.streams[0].fields.length > 1;
      details[0].grant.streams[0].fields.reverse();
      return raw;
    })
  );
  assert.equal(checked, true);
  assert.equal(result["AS-32"]?.outcome, "pass");
});

test("8.L2001a does not accept a bare object in place of the client-visible grant", async () => {
  const result = await verdicts(
    "8.L1995a",
    introspection((raw) => ({ ...raw, authorization_details: [{ type: core, grant: {} }] }))
  );
  assert.equal(result["8.L2001a"]?.outcome, "fail");
});

function withEmptyRecordAllowlists(body: Record<string, unknown>): Record<string, unknown> {
  return {
    ...body,
    authorization_details: (Array.isArray(body.authorization_details) ? body.authorization_details : []).map((entry) => {
      const detail = object(entry);
      const grant = object(detail.grant);
      return {
        ...detail,
        grant: {
          ...grant,
          streams: (Array.isArray(grant.streams) ? grant.streams : []).map((row) => ({ ...object(row), resources: [] })),
        },
      };
    }),
  };
}

// The case compares the introspected grant with the grant the AS issued (issuedIntrospectionGrantMatches), so the
// empty allowlist has to be what the AS issued as well as what it later reports; changing only the introspection
// answer is a different grant and rightly fails.
test("8.L2001a accepts a schema-valid Core grant with an empty record allowlist", async (t) => {
  rewriteInitialToken(t, withEmptyRecordAllowlists);
  const result = await verdicts("8.L1995a", introspection(withEmptyRecordAllowlists));
  assert.equal(result["8.L2001a"]?.outcome, "pass");
});

test("8.L2001a fails an introspected grant whose record allowlist differs from the one issued", async () => {
  const result = await verdicts("8.L1995a", introspection(withEmptyRecordAllowlists));
  assert.equal(result["8.L2001a"]?.outcome, "fail");
});

test("expires_in uses access-token issuance, not the older grant's timestamp", async (t) => {
  rewriteInitialToken(t, (body) => {
    const details = body.authorization_details as { grant: Record<string, unknown> }[];
    assert.ok(details[0]);
    details[0].grant.issued_at = new Date(at - 120_000).toISOString();
    return body;
  });
  const result = await verdicts("AS-35");
  assert.equal(result["S10-token-security-7"]?.outcome, "pass");
});

test("a finite initial expiry survives a missing refresh proof, but renewal is not verified", async (t) => {
  rewriteInitialToken(t, ({ refresh_token: _outsideScope, ...body }) => body);
  const result = await verdicts("AS-35");
  // AS-35 states the whole Core 2551 sentence, so with no renewal observed it is not verified either.
  assert.equal(legacyOutcomeName(result["AS-35"]?.outcome), "not-verified");
  // 7-1484-4 also states the refresh-family renewal, and 978fe1917e made continuousRenewalWitness leave it Not verified
  // until a renewed token is observed, so a finite initial expiry alone no longer passes it.
  assert.equal(legacyOutcomeName(result["7-1484-4"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(result["AS-35b"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(result["7-1484-4b"]?.outcome), "not-verified");
});

test("a deployed adapter cannot pass an exchange assertion based on a bare in-process refusal", async () => {
  const probe = GRANT_LIFECYCLE_CASES.find(({ caseId }) => caseId === "AS-10/single-use-grant-consumed");
  assert.ok(probe);
  const adapter = {
    targetId: "synthetic-deployed-shape",
    capabilities: { singleUseGrants: true },
    answersInProcess: true,
    issueGrant: async () => ({ accessToken: "fixture", grantId: "fixture-grant" }),
    reissueAgainstConsumedGrant: async (grantId: string) => ({ kind: "refused", grantId, inProcess: true }),
  } as unknown as TargetAdapter;
  const stream: SeededStream = {
    name: "fixture_stream",
    fields: ["id"],
    primaryKey: ["id"],
    recordCount: 1,
    semantics: "mutable_state",
  };
  const result = await runCase(probe, makeContext(adapter, [stream]));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", result.detail ?? result.outcome);
});

test("7-1718-0 passes on an inspected store holding digests only, fails on a retained raw token, and stays open with no inspection", async () => {
  const storage = (change: Parameters<typeof verdicts>[1]) => verdicts("7-1718-0", change);
  const duties = (value: Awaited<ReturnType<NonNullable<TokenLifecycleFamily["capturedLifecycleDuties"]>>>) =>
    (family: TokenLifecycleFamily): TokenLifecycleFamily => ({ ...family, capturedLifecycleDuties: async () => value });
  const digests = await storage(duties({ storage: { inspected: 4, representation: "digests-only" } }));
  assert.equal(digests["7-1718-0"]?.outcome, "pass");
  const raw = await storage(duties({ storage: { inspected: 4, representation: "raw-token-retained" } }));
  assert.equal(raw["7-1718-0"]?.outcome, "fail");
  const none = await storage(duties(null));
  assert.equal(legacyOutcomeName(none["7-1718-0"]?.outcome), "not-verified");
  const empty = await storage(duties({ storage: { inspected: 0, representation: "digests-only" } }));
  assert.notEqual(empty["7-1718-0"]?.outcome, "pass");
});
