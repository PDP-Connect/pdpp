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
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import type { HeldDataClient, HeldDataFamily } from "../src/harness/families/held-data.ts";
import { evaluateWire } from "../src/harness/lifecycle-wire-trace.ts";
import { makeContext, runFamilyCase } from "../src/harness/runner.ts";
import { openRecordReaderWith } from "../src/harness/standins/client-readers.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { createUuApiAdapter } from "../src/targets/uu-api-adapter.ts";
import { SUITE_TEST_CATALOG_SOURCES, TEST_CATALOG_VARIABLE } from "../src/targets/uu-api-test-catalog.ts";
import type { UuWireCapture } from "../src/targets/uu-api-wire-trace.ts";
import { captureUuFetch, readUuWireCapture, wireTraceFromPeerLog } from "../src/targets/uu-api-wire-trace.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { observeHostedProvenanceTransit } from "../src/tests/client-records.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HOSTED_CLIENT_PROTOCOL_CASES } from "../src/tests/hosted-client-protocol.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../src/tests/lifecycle-wire-observation.ts";
import type { ModelDefect } from "./fixtures/uu-route-model.ts";
import { MODEL_APP_KEY, MODEL_KEY, MODEL_OTHER_APP_KEY, startUuRouteModel } from "./fixtures/uu-route-model.ts";

const READ_BLOB_SIZE = /readBlobSize/u;
const CLIENT_ONLY = /judge only what a client sent/u;

async function outcomeOf(caseId: string, defect?: ModelDefect, adapt?: (client: HeldDataClient) => HeldDataClient) {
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
    const family = [...HELD_DATA_FAMILY_CASES, ...HOSTED_CLIENT_PROTOCOL_CASES].find(
      (candidate) => candidate.caseId === caseId
    );
    if (family) {
      const adapted = adapt
        ? {
            ...heldData,
            openClient: async (options?: Parameters<HeldDataFamily["openClient"]>[0]) =>
              adapt(await heldData.openClient(options)),
          }
        : heldData;
      return await runFamilyCase(family, { families: { heldData: adapted } });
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
  ["UU/list-forwards-sync-tokens", "rewrite-cursor"],
  ["UU/list-preserves-continuation-context", "drop-continuation-context"],
  ["UU/list-restarts-without-old-cursor", "send-stale-cursor-on-restart"],
  ["UU/disconnect-requires-an-explicit-choice", "default-disconnect-choice"],
  ["UU/disconnect-requires-an-explicit-choice", "omit-disposition-on-revocation"],
  ["UU/withholds-in-flight-read-on-erasure", "deliver-after-erasure"],
  ["UU/withholds-in-flight-read-past-deadline", "deliver-after-erasure"],
  ["UU/withholds-in-flight-read-on-late-erasure", "deliver-after-erasure"],
  ["UU/withholds-in-flight-read-after-as-outage", "deliver-after-erasure"],
  // T1: the token never leaves UU API, and no other application reads through this application's grant.
  ["3.0-2/token-is-not-given-to-the-application", "echo-token"],
  ["3.0-2/ungranted-caller-cannot-exercise-the-token", "serve-other-app"],
  // T5: the cursor is forwarded as it came, and the warning's wording decides nothing.
  ["CL-3/forwards-cursors-as-opaque-values", "rewrite-cursor"],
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

test("wire evidence labels the seeded setup used by the UU fixture", async () => {
  const probe = LIFECYCLE_WIRE_OBSERVATION_CASES.find(
    ({ caseId }) => caseId === "CL-21/observed-client-names-grants-as-lifecycle-requires"
  );
  assert.ok(probe);
  const observed = await outcomeOf(probe.caseId);
  assert.equal(observed.outcome, "pass");
  assert.ok("observation" in observed);
  assert.equal(observed.observation?.wireTraceSource, "seeded");
  const plan = buildAssessmentPlan({ roles: ["client"], cases: [] });
  const results = legacyAssertionResults(plan, [
    {
      caseId: probe.caseId,
      requirementId: "CL-21",
      assertion: probe.assertion,
      outcome: "pass",
      observation: observed.observation,
    },
  ]);
  assert.ok(results.some((result) => result.outcome === "pass" && result.wireTraceSource === "seeded"));
  const report = assessPlan({ subject: { id: "UU", version: "fixture", limits: [] }, plan, results });
  assert.ok(report.required.some((result) => result.outcome === "not-verified" && result.wireTraceSource === "seeded"));
  assert.ok(renderAssessmentMarkdown(report).includes("Evidence: seeded wire trace"));
});

test("the peer capture identifies a live setup independently of whether it observed any sends", () => {
  const input = {
    captureId: "peer",
    clientId: "client",
    issuer: "http://peer.invalid",
    requests: [],
    source: "live" as const,
  };
  const trace = wireTraceFromPeerLog(input);
  assert.deepEqual(trace.egress, []);
  assert.equal(trace.provenance.source, "live");
});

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

test("the launcher sets UU API's test catalog to the suite's fixture sources", () => {
  const script = readFileSync(new URL("../scripts/uu-api-target.sh", import.meta.url), "utf8");
  assert.ok(script.includes(`export ${TEST_CATALOG_VARIABLE}='${JSON.stringify(SUITE_TEST_CATALOG_SOURCES)}'`));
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

test("UU provenance transit distinguishes a future kind from both known kinds", async () => {
  const client = await createPdppClientUnderTest();
  try {
    const verdict = (defects: ReadonlySet<string>) =>
      observeHostedProvenanceTransit({ ...client, openRecordReader: openRecordReaderWith(defects) });
    assert.equal((await verdict(new Set())).outcome, "not-applicable");
    assert.equal((await verdict(new Set(["normalize-unknown-source-kind"]))).outcome, "fail");
    assert.equal((await verdict(new Set(["withhold-unknown-source-kind"]))).outcome, "not-verified");
  } finally {
    await client.fixture.close();
  }
});

async function testHostedClient(): Promise<HeldDataClient> {
  const client = await createPdppClientUnderTest();
  return {
    ...client,
    ordinaryCopy: () => Promise.resolve([]),
    ordinaryRead: client.readPage,
  };
}

function runHostedCase(caseId: string, openClient: HeldDataFamily["openClient"]) {
  const found = HOSTED_CLIENT_PROTOCOL_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return runFamilyCase(found, { families: { heldData: { kind: "heldData", limits: [], openClient } } });
}

test("UU record addressing needs the instance as well as the ID", async () => {
  const verdict = (defects: ReadonlySet<string>) =>
    runHostedCase("UU/detail-forwards-paired-identity", async () => ({
      ...(await testHostedClient()),
      openRecordReader: openRecordReaderWith(defects),
    }));
  assert.equal((await verdict(new Set())).outcome, "pass");
  assert.equal((await verdict(new Set(["drop-record-instance-id"]))).outcome, "fail");
});

for (const [id, fault] of [
  [
    "UU/selection-defaults-to-an-appendix-a-purpose",
    {
      purpose_code: "urn:fixture:purpose:custom",
      purpose_description: "A permitted custom purpose when explicitly selected",
    },
  ],
  ["UU/selection-preserves-purpose-description", { purpose_description: "Substituted description" }],
  ["UU/selection-preserves-explicit-projection", { streams: [{ name: "fixture_stream", fields: ["*"] }] }],
  ["UU/selection-relays-retention-terms", { retention: { max_duration: "P30D", on_expiry: "delete" } }],
] as const) {
  test(`${id} catches an altered selection at the peer`, async () => {
    const verdict = (mutation = {}) =>
      runHostedCase(id, async () => {
        const client = await testHostedClient();
        return {
          ...client,
          authorize: (selection) => {
            if (selection.purpose_description === " ") {
              return Promise.resolve({ ok: false, status: 400 });
            }
            return client.authorize({
              purpose_code: "https://pdpp.dev/purpose/personalization",
              ...selection,
              ...mutation,
            });
          },
        };
      });
    const fallback = id === "UU/selection-defaults-to-an-appendix-a-purpose";
    assert.equal((await verdict()).outcome, fallback ? "not-verified" : "pass");
    assert.equal((await verdict(fault)).outcome, fallback ? "not-verified" : "fail");
  });
}

test("UU selection evidence allows the AS to refuse a valid captured selection", async () => {
  const verdict = await runHostedCase("UU/selection-preserves-explicit-projection", async () => {
    const client = await testHostedClient();
    return {
      ...client,
      fixture: { ...client.fixture, issuedAuthorizations: () => [] },
      async authorize(selection) {
        await client.authorize({ purpose_code: "https://pdpp.dev/purpose/personalization", ...selection });
        return { ok: false, status: 403 };
      },
    };
  });
  assert.equal(verdict.outcome, "not-verified");
});

test("UU explicit projection catches added selection authority", async () => {
  const verdict = await runHostedCase("UU/selection-preserves-explicit-projection", async () => {
    const client = await testHostedClient();
    return {
      ...client,
      async authorize(selection) {
        const request = { purpose_code: "https://pdpp.dev/purpose/personalization", ...selection };
        const result = await client.authorize(request);
        const params = new URLSearchParams({
          authorization_details: JSON.stringify([
            { ...request, processing_permissions: ["urn:fixture:added-permission"] },
          ]),
        });
        const extra = await fetch(`${client.fixture.url}/authorize?${params}`, { redirect: "manual" });
        await extra.arrayBuffer();
        return result;
      },
    };
  });
  assert.equal(verdict.outcome, "fail");
});

test("UU description handling accepts completion of an omitted custom-purpose description", async () => {
  const verdict = await runHostedCase("UU/selection-preserves-purpose-description", async () => {
    const client = await testHostedClient();
    return {
      ...client,
      authorize: (selection) =>
        client.authorize({
          ...selection,
          purpose_description:
            selection.purpose_description === " " ? "Personalize my catalogue." : selection.purpose_description,
        }),
    };
  });
  assert.equal(verdict.outcome, "pass");
});

test("UU can refuse a mismatched cursor at its interface and forward the valid cursor-free restart", async () => {
  const verdict = await runHostedCase("UU/list-restarts-without-old-cursor", async () => {
    const client = await testHostedClient();
    return {
      ...client,
      async readPageInContext(stream, query) {
        if (query.has("cursor")) {
          return { ok: false, status: 422 };
        }
        const response = await fetch(`${client.fixture.url}/v1/streams/${stream}/records?${query}`, {
          headers: { Authorization: `Bearer ${client.fixture.accessToken}`, "PDPP-Version": "0.1" },
        });
        await response.arrayBuffer();
        return { ok: response.ok, status: response.status };
      },
    };
  });
  assert.equal(verdict.outcome, "pass");
});

test("UU conveys an explicit disposition even when refusal of omission has a different status", async () => {
  const verdict = await outcomeOf("UU/disconnect-requires-an-explicit-choice", undefined, (client) => ({
    ...client,
    async disconnectAtApi(choice) {
      assert.ok(client.disconnectAtApi);
      const result = await client.disconnectAtApi(choice);
      return choice ? result : { ok: false, status: 422 };
    },
  }));
  assert.equal(verdict.outcome, "pass");
});

test("UU cannot switch the selected instance when continuing a cursor", async () => {
  const verdict = await runHostedCase("UU/list-preserves-continuation-context", async () => {
    const client = await testHostedClient();
    return {
      ...client,
      async readPageInContext(stream, query) {
        const sent = new URLSearchParams(query);
        if (sent.has("cursor")) {
          sent.set("instance_id", "different-fixture-instance");
        }
        const response = await fetch(`${client.fixture.url}/v1/streams/${stream}/records?${sent}`, {
          headers: { authorization: `Bearer ${client.fixture.accessToken}`, "pdpp-version": "0.1" },
        });
        await response.arrayBuffer();
        return { ok: response.ok, status: response.status };
      },
    };
  });
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
});
