// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { as30bFailure, belowFloorCheck } from "../src/tests/authorization-family-grants.ts";

test("AS-30b accepts refusal or issued fields matching the reviewed floor", () => {
  const floor = ["id"];
  assert.equal(belowFloorCheck({ floor, issued: false, refused: true }), true);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"], reviewedFields: ["title", "id"] }), true);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["title"], reviewedFields: ["title"] }), false);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"], reviewedFields: ["id"] }), false);
  assert.equal(belowFloorCheck({ floor, issued: false, notCarried: true }), "narrowing");
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"] }), undefined);
});

test("AS-30b names the sub-check that failed, with the values it compared", () => {
  const base = { baselineWithinLimits: true, ceilingProbe: true as const, floor: ["id"] };
  assert.match(as30bFailure({ ...base, baselineWithinLimits: false, baselineFields: ["title", "private_note"] }), /baseline grant exceeded its limits.*title, private_note/u);
  assert.match(as30bFailure({ ...base, ceilingProbe: false }), /outside the field ceiling was issued/u);
  assert.match(as30bFailure({ ...base, belowFloorIssuedFields: ["title"], belowFloorReviewedFields: ["title"] }), /omitted the floor field \[id\]: it issued \[title\]/u);
  assert.match(
    as30bFailure({ ...base, belowFloorIssuedFields: ["title", "id"], belowFloorReviewedFields: ["title", "note", "id"] }),
    /differed from the approved final review: it issued \[title, id\] and the review showed \[title, note, id\]/u
  );
  assert.match(as30bFailure({ ...base, belowFloorIssuedFields: ["id"] }), /review showed none/u);
});
