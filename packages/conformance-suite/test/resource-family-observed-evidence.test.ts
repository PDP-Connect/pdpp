// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { describeResourceExchange } from "../src/harness/families/resources.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { mixedFieldRefusalDetails } from "../src/tests/resource-family-reads.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SHAPE = /^GET \/\(query-base\)\/streams\/\(stream\)\/records\/\(record\) → HTTP 200/u;
const PRESENCES =
  /authorization present: true; redirect location present: true; instance selector present: true; explicit fields present: true; cursor present: true/u;
const CONTINUATION = /next cursor present: true; next sync token present: true/u;
const SECRET = /private-marker|example\.invalid|server-header/u;
const STATUS = /HTTP 200/u;

test("resource transcript projects the received exchange without exporting its values", () => {
  const secret = "private-marker";
  const summary = describeResourceExchange({
    status: 200,
    json: { next_cursor: secret, next_changes_since: secret },
    body: new Uint8Array(),
    headers: new Headers({ location: `https://example.invalid/${secret}` }),
    text: secret,
    evidence: {
      request: {
        method: "GET",
        url: `https://example.invalid/${secret}/streams/${secret}/records/${secret}?cursor=${secret}&instance_id=${secret}&fields=${secret}`,
        headers: { authorization: secret },
      },
      response: { status: 200, body: secret, headers: { "server-header": secret } },
    },
  });
  assert.match(summary, SHAPE);
  assert.match(summary, PRESENCES);
  assert.match(summary, CONTINUATION);
  assert.doesNotMatch(summary, SECRET);
});

test("an uncaptured resource expectation is not proof", () => {
  const seen = new Observation("synthetic resource", true);
  seen.expect(true, "Bystander statement", "failure");
  const outcome = seen.outcome();
  assert.equal(outcome.outcome, "inconclusive");
  assert.ok(
    outcome.outcome === "inconclusive" &&
      outcome.reason.text.includes("No deciding response was captured for synthetic resource")
  );
});

test("mixed-field error details are assessed only on the decoded field refusal", () => {
  const named = ["body", "created_at"];
  const good = {
    code: "field_not_granted",
    type: "permission_error",
    param: "fields",
    message: "Requested fields not granted: body, created_at",
  };
  const reply = (status: number, error: typeof good | undefined): PdppResponse => ({
    status,
    json: error === undefined ? undefined : { error },
    body: new Uint8Array(),
    headers: new Headers(),
    text: "",
    evidence: {
      request: { method: "GET", url: "https://fixture.invalid/records", headers: {} },
      response: { status, body: "", headers: {} },
    },
  });
  assert.deepEqual(mixedFieldRefusalDetails(reply(403, good), named), { param: true, message: true });
  assert.deepEqual(
    mixedFieldRefusalDetails(reply(403, { ...good, param: "order" }), ["body", "title"]),
    { param: false, message: false }
  );
  for (const status of [429, 503]) {
    assert.equal(mixedFieldRefusalDetails(reply(status, good), named), undefined);
  }
  assert.equal(mixedFieldRefusalDetails(reply(403, { ...good, code: "insufficient_scope" }), named), undefined);
  assert.equal(mixedFieldRefusalDetails(reply(403, undefined), named), undefined);
});

test("owner and client tombstone assertions name their own deciding replies", async () => {
  const peer = await startResourceStandIn();
  try {
    const testCase = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-20d/"));
    assert.ok(testCase);
    const assertions = await runFamilyAssertions(testCase, { families: { resources: peer } });
    assert.equal(assertions.length, 2);
    for (const assertion of assertions) {
      assert.equal(assertion.outcome, "pass");
      const { evidence } = assertion;
      const exchange = evidence.filter(({ observation }) => observation.startsWith("GET "));
      assert.deepEqual(
        exchange.map(({ source }) => source),
        assertion.caseId.endsWith("@RS-20d")
          ? ["Owner tombstones", "Owner tombstone after a record leaves its original query"]
          : ["Client tombstones after an owner removal"]
      );
      for (const { observation } of exchange) {
        assert.match(observation, STATUS);
      }
    }
  } finally {
    await peer.close();
  }
});

test("version checks accept an exact alternate contract and still reject fallback to 0.1", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  let selected = "2026-04-06";
  let refuse = false;
  let status = 200;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    return request.headers.get("PDPP-Version") === "2026-04-06"
      ? Promise.resolve(
          refuse
            ? Response.json(
                { error: { code: "unsupported_version" } },
                { status: 400, headers: { "PDPP-Version": selected } }
              )
            : Response.json(
                status === 200 ? { object: "list", data: [], has_more: false } : { error: { code: "server_error" } },
                {
                  status,
                  headers: { "PDPP-Version": selected },
                }
              )
        )
      : nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/version-selection-and-rejection"));
    assert.ok(probe);
    const observe = () => runFamilyAssertions(probe, { families: { resources: peer } });
    const distinct = await observe();
    assert.equal(distinct.find(({ caseId }) => caseId.endsWith("@8.L2482e"))?.outcome, "pass");
    assert.equal(distinct.find(({ caseId }) => caseId.endsWith("@8.L2417b"))?.outcome, "pass");
    status = 500;
    const unavailable = await observe();
    assert.equal(
      legacyOutcomeName(unavailable.find(({ caseId }) => caseId.endsWith("@8.L2417b"))?.outcome),
      "not-verified"
    );
    status = 200;
    selected = "0.1";
    const fallback = await observe();
    assert.equal(fallback.find(({ caseId }) => caseId.endsWith("@8.L2482e"))?.outcome, "fail");
    refuse = true;
    const rejected = await observe();
    assert.equal(rejected.find(({ caseId }) => caseId.endsWith("@8.L2482e"))?.outcome, "pass");
    assert.equal(rejected.find(({ caseId }) => caseId.endsWith("@8.L2417c"))?.outcome, "fail");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("a failed status check keeps the deciding resource exchange", async () => {
  const peer = await startResourceStandIn();
  try {
    const seen = new Observation("failed status check", true);
    const response = await seen.raw(peer, peer.protectedUrl, { token: "unissued-fixture-bearer" });
    seen.expectResponse(response, false, "control passed", "control failed", "a resource reply");
    const verdict = seen.outcome();
    assert.equal(verdict.outcome, "fail");
    assert.ok(
      verdict.evidence.some(({ observation }) => observation.startsWith("GET ") && observation.includes("HTTP 401"))
    );
  } finally {
    await peer.close();
  }
});
