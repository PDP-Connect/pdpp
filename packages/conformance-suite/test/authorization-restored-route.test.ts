// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { restoredRouteDecision } from "../src/tests/authorization-restored-route.ts";

test("redirects, throttling and temporary outages do not decide refusal", async () => {
  await Promise.all(
    [302, 408, 429, 502, 503, 504].map(async (status) => {
      assert.equal(
        (await restoredRouteDecision(Response.json({ error: "invalid_request" }, { status }))).decision,
        "non-decision"
      );
    })
  );
});

test("an HTTP status and uninterpretable payload cannot stand in for a decision", async () => {
  await Promise.all(
    (
      [
        [401, "not JSON"],
        [401, '{"error":"invented"}'],
        [201, "{}"],
      ] as const
    ).map(async ([status, body]) => {
      const result = await restoredRouteDecision(new Response(body, { status }));
      assert.equal(result.decision, "undecodable");
      assert.equal(JSON.stringify(result).includes("invented"), false);
      assert.equal(JSON.stringify(result).includes("not JSON"), false);
    })
  );
});

test("only decoded acceptance or a defined refusal is decisive", async () => {
  const accepted = Response.json({ request_uri: "synthetic-handle", expires_in: 60 }, { status: 201 });
  const refused = Response.json({ error: "invalid_request" }, { status: 400 });
  assert.deepEqual(await restoredRouteDecision(accepted), { decision: "accepted", value: true });
  assert.deepEqual(await restoredRouteDecision(refused), { decision: "refused", code: "invalid_request" });
});

test("accepts the structured rejection that actually names unsupported stored state", async () => {
  const typed = { error: { type: "authentication_error", code: "authorization_state.unsupported_legacy_shape" } };
  assert.equal((await restoredRouteDecision(Response.json(typed, { status: 401 }))).decision, "refused");
  assert.equal((await restoredRouteDecision(Response.json(typed, { status: 503 }))).decision, "non-decision");
});

test("a typed refusal does not require the reference server's private error code", async () => {
  const response = Response.json(
    { error: { type: "authentication_error", code: "state_unsupported" } },
    { status: 401 }
  );
  assert.deepEqual(await restoredRouteDecision(response), {
    decision: "refused",
    code: "structured_authentication_refusal",
  });
});
