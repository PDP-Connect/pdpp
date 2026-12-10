// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedEffect, retentionLimitShown } from "../src/tests/owner-keep-terms.ts";

const limited = { max_duration: "P17D", on_expiry: "delete" };
const SERVED_LIMIT =
  "The app may keep each record for at most 17 days after it first received it, then must delete it.";
const SERVED_NO_LIMIT =
  "The app states no retention limit, so it may keep the data until it receives a deletion request.";

test("typed retention is compared exactly, absence as null", () => {
  assert.equal(retentionLimitShown(limited, limited), true);
  assert.equal(retentionLimitShown({ ...limited, max_duration: "P3D" }, limited), false);
  assert.equal(retentionLimitShown(null, undefined), true);
  assert.equal(retentionLimitShown(undefined, limited), false);
});

test("served display text must name the issued ceiling and the expiry action", () => {
  assert.equal(retentionLimitShown(SERVED_LIMIT, limited), true);
  assert.equal(retentionLimitShown(SERVED_LIMIT.replace("17", "18"), limited), false);
  assert.equal(retentionLimitShown(SERVED_LIMIT, { ...limited, on_expiry: "anonymize" }), false);
  assert.equal(retentionLimitShown(SERVED_NO_LIMIT, limited), false);
});

test("a grant issued without retention must be shown as having no limit", () => {
  assert.equal(retentionLimitShown(SERVED_NO_LIMIT, undefined), true);
  assert.equal(retentionLimitShown(SERVED_LIMIT, undefined), false);
  assert.equal(retentionLimitShown("The app may keep the data.", undefined), false);
});

test("a product that omits the retention limit still fails", () => {
  for (const omitted of [undefined, "", "The app may keep the data it already received."]) {
    assert.equal(retentionLimitShown(omitted, limited), false);
    assert.equal(retentionLimitShown(omitted, undefined), false);
  }
});

test("a live grant must be an end-grant entry; showing record for it fails", () => {
  assert.equal(expectedEffect("active"), "end-grant");
  assert.notEqual(expectedEffect("active"), "record-disposition");
});

test("Core 1483: a closed window is not an ending, so it stays an end-grant entry", () => {
  assert.equal(expectedEffect("window_closed"), "end-grant");
  assert.equal(expectedEffect("expired"), "record-disposition");
  assert.equal(expectedEffect("revoked"), "record-disposition");
  assert.equal(expectedEffect(undefined), undefined);
});
