// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { legacyUndecided } from "../src/report/interim-legacy.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";

test("A6: a missing source declaration names the publisher's artifact without changing the report label", async () => {
  const source = SOURCE_ARTIFACT_CASES.find(({ caseId }) => caseId === "4.6-3/primary-key-string-types");
  assert.ok(source);
  const result = await source.run({ kind: "sourceArtifacts", limits: [], declaration: undefined });
  assert.deepEqual(result, {
    outcome: "not-verified",
    ...legacyUndecided(
      reason.input(INPUT.artifact("source-declaration"), "A captured declaration object to evaluate 4.6-3")
    ),
  });
});

test("A6: source diagnostics distinguish a missing input, refusal and non-decision without changing statuses", async () => {
  const { sourceCheckWithReason } = await import("../src/source/runner.ts");
  const configured = sourceCheckWithReason({ status: "not-tested", code: "owner-read-not-configured" });
  const refusal = sourceCheckWithReason({
    status: "not-tested",
    code: "declared-endpoint-inaccessible",
    http_status: 403,
  });
  const unavailable = sourceCheckWithReason({
    status: "not-tested",
    code: "declared-endpoint-inaccessible",
    http_status: 503,
  });
  for (const check of [configured, refusal, unavailable]) {
    assert.equal(check.status, "not-tested");
  }
  assert.equal(configured.reason?.code, "control:source.owner-read");
  assert.equal(refusal.reason?.code, "product-answered:source.endpoint");
  assert.equal(unavailable.reason?.code, "rerun");
  assert.deepEqual(sourceCheckWithReason({ status: "pass" }), { status: "pass" });
  assert.deepEqual(sourceCheckWithReason({ status: "fail", code: "unchanged" }), { status: "fail", code: "unchanged" });
});
