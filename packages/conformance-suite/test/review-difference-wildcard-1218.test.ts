// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A request that names the stream "*" is shown in the review as the streams it expands to. The comparison of the request
// with the review must not call that expansion a different set of streams; it still refuses a review that drops a stream
// the request also names.
//
// Protected risk: AS-3 and AS-4 end Not run as "reviewMismatch" on every product that expands the wildcard in its review.

import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewDifference } from "../src/harness/journey/api-approval.ts";

const star = { name: "*", fields: ["*"] };
const reviewed = [{ name: "a", fields: ["x"] }, { name: "b", fields: ["y"] }];

test("a wildcard stream is shown as its expansion", () => {
  assert.deepEqual(reviewDifference(reviewed, "s", [star as never], "s"), {});
});

test("broken twin: a stream the request names beside the wildcard must still be shown, and a plain request keeps its exact set", () => {
  assert.deepEqual(reviewDifference(reviewed, "s", [star as never, { name: "c", fields: [] } as never], "s"), { differs: "the set of streams" });
  assert.deepEqual(reviewDifference(reviewed, "s", [{ name: "a", fields: ["x"] } as never], "s"), { differs: "the set of streams" });
});
