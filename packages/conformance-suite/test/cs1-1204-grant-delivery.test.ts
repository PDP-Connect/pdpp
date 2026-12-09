// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-32 refresh: the grant in a refresh result counts only when the result's own
// access_token is the token the adapter reports for it. A result that carries the
// grant but no usable (or a different) token delivered nothing a client can use.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { RefreshableGrant, SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { GRANT_DELIVERY_CASES } from "../src/tests/grant-delivery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "top_artists", fields: ["id", "name"] } as unknown as SeededStream;
const grant = {
  version: "0.1.0",
  grant_id: "grt_8f72a1b3",
  issued_at: "2026-04-06T15:00:00Z",
  subject: { id: "user_abc123" },
  client: { client_id: "music_recommendations" },
  source: { kind: "connector", id: "https://registry.pdpp.dev/connectors/spotify" },
  source_declaration: { version: "2026-08-11" },
  purpose_code: "https://pdpp.dev/purpose/personalization",
  purpose_description: "Recommend concerts based on your listening history",
  access_mode: "single_use",
  streams: [
    {
      name: "top_artists",
      instance_ids: ["spotify-account-a"],
      fields: ["id", "name"],
      required_fields: ["id"],
    },
  ],
  retention: { max_duration: "P365D", on_expiry: "delete" },
  expires_at: "2027-04-06T00:00:00Z",
};
const details = [{ type: "https://pdpp.dev/data-access", grant }];

async function outcome(
  resultBody: Record<string, unknown>,
  reportedToken = "refreshed-token",
  refusal?: { readonly refused: true; readonly status: number; readonly errorCode: string }
) {
  const refreshed: RefreshableGrant = {
    accessToken: reportedToken,
    refreshToken: "next-refresh",
    refresh: () => Promise.resolve(null),
    tokenResponseBody: resultBody,
  };
  const adapter = {
    baseUrl: "http://127.0.0.1:1",
    capabilities: {},
    issueRefreshableGrant: () =>
      Promise.resolve({
        accessToken: "original-token",
        refreshToken: "first-refresh",
        tokenResponseBody: { access_token: "original-token", authorization_details: details },
        refresh: () => Promise.resolve(refusal ?? refreshed),
      }),
    coLocatedIntrospect: () =>
      Promise.resolve({
        status: 200,
        json: { active: true, authorization_details: details },
        evidence: {
          request: { method: "POST", url: "introspect", headers: {} },
          response: { status: 200, headers: {} },
        },
      }),
  } as unknown as TargetAdapter;
  const conformanceCase = GRANT_DELIVERY_CASES.find(
    ({ caseId }) => caseId === "AS-32/refresh-result-preserves-immutable-grant"
  );
  assert.ok(conformanceCase);
  const result = await runCase(conformanceCase, makeContext(adapter, [STREAM]));
  return { outcome: result.outcome, detail: legacyDetail(result), evidence: result.evidence ?? [] };
}

it("a refresh result that carries the grant but no access token is not a pass", async () => {
  const result = await outcome({ authorization_details: details });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a refresh result whose access_token is not the token the adapter reports is not a pass", async () => {
  const result = await outcome({ access_token: "the-previous-token", authorization_details: details });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a refresh result that delivers its own token and the original grant passes", async () => {
  const result = await outcome({ access_token: "refreshed-token", authorization_details: details });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a 408 token exchange reply cannot be reported as a product refusal", async () => {
  const result = await outcome({}, "refreshed-token", { refused: true, status: 408, errorCode: "synthetic_timeout" });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.ok(!legacyDetail(result).includes("synthetic_timeout"));
});

it("a passing refresh records the introspection that decided it as its evidence", async () => {
  const result = await outcome({ access_token: "refreshed-token", authorization_details: details });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  assert.deepEqual(
    result.evidence.map(({ response }) => response.status),
    [200]
  );
  const faulty = await outcome({ access_token: "the-previous-token", authorization_details: details });
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});
