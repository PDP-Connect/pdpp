// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { consentResourceNameState, isSettledClientDeleteRefusal } from "../src/tests/resource-family-access.ts";

test("RS-1 judges an existing client DELETE refusal by HTTP status without treating throttling as a refusal", () => {
  assert.equal(isSettledClientDeleteRefusal(403), true);
  assert.equal(isSettledClientDeleteRefusal(405), true);
  assert.equal(isSettledClientDeleteRefusal(429), false);
  assert.equal(isSettledClientDeleteRefusal(503), false);
  assert.equal(isSettledClientDeleteRefusal(204), false);
});

test("8.L2052a distinguishes an omitted recommendation from malformed published names", () => {
  assert.equal(consentResourceNameState({}), "omitted");
  assert.equal(consentResourceNameState({ resource_name: "Records for this account" }), "valid");
  assert.equal(consentResourceNameState({ resource_name: "  " }), "invalid");
  assert.equal(consentResourceNameState({ resource_name: null }), "invalid");
  assert.equal(consentResourceNameState({ resource_name: "Records\nfor this account" }), "invalid");
});
