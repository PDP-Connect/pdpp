// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { guidedDeselection } from "../src/cli/guided-start-catalog.ts";
import {
  readShowsMultipleInstances,
  withMultiInstanceDeclaration,
} from "../src/report/multi-instance-applicability.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { reason } from "../src/report/verdict.ts";
import { declarationFor } from "../src/requirements/declared-outcomes.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";

const NO = { "multi-instance": false } as const;
const YES = { "multi-instance": true } as const;
const EXACT = ["7-1398-7", "8.13-2", "8.13-3", "8.L2336d"];
const LOCKED = [
  "6.11-5",
  "7.2-6",
  "7-1398-4",
  "8.L2245a",
  "8.L2245b",
  "8.12-32",
  "8.15-1",
  "8.15-2",
  "RS-2a",
  "RS-7a",
  "RS-21b",
  "RS-23a",
  "RS-23e",
  "RS-23f",
];
const recordsWith = (answers: typeof NO | typeof YES) =>
  CORE_RECORDS.filter((record) => guidedDeselection(record, answers))
    .map(({ id }) => id)
    .sort();

test("No matches only the exact conditional Core records; Yes and the protected unconditional records remain selected", () => {
  assert.deepEqual(recordsWith(NO), EXACT);
  assert.deepEqual(recordsWith(YES), []);
  for (const id of LOCKED) {
    assert.equal(guidedDeselection(requirementRecord(id), NO), undefined, id);
  }
  // Rejecting a multi-handle resources request is still required even when no second handle exists.
  assert.equal(guidedDeselection(requirementRecord("AS-11b"), NO), undefined);
});

test("No supplies exact, auditable inapplicability evidence, never a Pass or a replacement declaration", () => {
  const declared = withMultiInstanceDeclaration(CORE_RECORDS, undefined, NO, undefined);
  assert.deepEqual(declared?.inapplicable?.map(({ recordId }) => recordId).sort(), EXACT);
  for (const id of EXACT) {
    const record = requirementRecord(id);
    const item = declarationFor(record, declared);
    assert.equal(item?.kind, "not-applicable");
    if (item?.kind === "not-applicable" && record.trigger.kind === "core-condition") {
      assert.equal(item.condition.condition, record.trigger.condition);
      assert.equal(item.condition.coreLine, record.trigger.coreLine);
      assert.equal(item.evidence[0].source, "PICS:multi-instance");
    }
  }
  assert.equal(withMultiInstanceDeclaration(CORE_RECORDS, declared, YES, undefined), declared);
  assert.equal(withMultiInstanceDeclaration(CORE_RECORDS, declared, NO, undefined), declared);
});

test("a successful same-stream observation with two handles overrides No; keep separate streams separate", () => {
  const recordRead = {
    kind: "record-list",
    status: 200,
    body: {
      object: "list",
      data: [
        { object: "record", instance_id: "synthetic-first" },
        { object: "record", instance_id: "synthetic-second" },
      ],
    },
  } as const;
  assert.equal(readShowsMultipleInstances(recordRead), true);
  assert.equal(withMultiInstanceDeclaration(CORE_RECORDS, undefined, NO, recordRead), undefined);
  assert.equal(readShowsMultipleInstances({ ...recordRead, status: 500 }), false);
  const streams = {
    kind: "stream-list",
    status: 200,
    body: {
      object: "list",
      data: [
        { object: "stream", freshness: [{ instance_id: "first" }, { instance_id: "first" }] },
        { object: "stream", freshness: [{ instance_id: "second" }] },
      ],
    },
  } as const;
  assert.equal(readShowsMultipleInstances(streams), false);
  assert.ok(withMultiInstanceDeclaration(CORE_RECORDS, undefined, NO, streams)?.inapplicable?.length);
});

test("an already captured grant with two handles in one stream overrides the worksheet No", () => {
  const captured = (streams: unknown[]) => [
    {
      evidence: [
        {
          request: { method: "POST", url: "https://synthetic.invalid/token", headers: {} },
          response: {
            status: 200,
            headers: {},
            body: JSON.stringify({
              authorization_details: [{ type: "https://pdpp.dev/data-access", grant: { streams } }],
            }),
          },
        },
      ],
    },
  ];
  const twoInOne = captured([{ name: "example", instance_ids: ["one", "two"] }]);
  assert.equal(withMultiInstanceDeclaration(CORE_RECORDS, undefined, NO, undefined, twoInOne), undefined);
  const oneInEach = captured([
    { name: "first", instance_ids: ["one"] },
    { name: "second", instance_ids: ["two"] },
  ]);
  assert.ok(withMultiInstanceDeclaration(CORE_RECORDS, undefined, NO, undefined, oneInEach)?.inapplicable?.length);
});

test("the assessor reports a sourced fallback as Not applicable without overriding an applicable observed Fail", () => {
  const record = requirementRecord("8.13-2");
  const caseId = "synthetic-multi-condition";
  const declarations = withMultiInstanceDeclaration([record], undefined, NO, undefined);
  const subject = { id: "synthetic", version: "0", limits: [] };
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    cases: [{ caseId, requirement: record }],
    records: [record],
    notTested: [],
    declarations,
  });
  const pending = assessPlan({
    subject,
    plan,
    results: [{ caseId, outcome: "not-run", reason: reason.fixture("instances", "Synthetic fixture absent.") }],
  });
  const [unobserved] = pending.records;
  assert.equal(unobserved?.state, "not-applicable");
  if (unobserved?.state === "not-applicable" && "evidence" in unobserved.basis) {
    assert.equal(unobserved.basis.evidence[0]?.source, "PICS:multi-instance");
  }
  const failure = assessPlan({
    subject,
    plan,
    results: [
      {
        caseId,
        outcome: "fail",
        detail: "Synthetic observed failure",
        evidence: [{ source: "synthetic read", observation: "Two handles on one stream established applicability." }],
      },
    ],
  });
  const [observed] = failure.records;
  assert.ok(observed?.state === "selected");
  assert.equal(observed.verdict, "fail");
});
