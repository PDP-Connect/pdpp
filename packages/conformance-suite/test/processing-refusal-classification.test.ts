// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyProcessingRefusal } from "../src/tests/processing-refusal.ts";

test("timeouts and throttles do not decide the processing-permissions refusal", () => {
  const refusal = { error: "invalid_authorization_details" };
  assert.equal(classifyProcessingRefusal({ status: 400, body: refusal }), "refused");
  assert.equal(classifyProcessingRefusal({ status: 400, body: { error: "invalid_request" } }), "wrong");

  for (const [status, error] of [
    [408, "request_timeout"],
    [429, "rate_limit_exceeded"],
  ] as const) {
    assert.equal(classifyProcessingRefusal({ status, body: { error } }), "undecided");
    assert.equal(classifyProcessingRefusal({ status, body: refusal }), "undecided");
  }
  const callback = "https://client.example/callback";
  assert.equal(
    classifyProcessingRefusal({ status: 302, body: `${callback}?error=${refusal.error}` }, callback),
    "refused"
  );
});
