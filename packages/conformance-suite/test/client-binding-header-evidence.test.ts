// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { clientBindingHeaderEvidence } from "../src/tests/token-family.ts";

test("CORS exposure names a header but does not supply binding data", () => {
  assert.equal(clientBindingHeaderEvidence(new Headers({
    "Access-Control-Expose-Headers": "X-Request-Id, pdpp_instance_bindings",
  })), "absent");
});

test("direct or structured binding members remain decisive; a prose mention is unresolved", () => {
  assert.equal(clientBindingHeaderEvidence(new Headers({ pdpp_instance_bindings: "[]" })), "present");
  assert.equal(clientBindingHeaderEvidence(new Headers({
    "X-Diagnostic": '{"pdpp_instance_bindings":[]}',
  })), "present");
  assert.equal(clientBindingHeaderEvidence(new Headers({
    Link: '<https://example.invalid/docs/pdpp_instance_bindings>; rel="describedby"',
  })), "unresolved");
});
