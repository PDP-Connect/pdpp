// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// A real capture: the affected-set review as the personal server served it to the conformance check.
const captured = JSON.parse(
  readFileSync(new URL("./fixtures/owner-affected-review.captured.json", import.meta.url), "utf8")
) as { reviews: { grants: Record<string, any>[] }[] };
const shown = captured.reviews.flatMap(({ grants }) => grants);

test("captured review: keep terms and limit are served as text the parser reads", () => {
  const live = shown.find((grant) => grant.read_state === "active");
  const closed = shown.find((grant) => grant.read_state === "window_closed");
  assert.ok(live && closed);
  assert.equal(
    retentionLimitShown(live.options.keep.retention_limit, { max_duration: "P17D", on_expiry: "delete" }),
    true
  );
  assert.equal(retentionLimitShown(live.options.keep.retention_limit, undefined), false);
  assert.equal(retentionLimitShown(closed.options.keep.retention_limit, undefined), true);
  assert.equal(
    retentionLimitShown(closed.options.keep.retention_limit, { max_duration: "P17D", on_expiry: "delete" }),
    false
  );
  // The same capture with the limit sentence removed fails.
  assert.equal(retentionLimitShown(undefined, { max_duration: "P17D", on_expiry: "delete" }), false);
});

test("captured review: the role served for each read state is the one the suite expects", () => {
  const roles: Record<string, string> = { end: "end-grant", record: "record-disposition" };
  assert.ok(shown.some((grant) => grant.read_state === "window_closed"));
  for (const grant of shown) {
    assert.equal(roles[grant.effect], expectedEffect(grant.read_state), `${grant.grant_id} ${grant.read_state}`);
  }
});
