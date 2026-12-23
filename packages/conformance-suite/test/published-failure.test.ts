// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The line a setup step writes to the run's published log when it stops (absence probes, the authorization and token
// families, the selection seed).
// Protected risk: a product's own error text, or a code no registry names, reaching suite.stderr, which the executor
// publishes with the run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { protocolValue, publishedBody, publishedCode, publishedFailure, SuiteStepError, textClass } from "../src/harness/published-failure.ts";

const PROSE = "synthetic product prose, not for the published log";

test("a product's answer is published as its member, status and registered code only", () => {
  const answer = new ProductAnswer("declarationSubmit", { status: 400, body: { error: "invalid_request", error_description: PROSE } });
  assert.equal(publishedFailure(answer), "product-answered:declarationSubmit HTTP 400 invalid_request");
});

test("a code of the registered shape that Core does not register is left out", () => {
  const answer = new ProductAnswer("ingest", { status: 422, body: { error: "acme_internal_shard_7", error_description: PROSE } });
  const line = publishedFailure(answer);
  assert.equal(line, "product-answered:ingest HTTP 422");
  assert.ok(!line.includes("acme_internal_shard_7"));
});

test("a suite stop is published as its outcome and kind, and any other error as a fixed line", () => {
  const line = publishedFailure(stop.fixture("seed", `the product answered: ${PROSE}`));
  assert.ok(!line.includes(PROSE), line);
  assert.equal(publishedFailure(new Error(PROSE)), "suite error (detail withheld from the published log)");
});

test("public protocol and error fields accept only bounded printable values", () => {
  assert.equal(protocolValue("bytes 2-8/10"), "bytes 2-8/10");
  assert.equal(protocolValue("x".repeat(128)), "x".repeat(128));
  assert.equal(protocolValue("x".repeat(129)), "a protocol value (129 characters)");
  assert.equal(protocolValue('"quoted"'), "a protocol value (8 characters)");
  assert.equal(protocolValue("a\\b"), "a protocol value (3 characters)");
  assert.equal(protocolValue("caf\u00e9"), "a protocol value (4 characters)");
  assert.equal(protocolValue({ value: PROSE }), "a non-text protocol value");
  assert.equal(publishedCode("access_denied"), "access_denied");
  assert.equal(publishedCode("disclosure_unavailable"), "disclosure_unavailable");
  assert.equal(publishedCode("use_dpop_nonce"), "use_dpop_nonce");
  // Shaped like a code but not on Core's list: a product's own code is withheld.
  assert.equal(publishedCode("transport_unavailable"), "an unregistered code");
  assert.equal(publishedCode("bad code"), "an unregistered code");
  assert.equal(publishedCode({ code: "invalid_request" }), "an unregistered code");
  assert.equal(textClass("a description", PROSE), `a description (${PROSE.length} characters)`);
  assert.equal(textClass("a body", { text: PROSE }), "a body");
});

test("a stop the suite wrote publishes its own words, and what the page showed stays private", () => {
  const error = new SuiteStepError("The page offers nothing matching [data-testid=approve].", ` The page states: ${PROSE}.`);
  assert.equal(publishedFailure(error), "The page offers nothing matching [data-testid=approve].");
  assert.match(error.message, /synthetic product prose/u);
  // Broken twin: a plain Error carrying the same words is withheld whole.
  assert.equal(publishedFailure(new Error(error.message)), "suite error (detail withheld from the published log)");
});

test("a reply body publishes its registered error code, never its other members", () => {
  assert.equal(publishedBody("a body", { error: "access_denied", error_description: PROSE }), "access_denied");
  assert.equal(publishedBody("a body", { error: PROSE }), "an unregistered code");
  assert.equal(publishedBody("a body", { message: PROSE }), "a body");
  assert.equal(publishedBody("a body", PROSE), `a body (${PROSE.length} characters)`);
});
