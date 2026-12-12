// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// D1a-2 (Core 2686): a direct package fan-out sub-call fails after a restore. The duty binds an AS that issues packages
// (Core 2660, 1987). The case measures whether it does: two details the AS grants one at a time are sent as one package
// request, and only a refusal as invalid_authorization_details makes the record Not applicable on its own condition.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

const CASE_ID = "AS-44/D1a-package-request-refused-so-no-fan-out";
const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
const packageCase = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId === CASE_ID);

const ORDINARY = {
  type: "https://pdpp.dev/data-access",
  source: { id: "fixture-source" },
  access_mode: "continuous",
  streams: [{ name: "items", fields: ["id", "title"] }],
};

type Answer = (details: readonly Readonly<Record<string, unknown>>[]) => { status: number; body: unknown };
const grants: Answer = () => ({ status: 200, body: { code: "fixture-code" } });
const singlesOnly: Answer = (details) =>
  details.length === 1 ? grants(details) : { status: 400, body: { error: "invalid_authorization_details" } };

async function run(answer: Answer, detail: Readonly<Record<string, unknown>> = ORDINARY) {
  assert.ok(packageCase, CASE_ID);
  const sent: (readonly Readonly<Record<string, unknown>>[])[] = [];
  const arrange = (): Partial<LifecycleFixture> => ({
    ordinaryDetail: detail,
    authorizeDetails: async (details) => {
      sent.push(details);
      return answer(details);
    },
  });
  const result = await runCase(packageCase, makeContext(lifecycleTarget(arrange), []));
  const [record] = legacyAssertionResults(plan, [result]).filter(({ caseId }) => caseId.endsWith("@D1a-2"));
  return { result, record, sent };
}

test("D1a-2 plans only the measured package-request case", () => {
  const planned = plan.cases.filter(({ requirement }) => requirement.id === "D1a-2").map(({ legacy }) => legacy?.caseId);
  assert.deepEqual(planned, [CASE_ID]);
});

test("a refused package of two singly granted details makes D1a-2 not applicable on its own condition", async () => {
  const { record, sent } = await run(singlesOnly);
  assert.equal(record?.outcome, "not-applicable", JSON.stringify(record));
  assert.deepEqual(sent.map((details) => details.length), [1, 1, 2]);
  // The second detail differs from the first, so the refusal is not a refusal of a duplicate entry.
  assert.notDeepEqual(sent[1]?.[0], sent[0]?.[0]);
});

test("an AS that grants the package leaves D1a-2 not run for a fan-out restore control", async () => {
  const { record } = await run(grants);
  assert.equal(record?.outcome, "not-run", JSON.stringify(record));
});

test("a refusal of the single details decides nothing about packages", async () => {
  const { record } = await run(() => ({ status: 400, body: { error: "invalid_authorization_details" } }));
  assert.equal(record?.outcome, "inconclusive", JSON.stringify(record));
});

test("an ordinary detail with nothing to narrow sends no package request", async () => {
  const { record, sent } = await run(singlesOnly, { ...ORDINARY, streams: [{ name: "items", fields: ["id"] }] });
  assert.equal(record?.outcome, "not-run", JSON.stringify(record));
  assert.equal(sent.length, 0);
});
