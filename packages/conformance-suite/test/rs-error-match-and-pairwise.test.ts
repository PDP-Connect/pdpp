// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import * as introspection from "../src/tests/resource-family-introspection.ts";
import * as kit from "../src/tests/resource-family-kit.ts";

function reply(status: number, json: unknown, headers: Record<string, string> = {}): PdppResponse {
  return { status, json, headers: new Headers(headers) } as PdppResponse;
}

test("a Core error identity depends on status, type and code, not diagnostic text or body IDs", () => {
  const error = { type: "invalid_request_error", code: "invalid_cursor" };
  const clean = reply(400, { error }, { "Request-Id": "fixture-request" });
  assert.equal(kit.matchesResourceError(clean, "invalid_cursor"), true);
  assert.equal(kit.matchesResourceError(reply(400, { error }), "invalid_cursor"), true);
  assert.equal(kit.matchesResourceError(reply(404, { error }), "invalid_cursor"), false);
  assert.equal(
    kit.matchesResourceError(reply(400, { error: { ...error, type: "permission_error" } }), "invalid_cursor"),
    false
  );
  assert.equal(kit.matchesResourceError(clean, "invalid_request"), false);
});

test("a client detail query uses its own grant's pairwise handle, not the stored fixture identity", () => {
  const family = { fixture: { storedInstances: ["cast-a", "cast-b"], cast: {} } } as unknown as ResourcesFamily;
  assert.equal(typeof kit.clientInstanceQuery, "function");
  assert.deepEqual(kit.clientInstanceQuery(family, { handles: { "cast-a": "client-one" } }, "cast-a"), {
    instance_id: "client-one",
  });
  assert.deepEqual(kit.clientInstanceQuery(family, { handles: { "cast-a": "client-two" } }, "cast-a"), {
    instance_id: "client-two",
  });
  assert.deepEqual(kit.clientInstanceQuery(family, {}, "cast-a"), { instance_id: "cast-a" });
});

test("inactivity is judged by the resulting protocol response, without assuming an external AS call", () => {
  assert.equal(typeof introspection.inactiveReadDecision, "function");
  const decide = introspection.inactiveReadDecision;
  assert.equal(decide(reply(401, undefined, { "WWW-Authenticate": 'Bearer error="invalid_token"' })), true);
  assert.equal(
    decide(reply(200, { object: "list", has_more: false, data: [{ id: "fixture-row", instance_id: "client-one" }] })),
    false
  );
  assert.equal(decide(reply(200, { object: "list", has_more: false, data: [] })), undefined);
  assert.equal(decide(reply(200, { object: "list", has_more: false, data: [{}] })), undefined);
  assert.equal(decide(reply(503, {})), undefined);
});
