// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesUnrestrictedInstanceList } from "../src/tests/resource-family-data-model.ts";

test("an unrestricted record selector does not widen the authorized instance", () => {
  const eligible = ["allowed/a", "allowed/b"];
  const records = [{ instance_id: "allowed", id: "a" }, { instance_id: "allowed", id: "b" }];
  assert.equal(matchesUnrestrictedInstanceList(records, eligible, "allowed"), true);
  assert.equal(matchesUnrestrictedInstanceList(records.slice(1), eligible, "allowed"), false);
  const extra = [...records, { instance_id: "other", id: "c" }];
  assert.equal(matchesUnrestrictedInstanceList(extra, eligible, "allowed"), false);
});
