// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { FamilyAdapters } from "../src/harness/family.ts";
import { assertionId, familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { createPassThroughStandIn } from "../src/harness/standins/pass-through-client.ts";
import {
  assessPlan,
  buildAssessmentPlan,
  legacyAssertionResults as typedAssertionResults,
} from "../src/report/plan.ts";
import type { AssertionResult, CaseResult, SignedStatement } from "../src/report/result.ts";
import { CORE_ROLES } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { registeredFamilyCaseList, registeredFamilyCases } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

import { FIXTURE_AUDITED_REVISION, hostedClientFixtureDeclarations } from "./fixtures/hosted-client-target.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import {
  failedCaseOutcome,
  failedCaseVerdict,
  inScopeRecords,
  legacyCounts,
  legacyRecord,
  selectedRow,
} from "./legacy-record-kit.ts";
import { legacyOutcome } from "./legacy-view.ts";

test("resolved history compaction selects the rollback experiment, not a fixture placeholder", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const cases = plan.cases.filter(({ requirement }) => requirement.id === "7.23-36b");
  assert.ok(cases.some(({ caseId }) => caseId.includes("resolved-compaction-preserves-rollback-enforcement")));
  assert.ok(cases.every(({ caseId }) => !caseId.includes("token-history-compaction")));
});

// The plan now types its stops; these tests assert the label `legacy-view.ts` gives it.
const legacyAssertionResults = (...args: Parameters<typeof typedAssertionResults>) =>
  typedAssertionResults(...args).map(legacyOutcome);

const SUITE_CASE = /suite case/iu;
const ARTIFACT = /artifact/iu;
const subject = { id: "fake adapter", version: "0", limits: [] };
const inScopeRoles = [...CORE_ROLES];
const claimed = (role: (typeof CORE_ROLES)[number]) => CORE_RECORDS.filter((record) => record.role === role);

// A family adapter that supplies nothing the token cases need: every case reports a named missing input.
const emptyTokens = {
  kind: "tokens",
  limits: [],
  metadataUrl: "http://127.0.0.1:1/.well-known/oauth-authorization-server",
  client: { id: "c", redirectUri: "http://127.0.0.1:1/cb", authentication: "public" },
  ordinaryDetail: {},
  introspect: async () => ({}),
  read: async () => new Response(null, { status: 500 }),
} satisfies TokenLifecycleFamily;
const adapter: { families: Partial<FamilyAdapters> } = { families: { tokens: emptyTokens } };

test("a plan gives every in-scope record exactly one outcome and the counts add up", async () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const inScope = CORE_RECORDS.filter((record) => inScopeRoles.some((role) => role === record.role));
  assert.equal(plan.entries.length, inScope.length);
  assert.equal(new Set(plan.entries.map(({ record }) => record.id)).size, inScope.length);
  assert.equal(plan.outOfScope.length, CORE_RECORDS.length - inScope.length);

  const planned = new Set(plan.cases.map(({ caseId }) => caseId));
  const ran: AssertionResult[] = (
    await Promise.all(
      registeredFamilyCaseList().map(async (testCase) => {
        const [first] = testCase.requirements;
        if (!(first && planned.has(assertionId(testCase, first)))) {
          return [];
        }
        return await runFamilyAssertions(testCase, adapter);
      })
    )
  ).flat();
  // A case also reports the hosted-relay assertions it cites; a plan without a hosted client does not list them.
  const hostedOnly = new Set(
    registeredFamilyCases()
      .filter((item) => item.hostedClientOnly)
      .map(({ caseId }) => caseId)
  );
  const unplanned = ran.filter(({ caseId }) => !planned.has(caseId));
  assert.deepEqual(
    unplanned.filter(({ caseId }) => !hostedOnly.has(caseId)),
    []
  );
  const results = ran.filter(({ caseId }) => planned.has(caseId));
  // The family results cover every planned family assertion; the plan's legacy
  // client items are decided by the same run's legacy results, not by a family.
  assert.equal(results.length, plan.cases.filter((item) => !item.legacy).length);
  const report = assessPlan({ subject, plan, results });
  // The report lists every record, the unclaimed roles as Not applicable; the in-scope ones are the plan's entries.
  assert.equal(inScopeRecords(report).length, inScope.length);
  assert.equal(report.records.length, CORE_RECORDS.length);
  const counts = legacyCounts(report);
  assert.equal(counts.inScope, inScope.length);
  assert.equal(counts.outOfScope, CORE_RECORDS.length - inScope.length);
  assert.equal(
    counts.pass +
      counts.scopedPass +
      counts.fail +
      counts.notApplicable +
      counts.notTested +
      counts.optional +
      counts.otherParty +
      counts.notVerified.suite +
      counts.notVerified.target,
    counts.inScope
  );
  assert.equal(report.exitCode, 2);
});

test("a record with no case is Not verified for a suite gap, and a signed-statement record gets a slot", () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const tokenIds = new Set(TOKEN_LIFECYCLE_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  // Every Core record in the three roles now has a case, a reason or a stated other party, so a gap is made from a
  // record no case, matrix row or reason names.
  const sample = CORE_RECORDS.find(({ role, evidenceMethod }) => role === "client" && evidenceMethod === "exchange");
  assert.ok(sample);
  const orphan = { ...sample, id: "synthetic-uncovered-record" };
  const orphaned = buildAssessmentPlan({ roles: inScopeRoles, cases: [], records: [orphan] });
  const gap = orphaned.entries.find(({ kind }) => kind === "gap");
  assert.ok(gap && gap.kind === "gap");
  assert.equal(gap.cause, "suite");
  assert.match(gap.text, SUITE_CASE);
  assert.ok(!tokenIds.has(gap.record.id));
  for (const entry of plan.entries) {
    if (tokenIds.has(entry.record.id)) {
      assert.equal(entry.kind, "cases", entry.record.id);
    }
    if (entry.record.evidenceMethod === "signed-statement" && !tokenIds.has(entry.record.id)) {
      assert.equal(entry.kind, "statement-slot", entry.record.id);
    }
  }
});

test("a record with several cases takes the worst outcome of its cases", () => {
  const [first] = TOKEN_LIFECYCLE_CASES.filter(({ requirements }) => requirements.length === 1);
  assert.ok(first);
  const [firstRecord] = first.requirements;
  assert.ok(firstRecord);
  const second = { ...first, caseId: `${firstRecord.id}/second-case` };
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [...familyPlanItems(first), ...familyPlanItems(second)],
  });
  const entry = plan.entries.find(({ record }) => record.id === firstRecord.id);
  assert.ok(entry && entry.kind === "cases");
  assert.equal(entry.cases.length, 2);
  const evidence = [{ source: "s", observation: "o" }] as const;
  const report = assessPlan({
    subject,
    plan,
    results: [
      { caseId: first.caseId, outcome: "pass", evidence },
      { caseId: second.caseId, outcome: "fail", detail: "d", evidence },
    ],
  });
  assert.equal(
    legacyRecord(report.records.find(({ record }) => record.id === firstRecord.id)).outcome,
    failedCaseOutcome(firstRecord.id)
  );
  assert.equal(report.exitCode, failedCaseVerdict(firstRecord.id) === "fail" ? 1 : 2);
});

test("roles the subject does not claim are out of scope, and external actors need their artifact", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.ok(plan.entries.every(({ record }) => record.role === "resource-server"));
  assert.equal(plan.entries.length + plan.outOfScope.length, CORE_RECORDS.length);

  const noArtifact = buildAssessmentPlan({ roles: ["source-declaration"] });
  assert.ok(noArtifact.entries.length > 0);
  for (const entry of noArtifact.entries) {
    assert.equal(entry.kind, "gap");
    assert.ok(entry.kind === "gap" && entry.cause === "target" && ARTIFACT.test(entry.text));
  }
  const supplied = buildAssessmentPlan({ roles: ["source-declaration"], artifacts: ["source-declaration"] });
  assert.ok(
    supplied.entries.every(
      (entry) =>
        (entry.kind === "gap" && entry.cause === "suite") ||
        entry.kind === "statement-slot" ||
        entry.kind === "cases" ||
        entry.kind === "optional"
    )
  );
});

test("a signed statement is counted as attested but does not score a record", () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const slot = plan.entries.find(({ kind }) => kind === "statement-slot");
  assert.ok(slot);
  const statement: SignedStatement = {
    kind: "self-signed",
    requirementIds: [slot.record.id],
    signer: "operator",
    statement: "We comply.",
    signature: "sig",
  };
  const report = assessPlan({ subject, plan, results: [], signedStatements: [statement] });
  const row = report.records.find(({ record }) => record.id === slot.record.id);
  // A statement slot waits for a screened statement: not run, decided by attestation.
  const slotRow = selectedRow(row);
  assert.equal(slotRow.verdict, "not-run");
  assert.equal(slotRow.evidenceMode, "attested");
  assert.equal(slotRow.reasons[0]?.code, "input:statement-list");
  assert.equal(report.signedStatements.length, 1);
  assert.equal(claimed("client").length > 0, true);
});

test("matrix-linked legacy cases decide client records for the role the case observes", () => {
  const plan = buildAssessmentPlan({ roles: ["client"] });
  const legacyEntries = plan.entries.filter(
    (entry) => entry.kind === "cases" && entry.cases.some((item) => item.legacy)
  );
  // The 21 client records whose deciding cases still come from matrix-selected legacy cases. Recovery
  // construction now runs in the client family for both 7.22-2 and 7.22-2b.
  assert.equal(legacyEntries.length, 21);
  const entryFor = (id: string) => {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry && entry.kind === "cases", id);
    return entry;
  };
  const evidence = [{ source: "legacy case", observation: "observed" }] as const;
  const resultsFor = (id: string, outcome: "pass" | "fail"): AssertionResult[] =>
    entryFor(id).cases.map((item) =>
      outcome === "pass"
        ? { caseId: item.caseId, outcome, evidence }
        : { caseId: item.caseId, outcome, detail: "observed failure", evidence }
    );
  const recordFor = (results: readonly AssertionResult[], id: string) =>
    assessPlan({ subject, plan, results }).records.find(({ record }) => record.id === id);

  // Partial row 7.3-7: a passing legacy case stays Not verified naming the
  // uncovered part; a failing one fails the record.
  const partialPass = recordFor(resultsFor("7.3-7", "pass"), "7.3-7");
  assert.equal(legacyOutcomeName(legacyRecord(partialPass).outcome), "not-verified");
  assert.ok(legacyRecord(partialPass).missingInputs.some((input) => input.includes("Recorded examples")));
  assert.equal(legacyRecord(recordFor(resultsFor("7.3-7", "fail"), "7.3-7")).outcome, "fail");

  // Full row 7.17-6 links one legacy case: it passes when that case passed, stays Not verified
  // without a result, and fails when the case failed. (Server rows below cover several cases.)
  assert.equal(entryFor("7.17-6").cases.length, 1);
  assert.equal(legacyRecord(recordFor(resultsFor("7.17-6", "pass"), "7.17-6")).outcome, "pass");
  const [firstPass, ...restPass] = resultsFor("7.17-6", "pass");
  assert.ok(firstPass);
  assert.equal(legacyOutcomeName(legacyRecord(recordFor(restPass, "7.17-6")).outcome), "not-verified");
  assert.equal(
    legacyRecord(
      recordFor([...restPass, { caseId: firstPass.caseId, outcome: "fail", detail: "d", evidence }], "7.17-6")
    ).outcome,
    "fail"
  );

  // A case filed under another role (AS-39 in partial row 7.21-8) is no row of the client record while the client has
  // a case of its own: the client's case alone decides it. Its pass is partial, so the record stays Not verified.
  assert.deepEqual(
    entryFor("7.21-8").cases.map(({ legacy }) => legacy?.caseId),
    ["CL-21/observed-client-dpop-proof-claims"]
  );
  const ownRole = recordFor(resultsFor("7.21-8", "pass"), "7.21-8");
  assert.equal(legacyOutcomeName(legacyRecord(ownRole).outcome), "not-verified");
  assert.ok(legacyRecord(ownRole).missingInputs.every((input) => !input.includes("AS-39")));
  assert.equal(legacyRecord(recordFor(resultsFor("7.21-8", "fail"), "7.21-8")).outcome, "fail");

  // The same-run adapter keys results by record id and names a legacy case
  // that did not run instead of dropping it.
  const legacyPass: CaseResult = {
    caseId: "CL-21/C1-reacquisition-restarts-attempts-before-use",
    requirementId: "CL-21",
    assertion: "A client that reacquires a grant restarts its attempts before using it.",
    outcome: "pass",
  };
  const adapted = legacyAssertionResults(plan, [legacyPass]);
  assert.equal(
    adapted.find(({ caseId }) => caseId === "CL-21/C1-reacquisition-restarts-attempts-before-use@7.17-6")?.outcome,
    "pass"
  );
  // Any other legacy-decided record whose case did not run is named, not dropped (7.17-3 left the legacy set once
  // family assessment cases began citing it, so the example is read from the plan).
  const otherLegacy = legacyEntries.find(
    (entry) => entry.kind === "cases" && entry.record.id !== "7.17-6" && entry.cases.some((item) => item.legacy)
  );
  assert.ok(otherLegacy && otherLegacy.kind === "cases");
  const otherCase = otherLegacy.cases.find(
    (item) => item.legacy && !item.legacy.otherRole && item.legacy.caseId !== legacyPass.caseId
  );
  assert.ok(otherCase?.legacy);
  const omitted = adapted.find(({ caseId }) => caseId === otherCase.caseId);
  assert.equal(legacyOutcomeName(omitted?.outcome), "not-verified");
  assert.ok(omitted?.outcome === "not-verified" && omitted.missingInput.includes(otherCase.legacy.caseId));
});

// The authorization-server and resource-server bridge: the same crediting rules as the client's,
// plus a pass must rest on an exchange the case recorded in the same run.
const SERVER_ROWS = [
  // A full row linking two role-matched cases, and a partial row with a gap note. No authorization-server row in the
  // shipped matrix still carries a distinct partial (6.12-24 lost it in d071d3abcc, 7.14-1 in
  // 854c20de53), so that row's partial is laid over a real two-case row (see distinctPartial).
  { role: "authorization-server", full: "6.15-16", partial: "6.1-4", overlay: true },
  { role: "resource-server", full: "8.13-5", partial: "3.0-1", overlay: false },
] as const;

/** The plan with every legacy link of one record marked as a distinct partial with a gap note, as the matrix would. */
function distinctPartial(plan: ReturnType<typeof buildAssessmentPlan>, id: string): ReturnType<typeof buildAssessmentPlan> {
  const mark = <Item extends { readonly requirement: { readonly id: string }; readonly legacy?: object }>(item: Item): Item =>
    item.requirement.id === id && item.legacy
      ? {
          ...item,
          legacy: {
            ...item.legacy,
            partial: { scope: "distinct", reason: "Fixture: a separate observation this suite still owes." },
            gapNote: "Fixture: the linked cases observe only part of the duty.",
          },
        }
      : item;
  return {
    ...plan,
    entries: plan.entries.map((entry) =>
      entry.kind === "cases" && entry.record.id === id ? { ...entry, cases: entry.cases.map(mark) } : entry
    ),
    cases: plan.cases.map(mark),
  };
}
const exchange = {
  request: { method: "POST", url: "<target-origin>/lifecycle", headers: {} },
  response: { status: 200, headers: {}, body: "{}" },
};
const recorded = [{ source: "legacy case", observation: "observed" }] as const;

for (const { role, full, partial, overlay } of SERVER_ROWS) {
  const shipped = buildAssessmentPlan({ roles: [role] });
  const plan = overlay ? distinctPartial(shipped, partial) : shipped;
  const entryFor = (id: string) => {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry && entry.kind === "cases", id);
    return entry;
  };
  const resultsFor = (id: string, outcome: "pass" | "fail"): AssertionResult[] =>
    entryFor(id).cases.map((item) =>
      outcome === "pass"
        ? { caseId: item.caseId, outcome, evidence: recorded }
        : { caseId: item.caseId, outcome, detail: "observed failure", evidence: recorded }
    );
  const recordFor = (results: readonly AssertionResult[], id: string) =>
    assessPlan({ subject, plan, results }).records.find(({ record }) => record.id === id);

  test(`${role}: a full link passes only when every linked case passed`, () => {
    assert.equal(entryFor(full).cases.length > 1, true);
    assert.equal(legacyRecord(recordFor(resultsFor(full, "pass"), full)).outcome, "pass");
    const [first, ...rest] = resultsFor(full, "pass");
    assert.ok(first);
    // One linked case with no result stays Not verified; it is never skipped over.
    assert.equal(legacyOutcomeName(legacyRecord(recordFor(rest, full)).outcome), "not-verified");
    // An observed failure wins over the passing cases beside it.
    assert.equal(
      legacyRecord(
        recordFor([...rest, { caseId: first.caseId, outcome: "fail", detail: "d", evidence: recorded }], full)
      ).outcome,
      failedCaseOutcome(full)
    );
  });

  test(`${role}: a partial link without recorded examples is Not verified and can still fail`, () => {
    const passed = recordFor(resultsFor(partial, "pass"), partial);
    assert.equal(legacyOutcomeName(legacyRecord(passed).outcome), "not-verified");
    assert.ok(legacyRecord(passed).missingInputs.some((input) => input.trim().length > 0));
    assert.equal(legacyRecord(recordFor(resultsFor(partial, "fail"), partial)).outcome, "fail");
  });

  test(`${role}: a link to another role's case gives no credit`, () => {
    const { record } = entryFor(full);
    const item = {
      caseId: "CL-1/other-role@wrong",
      requirement: record,
      legacy: { caseId: "CL-1/other-role", otherRole: "client" },
    };
    const wrongRole = { entries: [{ kind: "cases" as const, record, cases: [item] }], outOfScope: [], cases: [item] };
    const results = typedAssertionResults(wrongRole, [
      { caseId: "CL-1/other-role", requirementId: "CL-1", assertion: "a", outcome: "pass", evidence: [exchange] },
    ]);
    assert.equal(results[0]?.outcome, "error");
    const report = assessPlan({ subject, plan: wrongRole, results });
    assert.equal(
      legacyOutcomeName(legacyRecord(report.records.find((entry) => entry.record.id === record.id)).outcome),
      "not-verified"
    );
    // Credit is withheld whichever way that case went.
    const failed = legacyAssertionResults(wrongRole, [
      { caseId: "CL-1/other-role", requirementId: "CL-1", assertion: "a", outcome: "fail", detail: "d" },
    ]);
    assert.equal(legacyOutcomeName(failed[0]?.outcome), "not-verified");
  });

  test(`${role}: a legacy case with no same-run result stays Not verified and names itself`, () => {
    const adapted = legacyAssertionResults(plan, []);
    const [item] = entryFor(full).cases;
    assert.ok(item?.legacy);
    const missing = adapted.find(({ caseId }) => caseId === item.caseId);
    assert.equal(legacyOutcomeName(missing?.outcome), "not-verified");
    assert.ok(missing?.outcome === "not-verified" && missing.missingInput.includes(item.legacy.caseId));
  });

  test(`${role}: a pass with no recorded exchange is Not verified; a failure stands without one`, () => {
    const [item] = entryFor(partial).cases;
    assert.ok(item?.legacy);
    const base = { caseId: item.legacy.caseId, requirementId: "X", assertion: "a" } as const;
    const bare = legacyAssertionResults(plan, [{ ...base, outcome: "pass" }]).find(
      ({ caseId }) => caseId === item.caseId
    );
    assert.equal(legacyOutcomeName(bare?.outcome), "not-verified");
    assert.ok(bare?.outcome === "not-verified" && bare.missingInput.includes("recorded exchange"));
    assert.equal(bare.cause, "suite");
    // A target that answers in its own process sent nothing to record: the input it lacks is a target reached over HTTP.
    const inProcess = legacyAssertionResults(plan, [{ ...base, outcome: "pass" }], { answersInProcess: true }).find(
      ({ caseId }) => caseId === item.caseId
    );
    assert.equal(legacyOutcomeName(inProcess?.outcome), "not-verified");
    assert.ok(inProcess?.outcome === "not-verified" && inProcess.missingInput.includes("reached over HTTP"));
    assert.equal(inProcess.cause, "target");
    const withExchange = legacyAssertionResults(plan, [{ ...base, outcome: "pass", evidence: [exchange] }]).find(
      ({ caseId }) => caseId === item.caseId
    );
    assert.equal(withExchange?.outcome, "pass");
    const failed = legacyAssertionResults(plan, [{ ...base, outcome: "fail", detail: "d" }]).find(
      ({ caseId }) => caseId === item.caseId
    );
    assert.equal(failed?.outcome, "fail");
  });
}

test("distinct observations and maker statements cannot be established by cases for only part of a duty", () => {
  const plan = distinctPartial(buildAssessmentPlan({ roles: ["authorization-server"] }), "6.1-4");
  for (const [id, scope] of [
    ["6.1-4", "distinct"],
    ["5.6-8", "statement"],
  ] as const) {
    const entry = plan.entries.find(({ record: planned }) => planned.id === id);
    assert.ok(entry?.kind === "cases");
    const cases: CaseResult[] = entry.cases.map(({ legacy }) => {
      assert.equal(legacy?.partial?.scope, scope);
      return {
        caseId: legacy.caseId,
        requirementId: legacy.caseId.split("/")[0] ?? "",
        assertion: "This fixture passed the observed part.",
        outcome: "pass",
        evidence: [exchange],
      };
    });
    const report = assessPlan({ subject, plan, results: typedAssertionResults(plan, cases) });
    const record = report.records.find(({ record: saved }) => saved.id === id);
    assert.equal(legacyOutcomeName(legacyRecord(record).outcome), "not-verified");
    assert.ok((legacyRecord(record).missingInputs.length ?? 0) > 0);
    assert.equal(selectedRow(record).testedOn, undefined);
    // A maker statement is the target's to supply; a distinct observation is one this suite could still make.
    assert.equal(legacyRecord(record).cause, scope === "statement" ? "target" : "suite");
  }
});

test("a sampled client case with no recorded examples cannot pass the record", () => {
  const plan = buildAssessmentPlan({ roles: ["client"] });
  const entry = plan.entries.find(({ record: planned }) => planned.id === "7.3-7");
  assert.ok(entry?.kind === "cases");
  const [item] = entry.cases;
  assert.equal(item?.legacy?.partial?.scope, "sample");
  const results = typedAssertionResults(plan, [
    {
      caseId: item.legacy.caseId,
      requirementId: "CL-13",
      assertion: "The case returned no example evidence.",
      outcome: "pass",
    },
  ]);
  const report = assessPlan({ subject, plan, results });
  const record = report.records.find(({ record: saved }) => saved.id === "7.3-7");
  assert.equal(legacyOutcomeName(legacyRecord(record).outcome), "not-verified");
  assert.ok(legacyRecord(record).missingInputs.some((input) => input.includes("Recorded examples")));
  assert.equal(selectedRow(record).testedOn, undefined);

  const observed = typedAssertionResults(plan, [
    {
      caseId: item.legacy.caseId,
      requirementId: "CL-13",
      assertion: "The peer observed the fixture token exchange.",
      outcome: "pass",
      evidence: [{ ...exchange, request: { ...exchange.request, url: "/token" } }],
    },
  ]);
  const passing = assessPlan({ subject, plan, results: observed });
  const verified = passing.records.find(({ record: saved }) => saved.id === "7.3-7");
  assert.equal(legacyRecord(verified).outcome, "pass");
  assert.equal(selectedRow(verified).testedOn?.[0]?.exchanges[0]?.operation, "POST /token");
});

test("the assessment plan pins the records without cases by role", () => {
  // Before the bridge: 635 and 424. The bridge took them to 370 and 305; the family cases that
  // decide records directly took them to 325 and 294. Reporting a MAY record with no case as optional took them to 280
  // and 271. The second round of record groups (selection, request validation, metadata, grant shape, consent display,
  // pairwise identifiers; record reads, blobs and instances, views and query) took them to 243 and 240. The third
  // round's consent group (trust and logo rendering, the hosted-identity interoperability duty, the rendered time
  // meaning, and the requested fields display) took the authorization server to 236. Two groups
  // can close the same record, so the count is not the sum of the groups' own drops: the number below is read from
  // buildAssessmentPlan after every group is merged. The resource-access group (round 3) closed sixteen resource-server
  // records (metadata, challenge, owner and client stream metadata, the grant-enforcement and error clauses) and took
  // the resource-server count to 224; the authorization-server count is unchanged. The lifecycle group (round 3) took
  // the authorization server to 173. The tokens group (round 3: per-record verdicts for single-use windows, expiration,
  // code replay and introspection members) then took it to 140. The revocation group (round 3: refresh and access
  // revocation, public superseded revocation, disposition, retry and durability records) closed 65 more, read from
  // buildAssessmentPlan with every group merged: 75. The resource-server count is unchanged at 191.
  const gaps = (role: (typeof CORE_ROLES)[number]) =>
    buildAssessmentPlan({ roles: [role] }).entries.filter((entry) => entry.kind === "gap").length;
  // The current-authentication lifecycle write has a deciding case.
  // Existing lifecycle and grant-issuance cases now supply nine independent record outcomes.
  // A companion resource read under the assessed issuer closes the query-time view refusal.
  // Lifecycle query quota, invalid-token refusals and recovery write lifetime decide three more records.
  // The nullable consent review and classified public-client discovery each have a deciding exchange.
  // Processing issuance, outage and expiry now have conditional or observed verdicts.
  // The narrowing case P3 closed the last three (Core line 2669): the authorization server's half of P3-2 is observed
  // and the client's half, with P3-4, is the client's duty; P3-5 states no duty.
  assert.equal(gaps("authorization-server"), 0);
  // Producer writes, declaration revisions and owner filters decide twelve more resource-server records.
  // Separated token authority and enforceable bindings give thirteen more records a deciding case.
  // A correlated limiter denial now decides the rate-limit response and Retry-After records independently.
  // Existing read, producer, discovery, blob and freshness cases now supply twenty independent record outcomes.
  // Inactive recovery reads, direct terminal history and the delayed read and blob response decide six more.

  // Topology, profile, contract-change, provenance, collection and provider-action cases decide fourteen more records.
  // Independent record reads, sync horizons, cursors and blob scopes decide eleven additional records.
  // Authenticated scope, correlated read decisions and Core 0.1 applicability decide fifteen more.
  // Preset revision and an unknown extension now have separate protected-read witnesses.
  // Protected reads can now exercise both kinds of processing-only context.
  // 8.L2427a, 4.3-7, 4.3-8 and RS-26b are judged by the RS-26 projection-meaning case (Core 288, 2427 and 2605).
  assert.equal(gaps("resource-server"), 0);
  assert.equal(gaps("client"), 0);
});

test("family assessments give sampled credit only for the duty actually observed", async () => {
  const cases = registeredFamilyCaseList();
  const exampleChecks = [
    ["CL-2/grant-revocation-stops-further-requests", "CL-2", "pass"],
    ["CL-3/forwards-cursors-as-opaque-values", "8.12-1", "pass"],
    ["CL-3/forwards-cursors-as-opaque-values", "CL-3a", "not-verified"],
    ["4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition", "CL-16c", "not-verified"],
    ["4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition", "4.7-12", "pass"],
    ["CL-23/invalid-retention-duration-is-already-due", "CL-6a", "not-verified"],
  ] as const;
  const families = {
    client: { families: { heldData: createHeldDataStandIn() } },
    passThrough: { families: { heldData: createPassThroughStandIn() } },
  };
  for (const [caseId, id, expected] of exampleChecks) {
    const testCase = cases.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase, caseId);
    const fixture = id === "CL-6a" ? families.passThrough : families.client;
    // biome-ignore lint/performance/noAwaitInLoops: each observation opens its own controlled client session.
    const results = await runFamilyAssertions(testCase, fixture);
    const requirement = testCase.requirements.find((candidate) => candidate.id === id);
    assert.ok(requirement, id);
    const typed = results.find((candidate) => candidate.caseId === assertionId(testCase, requirement));
    const result = typed && legacyOutcome(typed);
    assert.equal(result?.outcome, expected, JSON.stringify(result));
    if (result.outcome === "pass") {
      assert.ok(result.testedOn?.[0].exchanges.length, id);
    } else if (result.outcome === "not-verified") {
      assert.ok(result.missingInput.includes(`Tested on: ${caseId}`), id);
    }
  }
});

test("the hosted retention verdict names the sampled delivery gate and the app's storage duty", async () => {
  const caseId = "CL-23/invalid-retention-duration-is-already-due";
  const testCase = registeredFamilyCaseList().find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase);
  const declarations = hostedClientFixtureDeclarations(FIXTURE_AUDITED_REVISION);
  assert.ok(declarations);
  const fixture = { families: { heldData: createPassThroughStandIn() }, declarations };
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  const results = await runFamilyAssertions(testCase, fixture);
  const report = assessPlan({ plan, results, subject });
  for (const id of ["CL-6a", "7.24-4"]) {
    const assertions = plan.cases.filter(({ requirement }) => requirement.id === id);
    assert.equal(assertions.length, 1, id);
    assert.equal(assertions[0]?.legacy, undefined, id);
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(legacyRecord(row).outcome, "pass", id);
    const selected = selectedRow(row);
    assert.ok(selected.testedOn?.[0].exchanges.length, id);
    assert.ok(selected.scope?.assessedPart.includes("refuses delivery"), id);
    assert.ok(selected.scope?.remainder.duty?.basis.includes("derivatives"), id);
  }

  fixture.families.heldData.fault("CL-6a");
  const broken = await runFamilyAssertions(testCase, fixture);
  assert.deepEqual(
    broken.map(({ outcome }) => outcome),
    ["fail", "fail"]
  );
});
