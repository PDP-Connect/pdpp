// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { containsProtocolMember } from "../src/tests/token-family.ts";

test("a client response check finds the protected member, not a similar name or value", () => {
  const key = "pdpp_instance_bindings";
  assert.equal(containsProtocolMember({ grant: [{ details: { [key]: [] } }] }, key), true);
  assert.equal(containsProtocolMember({ grant: [{ details: { [`${key}_visible`]: key } }] }, key), false);
  assert.equal(containsProtocolMember({ note: `The server withholds ${key}.` }, key), false);
});
