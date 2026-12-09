// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The interim projection: a typed outcome reads, in every existing report, as the legacy string it replaces. Each table
// is keyed by the union it covers, so a new outcome kind that the projection does not handle fails to compile here.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { CaseVerdict } from "../src/harness/runner.ts";
import { inconclusive, notRun, runCase, suiteError } from "../src/harness/runner.ts";
import { interimLegacyCaseVerdict, interimLegacyOutcome, interimLegacyRecord } from "../src/report/interim-legacy.ts";
import type { RecordResult } from "../src/report/record-result.ts";
import type {
  AssertionPlanItem,
  AssertionResult,
  LegacyAssertionOutcome,
  RecordOutcome,
  StopAssertionOutcome,
  TypedCaseVerdict,
} from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { REASON_KINDS, Reason } from "../src/report/verdict.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

const TOKEN_VALUE = /abcdef0123456789/u;
const [as1] = requirementRecords(["AS-1"]);
if (!as1) {
  throw new Error("AS-1 is not in the catalogue");
}
const item: AssertionPlanItem = { caseId: "AS-1/synthetic", requirement: as1 };
const evidence = [{ source: "synthetic", observation: "held" }] as const;
const violation = { recordId: "AS-32", detail: "token response lacks details", evidence } as const;
const assess = (result: AssertionResult) =>
  buildAssessmentReport({ subject: { id: "as", version: "1", limits: [] }, plan: [item], results: [result] });

// ---- case level -----------------------------------------------------------------------------------------------

/** Every current family-case outcome has a typed equivalent that projects back to it. Keyed by the legacy union. */
const LEGACY_TO_TYPED: Record<
  LegacyAssertionOutcome["outcome"],
  readonly { legacy: LegacyAssertionOutcome; typed: AssertionResult | undefined }[]
> = {
  pass: [{ legacy: { outcome: "pass", evidence }, typed: undefined }],
  fail: [{ legacy: { outcome: "fail", detail: "broken", evidence }, typed: undefined }],
  "not-applicable": [
    {
      legacy: { outcome: "not-applicable", condition: { coreLine: 1, condition: "c" }, evidence },
      typed: undefined,
    },
  ],
  "not-verified": [
    {
      legacy: { outcome: "not-verified", missingInput: "Requires a clock.", cause: "target" },
      typed: { caseId: item.caseId, outcome: "not-run", reason: reason.control("clock.advance", "Requires a clock.") },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "Requires the owner's token.", cause: "target" },
      typed: {
        caseId: item.caseId,
        outcome: "not-run",
        reason: reason.input("owner-token", "Requires the owner's token."),
      },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "No seeded stream.", cause: "target" },
      typed: { caseId: item.caseId, outcome: "not-run", reason: reason.fixture("seeded-streams", "No seeded stream.") },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "The harness could not complete this probe.", cause: "suite" },
      typed: {
        caseId: item.caseId,
        outcome: "error",
        reason: reason.suiteError("The harness could not complete this probe."),
      },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "The adapter threw.", cause: "target" },
      typed: { caseId: item.caseId, outcome: "error", reason: reason.adapterError("The adapter threw.") },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "The answer was 503.", cause: "target" },
      typed: { caseId: item.caseId, outcome: "inconclusive", reason: reason.rerun("The answer was 503.") },
    },
    {
      legacy: { outcome: "not-verified", missingInput: "Needs AS-32 first.", blockedBy: "AS-32", cause: "target" },
      typed: {
        caseId: item.caseId,
        outcome: "not-run",
        reason: reason.blockedBy("AS-32", "Needs AS-32 first."),
        violation,
      },
    },
  ],
};

test("every current family-case outcome kind has a typed equivalent that projects back to the same outcome", () => {
  for (const [kind, pairs] of Object.entries(LEGACY_TO_TYPED)) {
    assert.ok(pairs.length > 0, kind);
    for (const { legacy, typed } of pairs) {
      assert.equal(legacy.outcome, kind);
      if (typed === undefined) {
        // pass, fail and not-applicable are not stops: the projection hands them through untouched.
        const result: AssertionResult = { caseId: item.caseId, ...legacy };
        assert.equal(interimLegacyOutcome(result), result);
        continue;
      }
      assert.deepEqual(interimLegacyOutcome(typed), { caseId: item.caseId, ...legacy }, JSON.stringify(typed.outcome));
    }
  }
});

const STOP_OUTCOME_OF_KIND = {
  violation: "fail",
  "should-departure": "warning",
  "pending-errata": "warning",
  rerun: "inconclusive",
  "blocked-by": "not-run",
  control: "not-run",
  input: "not-run",
  fixture: "not-run",
  "product-answered": "not-run",
  "adapter-error": "error",
  "suite-error": "error",
} as const satisfies Record<keyof typeof REASON_KINDS, string>;

test("every undecided reason kind projects to not-verified, with the actor as its cause and the blocker as blockedBy", () => {
  const byKind: Record<keyof typeof REASON_KINDS, Reason | undefined> = {
    violation: undefined, // a Fail, not an undecided outcome: it projects as `fail`
    "should-departure": undefined, // a Warning
    "pending-errata": undefined, // a Warning
    rerun: reason.rerun("t"),
    "blocked-by": reason.blockedBy("AS-32", "t"),
    control: reason.control("op", "t"),
    input: reason.input("name", "t"),
    fixture: reason.fixture("name", "t"),
    "product-answered": reason.productAnswered("operation", "t"),
    "adapter-error": reason.adapterError("t"),
    "suite-error": reason.suiteError("t"),
  };
  for (const [kind, built] of Object.entries(byKind)) {
    if (built === undefined) {
      assert.ok(["violation", "should-departure", "pending-errata"].includes(kind), kind);
      continue;
    }
    const outcome = STOP_OUTCOME_OF_KIND[kind as keyof typeof REASON_KINDS];
    const typed = (
      built.code.startsWith("blocked-by:")
        ? { caseId: item.caseId, outcome, reason: built, violation }
        : { caseId: item.caseId, outcome, reason: built }
    ) as AssertionResult & StopAssertionOutcome;
    const projected = interimLegacyOutcome(typed);
    assert.equal(projected.outcome, "not-verified", kind);
    assert.equal("missingInput" in projected && projected.missingInput, "t", kind);
    assert.equal("cause" in projected && projected.cause, kind === "suite-error" ? "suite" : "target", kind);
    assert.equal(
      "blockedBy" in projected ? projected.blockedBy : undefined,
      kind === "blocked-by" ? "AS-32" : undefined,
      kind
    );
  }
});

test("a projected outcome keeps the account model and wire-trace provenance of the case", () => {
  const projected = interimLegacyOutcome({
    caseId: item.caseId,
    outcome: "error",
    reason: reason.suiteError("t"),
    accountModel: "current-account",
    wireTraceSource: "seeded",
  });
  assert.equal(projected.accountModel, "current-account");
  assert.equal(projected.wireTraceSource, "seeded");
});

test("a report built from typed stop outcomes is identical to the report built from their legacy equivalents", () => {
  for (const { legacy, typed } of LEGACY_TO_TYPED["not-verified"]) {
    assert.ok(typed);
    assert.deepEqual(assess(typed), assess({ caseId: item.caseId, ...legacy }), JSON.stringify(typed.outcome));
  }
  const [record] = assess({
    caseId: item.caseId,
    outcome: "not-run",
    reason: reason.control("clock.advance", "Bearer abcdef0123456789 would be needed."),
  }).records;
  assert.equal(record?.outcome, "not-verified");
  assert.equal(record?.cause, "target");
  assert.doesNotMatch(JSON.stringify(record?.missingInputs), TOKEN_VALUE);
});

test("a legacy case's typed outcome projects to the legacy verdict it replaces", () => {
  const typedVerdicts: readonly { typed: TypedCaseVerdict; legacy: object }[] = [
    {
      typed: { outcome: "warning", reason: reason.shouldDeparture("no cache header") },
      legacy: { outcome: "advisory", detail: "no cache header" },
    },
    {
      typed: { outcome: "inconclusive", reason: reason.rerun("503") },
      legacy: { outcome: "not-verified", detail: "503", cause: "target" },
    },
    {
      typed: { outcome: "not-run", reason: reason.fixture("seeded-streams", "none") },
      legacy: { outcome: "not-verified", detail: "none", cause: "target" },
    },
    {
      typed: { outcome: "error", reason: reason.suiteError("bug") },
      legacy: { outcome: "not-verified", detail: "bug", cause: "suite" },
    },
    {
      typed: { outcome: "not-run", reason: reason.blockedBy("RS-11", "needs RS-11"), violation },
      legacy: { outcome: "not-verified", detail: "needs RS-11", blockedBy: "RS-11", cause: "target" },
    },
  ];
  for (const { typed, legacy } of typedVerdicts) {
    assert.deepEqual(interimLegacyCaseVerdict(typed), legacy, typed.outcome);
  }
});

// ---- record level ---------------------------------------------------------------------------------------------

const base = { record: as1, caseIds: [] as const };
const duty = {
  dataHolder: "the app",
  coreLines: ["2622-2624"],
  basis: "b",
  declarationSource: "d",
  groupId: "A1",
  groupTitle: "t",
};

/** Every current record outcome has a record result that projects back to the same string. */
const RECORD_TO_RESULT: Record<RecordOutcome, RecordResult> = {
  pass: { ...base, state: "selected", verdict: "pass", reasons: [], evidenceMode: "observed" },
  fail: {
    ...base,
    state: "selected",
    verdict: "fail",
    reasons: [reason.violation("broken")],
    evidenceMode: "observed",
  },
  "not-applicable": {
    ...base,
    state: "not-applicable",
    basis: {
      code: "capability:par",
      item: "par",
      condition: { coreLine: 1, condition: "c" },
      shownBy: "observation",
      evidence,
    },
  },
  "not-verified": {
    ...base,
    state: "selected",
    verdict: "not-run",
    reasons: [reason.control("clock.advance", "Requires a clock.")],
    evidenceMode: "observed",
  },
  "not-tested": { ...base, state: "uncovered", why: "no-duty", text: "States no duty." },
  optional: { ...base, state: "uncovered", why: "permission", text: "A permission." },
  "other-party": { ...base, state: "not-applicable", basis: { code: "role:data-holder", role: "data-holder", duty } },
};

test("every current record outcome kind round-trips through its record result to the same string", () => {
  for (const [outcome, result] of Object.entries(RECORD_TO_RESULT)) {
    assert.equal(interimLegacyRecord(result).outcome, outcome);
  }
});

test("undecided records read Not verified with the first reason's actor as cause and every reason as a missing input", () => {
  const undecided = (reasons: readonly Reason[], verdict: "not-run" | "inconclusive" | "error") =>
    interimLegacyRecord({ ...base, state: "selected", verdict, reasons, evidenceMode: "observed" });
  assert.deepEqual(undecided([reason.control("op", "needs op"), reason.input("x", "needs x")], "not-run"), {
    outcome: "not-verified",
    cause: "target",
    missingInputs: ["needs op", "needs x"],
  });
  assert.deepEqual(undecided([reason.suiteError("bug")], "error"), {
    outcome: "not-verified",
    cause: "suite",
    missingInputs: ["bug"],
  });
  assert.deepEqual(undecided([reason.blockedBy("AS-32", "needs AS-32")], "not-run").blockedBy, ["AS-32"]);
  assert.equal(undecided([reason.rerun("503")], "inconclusive").cause, "target");
});

test("an uncovered record with no case reads Not verified by the suite, as it did; a role the record names reads Not applicable", () => {
  assert.deepEqual(
    interimLegacyRecord({ ...base, state: "uncovered", why: "no-case", text: "No case asserts this." }),
    {
      outcome: "not-verified",
      cause: "suite",
      missingInputs: ["No case asserts this."],
    }
  );
  assert.equal(
    interimLegacyRecord({ ...base, state: "not-applicable", basis: { code: "role:client", role: "client" } }).outcome,
    "not-applicable"
  );
  assert.equal(
    interimLegacyRecord({
      ...base,
      state: "selected",
      verdict: "warning",
      reasons: [reason.shouldDeparture("t")],
      evidenceMode: "observed",
    }).outcome,
    "fail"
  );
});

// ---- legacy case verdicts -------------------------------------------------------------------------------------

const CURRENT_CASE_OUTCOMES: Record<Exclude<CaseVerdict["outcome"], TypedCaseVerdict["outcome"]>, CaseVerdict> = {
  pass: { outcome: "pass" },
  advisory: { outcome: "advisory", detail: "a SHOULD" },
  fail: { outcome: "fail", detail: "broken" },
  "not-verified": { outcome: "not-verified", detail: "missing", cause: "suite" },
  "not-applicable": {
    outcome: "not-applicable",
    detail: "absent",
    applicability: { condition: { coreLine: 1, condition: "c" }, evidence },
  },
};

test("every current legacy case outcome reaches the report as the same string through runCase", async () => {
  const context = {
    adapter: { baseUrl: "http://target.test" },
    streams: [],
    path: (suffix: string) => suffix,
    streamWith: () => undefined,
    wellKnownPath: () => "/",
  } as never;
  const results = await Promise.all(
    Object.values(CURRENT_CASE_OUTCOMES).map((verdict) =>
      runCase(
        {
          caseId: "AS-1/synthetic",
          requirementId: "AS-1",
          assertion: "synthetic",
          run: () => Promise.resolve(verdict),
        },
        context
      )
    )
  );
  assert.deepEqual(
    results.map(({ outcome }) => outcome),
    Object.keys(CURRENT_CASE_OUTCOMES)
  );
});

test("the typed case helpers build the outcome a legacy case would have reached with unverified()", async () => {
  const context = {
    adapter: { baseUrl: "http://target.test" },
    streams: [],
    path: (suffix: string) => suffix,
    streamWith: () => undefined,
    wellKnownPath: () => "/",
  } as never;
  const verdicts = [
    inconclusive("The answer was 503."),
    notRun(reason.control("issueGrant", "Requires issueGrant.")),
    notRun(reason.fixture("seeded-streams", "The adapter seeded no streams.")),
    suiteError("No per-record verdict."),
  ];
  const results = await Promise.all(
    verdicts.map((verdict) =>
      runCase(
        {
          caseId: "AS-1/synthetic",
          requirementId: "AS-1",
          assertion: "synthetic",
          run: () => Promise.resolve(verdict),
        },
        context
      )
    )
  );
  assert.deepEqual(
    results.map(({ outcome, detail, cause }) => [outcome, detail, cause]),
    [
      ["not-verified", "The answer was 503.", "target"],
      ["not-verified", "Requires issueGrant.", "target"],
      ["not-verified", "The adapter seeded no streams.", "target"],
      ["not-verified", "No per-record verdict.", "suite"],
    ]
  );
});
