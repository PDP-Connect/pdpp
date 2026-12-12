// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeDisclosedCommitments } from "../src/tests/authorization-approved-terms-match-grant.ts";

test("the full set of approved terms matches the issued grant", () => {
  const purpose = "https://example.test/purpose";
  const retention = { max_duration: "P30D", on_expiry: "delete" };
  const streams = [{ name: "books", fields: ["id", "title"] }];
  const review = { streams, purposeCode: purpose, retention };
  const grant = { streams, purpose_code: purpose, retention };
  assert.equal(judgeDisclosedCommitments(review, grant), "pass");
  const extra = { ...grant, streams: [...streams, { name: "archive", fields: ["id"] }] };
  assert.equal(judgeDisclosedCommitments(review, extra), "fail");
  assert.equal(judgeDisclosedCommitments(review, { ...grant, retention: { max_duration: "P60D" } }), "fail");
  assert.equal(judgeDisclosedCommitments(undefined, grant), "not-run");
});
