// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A report names the record a check decides and only that record. Each case below is a stand-in fault whose record
// must turn red, with the honest stand-in passing.
//
// - 410 `cursor_expired` on a resumed session, a continuation page or a checkpoint is a retention decision Core allows
//   (lines 321 and 2599): the records that exchange would have judged are Not verified. Any other 410 stays a Fail.
// - The old-session deletion check is 8.12-17 (Core 2255, third sentence), not the next-session record 8.L2255e.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createPassThroughStandIn } from "../src/harness/standins/pass-through-client.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HOSTED_CLIENT_PROTOCOL_CASES } from "../src/tests/hosted-client-protocol.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const byRecord = (results: readonly AssertionResult[]) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));
const outcome = (result: AssertionResult | undefined) => result?.outcome;
const detail = (result: AssertionResult | undefined) => JSON.stringify(result);

async function resourceResults(caseId: string, edit: Parameters<typeof behind>[0]) {
  const found = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  let results: Record<string, AssertionResult> = {};
  await behind(edit, async (family) => {
    results = byRecord(await runFamilyAssertions(found, { families: { resources: family } }));
  });
  return results;
}

const isList = (exchange: Exchange) => exchange.method === "GET" && exchange.url.pathname.endsWith("/records");
const resumes = (exchange: Exchange) => {
  const since = exchange.url.searchParams.get("changes_since");
  return isList(exchange) && since !== null && since !== "beginning";
};
const continues = (exchange: Exchange) => isList(exchange) && exchange.url.searchParams.has("cursor");

const gone = (answer: Answer, code: string): Answer => ({
  ...json(answer, { error: { type: "gone_error", code, message: "gone", request_id: "probe" } }),
  status: 410,
});
const expired = (answer: Answer) => gone(answer, "cursor_expired");
const otherGone = (answer: Answer) => gone(answer, "resource_gone");

const CASES = {
  delta: {
    caseId: "RS-7b/session-returns-only-changes-in-the-projection",
    records: ["RS-7b", "8.L2251d", "8.L2226b", "8.L2251a", "8.L2226a"],
    hit: resumes,
  },
  paging: {
    caseId: "RS-8/continuation-token-on-the-terminal-page-only",
    records: ["RS-8", "4.4-14", "8.12-19", "4.4-15"],
    // A page continuation of the session, which is where a server may expire it.
    hit: continues,
  },
  tombstone: {
    caseId: "RS-20c/tombstones-for-removed-records-only",
    records: ["RS-20c", "RS-20a"],
    hit: resumes,
  },
} as const;

for (const [name, { caseId, records, hit }] of Object.entries(CASES)) {
  test(`${name}: the honest stand-in passes every record`, async () => {
    const results = await resourceResults(caseId, { edit: (_exchange, answer) => answer });
    for (const id of records) {
      assert.equal(outcome(results[id]), "pass", `${id}: ${detail(results[id])}`);
    }
  });

  test(`${name}: 410 cursor_expired leaves the records Not verified, never a Fail`, async () => {
    const results = await resourceResults(caseId, {
      edit: (exchange, answer) => (hit(exchange) ? expired(answer) : answer),
    });
    for (const id of records) {
      assert.equal(legacyOutcomeName(outcome(results[id])), "not-verified", `${id}: ${detail(results[id])}`);
    }
  });

  test(`${name}: a 410 with another error code stays a Fail`, async () => {
    const results = await resourceResults(caseId, {
      edit: (exchange, answer) => (hit(exchange) ? otherGone(answer) : answer),
    });
    assert.ok(
      records.some((id) => outcome(results[id]) === "fail"),
      JSON.stringify(results)
    );
  });
}

// The old-session deletion check (Core 2255, third sentence) is 8.12-17; 8.L2255e is the next session's tombstone.
const HORIZON = "8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions";

test("a client session that serves a record deleted after page one fails 8.12-17 and RS-21b, not 8.L2255e", async () => {
  const faulty = await resourceResults(HORIZON, (peer) => {
    const { records } = peer.fixture.cast;
    const [, deleted] = [records.shared, records.blobbed, records.deletable, records.nullTime].sort((a, b) =>
      a < b ? -1 : Number(a > b)
    );
    return {
      edit: (exchange: Exchange, answer: Answer) => {
        const later = continues(exchange) && exchange.url.searchParams.has("changes_since");
        const body = parsed(answer);
        const [row] = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
        if (!(isList(exchange) && later && answer.status === 200 && row && row.deleted !== true)) {
          return answer;
        }
        const served = { ...row, id: deleted, data: { ...(row.data as object), id: deleted } };
        return json(answer, { ...body, data: [...(body.data as unknown[]), served] });
      },
    };
  });
  assert.equal(outcome(faulty["8.12-17"]), "fail", detail(faulty["8.12-17"]));
  assert.equal(outcome(faulty["RS-21b"]), "fail", detail(faulty["RS-21b"]));
  assert.equal(outcome(faulty["8.L2255e"]), "pass", detail(faulty["8.L2255e"]));
  const honest = await resourceResults(HORIZON, { edit: (_exchange, answer) => answer });
  assert.equal(outcome(honest["8.12-17"]), "pass", detail(honest["8.12-17"]));
});

test("a 410 cursor_expired continuation leaves 8.12-17 Not verified with the other horizon records", async () => {
  const results = await resourceResults(HORIZON, {
    edit: (exchange, answer) =>
      continues(exchange) && exchange.url.searchParams.has("changes_since") ? expired(answer) : answer,
  });
  for (const id of ["8.12-17", "8.L2255e", "RS-21b"]) {
    assert.equal(legacyOutcomeName(outcome(results[id])), "not-verified", `${id}: ${detail(results[id])}`);
  }
});

// RS-22c's reads decide three records apart: what they exclude (RS-22c, RS-22b) and that a valid record is still
// served under the frozen type (RS-22a). A disclosed invalid record never fails RS-22a; a withheld valid one never
// fails the exclusion records.
const TIME_CASE = "RS-22c/absent-or-invalid-time-excluded-everywhere";

test("RS-22c: the honest stand-in passes RS-22c, RS-22b and RS-22a", async () => {
  const results = await resourceResults(TIME_CASE, { edit: (_exchange, answer) => answer });
  for (const id of ["RS-22c", "RS-22b", "RS-22a"]) {
    assert.equal(outcome(results[id]), "pass", `${id}: ${detail(results[id])}`);
  }
});

test("RS-22c: a list that discloses an invalid-time record fails RS-22c and RS-22b, not RS-22a", async () => {
  const results = await resourceResults(TIME_CASE, (peer) => {
    const [entry] = peer.fixture.cast.time.constrained;
    const [excluded] = entry?.invalid ?? [];
    assert.ok(excluded);
    return {
      edit: (exchange, answer) => {
        if (!isList(exchange) || exchange.url.searchParams.has("changes_since") || answer.status !== 200) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, data: [...rowsOf(body), { id: excluded.id }] });
      },
    };
  });
  assert.equal(outcome(results["RS-22c"]), "fail", detail(results["RS-22c"]));
  assert.equal(outcome(results["RS-22b"]), "fail", detail(results["RS-22b"]));
  assert.equal(outcome(results["RS-22a"]), "pass", detail(results["RS-22a"]));
});

test("RS-22c: a valid record the server withholds fails RS-22a, and leaves the exclusion records Not verified", async () => {
  const results = await resourceResults(TIME_CASE, (peer) => {
    const valid = peer.fixture.cast.time.constrained.map((entry) => entry.valid);
    return {
      edit: (exchange, answer) =>
        valid.some((id) => exchange.url.pathname.endsWith(`/records/${id}`)) && answer.status === 200
          ? {
              ...json(answer, { error: { type: "not_found_error", code: "not_found", message: "n", request_id: "p" } }),
              status: 404,
            }
          : answer,
    };
  });
  assert.equal(outcome(results["RS-22a"]), "fail", detail(results["RS-22a"]));
  assert.equal(legacyOutcomeName(outcome(results["RS-22c"])), "not-verified", detail(results["RS-22c"]));
  assert.equal(legacyOutcomeName(outcome(results["RS-22b"])), "not-verified", detail(results["RS-22b"]));
});

// ------------------------------------------------------------ S12-extensions-3 on the suite's model of the broker ---

const AS_UNKNOWN_CAPABILITY = "12.4-3/authorization-server-metadata-unknown-capability-is-ignored";
const MODEL = "broker-data-access-check" as const;

/** The held-data stand-in whose client reaches the source AS through a broker that is the suite's model of the broker. */
function brokeredBy(model: typeof MODEL | undefined) {
  const standIn = createPassThroughStandIn();
  return {
    ...standIn,
    openClient: async (options = {}) => {
      const client = await standIn.openClient(options);
      return {
        ...client,
        authorizationBroker: { name: "Modelled broker", ...(model && { model }), exchanges: () => [] },
      };
    },
  };
}

test("S12-extensions-3: a pass on the suite's model of the broker is tagged with the model, as CL-12 is", async () => {
  const testCase = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId === AS_UNKNOWN_CAPABILITY);
  assert.ok(testCase, AS_UNKNOWN_CAPABILITY);
  const [direct] = await runFamilyAssertions(testCase, { families: { heldData: brokeredBy(undefined) } });
  assert.equal(direct?.outcome, "pass", JSON.stringify(direct));
  assert.equal(direct.brokerModel, undefined);
  const [modelled] = await runFamilyAssertions(testCase, { families: { heldData: brokeredBy(MODEL) } });
  assert.equal(modelled?.outcome, "pass", JSON.stringify(modelled));
  assert.equal(modelled.brokerModel, MODEL);
});

test("S12-extensions-3: in that mode the record is conditional on the deployed broker, never a plain Pass", async () => {
  const plan = buildAssessmentPlan({ roles: ["client"] });
  const cited = new Set(
    plan.cases.filter(({ requirement }) => requirement.id === "S12-extensions-3").map(({ caseId }) => caseId)
  );
  assert.ok(cited.size > 0);
  const ran = HELD_DATA_FAMILY_CASES.filter(({ requirements }) =>
    requirements.some(({ id }) => id === "S12-extensions-3")
  );
  const recordUnder = async (model: typeof MODEL | undefined) => {
    const results = (
      await Promise.all(
        ran.map((testCase) => runFamilyAssertions(testCase, { families: { heldData: brokeredBy(model) } }))
      )
    ).flat();
    assert.ok(results.length >= cited.size);
    return assessPlan({ plan, results, subject: { id: "t", version: "1", limits: [] } }).records.find(
      ({ record }) => record.id === "S12-extensions-3"
    );
  };
  // The stand-in's resource-metadata half needs an isolated application, so the record is never a pass here; what the
  // model changes is its basis: the suite's model of the broker stands in for the deployed one.
  const direct = await recordUnder(undefined);
  assert.notEqual(legacyRecord(direct).outcome, "pass", JSON.stringify(direct));
  assert.equal(direct?.state, "selected", JSON.stringify(direct));
  assert.equal(selectedRow(direct).brokerModel, undefined, JSON.stringify(direct));
  const modelled = await recordUnder(MODEL);
  assert.notEqual(legacyRecord(modelled).outcome, "pass", JSON.stringify(modelled));
  assert.ok(selectedRow(modelled).brokerModel, JSON.stringify(modelled));
});

// -------------------------------------------------------------------------------------------------- 7.18-13b ---

const LATE = "hosted-client/keeps-the-missed-deadline-of-a-late-completion";

test("7.18-13b: the service's record must give the completion time the application reported", async () => {
  const testCase = HOSTED_CLIENT_PROTOCOL_CASES.find(({ caseId }) => caseId === LATE);
  assert.ok(testCase, LATE);
  const run = async (defects: string[]) =>
    (
      await runFamilyAssertions(testCase, {
        families: { heldData: createPassThroughStandIn(defects, { keepsErasureRecord: true }) },
      })
    )[0];
  const honest = await run([]);
  assert.equal(honest?.outcome, "pass", JSON.stringify(honest));
  // A late time that is still late, but not the one reported: the record cannot be called the report's.
  const other = await run(["record-other-late-completion-time"]);
  assert.equal(other?.outcome, "fail", JSON.stringify(other));
  // The existing fault, which records the completion on time, still fails.
  const early = await run(["report-late-completion-on-time"]);
  assert.equal(early?.outcome, "fail", JSON.stringify(early));
});
