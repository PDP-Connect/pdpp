// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { preservesDefaultContract } from "../src/tests/resource-contract-change.ts";

const answered = (version: string, title: string) => ({
  status: 200,
  headers: new Headers({ "PDPP-Version": version }),
  json: { object: "list", has_more: false, data: [{ id: "record", data: { title } }] },
});

test("a changed record does not change the default contract selection", () => {
  assert.equal(preservesDefaultContract(answered("0.1", "initial")), true);
  assert.equal(preservesDefaultContract(answered("0.1", "changed")), true);
  assert.equal(preservesDefaultContract(answered("0.2", "changed")), false);
});
