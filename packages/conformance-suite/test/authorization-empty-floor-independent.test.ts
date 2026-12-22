// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRequiredFloorVerdicts } from "../src/tests/authorization-family-grants.ts";

test("missing corroboration cannot erase the empty-floor decision from the issued grant", () => {
  const missingReview = [undefined, undefined, undefined];
  const valid = emptyRequiredFloorVerdicts({ required_fields: [] }, undefined, missingReview);
  assert.equal(valid["7-1400-6"].outcome, "pass");
  assert.equal(valid["AS-51c"].outcome, "not-run");
  const invalid = emptyRequiredFloorVerdicts({}, undefined, missingReview);
  assert.equal(invalid["7-1400-6"].outcome, "fail");
  assert.equal(invalid["AS-51c"].outcome, "fail");
  const absent = emptyRequiredFloorVerdicts(undefined, undefined, missingReview);
  assert.equal(absent["7-1400-6"].outcome, "not-run");
});
