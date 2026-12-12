// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { attributeProductAnswer } from "../src/harness/answer-attribution.ts";
import type { AnswerAttributionReceipt } from "../src/harness/product-answer.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";

function refused(
  request?: AnswerAttributionReceipt["request"],
  errorCode = "invalid_authorization_details",
  refusalForm?: AnswerAttributionReceipt["refusalForm"]
) {
  return attributeProductAnswer(
    new ProductAnswer("authorization.review", {
      status: 400,
      body: { error: errorCode, error_description: "Do not report this private example" },
      ...(request && {
        attribution: {
          request,
          translation: { kind: "direct" },
          ...(refusalForm && { refusalForm }),
        },
      }),
    })
  );
}

test("a proved declared resolution refusal fails only the Core 1244 duty", () => {
  const result = refused({ kind: "valid", reviewResolution: "declared-selection" });
  assert.ok(result && "fail" in result);
  assert.equal(result.fail.recordId, "6.13-1");
  assert.equal(result.dependent?.reason.code, "blocked-by:6.13-1");
  assert.match(result.fail.detail, /HTTP 400 invalid_authorization_details/u);
  assert.doesNotMatch(JSON.stringify(result), /private example/u);
});

test("a suite-proved invalid selection is an Error even if the report has no recognized error code", () => {
  const result = refused({ kind: "valid", grammarFinding: "undeclared-view" }, "unrecognized_error");
  assert.ok(result && "outcome" in result);
  assert.equal(result.outcome, "error");
  assert.equal(result.reason.code, "suite-error");
});

test("the prescribed owner-dependent refusal is Not run and names the fixture", () => {
  const result = refused({ kind: "owner-dependent", when: "owner-dependent" }, "access_denied", "required");
  assert.ok(result && "outcome" in result);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason.code, "fixture:owner-eligible-state");
  assert.match(result.reason.text, /Core 1228/u);
});

test("an unproved 400 cannot be promoted into a failure or a pass", () => {
  for (const result of [
    refused(),
    refused({ kind: "valid" }),
    refused({ kind: "valid", reviewResolution: "declared-selection" }, "access_denied"),
  ]) {
    assert.ok(result && "outcome" in result);
    assert.equal(result.outcome, "not-run");
    assert.equal(result.reason.code, "input:owner-review-acceptance-evidence");
  }
});

test("a refusal of a declared preset named by its id fails the Core 1244 duty whatever code it carries", () => {
  for (const code of ["access_denied", "invalid_authorization_details"]) {
    const result = refused({ kind: "valid", declaredName: "preset" }, code, "required");
    assert.ok(result && "fail" in result, code);
    assert.equal(result.fail.recordId, "6.13-1");
    assert.match(result.fail.detail, /HTTP 400/u);
  }
});

test("a declined suggested view is a named skip citing Core 916, not a failure", () => {
  const result = refused({ kind: "valid", declaredName: "view" }, "access_denied", "required");
  assert.ok(result && "outcome" in result);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason.code, "input:capability:suggested-view-declined");
  assert.match(result.reason.text, /Core 916/u);
});

test("a name the suite did not prove declared, or a translation fault, is not turned into a verdict", () => {
  const unproved = refused({ kind: "valid" }, "access_denied", "required");
  assert.ok(unproved && "outcome" in unproved);
  assert.equal(unproved.reason.code, "input:owner-review-acceptance-evidence");
  const viewFault = attributeProductAnswer(
    new ProductAnswer("authorization.review", {
      status: 400,
      body: { error: "access_denied" },
      attribution: {
        request: { kind: "valid", declaredName: "view" },
        translation: { kind: "unreported", member: "m" },
      },
    })
  );
  assert.ok(viewFault && "outcome" in viewFault);
  assert.notEqual(viewFault.reason.code, "input:capability:suggested-view-declined");
});
