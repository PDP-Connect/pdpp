// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { recordedReviewCallback } from "../src/harness/families/flip-auth-privacy.ts";
import { lifetimeDecision } from "../src/tests/resource-family-local-validation.ts";

test("paired review names only the actually received callback for the registered destination and state", () => {
  const redirect = "http://127.0.0.1:12121/callback";
  const heard = `${redirect}?state=this-review&error=access_denied`;
  assert.equal(recordedReviewCallback(heard, redirect, "this-review")?.recorded?.url, heard);
  assert.equal(recordedReviewCallback(undefined, redirect, "this-review"), undefined);
  assert.equal(recordedReviewCallback(heard, redirect, "previous-review"), undefined);
  assert.equal(recordedReviewCallback(heard.replace(":12121", ":12122"), redirect, "this-review"), undefined);
});

test("positive kit-supplied local lifetime evidence requests a statement rather than a pass or suite error", (t) => {
  const old = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
  t.after(() => {
    if (old === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
    else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = old;
  });
  const result = lifetimeDecision({
    independentlyCorrelated: true,
    validationStartedAt: 0,
    decisionAt: 60_000,
    expiresAt: null,
    withinWindowControl: true,
    use: "refused-expired-result",
    status: 401,
  });
  assert.equal(result.outcome, "not-run");
  if (result.outcome === "not-run") assert.equal(result.reason.code, "input:statement-list");
});
