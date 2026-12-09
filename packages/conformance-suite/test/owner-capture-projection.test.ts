// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import { matchesCapturedResponse, request } from "../src/harness/http.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import type { OwnerCaptureProjection, OwnerLifecycleHistory } from "../src/harness/owner-lifecycle.ts";
import { projectOwnerCapture } from "../src/tests/owner-capture-projection.ts";
import { bindOwnerCapture, body, observed } from "../src/tests/owner-lifecycle-kit.ts";

const endpoint = "https://owner.example.test/instruction";

function captured(json: unknown) {
  return request(endpoint, endpoint, {
    fetch: async () =>
      new Response(JSON.stringify(json), {
        status: 200,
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

const isNotRun = (error: unknown) => stopOutcomeOf(error)?.outcome === "not-run";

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
});

test("selects precisely the requested grant and does not choose an ambiguous match", () => {
  const json = { rows: [{ key: "other", stage: "offered" }, { key: "grant-a", stage: "recorded" }] };
  const mapping = {
    "grants.0.grantId": { list: "rows", key: "key", field: "key" },
    "grants.0.stage": { list: "rows", key: "key", field: "stage" },
  };
  assert.deepEqual(projectOwnerCapture(json, mapping, "grant-a"), {
    grants: [{ grantId: "grant-a", stage: "recorded" }],
  });
  assert.throws(() => projectOwnerCapture({ rows: [json.rows[1], json.rows[1]] }, mapping, "grant-a"), isNotRun);
});

test("a missing mapped field stops instead of fabricating a value", async () => {
  const reply = await captured({ grant_id: "grant-a" });
  await assert.rejects(
    history(reply, { grantId: "grant_id", "instruction.accepted_at": "lifecycle.accepted" }).instruction("grant-a"),
    (error: unknown) => isNotRun(error) && /instruction\.accepted_at/u.test(String(error))
  );
});

test("executable, defaulting, and unsafe mappings are rejected", () => {
  const json = { grant_id: "grant-a" };
  assert.throws(() => projectOwnerCapture(json, { grantId: () => "grant-a" }), isNotRun);
  assert.throws(() => projectOwnerCapture(json, { grantId: { default: "grant-a" } }), isNotRun);
  assert.throws(() => projectOwnerCapture(json, { "__proto__.spoofed": "grant_id" }), isNotRun);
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
