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
import { publishedFailure } from "../src/harness/published-failure.ts";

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
