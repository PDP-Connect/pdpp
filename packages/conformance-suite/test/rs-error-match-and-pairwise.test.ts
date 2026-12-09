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

test("a Core error identity depends on status and code, and on type only where the sentence is the error-table row", () => {
  const error = { type: "invalid_request_error", code: "invalid_cursor" };
  const clean = reply(400, { error }, { "Request-Id": "fixture-request" });
  assert.equal(kit.matchesResourceError(clean, "invalid_cursor"), true);
  assert.equal(kit.matchesResourceError(reply(400, { error }), "invalid_cursor"), true);
  assert.equal(kit.matchesResourceError(reply(404, { error }), "invalid_cursor"), false);
  assert.equal(kit.matchesResourceError(clean, "invalid_request"), false);
  // Core 2402 to 2403: a type that is absent, unknown or incompatible is opaque, and Core 2234, 2247 and 2257 name only
  // a status and a code. The error-table duty (Core 2413 to 2434) also needs the row's type.
  const wrongType = reply(400, { error: { ...error, type: "permission_error" } });
  assert.equal(kit.matchesResourceError(wrongType, "invalid_cursor"), true);
  assert.equal(kit.matchesResourceErrorTable(clean, "invalid_cursor"), true);
  assert.equal(kit.matchesResourceErrorTable(wrongType, "invalid_cursor"), false);
  assert.equal(
    kit.matchesResourceErrorTable(reply(400, { error: { code: "invalid_cursor" } }), "invalid_cursor"),
    false
  );
  assert.equal(kit.matchesResourceErrorTable(reply(404, { error }), "invalid_cursor"), false);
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
