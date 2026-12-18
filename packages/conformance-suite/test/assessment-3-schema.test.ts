// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// schema/assessment-3.schema.json is the contract for readers that do not import the suite. It must agree with the
// vocabulary in verdict.ts and refuse every old string. The tests validate a hand-built document of each record state,
// and the reports the suite's own writer builds: a full hosted-client plan and an authorization-server plan with a
// failure, a missing case and a record of a role the subject does not claim.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { UNCOVERED_WHY } from "../src/report/record-result.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { EVIDENCE_MODES, parseReasonCode, REASON_KINDS, reason, VERDICTS } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { FIXTURE_AUDITED_REVISION, hostedClientFixtureDeclarations } from "./fixtures/hosted-client-target.ts";

const schema = JSON.parse(
  readFileSync(new URL("../schema/assessment-3.schema.json", import.meta.url), "utf8")
) as Record<string, unknown>;
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validate = ajv.compile(schema);

const [as1] = requirementRecords(["AS-1"]);
const catalogued = {
  id: as1?.id,
  role: as1?.role,
  level: as1?.level,
  coreLine: as1?.coreLine,
  text: as1?.text,
};
const evidence = [{ source: "token response", observation: "authorization_details absent" }] as const;
const zero = { pass: 0, warning: 0, fail: 0, inconclusive: 0, "not-run": 0, error: 0 };

const document = (records: readonly object[]) => ({
  assessmentVersion: "3",
  subject: { id: "sha256:1", version: "sha256:2", limits: ["self-test"] },
  suite: { name: "pdpp-conformance-suite", version: "0.2.0", revision: null, dirty: null },
  spec: { document: "PDPP Core" },
  required: [],
  should: [],
  may: [],
  signedStatements: [],
  records,
  counts: {
    records: records.length,
    selected: { ...zero, pass: 1 },
    scopedPass: 0,
    notApplicable: { capability: 1, role: 1 },
    uncovered: { "no-case": 1, "no-duty": 0, permission: 0 },
    byEvidenceMode: { observed: 1, "judged:maker": 0, "judged:programme": 0, attested: 0 },
  },
  exitCode: 2,
});

const SELECTED = {
  record: catalogued,
  caseIds: ["AS-1/a"],
  state: "selected",
  verdict: "not-run",
  evidenceMode: "observed",
  reasons: [reason.blockedBy("AS-32", "Needs AS-32 to pass first.")],
};
const RECORDS = [
  {
    record: catalogued,
    caseIds: ["AS-1/a"],
    state: "selected",
    verdict: "pass",
    evidenceMode: "observed",
    reasons: [],
  },
  SELECTED,
  {
    record: catalogued,
    caseIds: ["AS-1/a"],
    state: "selected",
    verdict: "fail",
    evidenceMode: "observed",
    reasons: [reason.violation("The AS refused a valid request.")],
    violations: [{ caseId: "AS-1/a", detail: "The AS refused a valid request.", evidence }],
  },
  {
    record: catalogued,
    caseIds: [],
    state: "not-applicable",
    basis: {
      code: "capability:par",
      item: "par",
      condition: { coreLine: 1, condition: "c" },
      shownBy: "declaration",
      evidence,
    },
  },
  { record: catalogued, caseIds: [], state: "not-applicable", basis: { code: "role:client", role: "client" } },
  {
    record: catalogued,
    caseIds: [],
    state: "uncovered",
    why: "no-case",
    text: "No case in this suite release decides this record.",
  },
];

const KEYED_KINDS = /^\^\((?<kinds>[^)]*)\):/u;
const alphabetical = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));
const errors = (value: unknown): readonly unknown[] => (validate(value) ? [] : (validate.errors ?? []));

test("a document with a record of each state validates", () => {
  assert.deepEqual(errors(document(RECORDS)), []);
});

interface SchemaDefs {
  readonly evidenceMode: { readonly enum: readonly string[] };
  readonly reasonCode: {
    readonly anyOf: readonly [{ readonly enum: readonly string[] }, { readonly pattern: string }];
  };
  readonly uncoveredRecord: { readonly properties: { readonly why: { readonly enum: readonly string[] } } };
  readonly verdict: { readonly enum: readonly string[] };
}

test("the schema names every verdict, evidence mode, uncovered reason and reason kind of the vocabulary", () => {
  const defs = (schema as unknown as { readonly $defs: SchemaDefs }).$defs;
  assert.deepEqual(alphabetical(defs.verdict.enum), alphabetical(VERDICTS));
  assert.deepEqual(alphabetical(defs.evidenceMode.enum), alphabetical(EVIDENCE_MODES));
  assert.deepEqual(alphabetical(defs.uncoveredRecord.properties.why.enum), alphabetical(UNCOVERED_WHY));
  const [bare, keyed] = defs.reasonCode.anyOf;
  const keyedKinds = KEYED_KINDS.exec(keyed.pattern)?.groups?.kinds?.split("|") ?? [];
  assert.deepEqual(alphabetical([...bare.enum, ...keyedKinds]), alphabetical(Object.keys(REASON_KINDS)));
});

test("the schema and parseReasonCode accept and refuse the same reason codes", () => {
  const accepts = (code: unknown) =>
    errors({ ...document([]), records: [{ ...SELECTED, reasons: [{ code, text: "t" }] }] }).length === 0;
  for (const code of [
    "violation",
    "should-departure",
    "pending-errata:pdpp-12",
    "rerun",
    "blocked-by:RS-11/http-contract-confirmation-on-read",
    "control:owner-review.approve",
    "input:capability:owner-narrowing",
    "fixture:seeded-streams",
    "product-answered:issueGrant",
    "adapter-error",
    "suite-error",
    "other-role",
    "not-verified",
    "control:",
    "input:two words",
    "violation:x",
    "blocked-by:AS 32",
  ]) {
    assert.equal(accepts(code), parseReasonCode(code) !== undefined, code);
  }
});

test("the schema refuses the old vocabulary and a Pass or non-Pass without its reasons", () => {
  const refuses = (record: object) => errors({ ...document([]), records: [record] }).length > 0;
  assert.equal(refuses({ ...SELECTED, verdict: "not-verified" }), true);
  assert.equal(refuses({ ...SELECTED, outcome: "not-verified" }), true);
  assert.equal(refuses({ ...SELECTED, cause: "suite" }), true);
  assert.equal(refuses({ ...SELECTED, missingInputs: ["x"] }), true);
  assert.equal(refuses({ ...SELECTED, reasons: [] }), true);
  assert.equal(refuses({ ...(RECORDS[0] as object), reasons: [reason.rerun("x")] }), true);
  assert.equal(refuses({ ...SELECTED, evidenceMode: "signed-statement" }), true);
  assert.equal(refuses({ record: catalogued, caseIds: [], state: "other-party" }), true);
  assert.equal(refuses({ record: catalogued, caseIds: [], state: "uncovered", why: "optional", text: "t" }), true);
  assert.equal(errors({ ...document(RECORDS), assessmentVersion: "2" }).length > 0, true);
});

test("a case assertion in the report needs its reason when it did not pass, and may not carry the old fields", () => {
  const assertion = {
    caseId: "AS-1/a",
    requirement: catalogued,
    outcome: "not-run",
    reason: reason.control("op", "needs op"),
  };
  assert.deepEqual(errors({ ...document([]), required: [assertion] }), []);
  const { reason: _omitted, ...withoutReason } = assertion;
  assert.equal(errors({ ...document([]), required: [withoutReason] }).length > 0, true);
  assert.equal(errors({ ...document([]), required: [{ ...assertion, outcome: "not-verified" }] }).length > 0, true);
  assert.equal(errors({ ...document([]), required: [{ ...assertion, missingInput: "x" }] }).length > 0, true);
});

// ---- the writer's own reports ----

const written = (report: object) => JSON.parse(JSON.stringify(report)) as unknown;
const builtSubject = { id: "fixture-app", version: "1", limits: [] };

test("a hosted-client report the suite builds, with scoped passes and records another party holds, matches the schema", () => {
  const declarations = hostedClientFixtureDeclarations(FIXTURE_AUDITED_REVISION);
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  const pass = ({ caseId }: { caseId: string }): AssertionResult => ({ caseId, outcome: "pass", evidence });
  const report = assessPlan({ subject: builtSubject, plan, results: plan.cases.map(pass) });
  assert.ok(report.counts.scopedPass > 0, "the fixture produces a scoped pass");
  assert.deepEqual(errors(written(report)), []);
});

test("an authorization-server report with a failure, a missing case and unclaimed roles matches the schema", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const results = plan.cases.map(({ caseId }, index): AssertionResult => {
    if (index % 5 === 0) {
      return { caseId, outcome: "fail", detail: "The duty was broken.", evidence };
    }
    if (index % 5 === 1) {
      return { caseId, outcome: "not-run", reason: reason.fixture("seeded-stream", "A seeded stream") };
    }
    return { caseId, outcome: "pass", evidence };
  });
  const report = assessPlan({ subject: builtSubject, plan, results });
  assert.ok(report.counts.selected.fail > 0 && report.counts.notApplicable.role > 0);
  assert.deepEqual(errors(written(report)), []);
  assert.equal(report.exitCode, 1);
});
