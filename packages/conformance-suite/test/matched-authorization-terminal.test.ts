// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { matchedAuthorizationTerminal } from "../src/tests/matched-authorization-terminal.ts";

test("an unfinished owner interaction does not compare as a changed or matching client answer", () => {
  assert.equal(
    matchedAuthorizationTerminal({ status: 302 }, undefined, () => assert.fail("no callback may be compared")),
    "unobserved"
  );
});

test("a differing observed terminal answer is a comparison failure, not an evidence gap", () => {
  assert.equal(matchedAuthorizationTerminal({ status: 302 }, { status: 400 }, () => false), "changed");
  assert.equal(matchedAuthorizationTerminal({ status: 302 }, { status: 302 }, () => true), "same");
});
