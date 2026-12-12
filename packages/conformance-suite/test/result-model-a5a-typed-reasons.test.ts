// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientRequest, ClientUnderTest } from "../src/harness/client-adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { CLIENT_CLAIMS_ENFORCEMENT_CASES } from "../src/tests/client-claims-enforcement.ts";
import { CLIENT_CORE_OPERATION_CASES } from "../src/tests/client-core-operations.ts";
import { controlOutcome, ROW } from "../src/tests/client-records.ts";

function byId(cases: readonly ConformanceCase[], caseId: string): ConformanceCase {
  const check = cases.find((candidate) => candidate.caseId === caseId);
  assert.ok(check, caseId);
  return check;
}

function runLocal(check: ConformanceCase, client?: ClientUnderTest) {
  // These exact cases only need the given client captures or the empty stream inventory.
  return Reflect.apply(check.run, undefined, [{ client, streams: [] }]) as ReturnType<ConformanceCase["run"]>;
}

const coreRead = byId(CLIENT_CORE_OPERATION_CASES, "CL-32/pins-http-version-on-every-core-read-operation");

function app(version?: string | null): ClientUnderTest {
  const requests: ClientRequest[] = [];
  const other = {
    readBlob: "Not offered by this fixture.",
    readBlobSize: "Not offered by this fixture.",
    readRecord: "Not offered by this fixture.",
    readStreamMetadata: "Not offered by this fixture.",
  };
  const unused = async () => assert.fail("This test does not perform any application I/O.");
  return {
    authorize: unused,
    fixture: {
      close: async () => undefined,
      configure: () => undefined,
      requestLog: () => requests,
      url: "https://fixture.invalid",
    },
    coreOperations:
      version === undefined
        ? {}
        : {
            unoffered: other,
            listStreams: () => {
              if (version !== null) {
                requests.push({
                  headers: { "pdpp-version": version },
                  method: "GET",
                  path: "/v1/streams",
                  query: {},
                  responseStatus: 200,
                  versionFieldLines: 1,
                  versionInTrailer: false,
                });
              }
              return Promise.resolve({ ok: true, status: 200 });
            },
          },
    readPage: unused,
    syncAgain: unused,
    syncOnce: unused,
  };
}

test("A5a: missing app and missing Core read each name an actual adapter control", async () => {
  const missingApp = await runLocal(coreRead);
  assert.equal(missingApp.outcome, "not-run");
  assert.equal(missingApp.reason.code, "control:clientUnderTest");

  const missingOperation = await runLocal(coreRead, app());
  assert.equal(missingOperation.outcome, "not-run");
  assert.equal(missingOperation.reason.code, "control:coreOperations.listStreams");
});

test("A5a: an unseeded comparison names the fixture before attempting any request", async () => {
  const caseWithClaims = byId(CLIENT_CLAIMS_ENFORCEMENT_CASES, "RS-2/client-claims-do-not-change-enforcement");
  const outcome = await runLocal(caseWithClaims);
  assert.equal(outcome.outcome, "not-run");
  assert.equal(outcome.reason.code, "fixture:seeded-streams");
});

test("A5a: a read with no captured exchange needs a rerun; observed decisions stay decisions", async () => {
  const uncaptured = await runLocal(coreRead, app(null));
  assert.equal(uncaptured.outcome, "inconclusive");
  assert.equal(uncaptured.reason.code, "rerun");

  const valid = await runLocal(coreRead, app("0.1"));
  assert.equal(valid.outcome, "pass");
  assert.equal(valid.evidence?.[0]?.response.status, 200);

  const otherVersion = await runLocal(coreRead, app("0.2"));
  assert.equal(otherVersion.outcome, "fail");
});

test("A5a: a completed app refusal is distinct from a transient answer or a missing fixture", () => {
  for (const status of [0, 429, 503]) {
    const outcome = controlOutcome({ read: false, requests: [], result: { ok: false, status } }, ROW);
    assert.equal(outcome.outcome, "inconclusive");
    assert.equal(outcome.reason.code, "rerun");
  }
  const refused = controlOutcome({ read: false, requests: [], result: { ok: false, status: 403 } }, ROW);
  assert.equal(refused.outcome, "not-run");
  assert.equal(refused.reason.code, "product-answered:openRecordReader.readPage");

  const absent = controlOutcome({ read: false, requests: [], result: { ok: true, status: 200 } }, ROW);
  assert.equal(absent.outcome, "not-run");
  assert.equal(absent.reason.code, "fixture:control-read-and-caller-records");
});
