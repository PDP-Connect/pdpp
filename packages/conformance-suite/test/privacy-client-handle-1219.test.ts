// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client's pairwise handle for an approved instance, read from the product's introspection of the token it issued.
// Protected risk: a handle taken for the wrong stream or instance (the privacy case would then judge another instance's
// handle), or one guessed when the product names several.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientHandleOf } from "../src/harness/families/privacy-successful.ts";

const bindings = [
  { stream: "items", rs_instance: "inst_a", instance_id: "pw_a" },
  { stream: "items", rs_instance: "inst_b", instance_id: "pw_b" },
  { stream: "other", rs_instance: "inst_a", instance_id: "pw_o" },
];

describe("the client's handle for an approved instance", () => {
  it("is the binding of the approved stream and instance", () => {
    assert.equal(clientHandleOf({ pdpp_instance_bindings: bindings }, "items", "inst_a"), "pw_a");
  });

  it("is absent when no binding or several bindings match (broken twins)", () => {
    assert.equal(clientHandleOf({ pdpp_instance_bindings: bindings }, "items", "inst_z"), undefined);
    assert.equal(clientHandleOf({ pdpp_instance_bindings: [...bindings, { stream: "items", rs_instance: "inst_a", instance_id: "pw_dup" }] }, "items", "inst_a"), undefined);
    assert.equal(clientHandleOf({}, "items", "inst_a"), undefined);
    assert.equal(clientHandleOf(null, "items", "inst_a"), undefined);
  });
});
