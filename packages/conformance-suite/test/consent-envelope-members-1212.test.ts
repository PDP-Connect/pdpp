// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { envelopeMemberCoverage, ENVELOPE_CARRIED } from "../src/tests/review-duty-wording.ts";

test("every actual envelope member needs a captured affirmative statement", () => {
  const complete = "Every disclosed record includes the record key, stream name, and account handle.";
  assert.equal(ENVELOPE_CARRIED(complete), true);
  assert.deepEqual(envelopeMemberCoverage([complete]), { missing: [], omitted: [] });
  assert.deepEqual(envelopeMemberCoverage(["Every record includes the record key."]).missing, ["stream name", "connection handle"]);
  assert.equal(ENVELOPE_CARRIED("Envelope identifiers are included in every disclosed record."), false);
});

test("explicit omission is contradictory even beside a full affirmative claim", () => {
  assert.deepEqual(
    envelopeMemberCoverage([
      "Every record includes the record key, stream name and connection handle.",
      "Every record is sent without the stream name.",
    ]).omitted,
    ["stream name"]
  );
});
