// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { makeContext, runCases } from "../src/harness/runner.ts";
import { assessClause } from "../src/report/requirements.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const mustId = "AS-8/revoked-token-introspects-inactive";
const advisoryId = "AS-8/inactive-introspection-withholds-token-details";

function response(json: unknown): PdppResponse {
  return {
    body: new TextEncoder().encode(JSON.stringify(json)),
    evidence: {
      request: { method: "POST", url: "https://synthetic.invalid/introspect", headers: {} },
      response: { status: 200, headers: {}, body: "" },
    },
    headers: new Headers(),
    json,
    status: 200,
    text: JSON.stringify(json),
  };
}

async function verdicts(after: PdppResponse | null) {
  let issued = 0;
  let revoked = 0;
  let reads = 0;
  const adapter = {
    roles: ["authorization-server"],
    issueGrant: () => {
      issued += 1;
      return Promise.resolve({ accessToken: "synthetic-token", grantId: "synthetic-grant" });
    },
    revokeGrant: () => {
      revoked += 1;
      return Promise.resolve();
    },
    coLocatedIntrospect: () => {
      reads += 1;
      return Promise.resolve(revoked > 0 ? after : response({ active: true }));
    },
  } as unknown as TargetAdapter;
  const streams = [{ name: "fixture", fields: ["example"] }] as unknown as SeededStream[];
  const cases = AUTHORIZATION_SERVER_CASES.filter(({ caseId }) => caseId === mustId || caseId === advisoryId);
  const results = await runCases(cases, makeContext(adapter, streams));
  return { results, byId: new Map(results.map((result) => [result.caseId, result])), issued, revoked, reads };
}

test("AS-8 passes the Core MUST and separately reports the RFC advisory from the same observation", async () => {
  const { byId, issued, revoked, reads } = await verdicts(response({ active: false, client_id: "fixture-client" }));
  const must = byId.get(mustId);
  const recommendation = byId.get(advisoryId);
  assert.equal(legacyOutcomeName(must?.outcome), "pass");
  assert.equal(legacyOutcomeName(recommendation?.outcome), "advisory");
  assert.equal(must?.evidence?.length, 2);
  assert.deepEqual(recommendation?.evidence, must?.evidence);
  assert.deepEqual([issued, revoked, reads], [1, 1, 2]);
  const clause = clauseById("10.8-12");
  assert.ok(clause);
  const assessment = assessClause(clause, byId, new Set(["authorization-server"]));
  assert.equal(assessment.result, "pass");
  assert.deepEqual(
    assessment.cases.map(({ caseId }) => caseId),
    [mustId]
  );
});

test("the RFC recommendation judges the bare inactive answer apart from the Core revocation duty and never replaces its evidence", async () => {
  const scenarios = [
    [response({ active: false }), ["pass", "pass"], undefined],
    [response({ active: true }), ["fail", "not-verified"], "No inactive introspection response after revocation."],
    // The recommendation reports the observation the Core MUST was left without, in that observation's own words.
    [
      null,
      ["not-verified", "not-verified"],
      "The adapter could not observe introspection after revocation; the token state remains unverified.",
    ],
  ] as const;
  const runs = await Promise.all(scenarios.map(([after]) => verdicts(after)));
  runs.forEach(({ results }, index) => {
    assert.deepEqual(
      results.map(({ outcome }) => legacyOutcomeName(outcome)),
      scenarios[index]?.[1]
    );
    if (index > 0) {
      assert.equal(legacyDetail(results.find(({ caseId }) => caseId === advisoryId)), scenarios[index]?.[2]);
    }
  });
});
