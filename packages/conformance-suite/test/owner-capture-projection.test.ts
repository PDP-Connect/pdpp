// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { capturedWireResponse, matchesCapturedResponse, request } from "../src/harness/http.ts";
import type { OwnerCaptureProjection, OwnerLifecycleHistory } from "../src/harness/owner-lifecycle.ts";
import { projectOwnerCapture } from "../src/tests/owner-capture-projection.ts";
import { bindOwnerCapture, body, observed } from "../src/tests/owner-lifecycle-kit.ts";

const GRANT_ROW_PATH = /grants\.0\.grantId/u;
const ACCEPTED_AT_PATH = /instruction\.accepted_at/u;

const endpoint = "https://owner.example.test/instruction";

function captured(json: unknown, status = 200) {
  return request(endpoint, endpoint, {
    fetch: async () =>
      new Response(JSON.stringify(json), {
        status,
        headers: { "content-type": "application/json" },
      }),
  });
}

function history(reply: PdppResponse, projection?: OwnerCaptureProjection): OwnerLifecycleHistory {
  const get = async () => reply;
  return bindOwnerCapture({
    captures: {
      endpoints: { instruction: endpoint },
      ...(projection && { projections: { instruction: projection } }),
    },
    endingSurfaces: [],
    instruction: get,
    read: get,
    securityEnd: get,
    view: get,
  });
}

function endingReview(reply: PdppResponse, mapping: OwnerCaptureProjection) {
  const get = async () => reply;
  const bound = bindOwnerCapture({
    endingSurfaces: [
      { id: "test-ending", kind: "interactive", endpoint, review: get, submit: get, projections: { review: mapping } },
    ],
    instruction: get,
    read: get,
    securityEnd: get,
    view: get,
  });
  const review = bound.endingSurfaces[0]?.review;
  assert.ok(review);
  return review;
}

const isNotRun = (error: unknown) => stopOutcomeOf(error)?.outcome === "not-run";
const needCode = (error: unknown, code: string) => stopOutcomeOf(error)?.reason.code === `fixture:${code}`;

test("applies the projection to captured bytes and ignores conflicting kit JSON", async () => {
  const response = await captured({ grant_id: "grant-a", lifecycle: { accepted: "observed" } });
  const reply = await history(
    { ...response, json: { grantId: "kit-value" } },
    { grantId: "grant_id", "instruction.accepted_at": "lifecycle.accepted" }
  ).instruction("grant-a");
  assert.deepEqual(body(reply), { grantId: "grant-a", instruction: { accepted_at: "observed" } });
  assert.deepEqual(reply.json, response.json);
  assert.equal(matchesCapturedResponse(reply, "GET"), true);
  assert.equal(observed(true, "Projected owner exchange", [reply]).outcome, "pass");
  assert.deepEqual(body({ ...reply }), body(reply));
  assert.equal(observed(true, "Projected owner exchange, copied", [{ ...reply }]).outcome, "pass");
});

test("selects precisely the requested grant and does not choose an ambiguous match", () => {
  const json = {
    rows: [
      { key: "other", stage: "offered" },
      { key: "grant-a", stage: "recorded" },
    ],
  };
  const mapping = {
    "grants.0.grantId": { list: "rows", key: "key", field: "key" },
    "grants.0.stage": { list: "rows", key: "key", field: "stage" },
  };
  assert.deepEqual(projectOwnerCapture(json, mapping, "erasure", "grant-a"), {
    grants: [{ grantId: "grant-a", stage: "recorded" }],
  });
  assert.throws(
    () => projectOwnerCapture({ rows: [json.rows[1], json.rows[1]] }, mapping, "erasure", "grant-a"),
    (error: unknown) => needCode(error, "owner-capture-shape") && GRANT_ROW_PATH.test(String(error))
  );
});

test("a missing mapped field stops instead of fabricating a value", async () => {
  const reply = await captured({ grant_id: "grant-a" });
  await assert.rejects(
    history(reply, { grantId: "grant_id", "instruction.accepted_at": "lifecycle.accepted" }).instruction("grant-a"),
    (error: unknown) => isNotRun(error) && ACCEPTED_AT_PATH.test(String(error))
  );
});

test("executable, defaulting, and unsafe mappings are rejected", () => {
  const json = { grant_id: "grant-a" };
  assert.throws(() => projectOwnerCapture(json, { grantId: () => "grant-a" }, "instruction"), isNotRun);
  assert.throws(() => projectOwnerCapture(json, { grantId: { default: "grant-a" } }, "instruction"), isNotRun);
  assert.throws(() => projectOwnerCapture(json, { "__proto__.spoofed": "grant_id" }, "instruction"), isNotRun);
});

test("mapped capture rejects bytes that no longer match the independently recorded response", async () => {
  const response = await captured({ grant_id: "grant-a" });
  const bytes = Uint8Array.from(response.body);
  bytes[0] = 0;
  await assert.rejects(history({ ...response, body: bytes }, { grantId: "grant_id" }).instruction("grant-a"), isNotRun);
});

test("an undeclared mapping preserves the identity path", async () => {
  const response = await captured({ grantId: "grant-a", instruction: { accepted_at: "original" } });
  const reply = await history(response).instruction("grant-a");
  assert.deepEqual(body(reply), response.json);
  assert.equal(observed(true, "Unmapped owner exchange", [reply]).outcome, "pass");
  const replaced = await history({ ...response, json: { grantId: "fabricated" } }).instruction("grant-a");
  assert.equal(observed(true, "Unmapped owner exchange", [replaced]).outcome, "not-run");
});

test("a product refusal remains the first deciding reply even when its success mapping is declared", async () => {
  const reply = await captured({ error: "invalid_request" }, 409);
  const refusal = await history(
    { ...reply, json: { error: "adapter-substitute" } },
    { grantId: "grant_id", "instruction.accepted_at": "lifecycle.accepted" }
  ).instruction("grant-a");
  assert.deepEqual(body(refusal), { error: "invalid_request" });
  assert.equal(
    observed(refusal.status === 409 && body(refusal).error === "invalid_request", "Owner refusal", [refusal]).outcome,
    "pass"
  );
});

test("an ending-surface review renames captured grant fields for the requested row", async () => {
  const reply = await captured({ owner_grant: "grant-a", rows: [{ key: "grant-a", options: ["keep", "delete"] }] });
  const review = endingReview(reply, {
    grantId: "owner_grant",
    "grants.0.grantId": { list: "rows", key: "key", field: "key" },
    "grants.0.choices": { list: "rows", key: "key", field: "options" },
  });
  const result = await review({ grantId: "grant-a" });
  assert.deepEqual(body(result), { grantId: "grant-a", grants: [{ grantId: "grant-a", choices: ["keep", "delete"] }] });
  assert.equal(matchesCapturedResponse(result, "GET"), true);
});

test("a projected top-level grant must match the selector's requested grant", async () => {
  const reply = await captured({ owner_grant: "grant-b", rows: [{ key: "grant-a" }] });
  const review = endingReview(reply, {
    grantId: "owner_grant",
    "grants.0.grantId": { list: "rows", key: "key", field: "key" },
  });
  await assert.rejects(review({ grantId: "grant-a" }), (error: unknown) =>
    needCode(error, "correlated-owner-http-capture")
  );
});

test("a projection cannot reuse, overlap, or expand a source, or target a field for another view", () => {
  const selection = { list: "rows", key: "key", field: "key" };
  const invalid = (error: unknown) => needCode(error, "owner-capture-projection");
  assert.throws(() => projectOwnerCapture({}, { grantId: "id", firstReturnedAt: "id" }, "instruction"), invalid);
  assert.throws(
    () => projectOwnerCapture({}, { instruction: "history", firstReturnedAt: "history.first" }, "instruction"),
    invalid
  );
  assert.throws(
    () => projectOwnerCapture({}, { "grants.0.grantId": selection, "grants.0.stage": selection }, "erasure"),
    invalid
  );
  assert.throws(() => projectOwnerCapture({}, { complete: "rows", "grants.0.grantId": selection }, "submit"), invalid);
  assert.throws(() => projectOwnerCapture({}, { "grants.0.grantId": "id" }, "erasure"), invalid);
  assert.throws(() => projectOwnerCapture({}, { "grants.0.choices.0": selection }, "security"), invalid);
  assert.throws(() => projectOwnerCapture({}, { complete: "done" }, "instruction"), invalid);
});

test("a present value with the wrong type is not-run for capture shape, not a missing field", async () => {
  const reply = await captured({ grant_id: "grant-a", lifecycle: { accepted: 42 } });
  await assert.rejects(
    history(reply, { grantId: "grant_id", "instruction.accepted_at": "lifecycle.accepted" }).instruction("grant-a"),
    (error: unknown) => needCode(error, "owner-capture-shape") && ACCEPTED_AT_PATH.test(String(error))
  );
});

test("the independent reply reader declines malformed body or headers without throwing", async () => {
  const reply = await captured({ grant_id: "grant-a" });
  for (const candidate of [null, { ...reply, body: "bad" }, { ...reply, headers: null }]) {
    assert.equal(capturedWireResponse(candidate, "GET"), undefined);
  }
});
