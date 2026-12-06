// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { restoredRouteDecision } from "../src/tests/authorization-restored-route.ts";

test("redirects, throttling and temporary outages do not decide refusal", async () => {
  for (const status of [302, 408, 429, 502, 503, 504]) {
    assert.equal((await restoredRouteDecision(Response.json({ error: "invalid_request" }, { status }))).decision, "non-decision");
  }
});

test("an HTTP status and uninterpretable payload cannot stand in for a decision", async () => {
  for (const [status, body] of [[401, "not JSON"], [401, '{"error":"invented"}'], [201, '{}']] as const) {
    const result = await restoredRouteDecision(new Response(body, { status }));
    assert.equal(result.decision, "undecodable");
    assert.doesNotMatch(JSON.stringify(result), /invented|not JSON/);
  }
});

test("only decoded acceptance or a defined refusal is decisive", async () => {
  const accepted = Response.json({ request_uri: "synthetic-handle", expires_in: 60 }, { status: 201 });
  const refused = Response.json({ error: "invalid_request" }, { status: 400 });
  assert.deepEqual(await restoredRouteDecision(accepted), { decision: "accepted", value: true });
  assert.deepEqual(await restoredRouteDecision(refused), { decision: "refused", code: "invalid_request" });
});
