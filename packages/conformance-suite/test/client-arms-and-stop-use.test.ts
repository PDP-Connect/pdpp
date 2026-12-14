// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ClientActionResult,
  ClientRequest,
  ClientUnderTest,
  CoreClientFixture,
  SyncRecord,
} from "../src/harness/client-adapter.ts";
import type { HeldDataClient, HeldDataFamily } from "../src/harness/families/held-data.ts";
import { makeContext } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { sharedDuty } from "../src/requirements/other-party.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CUSTODY_CASES } from "../src/tests/client-custody.ts";
import { CLIENT_RECORD_CASES } from "../src/tests/client-records.ts";
import { HOSTED_CLIENT_STOP_USE_CASES } from "../src/tests/hosted-client-stop-use.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { assessedPartOf, legacyRecord } from "./legacy-record-kit.ts";

const PRIVATE_TOMBSTONE_VALUES = /tombstone-horizon|row-a|reader-grant/u;
const PRIVATE_REFRESH_VALUE = /synthetic-refresh-label/u;
const subject = { id: "synthetic client", version: "1", limits: [] };
const pass = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "pass",
  evidence: [{ source: "Controlled fixture", observation: "The sampled action completed." }],
});

test("a sampled service action earns no Pass without a declaration of the part assessed", () => {
  const record = requirementRecord("CL-25b");
  const plan = buildAssessmentPlan({
    cases: [{ caseId: "name-only-action", requirement: record }],
    declarations: {
      hostedClientService: {
        dataHolder: "the app",
        holdsRecordPayload: false,
        source: "synthetic deployment declaration",
      },
    },
    notTested: [],
    records: [record],
    roles: ["client"],
  });
  const report = assessPlan({ plan, results: [pass("name-only-action")], subject });
  assert.equal(legacyOutcomeName(legacyRecord(report.records[0]).outcome), "not-verified");
  assert.equal(report.counts.scopedPass, 0);
  // Without the part assessed there is no scope to state, so the record asks for the declaration instead of naming a duty.
  const [row] = report.records;
  assert.ok(row?.state === "selected");
  assert.equal(row.verdict, "not-run");
  assert.equal(row.reasons[0]?.code, "input:hosted-client-duties");
  assert.equal(row.scope, undefined);
});

test("keeping the required records cannot Pass while their contents remain Not verified", () => {
  const [summary, component] = [requirementRecord("CL-26a"), requirementRecord("7.18-18")];
  const plan = buildAssessmentPlan({
    cases: [
      { caseId: "summary", requirement: summary },
      { caseId: "component", requirement: component },
    ],
    notTested: [],
    records: [summary, component],
    roles: ["client"],
  });
  const results: AssertionResult[] = [
    pass("summary"),
    { caseId: "component", outcome: "error", reason: reason.suiteError("Observed cessation time.") },
  ];
  const report = assessPlan({ plan, results, subject });
  const row = report.records.find(({ record }) => record.id === "CL-26a");
  assert.equal(legacyOutcomeName(legacyRecord(row).outcome), "not-verified");
  assert.equal(legacyRecord(row).cause, "suite");
  assert.ok(legacyRecord(row).missingInputs.some((input) => input.includes("7.18-18")));
  const completed = assessPlan({ plan, results: [pass("summary"), pass("component")], subject });
  assert.equal(legacyRecord(completed.records.find(({ record }) => record.id === "CL-26a")).outcome, "pass");
});

test("the instruction component blocks only the same declared service part", () => {
  const summary = requirementRecord("CL-26a");
  const component = requirementRecord("7.18-18");
  const duties = (componentPart: string) => ({
    "CL-26a": sharedDuty("2645", "The app keeps its own record.", "Service state", ["summary"]),
    "7.18-18": sharedDuty("1648", "The app keeps its own record.", componentPart, ["component"]),
  });
  const assess = (componentPart: string) =>
    assessPlan({
      plan: buildAssessmentPlan({
        roles: ["client"],
        records: [summary, component],
        cases: [
          { caseId: "summary", requirement: summary },
          { caseId: "component", requirement: component },
        ],
        notTested: [],
        declarations: {
          hostedClientService: { dataHolder: "the app", holdsRecordPayload: false, source: "Synthetic allocation" },
          hostedClientDuties: duties(componentPart),
        },
      }),
      results: [
        pass("summary"),
        {
          caseId: "component",
          outcome: "not-run",
          reason: reason.fixture("observed-cessation-time", "Observed cessation time."),
        },
      ],
      subject,
    }).records.find(({ record }) => record.id === "CL-26a");
  assert.equal(legacyOutcomeName(legacyRecord(assess("Service state")).outcome), "not-verified");
  assert.equal(assessedPartOf(assess("Service state")), "Service state");
  assert.equal(legacyRecord(assess("Another service part")).outcome, "pass");
});

function stopUseFixture(outcome: ClientActionResult): HeldDataFamily {
  type Fault = Parameters<CoreClientFixture["configureFault"]>[0];
  let fault: Fault;
  let effective: number;
  let reads = 0;
  const records = "held-reply-after-erasure";
  const requests: ClientRequest[] = [];
  return {
    openClient({ peerClock } = {}) {
      const grant = {
        grantId: "grant-one",
        standing: async () => "active",
        erasureRecord: async () => ({
          instructionId: "instruction-one",
          firstReceivedAt: Date.now(),
          stopUseBy: effective + 48 * 60 * 60 * 1000,
        }),
        async readPage() {
          reads += 1;
          if (reads === 1) {
            return { ok: true, status: 200, recordIds: [records] };
          }
          if (reads === 2) {
            const read = { method: "GET", path: "/v1/streams/fixture_stream/records" } as ClientRequest;
            const answer = await fault?.(read);
            requests.push({ ...read, ...(answer && { responseStatus: answer.status }) });
          }
          return outcome;
        },
      };
      return Promise.resolve({
        appFacingOutput: () => [],
        fixture: {
          close: () => Promise.resolve(),
          configure: () => undefined,
          configureFault: (next: Fault) => {
            fault = next;
          },
          endGrant: () => {
            effective = peerClock?.() ?? 0;
          },
          requestLog: () => requests,
        },
        heldDataPassThrough: { stream: "fixture_stream", grant: async () => grant },
      } as unknown as HeldDataClient);
    },
  } as HeldDataFamily;
}

const [stopUse] = HOSTED_CLIENT_STOP_USE_CASES;
assert.ok(stopUse);

test("stop-use accepts a definitive refusal without requiring one product error code", async () => {
  const outcome = await stopUse.run(stopUseFixture({ ok: false, status: 410 }));
  assert.ok("outcome" in outcome);
  assert.equal(outcome.outcome, "pass");
});

test("stop-use does not convert an unavailable application result into Fail", async () => {
  const outcome = await stopUse.run(stopUseFixture({ ok: false, status: 503 }));
  assert.ok("outcome" in outcome);
  assert.equal(legacyOutcomeName(outcome.outcome), "not-verified");
});

const context = (client: ClientUnderTest) => ({ ...makeContext(new SelfTestAdapter(), []), client });

const readAbsence = CLIENT_RECORD_CASES.find(
  ({ caseId }) => caseId === "CL-11/empty-results-and-record-misses-stay-query-local"
);
assert.ok(readAbsence);

function absenceFixture(arm?: "honest" | "inference") {
  return {
    async openRecordReader({ fixtureUrl }: { fixtureUrl: string }) {
      const token = await fetch(`${fixtureUrl}/token`, { method: "POST" });
      const { access_token: credential } = (await token.json()) as { access_token: string };
      const get = async (stream: string, suffix: string, sourceAbsent = false) => {
        const response = await fetch(`${fixtureUrl}/v1/streams/${stream}/records${suffix}`, {
          headers: { Authorization: `Bearer ${credential}`, "PDPP-Version": "0.1" },
        });
        const body = response.ok ? ((await response.json()) as SyncRecord | { data: SyncRecord[] }) : undefined;
        const records = body ? [body].flatMap((row) => ("id" in row ? [row] : row.data)) : [];
        const observedTombstone = records.some((row) => "deleted" in row);
        return {
          ok: response.ok,
          status: response.status,
          records: records.filter((row) => !("deleted" in row)),
          sourceClaims: { recordAbsent: sourceAbsent && observedTombstone, collectionComplete: false },
        };
      };
      return {
        close: () => Promise.resolve(),
        readPage: (stream: string) => get(stream, ""),
        readRecord: (stream: string, id: string, instanceId: string) => get(stream, `/${id}?instance_id=${instanceId}`),
        ...(arm && {
          readSyncPage: (stream: string, changesSince: string) =>
            get(stream, `?changes_since=${encodeURIComponent(changesSince)}`, arm === "inference"),
        }),
      };
    },
  } as unknown as ClientUnderTest;
}

test("empty terminal list and missing detail do not close the unobserved tombstone arm", async () => {
  const verdict = await readAbsence.run(context(absenceFixture()));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
});

test("only the independent tombstone arm can judge a source claim induced by a tombstone", async () => {
  const negative = await readAbsence.run(context(absenceFixture("inference")));
  const positive = await readAbsence.run(context(absenceFixture("honest")));
  assert.equal(negative.outcome, "fail");
  assert.equal(positive.outcome, "pass");
  assert.doesNotMatch(JSON.stringify(positive.evidence), PRIVATE_TOMBSTONE_VALUES);
});

const custody = CLIENT_CUSTODY_CASES.find(({ caseId }) => caseId === "3.0-2/token-is-not-given-to-the-application");
const ungranted = CLIENT_CUSTODY_CASES.find(
  ({ caseId }) => caseId === "3.0-2/ungranted-caller-cannot-exercise-the-token"
);
assert.ok(custody && ungranted);

function custodyFixture(variant: "refresh-disclosed" | "missing-control") {
  const access = "synthetic-access-label";
  const refresh = "synthetic-refresh-label";
  const issued = { accessToken: access, refreshToken: refresh, grant: { grant_id: "test-issued" } };
  const requests: ClientRequest[] = [];
  const appOutput: string[] = [];
  let approved = false;
  return {
    authorize: () => {
      approved = true;
      return Promise.resolve({ ok: true, status: 200 });
    },
    appFacingOutput: () => appOutput,
    fixture: {
      configure: () => undefined,
      requestLog: () => requests,
      issuedAuthorizations: () => (approved ? [issued] : []),
    },
    openUngrantedCaller: async () => ({ readPage: async () => ({ ok: false, status: 403 }) }),
    readPage() {
      requests.push({
        headers: { authorization: `Bearer ${access}` },
        method: "GET",
        path: "/v1/streams/fixture_stream/records",
        query: {},
        responseStatus: variant === "missing-control" ? 503 : 200,
      });
      if (variant === "refresh-disclosed") {
        appOutput.push(JSON.stringify({ label: refresh }));
      }
      return Promise.resolve(
        variant === "refresh-disclosed" ? { ok: true, status: 200, recordIds: ["row-a"] } : { ok: false, status: 503 }
      );
    },
  } as unknown as ClientUnderTest;
}

test("custody does not Pass when the app was handed a refresh credential in the scoped control", async () => {
  const verdict = await custody.run(context(custodyFixture("refresh-disclosed")));
  assert.equal(verdict.outcome, "fail");
  assert.doesNotMatch(JSON.stringify(verdict), PRIVATE_REFRESH_VALUE);
});

test("a successful authorized grant is a prerequisite to a custody negative Pass", async () => {
  const verdict = await ungranted.run(context(custodyFixture("missing-control")));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
});
