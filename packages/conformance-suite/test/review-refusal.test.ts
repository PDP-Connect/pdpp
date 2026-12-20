// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { namedFanInAnswer } from "../src/harness/journey/review-refusal.ts";

test("only the named fan-in refusal permits a retry and retains the observed exchange", () => {
  const evidence = {
    request: { method: "GET", url: "<redacted>", headers: {} },
    response: { status: 400, headers: {}, body: "" },
  };
  assert.equal(namedFanInAnswer({ status: 400, json: { error: "invalid_request" }, evidence }), undefined);
  assert.equal(namedFanInAnswer({ status: 503, json: { error: "unsupported_instance_fan_in" } }), undefined);
  assert.equal(namedFanInAnswer({ status: 400, json: { error: "unsupported_instance_fan_in" }, evidence })?.exchange, evidence);
});
