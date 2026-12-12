// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesApprovedFixtureDetail } from "../src/tests/authorization-family-grants.ts";

const request = { source: { id: "fixture" }, purpose_code: "urn:fixture", streams: [{ name: "sample", fields: ["title"] }] };
const valid = { source: { id: "fixture" }, purpose_code: "urn:fixture", streams: [{ name: "sample", fields: ["id", "title"] }] };

test("the issued selection belongs to the independently observed fixture request", () => {
  assert.equal(matchesApprovedFixtureDetail(valid, request), true);
  assert.equal(matchesApprovedFixtureDetail({ ...valid, streams: [{ name: "other", fields: ["id", "title"] }] }, request), false);
  assert.equal(matchesApprovedFixtureDetail({ ...valid, streams: [{ name: "sample", fields: ["id", "title", "extra"] }] }, request), false);
  assert.equal(matchesApprovedFixtureDetail({ ...valid, streams: [...valid.streams, ...valid.streams] }, request), false);
});
