// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client cases the suite judges for UU API on its own, run through the adapter against a model of UU API's routes
// (test/fixtures/uu-route-model.ts, which follows the product code at the pinned commit). A baseline outcome is what
// that code predicts, not an observation of the real service. Each seeded defect is one place the model departs from
// the product: the judgement must fail with it on, and the same case must pass with it off.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { evaluateWire } from "../src/harness/lifecycle-wire-trace.ts";
import { makeContext, runFamilyCase } from "../src/harness/runner.ts";
import { createUuApiAdapter } from "../src/targets/uu-api-adapter.ts";
import { SUITE_TEST_CATALOG_SOURCE, TEST_CATALOG_VARIABLE } from "../src/targets/uu-api-test-catalog.ts";
import type { UuWireCapture } from "../src/targets/uu-api-wire-trace.ts";
import { captureUuFetch, readUuWireCapture, wireTraceFromPeerLog } from "../src/targets/uu-api-wire-trace.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../src/tests/lifecycle-wire-observation.ts";
import type { ModelDefect } from "./fixtures/uu-route-model.ts";
import { MODEL_APP_KEY, MODEL_KEY, MODEL_OTHER_APP_KEY, startUuRouteModel } from "./fixtures/uu-route-model.ts";

const READ_BLOB_SIZE = /readBlobSize/u;
const CLIENT_ONLY = /judge only what a client sent/u;

async function outcomeOf(caseId: string, defect?: ModelDefect) {
  const model = await startUuRouteModel(new Set(defect ? [defect] : []));
  const captureDirectory = mkdtempSync(join(tmpdir(), "uu-wire-"));
  const capturePath = join(captureDirectory, "requests.jsonl");
  const restore = captureUuFetch(capturePath);
  const adapter = createUuApiAdapter({
    appKey: MODEL_APP_KEY,
    baseUrl: model.baseUrl,
    commit: "841e880",
    encryptionKey: MODEL_KEY,
    otherApp: () => Promise.resolve({ appKey: MODEL_OTHER_APP_KEY }),
    seedGrant: model.seedGrant,
    wireCapture: () => readUuWireCapture(capturePath),
  });
  try {
    const heldData = adapter.families?.heldData;
    assert.ok(heldData);
    const family = HELD_DATA_FAMILY_CASES.find((candidate) => candidate.caseId === caseId);
    if (family) {
      return await runFamilyCase(family, { families: { heldData } });
    }
    // A client case run on its own, as the suite does for the client group.
    const client = await heldData.openClient();
    const found = [...CLIENT_CASES, ...LIFECYCLE_WIRE_OBSERVATION_CASES].find(
      (candidate) => candidate.caseId === caseId
    );
    assert.ok(found, caseId);
    try {
      return { caseId, ...(await found.run({ ...makeContext(adapter, []), client } as never)) };
    } finally {
      await client.fixture.close();
    }
  } finally {
    await adapter.teardown();
    await model.close();
    restore();
    rmSync(captureDirectory, { recursive: true });
  }
}

/** Each row: the case, the model defect that must make it fail, and the clauses it answers for. */
const JUDGEMENTS: readonly (readonly [caseId: string, defect: ModelDefect])[] = [
  // T1: the token never leaves UU API, and no other application reads through this application's grant.
  ["3.0-2/token-is-not-given-to-the-application", "echo-token"],
  ["3.0-2/ungranted-caller-cannot-exercise-the-token", "serve-other-app"],
  // T5: the cursor is forwarded as it came, and the warning's wording decides nothing.
  ["CL-3/forwards-cursors-as-opaque-values", "rewrite-cursor"],
  ["8.L2232-1/client-branches-on-warning-code-not-message-text", "branch-on-warning-message"],
  // V1: the peer's status stays authoritative behind an unfamiliar code, and a version it cannot confirm is no data.
  ["CL-7/unknown-error-code-keeps-http-status-authoritative", "unknown-code-to-410"],
  ["CL-7/status-incompatible-code-does-not-override-status", "retry-on-cursor-expired"],
  ["CL-7/unknown-error-identifiers-do-not-break-parser", "crash-on-object-code"],
  ["CL-32/rejects-unconfirmed-http-version-on-record-read", "accept-unconfirmed-version"],
  ["CL-32/refuses-data-from-unconfirmed-http-version", "accept-unconfirmed-version"],
  // W1: the lifecycle requests the peer logged name one grant, and the revocation carries the owner's choice.
  ["CL-21/observed-client-names-grants-as-lifecycle-requires", "duplicate-grant-id"],
  ["CL-21/observed-client-revocation-conveys-the-owner-choice", "omit-disposition-on-revocation"],
  // W2: the revocation carries the time the owner chose, not the time the call arrived.
  ["CL-21/observed-client-revocation-reports-the-time-of-the-choice", "revocation-reports-arrival-time"],
  // R1: a page-level member Core does not define is not followed as paging, and does not hide the page's records.
  ["CL-15/ignores-list-and-record-response-extensions", "follow-page-hint"],
  // V2: every Core read operation UU API carries pins the version; it has no blob size route to judge.
  ["CL-32/pins-http-version-on-every-core-read-operation", "omit-version-on-core-operations"],
];

for (const [caseId, defect] of JUDGEMENTS) {
  test(`UU API ${caseId}: its code predicts pass, and the ${defect} defect fails it`, async () => {
    const clean = await outcomeOf(caseId);
    assert.equal(clean.outcome, "pass", JSON.stringify(clean).slice(0, 600));
    const seeded = await outcomeOf(caseId, defect);
    assert.equal(seeded.outcome, "fail", JSON.stringify(seeded).slice(0, 600));
  });
}

test("UU API names the blob size route it does not have, and the version case still judges the routes it does", async () => {
  const result = await outcomeOf("CL-32/pins-http-version-on-every-core-read-operation");
  assert.equal(result.outcome, "pass");
  const text = JSON.stringify(result);
  assert.match(text, READ_BLOB_SIZE);
});

test("a trace the suite's own peer logged judges client groups only, never what an authorization server decided", () => {
  const trace = wireTraceFromPeerLog({
    captureId: "peer",
    clientId: "client",
    issuer: "http://peer.invalid",
    requests: [],
  });
  const expected = { endpoint: trace.configuration?.endpoint ?? "", issuer: "http://peer.invalid", proofWindowMs: 0 };
  assert.deepEqual(evaluateWire(trace, expected, "client-request-shape").problems, []);
  for (const group of [
    "dpop-binding",
    "dpop-checks",
    "assertion",
    "invalid-request",
    "disabled-token",
    "recovery",
  ] as const) {
    assert.match(evaluateWire(trace, expected, group).problems.join(" "), CLIENT_ONLY, group);
  }
});

test("captured recovery egress is judged: one recovery detail passes, extra detail or authority fails", () => {
  const row = {
    clientId: "client",
    kind: "recovery",
    sentAt: 1000,
    url: "http://account.invalid/api/pdpp/par",
  } as const;
  const lifecycle = "https://pdpp.dev/grant-lifecycle";
  const judge = (clientCapture: readonly UuWireCapture[]) => {
    const trace = wireTraceFromPeerLog({
      captureId: "peer",
      clientId: "client",
      issuer: "http://peer.invalid",
      accountOrigin: "http://account.invalid",
      clientCapture,
      requests: [],
    });
    const expected = { endpoint: trace.configuration?.endpoint ?? "", issuer: "http://peer.invalid", proofWindowMs: 0 };
    return (["client-recovery-request", "client-recovery-read"] as const).map(
      (group) => evaluateWire(trace, expected, group).findings[0]?.state
    );
  };
  assert.deepEqual(judge([]), ["unobserved", "unobserved"]);
  assert.deepEqual(judge([{ ...row, detailTypes: [lifecycle], requestsReadOrProcessing: false }]), [
    "verified",
    "verified",
  ]);
  assert.deepEqual(
    judge([{ ...row, detailTypes: [lifecycle, "https://pdpp.dev/data-access"], requestsReadOrProcessing: true }]),
    ["violated", "violated"]
  );
});

test("the launcher sets UU API's test catalog source to exactly the suite's fixture source", () => {
  const script = readFileSync(new URL("../scripts/uu-api-target.sh", import.meta.url), "utf8");
  assert.ok(script.includes(`export ${TEST_CATALOG_VARIABLE}='${JSON.stringify(SUITE_TEST_CATALOG_SOURCE)}'`));
});

test("a peer receipt does not create a client send or infer credential issuance", () => {
  const trace = wireTraceFromPeerLog({
    captureId: "receiver-only",
    clientId: "client",
    issuer: "http://peer.invalid",
    requests: [
      {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
        path: "/grant-lifecycle",
        query: {},
        rawBody: "grant_id=other&token_type_hint=refresh_token",
        receivedAtMs: 1000,
        responseStatus: 401,
      },
    ],
  });
  assert.equal(trace.decisions[0]?.status, 401);
  assert.deepEqual(trace.decisions[0]?.claims.form?.grantIds, ["other"]);
  assert.deepEqual(trace.egress, []);
  assert.deepEqual(trace.controls, []);
});
