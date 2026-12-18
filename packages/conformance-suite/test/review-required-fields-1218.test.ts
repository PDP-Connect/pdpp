// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A review lists the fields a product always grants with a stream (its key), beside the fields the request named. A
// request for one field is not contradicted by a review that also shows the key it marks required.
import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewDifference } from "../src/harness/journey/api-approval.ts";

const asked = [{ name: "notes", fields: ["title"], instanceIds: [] }];

test("a required field the review adds is not a difference", () => {
  const shown = [{ name: "notes", fields: ["title", "id"], required_fields: ["id"] }];
  assert.deepEqual(reviewDifference(shown, "src", asked, "src"), {});
});

test("a field the review adds without marking it required is still a difference", () => {
  const shown = [{ name: "notes", fields: ["title", "body"], required_fields: ["id"] }];
  assert.deepEqual(reviewDifference(shown, "src", asked, "src"), { differs: "the fields of notes" });
});
