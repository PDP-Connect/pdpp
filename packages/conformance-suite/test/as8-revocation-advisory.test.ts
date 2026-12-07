// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { assessClause } from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import { clauseById } from "../src/requirements/matrix.ts";

const caseId = "AS-8/revoked-token-introspects-inactive";
const roles = new Set(["authorization-server"] as const);
const clause = clauseById("10.8-12");
assert.ok(clause);

function reply(body: string, status = 200, url = "https://synthetic.invalid/introspect") {
  return { request: { method: "POST", url, headers: {} }, response: { status, headers: {}, body } };
}

function finding(evidence?: CaseResult["evidence"], outcome: CaseResult["outcome"] = "advisory") {
  return {
    caseId,
    requirementId: "AS-8",
    assertion: "The revoked token becomes inactive immediately.",
    ...(evidence && { evidence }),
    outcome,
  } satisfies CaseResult;
}

const active = reply('{"active":true}');
const inactive = reply('{"active":false,"client_id":"synthetic-public-client"}');

test("AS-8 advisory credits only the MUST actually proved by the before-and-after exchange", () => {
  const assessment = assessClause(clause, new Map([[caseId, finding([active, inactive])]]), roles);
  assert.equal(assessment.result, "pass");
  assert.equal(assessment.applicableByRole[0]?.result, "pass");
  assert.equal(assessment.cases[0]?.outcome, "advisory", "the recommendation remains visible");
});

test("AS-8 advisory without both decoded, same-route observations cannot pass", () => {
  for (const evidence of [
    undefined,
    [inactive],
    [active, reply("unparseable")],
    [active, reply('{"active":true}')],
    [active, reply('{"active":false}', 401)],
    [active, reply('{"active":false}', 200, "https://synthetic.invalid/unrelated")],
  ]) {
    assert.equal(assessClause(clause, new Map([[caseId, finding(evidence)]]), roles).result, "not-verified");
  }
});
