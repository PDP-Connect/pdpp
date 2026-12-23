// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseChannelError } from "../src/harness/case-channel-client.ts";
import { CaseRecoveryError } from "../src/harness/case-lifecycle-fence.ts";
import { publishedFailure } from "../src/harness/published-failure.ts";
import { STARTUP_FAILURE_TEXT } from "../src/harness/startup-failure.ts";

test("a named restart failure publishes the action, never its private detail", () => {
  const detail = "private fixture log with a hostname";
  const named = publishedFailure(new CaseChannelError("start-again", 500, detail, "restart-not-ready"));
  assert.match(named, /readiness check before the deadline/);
  assert.doesNotMatch(named, /private fixture/);
  assert.equal(publishedFailure(new Error(detail)), "suite error (detail withheld from the published log)");
});

test("a failed hand-back names why the product did not start again", () => {
  const named = STARTUP_FAILURE_TEXT["restart-exited-before-ready"];
  assert.equal(new CaseRecoveryError("restart", "failed", { status: 500, named }).diagnostic, `restart: ${named}`);
  assert.equal(new CaseRecoveryError("restart", "failed", { status: 500 }).diagnostic, "restart: HTTP 500");
});
