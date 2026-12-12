// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLISHER_ACTORS, plannedKinds, renderPublisherRecords } from "../scripts/render-publisher-records.ts";
import type { PublisherDocumentsFamily } from "../src/harness/families/publisher-documents.ts";
import { publisherArtifacts } from "../src/harness/families/publisher-documents.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { PUBLISHER_DOCUMENT_CASES, publisherCase } from "../src/publisher/cases.ts";
import { classificationStatus, rollUp, sha256 } from "../src/publisher/finding.ts";
import { evidenceProfileReferences, processingProfileReferences } from "../src/publisher/procedure-reference.ts";
import { PUBLISHER_RECORDS, UNDECIDED_ON_ASSESSMENT } from "../src/publisher/records.ts";
import { REFERENCE_REPORT_ROLES, referenceTargets } from "../src/publisher/reference.ts";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import { observeAll, referenceBreaks } from "../src/publisher/run.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { rollUpClauseResult } from "../src/report/requirements.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import type { Role } from "../src/requirements/catalog.ts";
import { ALL_CASES, assessFamilies, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";

const byName = (a: string, b: string) => a.localeCompare(b);
const NAMED_SOURCE = /SHA-256 [0-9a-f]{64}|run through its attester|credential verifier/u;
const ARTIFACT_INPUT = /^input:artifact:/u;
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const ROLES = new Set([
  "collection-runtime",
  "profile-publisher",
  "conformance-report-publisher",
  "specification-publisher",
  "registry-maintainer",
  "declaration-publisher",
]);
/** The finding that decides a record, where it carries a different name from the record. */
const FINDING_OF: Readonly<Record<string, readonly string[]>> = {
  "HD-report-1": ["9.4-1"],
  "IR-report-1": ["9.5-1"],
  "7.3-11": ["child-dispatch-1", "child-dispatch-2"],
  "7.8-2": ["live-read", "cached-read", "signed-url"],
  "8.17-2": ["in-scope-projection", "outside-grant-denial"],
};

const observed = await observeAll();
const findingsOf = (document: string) =>
  Object.values(observed[document]?.results ?? {}).flatMap(({ findings }) => Object.entries(findings));

test("the 72 publisher and runtime records each end exactly once, and the table is current", () => {
  const ids = PUBLISHER_RECORDS.map(({ id }) => id);
  assert.equal(ids.length, 72);
  assert.equal(new Set(ids).size, 72);
  for (const id of ids) {
    const record = CORE_RECORDS.find((entry) => entry.id === id);
    assert.ok(record, `${id} is a catalog record`);
    assert.ok(ROLES.has(record.role), `${id} belongs to a publisher or runtime role`);
  }
  assert.equal(readFileSync(here("../PUBLISHER-RECORDS.md"), "utf8"), renderPublisherRecords());
});

test("a record that ends as a check is decided by a finding of a reference target, and the twin of it fails", () => {
  for (const { id, ending, caseId } of PUBLISHER_RECORDS) {
    // 4.2-2a and 4.2-2b are decided by a resources-family case; its twins are in pdpp-suite-partial-rs-distinct.test.ts.
    if (ending !== "check" || !caseId?.startsWith("publisher/")) {
      continue;
    }
    const names = FINDING_OF[id] ?? [id];
    const conforming = Object.keys(observed).filter((key) => key.endsWith("/conforming"));
    const decided = conforming.filter((key) => findingsOf(key).some(([rule]) => names.includes(rule)));
    assert.ok(decided.length > 0, `${id} is decided on a conforming reference document`);
    for (const key of decided) {
      assert.ok(
        findingsOf(key)
          .filter(([rule]) => names.includes(rule))
          .every(([, status]) => status !== "fail"),
        `${id} does not fail on ${key}`
      );
    }
    const twins = Object.keys(observed).filter(
      (key) =>
        !key.endsWith("/conforming") &&
        findingsOf(key).some(([rule, status]) => names.includes(rule) && status === "fail")
    );
    assert.ok(twins.length > 0, `${id} fails on a twin, so the check can fail`);
  }
});

test("every conforming reference breaks no rule and every twin breaks exactly the rules it names", () => {
  const breaks = referenceBreaks();
  assert.deepEqual(Object.keys(breaks).sort(byName), Object.keys(observed).sort(byName));
  for (const [key, rules] of Object.entries(breaks)) {
    const failed = findingsOf(key)
      .filter(([, status]) => status === "fail")
      .map(([rule]) => rule)
      .sort((a, b) => a.localeCompare(b));
    assert.deepEqual(
      failed,
      [...rules].sort((a, b) => a.localeCompare(b)),
      key
    );
  }
});

test("the pinned expected file is the whole observed result", () => {
  const pinned = JSON.parse(readFileSync(here("../targets/publisher-reference.expected.json"), "utf8"));
  assert.deepEqual(pinned, observed);
});

test("a shareable report cannot show its deployment, so the failure-domain rule reads incomplete there, never pass", () => {
  const rule = findingsOf("report-shareable/conforming").find(([name]) => name === "HD-report-3");
  assert.equal(rule?.[1], "incomplete");
});

test("the profile observation targets stay incomplete: synthetic evidence never reports a deployment pass", () => {
  for (const key of ["profile-7.3-11", "profile-7.8-2", "profile-8.17-2"]) {
    assert.equal(observed[`${key}/conforming`]?.results["profile-publisher-observations"]?.status, "incomplete", key);
  }
});

test("the plan treats each record the way its ending says, and each check's case is registered for it", () => {
  const planned = plannedKinds();
  const expected = { check: "cases", statement: "statement-slot", maintainers: "gap (suite)" } as const;
  const registered = registeredFamilyCases();
  for (const { id, ending, caseId } of PUBLISHER_RECORDS) {
    const kind = planned.get(id);
    if (ending === "permission") {
      // A MAY the catalog lists as a signed statement keeps its slot; either way no case can fail it.
      assert.ok(kind === "optional" || kind === "statement-slot", `${id} ${kind}`);
      continue;
    }
    assert.equal(kind, expected[ending], id);
    if (ending === "check") {
      assert.ok(
        registered.some(({ caseId: planId, requirement }) => requirement.id === id && planId.startsWith(caseId ?? "-")),
        `${id} is asserted by ${caseId}`
      );
    }
  }
});

test("a publisher artefact puts its actor's records in scope; with none supplied they stay out", () => {
  assert.deepEqual(publisherArtifacts(undefined), []);
  assert.deepEqual(publisherArtifacts({ kind: "publisherDocuments", limits: [] }), []);
  const all = buildAssessmentPlan({ roles: PUBLISHER_ACTORS });
  assert.ok(all.entries.every((entry) => entry.kind === "gap" && entry.cause === "target"));
});

const doc = (target: string, name = "conforming") => {
  const found = referenceTargets()[target]?.[name];
  assert.ok(found, `${target}/${name}`);
  return found.bytes;
};

function defined<T>(value: T | undefined): T {
  assert.ok(value);
  return value;
}

function familyOf(twins: Partial<Record<string, string>> = {}): PublisherDocumentsFamily {
  const observations = Object.fromEntries(
    ["7.3-11", "7.8-2", "8.17-2"].map((clause) => [clause, doc(`profile-${clause}`)])
  );
  return {
    kind: "publisherDocuments",
    limits: [],
    runtimeOutput: doc("runtime-output", twins["runtime-output"]),
    report: doc("report-full", twins["report-full"]),
    shareableReport: doc("report-shareable", twins["report-shareable"]),
    registryEntry: doc("registry-entry", twins["registry-entry"]),
    profileObservations: observations,
    evidenceProfile: defined(evidenceProfileReferences()[twins["evidence-profile"] ?? "conforming"]).profile,
    processingProfile: defined(processingProfileReferences()[twins["processing-profile"] ?? "conforming"]).profile,
  };
}

const REFERENCE_SUBJECT = { id: "reference-client", version: "1" };

async function outcomes(
  family: PublisherDocumentsFamily,
  subject = REFERENCE_SUBJECT,
  capture?: { readonly binding: string; readonly deploymentSha256: string; readonly document: string },
  runDeploymentSha256 = capture?.deploymentSha256,
  roles: readonly Role[] | undefined = family.report && REFERENCE_REPORT_ROLES
) {
  const target = {
    targetId: subject.id,
    targetVersion: subject.version,
    families: { publisherDocuments: family },
    publisherProcedureBindings: {
      ...(family.processingProfile && { processingProfile: { subject, profile: family.processingProfile } }),
      ...(family.evidenceProfile && { evidenceProfile: { subject, profile: family.evidenceProfile } }),
    },
    ...(runDeploymentSha256 && {
      reviewIdentity: { deploymentSha256: runDeploymentSha256, adapterFixtureSha256: sha256("reference kit") },
    }),
    ...(capture && { captureProfileFeatureInventory: () => Promise.resolve(capture) }),
  };
  const results = await Promise.all(
    PUBLISHER_DOCUMENT_CASES.map(async (testCase) => {
      const rows = await runFamilyAssertions(testCase, target, roles);
      return rows.map((result, index) => [testCase.requirements[index]?.id ?? result.caseId, result] as const);
    })
  );
  return new Map(results.flat());
}

test("processing-profile outcomes identify procedure evidence for each record", async () => {
  const results = await outcomes(familyOf());
  for (const id of ["6.8-9", "6.8-10", "6.8-12a"]) {
    const row = results.get(id);
    assert.equal(row?.outcome, "pass", id);
    assert.match(row.evidence[0].source, /^Procedure evidence /u, id);
  }
});

test("registered publisher cases pass on the reference artefacts and fail on a twin, from the captured artefact", async () => {
  const conforming = await outcomes(familyOf());
  for (const { id, ending, caseId } of PUBLISHER_RECORDS) {
    if (ending !== "check" || !caseId?.startsWith("publisher/")) {
      continue;
    }
    const result = conforming.get(id);
    // Synthetic profile observations stay incomplete by design, so their records are Not run, never pass.
    const want = ["7.3-11", "7.8-2", "8.17-2"].includes(id) ? "not-run" : "pass";
    assert.equal(result?.outcome, want, `${id}: ${JSON.stringify(result)}`);
    if (result?.outcome === "pass") {
      assert.match(result.evidence[0].source, NAMED_SOURCE, id);
    }
  }
  const twins = await outcomes(
    familyOf({
      "runtime-output": "key-order-swapped",
      "report-full": "observed-backup-names-no-recovery-path",
      "registry-entry": "cessation-over-one-hour",
      "evidence-profile": "identifiers-without-namespace",
      "processing-profile": "deadline-checked-once",
    })
  );
  for (const id of ["4.6-9a", "C8-4", "C7-6", "4.7-7", "6.8-10"]) {
    assert.equal(twins.get(id)?.outcome, "fail", id);
  }
  assert.equal(twins.get("4.6-2")?.outcome, "pass");
});

test("a missing artefact leaves its records Not run, naming the artefact", async () => {
  const empty = await outcomes({ kind: "publisherDocuments", limits: [] });
  for (const [id, result] of empty) {
    assert.equal(result.outcome, "not-run", id);
    assert.match(result.outcome === "not-run" ? result.reason.code : "", ARTIFACT_INPUT, id);
  }
});

test("partial profile observations leave missing clauses Not run and flag unknown keys", async () => {
  const bytes = doc("profile-7.3-11", "child-dispatched-under-the-other-grant");
  const family = { kind: "publisherDocuments", limits: [] } as const;
  const partial = await outcomes({ ...family, profileObservations: { "7.3-11": bytes } });
  const mixed = {
    ...family,
    profileObservations: { "7.3-11": bytes, "7.3-typo": bytes, "8.17-2": doc("profile-8.17-2") },
  };
  const unknown = await outcomes(mixed);
  assert.equal(partial.get("7.3-11")?.outcome, "fail");
  for (const clause of ["7.8-2", "8.17-2"]) {
    const result = partial.get(clause);
    assert.equal(result?.outcome, "not-run", clause);
    assert.ok(result.reason.text.includes(clause));
  }
  assert.equal(unknown.get("7.3-11")?.outcome, "fail");
  assert.equal(unknown.get("7.8-2")?.outcome, "not-run");
  assert.equal(unknown.get("8.17-2")?.outcome, "not-run");
  const key = "publisher/profile-observations@7.3-typo";
  const result = unknown.get(key);
  assert.equal(result?.outcome, "error");
  assert.equal(result.reason.code, "suite-error");
  assert.ok(result.reason.text.includes(sha256(bytes)));
  const assessment = await assessFamilies(
    {
      targetId: REFERENCE_SUBJECT.id,
      targetVersion: REFERENCE_SUBJECT.version,
      families: { publisherDocuments: mixed },
    },
    []
  );
  assert.equal(assessment.suiteErrors?.find(({ caseId }) => caseId === key)?.reason.code, "suite-error");
});

test("malformed profile evidence fails its clause while a partial object stays Not run", async () => {
  const withEvidence = (id: string, evidence: unknown) =>
    Buffer.from(
      JSON.stringify({ ...JSON.parse(doc(`profile-${id}`).toString()), subject: REFERENCE_SUBJECT, evidence })
    );
  const malformedChildren = withEvidence("7.3-11", { children: [null, {}] });
  const malformedDeadline = withEvidence("7.8-2", { "cached-read": { before: { at: "yesterday" } } });
  const insufficientContract = withEvidence("8.17-2", { companion: { inside: {} } });
  const result = await outcomes({
    kind: "publisherDocuments",
    limits: [],
    profileObservations: { "7.3-11": malformedChildren, "7.8-2": malformedDeadline, "8.17-2": insufficientContract },
  });
  for (const [id, bytes] of [
    ["7.3-11", malformedChildren],
    ["7.8-2", malformedDeadline],
  ] as const) {
    const row = result.get(id);
    assert.equal(row?.outcome, "fail", id);
    assert.match(row.detail, /^malformed-profile-evidence:/u);
    assert.ok(row.evidence[0].source.includes(sha256(bytes)));
  }
  const incomplete = result.get("8.17-2");
  assert.equal(incomplete?.outcome, "not-run");
  assert.ok("evidence" in incomplete && incomplete.evidence?.[0]?.source.includes(sha256(insufficientContract)));
});

test("profile observations need the run's subject even when the document has enough content to pass", async () => {
  const id = "7.3-11";
  const base = { ...JSON.parse(doc(`profile-${id}`).toString()), provenance: "deployment" };
  const featureInventory = JSON.stringify({ [id]: false });
  const inapplicable = {
    ...base,
    applicability: "not-applicable",
    profile: { ...base.profile, featureInventorySha256: sha256(featureInventory) },
    evidence: { featureInventory },
  };
  for (const [observation, want] of [
    [base, "pass"],
    [inapplicable, "not-run"],
  ] as const) {
    for (const [subject, expectedCode] of [
      [undefined, "input:publisher-subject-missing"],
      [{ ...REFERENCE_SUBJECT, id: "different-target" }, "input:publisher-subject-mismatch"],
      [{ ...REFERENCE_SUBJECT, version: "old" }, "input:publisher-subject-mismatch"],
      [REFERENCE_SUBJECT, want === "not-run" ? "input:publisher-independent-inventory-missing" : undefined],
    ] as const) {
      const bytes = Buffer.from(JSON.stringify({ ...observation, subject }));
      // biome-ignore lint/performance/noAwaitInLoops: Keep runner invocations serial on the desktop.
      const result = (
        await outcomes({
          kind: "publisherDocuments",
          limits: [],
          profileObservations: { [id]: bytes },
        })
      ).get(id);
      assert.equal(result?.outcome, expectedCode ? "not-run" : want);
      assert.equal(result.outcome === "not-run" ? result.reason.code : undefined, expectedCode);
      assert.ok("evidence" in result && result.evidence?.[0]?.source.includes(sha256(bytes)));
      if (result.outcome === "pass") {
        assert.match(result.evidence[0].source, /^Document evidence /u);
      }
    }
  }
});

test("a runtime document for a different revision leaves the claim Not run", async () => {
  const runtimeOutput = Buffer.from(
    JSON.stringify({
      ...JSON.parse(doc("runtime-output").toString()),
      subject: { ...REFERENCE_SUBJECT, version: "old" },
    })
  );
  const result = (await outcomes({ kind: "publisherDocuments", limits: [], runtimeOutput })).get("4.6-2");
  assert.equal(result?.outcome, "not-run");
  assert.equal(result.reason.code, "input:publisher-subject-mismatch");
  assert.ok("evidence" in result && result.evidence?.[0]?.source.includes(sha256(runtimeOutput)));
});

test("supplied invalid publisher documents fail every dependent record with captured evidence", async () => {
  for (const invalid of [Buffer.alloc(0), Buffer.of(0xff), Buffer.from("null")]) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep runner invocations serial on the desktop.
    const result = await outcomes({
      kind: "publisherDocuments",
      limits: [],
      runtimeOutput: invalid,
      shareableReport: invalid,
      registryEntry: invalid,
      profileObservations: { "7.3-11": invalid },
    });
    for (const { id, caseId } of PUBLISHER_RECORDS) {
      if (caseId?.startsWith("publisher/") && !caseId.endsWith("-procedure") && id !== "7.8-2" && id !== "8.17-2") {
        const row = result.get(id);
        assert.equal(row?.outcome, "fail", id);
        assert.ok(row.evidence[0].source.includes(sha256(invalid)), id);
      }
    }
    assert.equal(result.get("8.17-2")?.outcome, "not-run");
  }
  const mismatch = await outcomes({
    kind: "publisherDocuments",
    limits: [],
    profileObservations: { "7.3-11": doc("profile-7.8-2") },
  });
  assert.equal(mismatch.get("7.3-11")?.outcome, "fail");
});

test("profile inapplicability needs an independent inventory bound to the run deployment and profile", async () => {
  for (const id of ["7.3-11", "7.8-2", "8.17-2"]) {
    const featureInventory = JSON.stringify({ [id]: false });
    const base = JSON.parse(doc(`profile-${id}`).toString());
    const observation = {
      ...base,
      subject: REFERENCE_SUBJECT,
      provenance: "deployment",
      applicability: "not-applicable",
      profile: { ...base.profile, featureInventorySha256: sha256(featureInventory) },
      evidence: { featureInventory },
    };
    const capture = {
      binding: base.profile.binding,
      deploymentSha256: base.profile.deploymentSha256,
      document: featureInventory,
    };
    const evaluate = async (document: object, measured?: typeof capture, runSha256?: string) =>
      (
        await outcomes({
          kind: "publisherDocuments",
          limits: [],
          profileObservations: { [id]: Buffer.from(JSON.stringify(document)) },
        }, REFERENCE_SUBJECT, measured, runSha256)
      ).get(id);
    // biome-ignore lint/performance/noAwaitInLoops: Keep runner invocations serial on the desktop.
    const missing = await evaluate(observation, undefined, capture.deploymentSha256);
    assert.equal(missing?.outcome, "not-run", id);
    assert.equal(missing.reason.code, "input:publisher-independent-inventory-missing", id);
    const result = await evaluate({ ...observation, evidence: undefined }, capture);
    const { trigger } = requirementRecord(id);
    assert.equal(result?.outcome, "not-applicable", id);
    assert.ok(trigger.kind !== "unconditional");
    assert.deepEqual(result.condition, { coreLine: trigger.coreLine, condition: trigger.condition });
    assert.match(result.evidence[0].source, /^Measured profile feature inventory /u);
    assert.ok(result.evidence[0].source.includes(sha256(featureInventory)));
    assert.equal((await evaluate({ ...observation, provenance: "synthetic" }, capture))?.outcome, "not-run");
    const supported = JSON.stringify({ [id]: true });
    for (const [measured, runSha256] of [
      [{ ...capture, document: supported }, capture.deploymentSha256],
      [{ ...capture, binding: "different-binding" }, capture.deploymentSha256],
      [{ ...capture, deploymentSha256: sha256("different capture") }, capture.deploymentSha256],
      [capture, sha256("different run")],
    ] as const) {
      const mismatch = await evaluate(observation, measured, runSha256);
      assert.equal(mismatch?.outcome, "not-run", id);
      assert.equal(mismatch.reason.code, "input:publisher-independent-inventory-mismatch", id);
    }
    assert.equal(
      (
        await evaluate({
          ...observation,
          profile: { ...observation.profile, featureInventorySha256: sha256(supported) },
          evidence: { featureInventory: supported },
        }, { ...capture, document: supported })
      )?.outcome,
      "not-run"
    );
  }
});

test("the pinned deployment reference runs the publisher case with present, absent and mismatched inventories", () => {
  for (const [variant, status, reasonCode] of [
    ["present", "not-applicable", undefined],
    ["absent", "not-run", "input:publisher-independent-inventory-missing"],
    ["mismatched", "not-run", "input:publisher-independent-inventory-mismatch"],
  ] as const) {
    assert.deepEqual(observed[`profile-deployment-binding/${variant}`]?.results["profile-publisher-observations"], {
      status,
      findings: { "7.3-11": status },
      ...(reasonCode && { reasonCode }),
    });
  }
});

test("a publisher inspection that repeats a rule reports a suite error", async () => {
  const testCase = publisherCase("publisher/registry-entry-cessation", ["C7-6"], "registry-maintainer", () =>
    Promise.resolve({
      source: "Captured registry entry",
      findings: [
        { rule: "C7-6", status: "fail", reason: "the first finding" },
        { rule: "C7-6", status: "pass", reason: "the second finding" },
      ],
    })
  );
  const [result] = await runFamilyAssertions(testCase, {
    families: { publisherDocuments: { kind: "publisherDocuments", limits: [] } },
  });
  assert.equal(result?.outcome, "error");
  assert.ok(result.reason.text.includes("duplicate finding"));
});

test("incomplete publisher findings and Not run cases keep their aggregate undecided", async () => {
  const findings = [
    { rule: "tested", status: "pass", reason: "observed" },
    { rule: "untested", status: "incomplete", reason: "missing evidence" },
  ] as const;
  assert.equal(rollUp(findings), "incomplete");
  const { caseId, outcome } = defined((await outcomes({ kind: "publisherDocuments", limits: [] })).get("7.3-11"));
  assert.equal(outcome, "not-run");
  const pass = { caseId: "another-case", outcome: "pass" } as const;
  for (const cases of [[{ caseId, outcome }], [pass, { caseId, outcome }]]) {
    assert.equal(rollUpClauseResult({ cases, clauseId: "7.3-11", observable: "artifact-static" }).result, "not-run");
  }
});

// ---------------------------------------------------------------- the report checks on an assessment
//
// A run writes its report as an assessment (version 3, `assessment.json`). The report checks must decide on that form,
// not only on `report.json`: a check that can only say Incomplete on real output would count as covering a record it
// never decides. The real assessment here is the self-test target's own, from a small group of Section 9 cases.

const SELF_TEST_GROUP = [
  "AS-41/P1-owner-withdrawal-requires-each-disposition",
  "RS-2/O6-fresh-owner-grant-uses-own-recipient",
];
const assessmentTarget = new SelfTestAdapter(undefined, undefined, { families: true });

async function selfTestAssessment(): Promise<Uint8Array> {
  const group = { legacy: new Set(SELF_TEST_GROUP), family: new Set<string>() };
  const { assessment } = await runAssessedSuite(assessmentTarget, ALL_CASES, { group }, true);
  assert.ok(assessment, "a group run writes an assessment");
  assert.equal(assessment.assessmentVersion, "3");
  return Buffer.from(JSON.stringify(assessment));
}

/** Every report-publisher rule's status on one document, by record id. */
function reportStatuses(bytes: Uint8Array, roles: readonly Role[]): Readonly<Record<string, string>> {
  const verdicts = inspectReportVerdicts(bytes, roles).findings.map(({ rule, status }) => [rule, status] as const);
  const classified = inspectReportClassification(bytes, roles).checks.map(
    ({ clauseId, status }) =>
      [clauseId === "9.4-1" ? "HD-report-1" : "IR-report-1", classificationStatus(status)] as const
  );
  return Object.fromEntries([...verdicts, ...classified]);
}

const realAssessment = await selfTestAssessment();
const DECIDED = new Set(["pass", "fail", "not-applicable"]);

test("the report checks read the self-test target's real assessment and decide every rule the form carries", () => {
  assert.deepEqual(reportStatuses(realAssessment, assessmentTarget.roles), {
    // The form carries no case observation kind (Core 2658, 2694), so classification fails.
    "HD-report-1": "fail",
    "IR-report-1": "fail",
    "HD-report-2": "pass",
    "IR-report-2": "pass",
    // No case observation, so no deployment and no failure domain to read.
    "HD-report-3": "incomplete",
    // The self-test reports nothing Not applicable.
    "HD-test-2": "incomplete",
    // C7 has review procedures only; O9 names only the client.
    "C7-2": "incomplete",
    "O9a-1": "incomplete",
    // The self-test claims no client role (Core 2678, 2683; the scenario role table).
    "C2-2": "not-applicable",
    "C2-3": "not-applicable",
    "C8-4": "not-applicable",
    "C8-5": "not-applicable",
    // The form has no review procedure rows (Core 2660).
    "HD-test-1": "fail",
  });
});

test("UNDECIDED_ON_ASSESSMENT names exactly the report checks no assessment decides, for the targets it names", () => {
  const references = Object.values(defined(referenceTargets()["report-assessment"])).map(({ bytes }) => bytes);
  assert.ok(references.length > 0);
  const scopes = {
    "a target without the client role": [reportStatuses(realAssessment, assessmentTarget.roles)],
    "a client target": references.map((bytes) => reportStatuses(bytes, REFERENCE_REPORT_ROLES)),
  } as const;
  const rules = Object.keys(reportStatuses(realAssessment, assessmentTarget.roles));
  for (const rule of rules) {
    const decidedIn = Object.entries(scopes)
      .filter(([, documents]) => documents.some((statuses) => DECIDED.has(statuses[rule] ?? "")))
      .map(([scope]) => scope);
    const named = UNDECIDED_ON_ASSESSMENT[rule];
    if (named === undefined) {
      assert.ok(decidedIn.length > 0, `${rule} decides on an assessment`);
    } else if (named === "every target") {
      assert.deepEqual(decidedIn, [], `${rule} decides on no assessment`);
    } else {
      assert.ok(!decidedIn.includes(named), `${rule} is undecided for ${named}`);
      assert.equal(decidedIn.length, 1, `${rule} decides for the other target`);
    }
  }
  const reportChecks = PUBLISHER_RECORDS.filter(
    ({ id, ending }) =>
      ending === "check" && CORE_RECORDS.find((record) => record.id === id)?.role === "conformance-report-publisher"
  ).map(({ id }) => id);
  assert.deepEqual([...rules].sort(byName), [...reportChecks].sort(byName));
});

test("a report's own role exclusions cannot establish a C2 or C8 run outcome of Not applicable", async () => {
  const family = { kind: "publisherDocuments", limits: [], assessment: realAssessment } as const;
  const subject = { id: assessmentTarget.targetId, version: assessmentTarget.targetVersion };
  const results = await outcomes(family, subject);
  const conflicting = await outcomes(family, subject, undefined, undefined, ["client"]);
  for (const id of ["C2-2", "C2-3", "C8-4", "C8-5"]) {
    const result = results.get(id);
    assert.equal(result?.outcome, "not-run", id);
    assert.equal(result.reason.code, "input:publisher-independent-role-evidence-missing", id);
    assert.equal(conflicting.get(id)?.outcome, "fail", id);
  }
});

test("C2 and C8 report checks distinguish unclaimed roles, missing evidence and unsupported passes", async () => {
  const cases = [
    { roles: ["authorization-server"], verdict: "pass", want: "not-applicable", observation: undefined },
    { roles: ["client"], verdict: "not-run", want: "not-run", observation: undefined },
    { roles: ["client"], verdict: "not-run", want: "not-run", observation: { deployment: { adapterId: "fixture" } } },
    { roles: ["client"], verdict: "pass", want: "fail", observation: undefined },
    { roles: ["client"], verdict: "pass", want: "fail", observation: { deployment: { adapterId: "fixture" } } },
  ] as const;
  for (const { roles, verdict, want, observation } of cases) {
    const report = {
      target: { ...REFERENCE_SUBJECT, roles },
      section9Scenarios: ["C2", "C8"].map((id) => ({
        id,
        assertions: [{ id: `${id}.observation`, kind: "adapter-observed", verdict, observation }],
      })),
    };
    // biome-ignore lint/performance/noAwaitInLoops: Keep runner invocations serial on the desktop.
    const results = await outcomes({
      kind: "publisherDocuments",
      limits: [],
      report: Buffer.from(JSON.stringify(report)),
    }, REFERENCE_SUBJECT, undefined, undefined, roles);
    for (const id of ["C2-2", "C2-3", "C8-4", "C8-5"]) {
      const result = results.get(id);
      assert.equal(result?.outcome, want, `${id} ${roles.join()} ${verdict}`);
    }
  }
});
