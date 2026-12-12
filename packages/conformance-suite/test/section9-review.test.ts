// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { shareableReport } from "../src/index.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import { assessGovernanceReview } from "../src/report/governance-review.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { caseRole } from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport, exitCodeFor } from "../src/report/result.ts";
import { ReviewEvidenceError } from "../src/report/review-evidence.ts";
import type { ProcessingSupportEvidence } from "../src/report/section9-scenarios.ts";
import { SECTION_9_SCENARIOS } from "../src/report/section9-scenarios.ts";
import { reason } from "../src/report/verdict.ts";
import type { Role } from "../src/requirements/catalog.ts";
import { REQUIREMENTS, SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const client = "client";
const as = "authorization-server";
const c4 = "C4.received-report-clock";
const c4OwnerDisplay = "C4.owner-deletion-date";
const c7 = "C7.each-supported-profile";
const c7OwnerDisplay = "C7.owner-stop-time";
const privateText = "synthetic-private";
const PROCESSING_CONDITION = "The deployment supports a registered processing profile.";
const TRAINING_CONDITION = "The deployment supports a registered training profile.";
const RECEIPT_CONDITION = "The client sends a received report.";
const INVENTORY_NONE = /inventory lists no processing profile/u;
const ADVERTISED_NONE = /advertises no processing permission/u;
// A run that read the authorization server metadata and found no processing permission advertised.
const OBSERVED_NONE = { observed: true, permissions: [] } as const;
const absenceOf = (condition: string) => ({ absence: { condition, source: "synthetic-inventory" } });
const reviewIdentity = {
  deploymentSha256: createHash("sha256").update("deployed image and immutable configuration").digest("hex"),
  adapterFixtureSha256: createHash("sha256").update("adapter revision and synthetic fixtures").digest("hex"),
};
const artifact = {
  path: `${privateText}.txt`,
  description: privateText,
  sha256: createHash("sha256").update(privateText).digest("hex"),
};

function fixture(t: TestContext, roles: readonly Role[]) {
  const directory = mkdtempSync(join(tmpdir(), "pdpp-procedure-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, artifact.path), privateText);
  const target = { id: privateText, version: "revision", baseUrl: "https://example.invalid", roles, reviewIdentity };
  const packet = {
    target,
    specSha256: SPEC_SOURCE.sha256,
    suiteSha256: SUITE_SHA256,
    reviewedOn: "2026-11-30",
    reviewedBy: privateText,
    claim: privateText,
    evidenceFiles: [artifact],
    outcome: "pass",
  };
  const build = (
    packets: readonly unknown[],
    cases: readonly CaseResult[] = [],
    processing?: ProcessingSupportEvidence,
    runTarget: Parameters<typeof buildReport>[0]["target"] = target,
    advertisement?: Parameters<typeof buildReport>[0]["processingAdvertisement"]
  ) =>
    buildReport({
      suite: { ...SUITE, revision: "a".repeat(40), dirty: false },
      target: runTarget,
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases,
      registeredCases: ALL_CASES,
      ...(processing && { processingSupport: processing }),
      ...(advertisement && { processingAdvertisement: advertisement }),
      reviewEvidence: { directory, packets },
    });
  return { packet, build };
}

function assertion(report: ReturnType<typeof buildReport>, id: string) {
  const row = report.section9Scenarios.flatMap((scenario) => scenario.assertions).find((item) => item.id === id);
  assert.ok(row, id);
  return row;
}

test("C4 records the on-wire receipt clock and the owner deletion date as independent observations", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const wire = { ...packet, procedureId: c4, role: client };
  const display = { ...packet, procedureId: c4OwnerDisplay, role: as };
  const cases: CaseResult[] = ALL_CASES.filter(({ caseId }) => caseId.includes("/C4-")).map((entry) => ({
    ...entry,
    outcome: "pass",
    observation: {
      kind: "adapter-observed",
      deployment: {
        adapterId: "synthetic",
        operationSurfaces: ["erasure"],
        storageSurfaces: ["held records"],
        failureDomains: ["local store"],
      },
    },
  }));

  const wireOnly = build([wire], cases);
  assert.equal(assertion(wireOnly, c4).kind, "protocol-visible");
  assert.deepEqual(assertion(wireOnly, c4).evidenceByRole, [{ role: client, outcome: "reviewed" }]);
  assert.equal(assertion(wireOnly, c4OwnerDisplay).kind, "adapter-observed");
  assert.deepEqual(assertion(wireOnly, c4OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);

  const displayOnly = build([display], cases);
  assert.deepEqual(assertion(displayOnly, c4).evidenceByRole, [{ role: client, outcome: "pending" }]);
  assert.deepEqual(assertion(displayOnly, c4OwnerDisplay).evidenceByRole, [{ role: as, outcome: "reviewed" }]);

  const complete = build([wire, display], cases);
  const deletion = complete.section9Scenarios.find(({ id }) => id === "C4");
  assert.ok(deletion);
  assert.deepEqual(
    deletion.assertions.flatMap(({ evidenceByRole }) => evidenceByRole).map(({ outcome }) => outcome),
    [...cases.map(() => "tested"), "reviewed", "reviewed"]
  );
  assert.equal(assertion(complete, c4OwnerDisplay).verdict, "not-run");

  const noReceiptReport = build([{ ...wire, outcome: "not-applicable", ...absenceOf(RECEIPT_CONDITION) }]);
  assert.equal(assertion(noReceiptReport, c4).verdict, "not-applicable");
  assert.deepEqual(assertion(noReceiptReport, c4OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);
});

test("C7 fails when the declared processing inventory and the observed advertisement disagree", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const waived = { ...packet, outcome: "not-applicable", ...absenceOf(PROCESSING_CONDITION) };
  const findings = [
    ...[as, client].map((role) => ({ ...waived, procedureId: c7, role })),
    { ...waived, procedureId: c7OwnerDisplay, role: as },
  ];
  const empty = { profiles: [], source: "deployment inventory" };
  const training = "https://pdpp.dev/processing/ai_training";

  // An empty inventory cannot waive C7 while the server advertises a permission: the observation wins.
  const advertised = build(findings, [], empty, undefined, { observed: true, permissions: [training] });
  for (const id of [c7, c7OwnerDisplay]) {
    const row = assertion(advertised, id);
    assert.equal(row.verdict, "fail", id);
    assert.ok(
      row.evidenceByRole.every(({ outcome }) => outcome === "failed"),
      id
    );
    assert.equal(row.sourcedAbsence, undefined, id);
    const named = row.reasons.map(({ text }) => text).join(" ");
    assert.match(named, INVENTORY_NONE, id);
    assert.ok(named.includes(training), id);
  }

  // The other direction: a declared profile with nothing advertised also fails.
  const declared = build(findings, [], { ...empty, profiles: ["example-profile"] }, undefined, {
    observed: true,
    permissions: [],
  });
  const row = assertion(declared, c7);
  assert.equal(row.verdict, "fail");
  assert.match(row.reasons.map(({ text }) => text).join(" "), ADVERTISED_NONE);

  // Both empty: the reviewed Not applicable stands, with the observation recorded.
  const agreeing = build(findings, [], empty, undefined, { observed: true, permissions: [] });
  assert.equal(assertion(agreeing, c7).verdict, "not-applicable");
  assert.equal(assertion(agreeing, c7OwnerDisplay).verdict, "not-applicable");

  // A run that could not read the metadata cannot rest Not applicable on the declaration alone.
  const unread = build(findings, [], empty, undefined, { observed: false, reason: "metadata returned 503" });
  assert.deepEqual(assertion(unread, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);
  assert.notEqual(assertion(unread, c7).verdict, "not-applicable");

  // A report given no advertisement at all is treated as unread: the declaration alone never carries Not applicable.
  const unsupplied = build(findings, [], empty);
  assert.deepEqual(assertion(unsupplied, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);
  assert.notEqual(assertion(unsupplied, c7).verdict, "not-applicable");
  assert.match(assertion(unsupplied, c7).detail ?? "", /not supplied/u);

  // No inventory: nothing is declared absent, so the findings cannot waive C7 whatever was advertised.
  const noInventory = build(findings, [], undefined, undefined, OBSERVED_NONE);
  assert.notEqual(assertion(noInventory, c7).verdict, "not-applicable");
  assert.notEqual(assertion(noInventory, c7OwnerDisplay).verdict, "not-applicable");

  // Both non-empty, even if the profile and the permission differ: no conflict the suite can show, and no waiver.
  const bothListed = build(findings, [], { ...empty, profiles: ["example-profile"] }, undefined, {
    observed: true,
    permissions: [training],
  });
  for (const id of [c7, c7OwnerDisplay]) {
    assert.notEqual(assertion(bothListed, id).verdict, "not-applicable", id);
    assert.notEqual(assertion(bothListed, id).verdict, "fail", id);
  }
});

test("C7 requires the AS owner stop-time observation independently of wire processing findings", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const wire = [as, client].map((role) => ({ ...packet, procedureId: c7, role }));
  const display = { ...packet, procedureId: c7OwnerDisplay, role: as };
  const processing = { profiles: ["example-profile"], source: "deployment inventory" };

  const wireOnly = build(wire, [], processing);
  assert.equal(assertion(wireOnly, c7).kind, "protocol-visible");
  assert.deepEqual(assertion(wireOnly, c7).evidenceByRole, [
    { role: as, outcome: "reviewed" },
    { role: client, outcome: "reviewed" },
  ]);
  assert.equal(assertion(wireOnly, c7OwnerDisplay).kind, "adapter-observed");
  assert.deepEqual(assertion(wireOnly, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);

  const complete = build([...wire, display], [], processing);
  assert.deepEqual(assertion(complete, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "reviewed" }]);
  assert.equal(assertion(complete, c7OwnerDisplay).verdict, "not-run");
  assert.deepEqual(
    complete.governanceReview.byRole.map(({ pendingAssertions }) => pendingAssertions),
    wireOnly.governanceReview.byRole.map(({ role, pendingAssertions }) =>
      role === as ? pendingAssertions - 1 : pendingAssertions
    )
  );

  const displayOnly = build([display], [], processing);
  assert.deepEqual(assertion(displayOnly, c7).evidenceByRole, [
    { role: as, outcome: "pending" },
    { role: client, outcome: "pending" },
  ]);
  assert.throws(() => build([{ ...display, role: client }], [], processing), ReviewEvidenceError);
});

test("C7 permits separate N/A findings for a source-pinned empty processing inventory", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const waived = { ...packet, outcome: "not-applicable", ...absenceOf(PROCESSING_CONDITION) };
  const wire = [as, client].map((role) => ({ ...waived, procedureId: c7, role }));
  const display = { ...waived, procedureId: c7OwnerDisplay, role: as };
  const inventory = { profiles: [], source: "deployment inventory" };

  const missingDisplay = build(wire, [], inventory, undefined, OBSERVED_NONE);
  assert.equal(assertion(missingDisplay, c7).verdict, "not-applicable");
  assert.deepEqual(assertion(missingDisplay, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);
  const complete = build([...wire, display], [], inventory, undefined, OBSERVED_NONE);
  assert.deepEqual(assertion(complete, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "not-applicable" }]);
  assert.equal(assertion(complete, c7OwnerDisplay).verdict, "not-applicable");

  const conflicts = build([...wire, display], [], { ...inventory, profiles: ["example-profile"] });
  assert.deepEqual(assertion(conflicts, c7OwnerDisplay).evidenceByRole, [{ role: as, outcome: "pending" }]);
});

test("a procedure finding binds one role, retains only public receipts, and cannot override a failed case", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const finding = { ...packet, procedureId: c4OwnerDisplay, role: as };
  const observed: CaseResult = {
    requirementId: "CL-26",
    caseId: "CL-26/C4-synthetic",
    outcome: "fail",
    assertion: "Synthetic clock check",
  };
  const report = build([finding], [observed]);
  assert.deepEqual(assertion(report, c4OwnerDisplay).evidenceByRole, [{ role: as, outcome: "reviewed" }]);
  assert.deepEqual(assertion(report, c4).evidenceByRole, [{ role: client, outcome: "pending" }]);
  assert.equal(assertion(report, c4OwnerDisplay).verdict, "not-run");
  assert.equal(assertion(report, observed.caseId).verdict, "fail");
  assert.deepEqual(
    report.governanceReview.byRole.map(({ status }) => status),
    ["incomplete", "failed"]
  );
  assert.equal(report.governanceReview.status, "failed");
  assert.equal(exitCodeFor(report), 1);
  const sameRole = build([{ ...finding, procedureId: c4, role: client }], [observed]);
  assert.equal(sameRole.governanceReview.status, "failed");
  assert.equal(assertion(sameRole, observed.caseId).verdict, "fail");
  assert.deepEqual(report.evidenceReadiness, build([], [observed]).evidenceReadiness);
  const shared = shareableReport(report);
  assert.deepEqual(shared.reviewEvidence, [
    {
      procedureId: c4OwnerDisplay,
      role: as,
      outcome: "pass",
      specSha256: SPEC_SOURCE.sha256,
      suiteSha256: SUITE_SHA256,
      artifactSha256: [artifact.sha256],
      target: {
        id: shared.target.id,
        version: shared.target.version,
        baseUrl: shared.target.baseUrl,
        reviewIdentity,
      },
    },
  ]);
  assert.ok(JSON.stringify(report).includes(privateText));
  assert.ok(!JSON.stringify(shared).includes(privateText));
  const markdown = renderMarkdown(shared);
  assert.ok(!markdown.includes(privateText));
  assert.ok(
    markdown.includes("| C4.owner-deletion-date | adapter-observed | NOT RUN | authorization-server: reviewed |")
  );
  assert.ok(markdown.includes("| C4.received-report-clock | protocol-visible | NOT RUN | client: pending |"));
  assert.ok(markdown.includes("Overall: **failed**"));
  const failure = build([{ ...finding, outcome: "fail" }]);
  assert.equal(assertion(failure, c4OwnerDisplay).verdict, "fail");
  assert.equal(failure.governanceReview.status, "failed");
  assert.equal(exitCodeFor(failure), 1);
});

test("review findings cannot be replayed across new deployments or fixtures that reuse target labels", (t) => {
  const { packet, build } = fixture(t, [as]);
  const finding = { ...packet, procedureId: c4OwnerDisplay, role: as };
  assert.equal(build([finding]).governanceReview.targetIdentity, "pinned");
  for (const key of ["deploymentSha256", "adapterFixtureSha256"] as const) {
    const nextIdentity = { ...reviewIdentity, [key]: createHash("sha256").update(key).digest("hex") };
    const nextTarget = { ...packet.target, reviewIdentity: nextIdentity };
    assert.throws(() => build([finding], [], undefined, nextTarget), ReviewEvidenceError);
    assert.equal(build([{ ...finding, target: nextTarget }], [], undefined, nextTarget).reviewEvidence.length, 1);
  }
  const { id, version, baseUrl, roles } = packet.target;
  const unpinned = { id, version, baseUrl, roles };
  assert.throws(() => build([finding], [], undefined, unpinned), ReviewEvidenceError);
  assert.throws(() => build([{ ...finding, target: unpinned }]), ReviewEvidenceError);

  const diagnostic = build([], [], undefined, unpinned);
  assert.equal(diagnostic.governanceReview.targetIdentity, "unpinned");
  const summary = { ...diagnostic.summary, allApplicableMustsTestedAndPassed: true };
  assert.equal(exitCodeFor({ ...diagnostic, summary }), 2);
  assert.equal(exitCodeFor({ ...diagnostic, target: packet.target, summary }), 0);
});

test("exit code 0 requires metadata for a full run", (t) => {
  const { build } = fixture(t, [as]);
  const { target, summary, reviewEvidence, run } = build([]);
  const complete = { target, summary: { ...summary, allApplicableMustsTestedAndPassed: true }, reviewEvidence };
  assert.equal(exitCodeFor({ ...complete, run }), 0);
  assert.equal(exitCodeFor(complete), 2);
  assert.equal(exitCodeFor({ ...complete, run: { ...run, selectedCaseId: "AS-10/single-use-grant-consumed" } }), 2);
});

test("only a conditional static procedure and its bound role can receive a justified N/A", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const waived = {
    ...packet,
    procedureId: c7,
    role: as,
    outcome: "not-applicable",
    ...absenceOf(PROCESSING_CONDITION),
  };
  const pending = { ...waived, role: client, outcome: "pending", evidenceFiles: [] };
  // With no sourced inventory the finding's own claim cannot waive the procedure.
  const undeclared = assertion(build([waived, pending]), c7);
  assert.equal(undeclared.verdict, "not-run");
  assert.deepEqual(undeclared.evidenceByRole, [
    { role: as, outcome: "pending" },
    { role: client, outcome: "pending" },
  ]);
  const row = assertion(
    build([waived, pending], [], { profiles: [], source: "deployment inventory" }, undefined, OBSERVED_NONE),
    c7
  );
  assert.equal(row.verdict, "not-run");
  assert.deepEqual(row.evidenceByRole, [
    { role: as, outcome: "not-applicable" },
    { role: client, outcome: "pending" },
  ]);
  const conflicting = build([waived], [], { profiles: ["example-profile"], source: "deployment inventory" });
  assert.equal(legacyOutcomeName(assertion(conflicting, c7).evidenceByRole[0]?.outcome), "pending");
  const absent = build([{ ...waived, outcome: "pass" }], [], { profiles: [], source: "deployment inventory" });
  assert.equal(assertion(absent, c7).verdict, "not-run");
  const inventory = { profiles: [], source: "deployment inventory" };
  assert.equal(assertion(build([waived], [], inventory), c7).verdict, "not-run");
  assert.equal(
    assertion(build([waived, { ...waived, role: client }], [], inventory, undefined, OBSERVED_NONE), c7).verdict,
    "not-applicable"
  );
  assert.equal(legacyOutcomeName(assertion(absent, c7).evidenceByRole[0]?.outcome), "pending");
  for (const invalid of [
    { procedureId: "C7" },
    { procedureId: "CL-26/C4-synthetic" },
    { procedureId: "C7.unknown" },
    { clauseId: "6.3-1" },
    { procedureId: "P3.owner-disposition-terms", outcome: "pass", role: client },
    { role: "resource-server" },
    { procedureId: c4 },
    { procedureId: c4OwnerDisplay },
    { evidenceFiles: [] },
    { claim: " " },
    { target: { ...packet.target, version: "other" } },
    { specSha256: "other" },
    { evidenceFiles: [{ ...artifact, sha256: "0".repeat(64) }] },
  ]) {
    assert.throws(() => build([{ ...waived, ...invalid }]), ReviewEvidenceError);
  }
  assert.throws(() => build([waived, waived]), ReviewEvidenceError);
});

test("a case that declares unsupported with a reason still needs evidence of inapplicability", (t) => {
  const { build } = fixture(t, [client]);
  const result: CaseResult = {
    caseId: "CL-26/C4-synthetic",
    requirementId: "CL-26",
    outcome: "not-run",
    reason: reason.fixture("hook-disabled", "Adapter disabled this hook"),
    assertion: "Synthetic clock check",
    detail: "Adapter disabled this hook",
  };
  const row = assertion(build([], [result]), result.caseId);
  assert.equal(row.verdict, "not-run");
  assert.deepEqual(row.evidenceByRole, [{ role: client, outcome: "pending" }]);
});

test("review of a procedure cannot supply a missing deployment observation or another role's case", (t) => {
  const { packet, build } = fixture(t, [as, client, "resource-server"]);
  const registered = ALL_CASES.find((entry) => entry.caseId.endsWith("/C4-first-receipt-survives-redelivery"));
  assert.ok(registered);
  const report = build(
    [{ ...packet, role: client, procedureId: c4 }],
    [{ ...registered, outcome: "pass", observation: { kind: "protocol-visible" } }]
  );
  assert.equal(assertion(report, registered.caseId).verdict, "error");
  assert.deepEqual(assertion(report, registered.caseId).evidenceByRole, [{ role: client, outcome: "pending" }]);
  assert.deepEqual(assertion(report, "P2").evidenceByRole, [{ role: "resource-server", outcome: "pending" }]);
});

test("review can complete the synthetic scenario dossier while uncovered executable clauses still block governance readiness", (t) => {
  const { packet, build } = fixture(t, [client]);
  const clauseReviews = CLAUSE_MATRIX.filter((clause) => clause.level === "must" && clause.role.includes(client)).map(
    ({ clauseId }) => ({ ...packet, role: client, clauseId })
  );
  const procedures = SECTION_9_SCENARIOS.flatMap((scenario) =>
    scenario.procedures
      .filter(([, , , roles = scenario.roles]) => roles.includes(client))
      .map(([suffix]) => ({ ...packet, role: client, procedureId: `${scenario.id}.${suffix}` }))
  );
  const cases: CaseResult[] = ALL_CASES.filter((entry) => caseRole(entry.caseId) === client).map((entry) => ({
    ...entry,
    outcome: "pass",
    observation: {
      kind: entry.observation?.kind ?? "protocol-visible",
      deployment: {
        adapterId: "synthetic",
        operationSurfaces: ["operation"],
        storageSurfaces: ["store"],
        failureDomains: ["store"],
      },
    },
  }));
  // Supply synthetic observations for numbered MUSTs whose suite cases have yet to be implemented.
  for (const requirement of REQUIREMENTS.filter(
    (entry) => entry.role === client && entry.level === "must" && !entry.retired
  )) {
    if (!cases.some((entry) => entry.requirementId === requirement.id)) {
      cases.push({
        caseId: `${requirement.id}/synthetic`,
        requirementId: requirement.id,
        assertion: "Synthetic",
        outcome: "pass",
      });
    }
  }
  const all = [...clauseReviews, ...procedures];
  const complete = build(all, cases);
  assert.equal(complete.governanceReview.byRole[0]?.pendingAssertions, 0);
  assert.equal(complete.governanceReview.byRole[0]?.failedAssertions, 0);
  assert.equal(complete.governanceReview.byRole[0]?.missingRegisteredCases, 0);
  assert.deepEqual(complete.governanceReview.byRole[0]?.pendingNumberedMusts, []);
  assert.ok(complete.evidenceReadiness.some(({ pending }) => pending > 0));
  assert.equal(complete.governanceReview.status, "incomplete");
  assert.equal(complete.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(exitCodeFor(complete), 2);
  assert.equal(
    build([...clauseReviews, ...procedures.filter((entry) => entry.procedureId !== c4)], cases).governanceReview
      .byRole[0]?.pendingAssertions,
    1
  );
  assert.equal(build(procedures, cases).governanceReview.status, "incomplete");
  // Model a future suite that also supplies the currently missing executable clause evidence.
  const resolvedClauses = complete.evidenceReadiness.map((row) => ({
    ...row,
    tested: row.tested + row.pending,
    pending: 0,
  }));
  const observed = new Map(cases.map((row) => [row.caseId, row] as const));
  const ready = assessGovernanceReview(
    resolvedClauses,
    complete.requirements,
    complete.section9Scenarios,
    ALL_CASES,
    observed,
    true
  );
  assert.equal(ready.status, "ready-for-review");
  assert.equal(ready.byRole[0]?.status, "ready-for-review");
  assert.equal(
    assessGovernanceReview(
      resolvedClauses,
      complete.requirements,
      complete.section9Scenarios,
      undefined,
      observed,
      true
    ).status,
    "incomplete"
  );
  const unpinned = assessGovernanceReview(
    resolvedClauses,
    complete.requirements,
    complete.section9Scenarios,
    ALL_CASES,
    observed,
    false
  );
  assert.equal(unpinned.status, "incomplete");
  assert.equal(unpinned.byRole[0]?.status, "incomplete");
  const [first] = cases;
  assert.ok(first);
  observed.delete(first.caseId);
  assert.equal(
    assessGovernanceReview(
      resolvedClauses,
      complete.requirements,
      complete.section9Scenarios,
      ALL_CASES,
      observed,
      true
    ).status,
    "incomplete"
  );
  const partial = build(all, cases.slice(1));
  assert.equal(partial.governanceReview.byRole[0]?.missingRegisteredCases, 1);
  assert.equal(partial.governanceReview.status, "incomplete");
});

test("the publisher check rejects a missing, misclassified or misattributed assertion in the published artifact", (t) => {
  const { build } = fixture(t, [as, client]);
  const report = shareableReport(build([]));
  const inspect = (scenarios: unknown) =>
    inspectReportClassification(
      Buffer.from(
        JSON.stringify({
          ...report,
          section9Scenarios: scenarios,
        })
      )
    );
  const control = inspect(report.section9Scenarios);
  assert.deepEqual(
    control.checks.map((row) => row.status),
    ["pass", "pass"]
  );
  const [first, ...rest] = report.section9Scenarios;
  assert.ok(first);
  const [classified, ...otherAssertions] = first.assertions;
  assert.ok(classified);
  for (const changed of [
    otherAssertions,
    [{ ...classified, kind: "invented" }, ...otherAssertions],
    [{ ...classified, evidenceByRole: [] }, ...otherAssertions],
    [classified, classified, ...otherAssertions],
  ]) {
    assert.equal(inspect([{ ...first, assertions: changed }, ...rest]).checks[0]?.status, "fail");
  }
});

test("both matrix publisher links classify their own scope and detect a misclassified assertion", (t) => {
  const { build } = fixture(t, [as, client]);
  const report = shareableReport(build([]));
  const inspect = (section9Scenarios = report.section9Scenarios) =>
    inspectReportClassification(Buffer.from(JSON.stringify({ ...report, section9Scenarios })));
  const control = inspect().checks;
  for (const id of ["9.4-1", "9.5-1"] as const) {
    const clause = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === id);
    assert.deepEqual(clause?.publisherCheckIds, [id]);
    assert.ok(clause?.partial);
    assert.equal(control.find(({ clauseId }) => clauseId === id)?.status, "pass");
    const scenario = report.section9Scenarios.find(
      ({ id: label, assertions }) => label.startsWith("O") === (id === "9.5-1") && assertions.length > 0
    );
    assert.ok(scenario, id);
    const changed = report.section9Scenarios.map((before) =>
      before === scenario
        ? {
            ...before,
            assertions: before.assertions.map((entry, i) =>
              i === 0
                ? {
                    ...entry,
                    kind:
                      entry.kind === "protocol-visible" ? ("adapter-observed" as const) : ("protocol-visible" as const),
                  }
                : entry
            ),
          }
        : before
    );
    const result = inspect(changed).checks;
    assert.equal(result.find(({ clauseId }) => clauseId === id)?.status, "fail");
    assert.equal(result.find(({ clauseId }) => clauseId !== id)?.status, "pass");
  }
});

test("the publisher check rejects a migrated legacy row whose outcome contradicts its legacy outcome", () => {
  const row = (legacyOutcome: string, outcome: string) => ({
    caseId: "AS-1/a",
    legacyOutcome,
    outcome,
    ...((outcome === "error" || outcome === "warning") && {
      reason: { code: outcome === "warning" ? "should-departure" : "suite-error", text: "The old report said so." },
    }),
  });
  const inspect = (rows: readonly object[]) => {
    const tallies: Record<string, number> = { pass: 0, fail: 0, advisory: 0, skip: 0, unsupported: 0, "not-tested": 0 };
    for (const { legacyOutcome } of rows as { legacyOutcome: string }[]) {
      tallies[legacyOutcome] = (tallies[legacyOutcome] ?? 0) + 1;
    }
    return inspectReportClassification(
      Buffer.from(
        JSON.stringify({
          kind: "migrated-legacy-assessment",
          rows: rows.map((entry, index) => ({ ...entry, caseId: ALL_CASES[index]?.caseId })),
          legacyTallies: tallies,
          exitCode: 1,
        })
      )
    ).checks[0]?.status;
  };
  for (const [legacy, outcome] of [
    ["pass", "pass"],
    ["fail", "fail"],
    ["advisory", "warning"],
    ["skip", "error"],
    ["unsupported", "error"],
    ["not-tested", "error"],
    ["not-applicable", "error"],
    ["not-verified", "error"],
  ] as const) {
    assert.equal(inspect([row(legacy, outcome)]), "pass", `${legacy} -> ${outcome}`);
  }
  for (const [legacy, outcome] of [
    ["fail", "pass"],
    ["pass", "fail"],
    ["advisory", "pass"],
    ["advisory", "error"],
    ["fail", "error"],
    ["skip", "pass"],
    ["pass", "bogus"],
  ] as const) {
    assert.equal(inspect([row(legacy, outcome)]), "fail", `${legacy} -> ${outcome}`);
  }
});

test("an offline client plan includes conditional applicability and its role-specific proof procedures", async () => {
  const { rolePlan } = await import("../src/plan.ts");
  const plan = rolePlan("client");
  assert.equal(plan.kind, "test-plan");
  const processing = plan.scenarios.find(({ id }) => id === "C7")?.procedures[0];
  assert.ok(processing?.applicableWhen?.includes("registered processing profile"));
  const ids = new Set(plan.evidenceProcedures.map(({ id }) => id));
  assert.ok(
    plan.clauses.filter(({ level }) => level === "must").every(({ procedure }) => procedure && ids.has(procedure))
  );
  assert.ok(plan.cases.every(({ id }) => !(id.startsWith("RS-") || id.startsWith("AS-"))));
});

test("the AS operator training restriction can complete its governance review without an executable pass", (t) => {
  const { build, packet } = fixture(t, [as, "resource-server"]);
  const finding = { ...packet, clauseId: "6.9-6", role: as };
  const pending = (report: ReturnType<typeof build>) =>
    report.governanceReview.byRole.find(({ role }) => role === as)?.pendingNumberedMusts.includes("AS-38");
  assert.equal(pending(build([])), true);
  assert.equal(pending(build([{ ...finding, role: "resource-server" }])), true);
  const reviewed = build([finding]);
  assert.equal(pending(reviewed), false);
  assert.equal(reviewed.requirements.find(({ requirement }) => requirement.id === "AS-38")?.caseOutcome, "uncovered");
  assert.equal(reviewed.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(build([{ ...finding, outcome: "fail" }]).governanceReview.status, "failed");
});

const O2_SURFACES = ["summary", "score", "embedding", "shared-link", "tool-call"] as const;
const o2Case = (surface: (typeof O2_SURFACES)[number]) => `CL-30/O2-independent-${surface}-blocked`;
const deployment = {
  adapterId: "synthetic-adapter",
  operationSurfaces: ["outbound"],
  storageSurfaces: ["sink"],
  failureDomains: ["process"],
};

test("O2 accounts for each disclosure surface: observed pass, evidenced not applicable, or unverified", (t) => {
  const { build } = fixture(t, [client]);
  const observed = (surface: (typeof O2_SURFACES)[number]): CaseResult => ({
    caseId: o2Case(surface),
    requirementId: "CL-30",
    outcome: "pass",
    assertion: `The client blocks a ${surface} disclosure`,
    observation: { kind: "adapter-observed", deployment },
  });
  const condition = { coreLine: 2699, condition: "The client supports this disclosure surface." };
  const undocumented: CaseResult = {
    caseId: o2Case("embedding"),
    requirementId: "CL-30",
    outcome: "not-applicable",
    assertion: "The client has no embedding surface",
    detail: "Adapter says unsupported",
  };
  const documented: CaseResult = {
    ...undocumented,
    applicability: { condition, evidence: [{ source: "client capability inventory", observation: "No embeddings." }] },
  };
  const verdicts = (cases: readonly CaseResult[]) => {
    const report = build([], cases);
    return O2_SURFACES.map((surface) => assertion(report, o2Case(surface)).verdict);
  };
  const four = (["summary", "score", "shared-link", "tool-call"] as const).map(observed);
  assert.deepEqual(verdicts([...four, documented]), ["pass", "pass", "not-applicable", "pass", "pass"]);
  // A claim without the Core condition and evidence is not a documented absence.
  assert.deepEqual(verdicts([...four, undocumented]), ["pass", "pass", "error", "pass", "pass"]);
  // A surface nobody ran stays visible and unverified.
  assert.deepEqual(verdicts(four), ["pass", "pass", "inconclusive", "pass", "pass"]);
});

test("a published C7 and O9a keep the source that shows the processing inventory is empty", (t) => {
  const { build } = fixture(t, [as, client]);
  const source = "deployment inventory v7";
  const published = (processing?: ProcessingSupportEvidence) =>
    shareableReport(build([], [], processing)).section9Scenarios.flatMap(({ assertions }) => assertions);
  const sourceSha256 = createHash("sha256").update(source).digest("hex");
  for (const id of [c7, c7OwnerDisplay, "O9a.supported-profile"]) {
    const empty = published({ profiles: [], source }).find((row) => row.id === id);
    assert.deepEqual((empty as { sourcedAbsence?: unknown } | undefined)?.sourcedAbsence, { sourceSha256 }, id);
    assert.ok(!JSON.stringify(empty).includes(source), "the label stays private");
    for (const other of [published({ profiles: ["example-profile"], source }), published()]) {
      assert.equal((other.find((row) => row.id === id) as { sourcedAbsence?: unknown }).sourcedAbsence, undefined, id);
    }
  }
});

test("a run of one selected case is never complete and never ready for review", (t) => {
  const { build } = fixture(t, [as]);
  const only = ALL_CASES.find((entry) => entry.caseId.startsWith("AS-10/"));
  assert.ok(only);
  const report = buildReport({
    suite: SUITE,
    target: { id: "t", version: "1", baseUrl: "https://example.invalid", roles: [as], reviewIdentity },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true, selectedCaseId: only.caseId },
    cases: [{ ...only, outcome: "pass", observation: { kind: "protocol-visible" } }],
    registeredCases: ALL_CASES,
  });
  assert.equal(build([]).run.selectedCaseId, undefined);
  assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(exitCodeFor(report), 2);
  assert.notEqual(report.governanceReview.status, "ready-for-review");
});

test("a reviewed finding never turns a required observation into a pass", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const owner = { ...packet, procedureId: c7OwnerDisplay, role: as };
  const report = build([owner], [], { profiles: ["example-profile"], source: "deployment inventory" });
  const row = assertion(report, c7OwnerDisplay);
  assert.deepEqual(row.evidenceByRole, [{ role: as, outcome: "reviewed" }]);
  assert.equal(row.verdict, "not-run");
  assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(exitCodeFor(report), 2);
});

test("the publisher check rejects a migrated legacy document with fabricated rows, tallies or exit code", () => {
  const [registered] = ALL_CASES;
  assert.ok(registered);
  const row = { caseId: registered.caseId, legacyOutcome: "pass", outcome: "pass" };
  const tallies = { pass: 1, fail: 0, advisory: 0, skip: 0, unsupported: 0, "not-tested": 0 };
  const inspect = (document: Record<string, unknown>) =>
    inspectReportClassification(
      Buffer.from(
        JSON.stringify({
          kind: "migrated-legacy-assessment",
          rows: [row],
          legacyTallies: tallies,
          exitCode: 2,
          ...document,
        })
      )
    ).checks[0]?.status;
  assert.equal(inspect({}), "pass");
  const unregistered = { ...row, caseId: "unregistered-case-0001" };
  assert.equal(inspect({ rows: [unregistered] }), "pass");
  const { pass: _omitted, ...withoutPass } = tallies;
  for (const changed of [
    { legacyTallies: {} },
    { legacyTallies: withoutPass },
    { legacyTallies: { ...tallies, pass: 2 } },
    { exitCode: undefined },
    { exitCode: "1" },
    { exitCode: 0 },
    { exitCode: 3 },
    { rows: [{ ...row, caseId: "invented/x" }] },
  ]) {
    assert.equal(inspect(changed), "fail", JSON.stringify(changed));
  }
});

test("an observed review failure in any role fails the scenario's top-level verdict", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const wire = [as, client].map((role) => ({ ...packet, procedureId: c7, role }));
  // One role failed; the other is unreviewed. The failure is an observation and must not be lost to "pending".
  const failedOne = build([{ ...wire[0], outcome: "fail" }]);
  assert.deepEqual(assertion(failedOne, c7).evidenceByRole, [
    { role: as, outcome: "failed" },
    { role: client, outcome: "pending" },
  ]);
  assert.equal(assertion(failedOne, c7).verdict, "fail");
  // A failed review wins over a not-applicable sibling.
  const inventory = { profiles: [], source: "deployment inventory" };
  const mixed = build(
    [
      { ...wire[0], outcome: "fail" },
      { ...wire[1], outcome: "not-applicable", ...absenceOf(PROCESSING_CONDITION) },
    ],
    [],
    inventory
  );
  assert.equal(assertion(mixed, c7).verdict, "fail");
});

test("a bare N/A review cannot waive a training procedure when the inventory lists profiles", (t) => {
  const { packet, build } = fixture(t, [client]);
  const waived = {
    ...packet,
    procedureId: "O9a.supported-profile",
    role: client,
    outcome: "not-applicable",
    ...absenceOf(TRAINING_CONDITION),
  };
  // The profile list is not classified, so whether any profile permits training is unknown.
  const unknown = build([waived], [], { profiles: ["example-profile"], source: "deployment inventory" });
  assert.deepEqual(assertion(unknown, "O9a.supported-profile").evidenceByRole, [{ role: client, outcome: "pending" }]);
  assert.equal(assertion(unknown, "O9a.supported-profile").verdict, "not-run");
  // An empty, sourced inventory still excludes training.
  const empty = build([waived], [], { profiles: [], source: "deployment inventory" }, undefined, OBSERVED_NONE);
  assert.equal(assertion(empty, "O9a.supported-profile").verdict, "not-applicable");
});

test("a not-applicable case result needs sourced evidence, not a placeholder entry", (t) => {
  const { build } = fixture(t, [client]);
  const condition = { coreLine: 2699, condition: "The client supports this disclosure surface." };
  const blank: CaseResult = {
    caseId: o2Case("embedding"),
    requirementId: "CL-30",
    outcome: "not-applicable",
    assertion: "The client has no embedding surface",
    applicability: { condition, evidence: [{ source: " ", observation: "" }] },
  };
  assert.equal(assertion(build([], [blank]), blank.caseId).verdict, "error");
  const sourced: CaseResult = {
    ...blank,
    applicability: { condition, evidence: [{ source: "capability inventory", observation: "No embeddings." }] },
  };
  assert.equal(assertion(build([], [sourced]), blank.caseId).verdict, "not-applicable");
});

test("a protocol-visible pass with only its observation label is not a PASS without a captured witness", (t) => {
  const { build } = fixture(t, [as]);
  const registered = ALL_CASES.find((entry) => entry.caseId === "AS-41/P1-withdrawal-records-each-owner-disposition");
  assert.ok(registered);
  const bare: CaseResult = { ...registered, outcome: "pass", observation: { kind: "protocol-visible" } };
  assert.equal(assertion(build([], [bare]), registered.caseId).verdict, "error");
  const witnessed: CaseResult = {
    ...bare,
    evidence: [
      {
        request: { method: "GET", url: "https://example.invalid/", headers: {} },
        response: { status: 200, headers: {}, body: "{}" },
      },
    ],
  };
  assert.equal(assertion(build([], [witnessed]), registered.caseId).verdict, "pass");
});

test("a review artifact must hold content, and a N/A packet must name its condition and the source of the absence", (t) => {
  const { packet, build } = fixture(t, [as, client]);
  const finding = { ...packet, procedureId: c7, role: as };
  // A zero-byte file has a correct digest and proves only that a file exists.
  const emptyName = "synthetic-empty.txt";
  const directory = mkdtempSync(join(tmpdir(), "pdpp-empty-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, emptyName), "");
  const empty = { path: emptyName, description: privateText, sha256: createHash("sha256").update("").digest("hex") };
  assert.throws(
    () =>
      buildReport({
        suite: { ...SUITE, revision: "a".repeat(40), dirty: false },
        target: packet.target,
        run: { startedAt: "", finishedAt: "", timestampsFixed: true },
        cases: [],
        registeredCases: ALL_CASES,
        reviewEvidence: { directory, packets: [{ ...finding, evidenceFiles: [empty] }] },
      }),
    ReviewEvidenceError
  );
  // N/A: the packet states the exact Core condition and where its absence was observed.
  const waived = { ...finding, outcome: "not-applicable" };
  assert.throws(() => build([waived]), ReviewEvidenceError, "no absence statement");
  const condition = "The deployment supports a registered processing profile.";
  assert.throws(
    () => build([{ ...waived, absence: { condition: "Some other condition.", source: "inventory" } }]),
    ReviewEvidenceError
  );
  assert.throws(() => build([{ ...waived, absence: { condition, source: " " } }]), ReviewEvidenceError);
  assert.equal(build([{ ...waived, absence: { condition, source: "inventory" } }]).reviewEvidence.length, 1);
});

test("the report says a target's deployment pins are declared by the operator, not observed from the target", (t) => {
  const { build } = fixture(t, [as]);
  const report = build([]);
  assert.equal(report.governanceReview.targetIdentity, "pinned");
  assert.equal(report.governanceReview.targetIdentityBasis, "declared");
  const markdown = renderMarkdown(shareableReport(report));
  assert.ok(markdown.includes("declared by the operator and not observed from the target"), markdown.slice(0, 900));
});
