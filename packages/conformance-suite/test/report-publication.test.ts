// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Publication: one report path in which every signed statement is screened before it can show,
// a legacy assessment moves in without losing a case, and nothing ends in a false green.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessmentView } from "../src/report/assessment-view.ts";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, statementPayload, statementSha256, subjectSha256 } from "../src/report/attestation.ts";
import {
  assertNoDrops,
  importLegacyAssessment,
  LegacyImportError,
  legacySourceLabels,
  renderMigratedMarkdown,
  renderMigratedText,
} from "../src/report/legacy-import.ts";
import type { AssessmentPlan } from "../src/report/plan.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { screenAssessment } from "../src/report/publish.ts";
import { buildReport } from "../src/report/result.ts";
import { ReviewEvidenceError } from "../src/report/review-evidence.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import type { ClauseRole } from "../src/requirements/catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { ALL_CASES, runSuite, SUITE } from "../src/suite.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

/** Same order as a bare `.sort()` (UTF-16 code units), spelled out for the lint rule. */
const byCodeUnit = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};
const EXECUTABLE_OBSERVATION_REQUIRED = /executable-observation-required/u;
const ATTESTED_NOT_REVIEWED = /Attested, not reviewed/u;
const NOT_SCREENED = /Not screened/u;
const ASSESSMENT_INCOMPLETE_COUNT = /assessment incomplete \(\d+ undecided/u;
const ZERO_NOT_VERIFIED = /\(0 undecided/u;
const ORIGINAL_REASON_UNAVAILABLE = /original case reason unavailable/iu;
const CORE_CONDITION = /Core condition/u;
const SCOPED_CLAIM = /scoped claim/u;
const HEADER_INCOMPLETE = /^Assessment incomplete\. Example service 1a2b3c4d /u;
const HEADER_CHECKS_PASSED = /8 of 135 checks passed/u;
const HEADER_NOT_COMPLETE = /does not establish complete conformance/u;
const DROPPED = /dropped/u;
const MORE_THAN_ONCE = /more than once/u;
const NO_CASES = /no cases/u;
const DID_NOT_RUN = /did not run/u;

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const SUBJECT: SubjectPins = {
  party: { id: "app-one", clientId: "client-1" },
  artifactSha256: [hex("image-a")],
  configSha256: hex("config"),
};
const PRODUCTION = { party: SUBJECT.party, artifactSha256: [hex("image-a")], configSha256: hex("config") };

describe("the run's subject pins reach the report path", () => {
  const directory = mkdtempSync(join(tmpdir(), "publication-"));
  after(() => rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("capture");
  writeFileSync(join(directory, "capture.txt"), bytes);
  const identity = { deploymentSha256: hex("deployment"), adapterFixtureSha256: hex("fixture") };
  const target = {
    id: "t",
    version: "1",
    baseUrl: "https://t.invalid",
    roles: ["client"] as const,
    reviewIdentity: identity,
  };
  const packet = (subject?: SubjectPins) => ({
    clauseId: "3.0-2",
    role: "client",
    target: {
      id: "t",
      version: "1",
      baseUrl: "https://t.invalid",
      reviewIdentity: identity,
      ...(subject && { subject }),
    },
    specSha256: SPEC_SOURCE.sha256,
    suiteSha256: SUITE_SHA256,
    claim: "The client behaves as described.",
    reviewedBy: "Reviewer",
    reviewedOn: "2026-01-02",
    outcome: "pass",
    evidenceFiles: [
      { path: "capture.txt", description: "capture", sha256: createHash("sha256").update(bytes).digest("hex") },
    ],
  });
  const build = (runTarget: Parameters<typeof buildReport>[0]["target"], packets: readonly unknown[]) =>
    buildReport({
      suite: SUITE,
      target: runTarget,
      run: { startedAt: "", finishedAt: "", timestampsFixed: true },
      cases: [],
      registeredCases: ALL_CASES,
      reviewEvidence: { directory, packets },
    });

  it("binds a review packet to the pinned subject, so a packet without it is refused", () => {
    const pinned = { ...target, roles: [...target.roles], subject: SUBJECT };
    assert.throws(() => build(pinned, [packet()]), ReviewEvidenceError);
    const report = build(pinned, [packet(SUBJECT)]);
    assert.deepEqual(report.target.subject, SUBJECT);
    assert.equal(report.reviewEvidence[0]?.deploymentScope, "test-deployment");
  });

  it("labels a review as matching the supplied production release, never as an observed production deployment, only when the supplied pins equal the tested pins", () => {
    const pinned = { ...target, roles: [...target.roles], subject: SUBJECT };
    assert.equal(
      build({ ...pinned, production: PRODUCTION }, [packet(SUBJECT)]).reviewEvidence[0]?.deploymentScope,
      "matches-supplied-production"
    );
    const drifted = { party: SUBJECT.party, artifactSha256: [hex("image-b")], configSha256: hex("config") };
    assert.equal(
      build({ ...pinned, production: drifted }, [packet(SUBJECT)]).reviewEvidence[0]?.deploymentScope,
      "test-deployment"
    );
  });

  it("carries an adapter's subject and production release from setup into the report", async () => {
    const adapter = Object.assign(new SelfTestAdapter(), { subject: SUBJECT, production: PRODUCTION });
    const report = await runSuite(adapter, []);
    assert.deepEqual(report.target.subject, SUBJECT);
    assert.deepEqual(report.target.production, PRODUCTION);
  });
});

// ---- Screening before rendering -------------------------------------------------------------

const keys = () => generateKeyPairSync("ed25519");
const signerKeys = keys();
const reviewerKeys = keys();
const pem = (key: ReturnType<typeof keys>["publicKey"]) => key.export({ type: "spki", format: "pem" }).toString();
const NOW = new Date("2026-12-01T00:00:00Z");
const verifier = ed25519Verifier(
  { "Operator Inc": pem(signerKeys.publicKey), Committee: pem(reviewerKeys.publicKey) },
  undefined,
  { "Operator Inc": SUBJECT.party.id }
);

function statement(requirementIds: readonly string[], overrides: Partial<AttestedStatement> = {}): AttestedStatement {
  const body = {
    signer: "Operator Inc",
    requirementIds,
    statement: "We warrant that every enumerated holding path is listed.",
    subjectSha256: subjectSha256(SUBJECT),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    kind: "self-signed" as const,
    ...overrides,
  };
  const signature = sign(null, Buffer.from(statementPayload(body)), signerKeys.privateKey).toString("base64");
  return { ...body, signature } as AttestedStatement;
}

const context = (overrides: Partial<AttestationContext> = {}): AttestationContext => ({
  now: NOW,
  subject: SUBJECT,
  verifier,
  revokedStatementSha256: new Set(),
  ...overrides,
});

const planFor = (roles: readonly ClauseRole[]) => buildAssessmentPlan({ roles, artifacts: ["source-declaration"] });

/** Every real plan now has a case or a slot for each duty, so a duty with no case is made by hand: the first cased source-declaration duty loses its cases. */
const withSuiteGap = (plan: AssessmentPlan): AssessmentPlan => {
  const index = plan.entries.findIndex(
    (candidate) =>
      candidate.kind === "cases" &&
      candidate.record.role === "source-declaration" &&
      candidate.record.evidenceMethod !== "signed-statement"
  );
  assert.ok(index >= 0, "the source-declaration plan has a cased duty");
  const entry = plan.entries[index];
  assert.ok(entry);
  const caseIds = new Set(entry.kind === "cases" ? entry.cases.map(({ caseId }) => caseId) : []);
  const gap = {
    kind: "gap",
    record: entry.record,
    cause: "suite",
    text: `Suite case for ${entry.record.id}`,
  } as const;
  return {
    ...plan,
    cases: plan.cases.filter(({ caseId }) => !caseIds.has(caseId)),
    entries: plan.entries.map((planned, at) => (at === index ? gap : planned)),
  };
};
const assess = (plan: AssessmentPlan) => ({
  ...assessPlan({ subject: { id: "operator-app", version: "1", limits: ["synthetic data"] }, plan, results: [] }),
  subjectPinDigest: subjectSha256(SUBJECT),
});

describe("a statement is screened before the report shows it", () => {
  // No real plan leaves a duty without a case or a slot any more, so the unobserved duty is made by withSuiteGap.
  const plan = withSuiteGap(planFor(["client", "authorization-server", "source-declaration"]));
  const slot = plan.entries.find((entry) => entry.kind === "statement-slot");
  const uncased = plan.entries.find(
    (entry) => entry.kind === "gap" && entry.record.evidenceMethod !== "signed-statement"
  );
  assert.ok(slot && uncased, "the plan has a statement slot and an unobserved duty");
  const report = assess(plan);

  it("closes a planned statement slot, counts it as attested, and leaves the outcome and exit code alone", () => {
    const published = screenAssessment(report, [statement([slot.record.id])], context());
    assert.equal(published.slots?.length, 1);
    assert.equal(published.slots?.[0]?.requirementId, slot.record.id);
    assert.equal(published.slots?.[0]?.label, "Attested, not reviewed");
    assert.equal(published.slots?.length ?? 0, 1);
    const record = published.records.find(({ record: r }) => r.id === slot.record.id);
    assert.equal(legacyOutcomeName(legacyRecord(record).outcome), "not-verified");
    assert.equal(published.exitCode, 2);
    assert.equal(legacyCounts(published).pass, legacyCounts(report).pass);
  });

  it("refuses a statement for a duty that needs an observation and says why", () => {
    const published = screenAssessment(report, [statement([uncased.record.id])], context());
    assert.equal(published.slots?.length, 0);
    assert.equal(published.slots?.length ?? 0, 0);
    assert.equal(published.signedStatements.length, 0);
    assert.deepEqual(
      published.refused?.flatMap(({ refusals }) => refusals.map(({ reason }) => reason)),
      ["executable-observation-required"]
    );
  });

  it("refuses an unsigned, forged, revoked, wrong-subject or stale statement and counts none of them", () => {
    const good = statement([slot.record.id]);
    const cases: readonly [string, AttestedStatement, Partial<AttestationContext>][] = [
      ["unsigned", { ...good, signature: "" }, {}],
      ["bad-signature", { ...good, statement: "We warrant something else." }, {}],
      ["revoked", good, { revokedStatementSha256: new Set([statementSha256(good)]) }],
      ["wrong-subject", good, { subject: { ...SUBJECT, configSha256: hex("other") } }],
      ["stale", good, { now: new Date("2028-01-01T00:00:00Z") }],
    ];
    for (const [reason, candidate, overrides] of cases) {
      const published = screenAssessment(report, [candidate], context(overrides));
      assert.equal(published.slots?.length ?? 0, 0, reason);
      assert.equal(published.slots?.length, reason === "wrong-subject" ? undefined : 0, reason);
      assert.ok(
        published.refused?.some(({ refusals }) => refusals.some((r) => r.reason === reason)),
        reason
      );
    }
  });

  it("shows refusal reasons in the text and Markdown renderings and counts attested by screened slots", () => {
    const published = screenAssessment(
      report,
      [statement([slot.record.id]), statement([uncased.record.id])],
      context()
    );
    for (const output of [renderAssessmentText(published), renderAssessmentMarkdown(published)]) {
      assert.match(output, EXECUTABLE_OBSERVATION_REQUIRED);
      assert.match(output, ATTESTED_NOT_REVIEWED);
    }
    const slotRole = assessmentView(published).roles.find(({ role }) => role === slot.record.role);
    assert.equal(slotRole?.counts.attested, 1);
  });

  it("does not count a statement that was never screened", () => {
    const unscreened = { ...report, signedStatements: [statement([slot.record.id])] };
    assert.equal(assessmentView(unscreened).roles.find(({ role }) => role === slot.record.role)?.counts.attested, 0);
    assert.match(renderAssessmentText(unscreened), NOT_SCREENED);
  });
});

describe("the rendered report names every unverified duty and why", () => {
  // No real plan leaves a duty with no case any more, so withSuiteGap makes one.
  const report = assess(withSuiteGap(planFor(["client", "authorization-server", "source-declaration"])));
  const text = renderAssessmentText(report);

  it("lists each in-scope duty with no case and says who must supply what is missing", () => {
    assert.match(text, ASSESSMENT_INCOMPLETE_COUNT);
    assert.doesNotMatch(text, ZERO_NOT_VERIFIED);
    const gap = report.records.find((row) => row.state === "uncovered" && row.why === "no-case");
    assert.ok(gap);
    assert.ok(text.includes(gap.record.id));
    assert.ok(text.includes(legacyRecord(gap).missingInputs[0] ?? "no missing input"));
  });

  it("states how many records are in scope and how many belong to unclaimed roles", () => {
    assert.match(text, new RegExp(`Records: ${report.counts.records} in the catalogue`, "u"));
    assert.match(
      text,
      new RegExp(
        `not applicable ${report.counts.notApplicable.capability} by capability and ${report.counts.notApplicable.role} by role`,
        "u"
      )
    );
  });
});

// ---- Migration of a legacy assessment --------------------------------------------------------

const LEAK = "PDPPTEST-LEGACY-PRIVATE";
const LEGACY_SUBJECT = { id: "Example service", version: "1a2b3c4d", limits: ["synthetic data", "local peer"] };

/** A legacy shareable report shaped like a published hosted client run: 135 client cases, 8 pass, 126 skip, 1 unsupported. */
function legacyHosted() {
  const outcomes = [
    ...Array.from({ length: 8 }, () => "pass"),
    ...Array.from({ length: 126 }, () => "skip"),
    "unsupported",
  ];
  const cases = outcomes.map((outcome, index) => ({
    caseId: `CL-${(index % 9) + 1}/legacy-case-${index}`,
    requirementId: `CL-${(index % 9) + 1}`,
    assertion: `${LEAK} assertion text ${index}`,
    outcome,
    detail: `${LEAK} detail`,
    evidence: [
      {
        request: { method: "GET", url: `https://${LEAK}.invalid/` },
        response: { status: 200, headers: {}, body: LEAK },
      },
    ],
    ...(index < 4 ? { observation: { kind: "protocol-visible" } } : {}),
    ...(index >= 4 && index < 7 ? { observation: { kind: "adapter-observed" } } : {}),
  }));
  return {
    disclosure: "shareable",
    reportVersion: "2",
    target: {
      id: `sha256:${hex("service")}`,
      version: `sha256:${hex("build")}`,
      baseUrl: `sha256:${hex("url")}`,
      roles: ["client"],
    },
    requirements: [{ requirement: { id: "CL-1" }, cases, missingCaseIds: [] }],
    clauseCases: [],
  };
}
const caseIdsOf = (legacy: ReturnType<typeof legacyHosted>) =>
  legacy.requirements.flatMap(({ cases }) => cases.map(({ caseId }) => caseId));

describe("a legacy hosted client assessment migrates without losing a case or reading as a pass", () => {
  const legacy = legacyHosted();
  const migrated = importLegacyAssessment(legacy, LEGACY_SUBJECT);

  it("keeps every case, its legacy outcome and the legacy tallies", () => {
    assert.deepEqual(
      migrated.rows.map(({ caseId }) => legacySourceLabels(migrated).get(caseId)),
      caseIdsOf(legacy)
    );
    assert.deepEqual(migrated.legacyTallies, {
      pass: 8,
      fail: 0,
      advisory: 0,
      skip: 126,
      unsupported: 1,
      "not-tested": 0,
    });
    assert.equal(migrated.rows.length, 135);
    assert.equal(migrated.counts.pass, 8);
    assert.equal(migrated.counts.error, 127);
    assert.equal(migrated.counts.notApplicable, 0);
  });

  it("gives each unresolved case an explicit reason and never turns a legacy unsupported into Not applicable", () => {
    for (const row of migrated.rows.filter(({ outcome }) => outcome === "error")) {
      assert.ok(row.reason && row.reason.text.length > 10, row.caseId);
    }
    const skipped = migrated.rows.find(({ legacyOutcome }) => legacyOutcome === "skip");
    assert.match(skipped?.reason?.text ?? "", ORIGINAL_REASON_UNAVAILABLE);
    const unsupported = migrated.rows.find(({ legacyOutcome }) => legacyOutcome === "unsupported");
    assert.equal(unsupported?.outcome, "error");
    assert.match(unsupported?.reason?.text ?? "", CORE_CONDITION);
    assert.match(unsupported?.reason?.text ?? "", SCOPED_CLAIM);
    assert.ok(migrated.rows.every(({ outcome }) => outcome !== ("not-applicable" as string)));
  });

  it("gives each row the method of its own source observation, so swapped methods are caught", () => {
    const sources = legacySourceLabels(migrated);
    const sourceCases = new Map(legacy.requirements[0]?.cases.map((entry) => [entry.caseId, entry]));
    const methodOfSource = (caseId: string) => {
      const { observation } = sourceCases.get(sources.get(caseId) ?? "") as { observation?: { kind?: string } };
      return observation?.kind ?? "not recorded";
    };
    const mismatches = (rows: typeof migrated.rows) =>
      rows.filter((row) => row.method !== methodOfSource(row.caseId)).length;
    assert.equal(mismatches(migrated.rows), 0);
    assert.deepEqual([...new Set(migrated.rows.map(({ method }) => method))].sort(byCodeUnit), [
      "adapter-observed",
      "not recorded",
      "protocol-visible",
    ]);
    const [first, second] = [migrated.rows[3], migrated.rows[4]];
    assert.ok(first && second && first.method !== second.method);
    const swapMethod = (row: (typeof migrated.rows)[number]) => {
      if (row === first) {
        return { ...row, method: second.method };
      }
      if (row === second) {
        return { ...row, method: first.method };
      }
      return row;
    };
    const swapped = migrated.rows.map(swapMethod);
    assert.equal(mismatches(swapped), 2, "a swap leaves the same set of methods and must still fail");
  });

  it("labels the subject of every row and of the whole assessment", () => {
    assert.ok(migrated.rows.every(({ subject }) => subject === "Example service"));
    assert.equal(migrated.subject.id, "Example service");
    assert.equal(migrated.subject.version, "1a2b3c4d");
    assert.equal(migrated.deploymentScope, "test-deployment");
    assert.match(migrated.header, HEADER_INCOMPLETE);
    assert.match(migrated.header, HEADER_CHECKS_PASSED);
    assert.match(migrated.header, HEADER_NOT_COMPLETE);
  });

  it("is incomplete: exit 2 when nothing failed, exit 1 when something did, never 0", () => {
    assert.equal(migrated.exitCode, 2);
    const allPass = importLegacyAssessment(
      { cases: Object.fromEntries(caseIdsOf(legacy).map((id) => [id, "pass"])) },
      LEGACY_SUBJECT
    );
    assert.equal(allPass.counts.error, 0);
    assert.equal(allPass.exitCode, 2, "migrated results carry no evidence references, so none is complete");
    const failed = importLegacyAssessment({ cases: { "CL-1/a": "fail", "CL-1/b": "pass" } }, LEGACY_SUBJECT);
    assert.equal(failed.exitCode, 1);
  });

  it("publishes none of the artifacts a legacy file carried", () => {
    const outputs = [JSON.stringify(migrated), renderMigratedText(migrated), renderMigratedMarkdown(migrated)];
    for (const output of outputs) {
      assert.ok(!output.includes(LEAK));
      assert.ok(!output.includes("https://"));
    }
    assert.throws(
      () => importLegacyAssessment({ cases: { [`CL-1/${LEAK} ../x`]: "pass" } }, LEGACY_SUBJECT),
      LegacyImportError
    );
    assert.throws(
      () => importLegacyAssessment({ cases: { "CL-1/a\u001b[31m": "pass" } }, LEGACY_SUBJECT),
      LegacyImportError
    );
  });

  it("refuses a failed requirement whose cases all passed, instead of reporting no failure", () => {
    const hidden = {
      requirements: [{ outcome: "fail", cases: [{ caseId: "CL-1/fixture", outcome: "pass" }], missingCaseIds: [] }],
    };
    assert.throws(() => importLegacyAssessment(hidden, LEGACY_SUBJECT), LegacyImportError);
  });

  it("rejects a dropped assertion, a repeated one and an outcome it does not know", () => {
    assert.throws(() => assertNoDrops([...caseIdsOf(legacy), "CL-1/not-imported"], migrated), DROPPED);
    assert.doesNotThrow(() => assertNoDrops(caseIdsOf(legacy), migrated));
    const [first] = legacy.requirements[0]?.cases ?? [];
    assert.ok(first);
    const repeated = { ...legacy, clauseCases: [{ ...first, outcome: "fail" }] };
    assert.throws(() => importLegacyAssessment(repeated, LEGACY_SUBJECT), MORE_THAN_ONCE);
    assert.throws(() => importLegacyAssessment({ cases: { "CL-1/a": "green" } }, LEGACY_SUBJECT), LegacyImportError);
    assert.throws(() => importLegacyAssessment({ nothing: true }, LEGACY_SUBJECT), LegacyImportError);
    assert.throws(() => importLegacyAssessment({ cases: {} }, LEGACY_SUBJECT), NO_CASES);
  });

  it("publishes a case label only when this suite registers it, and keeps the source label private", () => {
    const opaque = "tok-9f3a7c21b8d04e56a1c2";
    const known = ALL_CASES[0]?.caseId ?? "";
    const result = importLegacyAssessment({ cases: { [`CL-1/${opaque}`]: "pass", [known]: "fail" } }, LEGACY_SUBJECT);
    for (const output of [JSON.stringify(result), renderMigratedText(result), renderMigratedMarkdown(result)]) {
      assert.ok(!output.includes(opaque));
    }
    assert.deepEqual(
      result.rows.map(({ caseId, scope, inSuite }) => ({ caseId, scope, inSuite })),
      [
        { caseId: "unregistered-case-0001", scope: "unregistered", inSuite: false },
        { caseId: known, scope: known.split("/", 1)[0], inSuite: true },
      ]
    );
    assert.equal(legacySourceLabels(result).get("unregistered-case-0001"), `CL-1/${opaque}`);
    assert.doesNotThrow(() => assertNoDrops([`CL-1/${opaque}`, known], result));
  });

  it("refuses subject metadata that is not a plain public label", () => {
    const cases = { cases: { "CL-1/a": "pass" } };
    const bad = [
      { ...LEGACY_SUBJECT, id: `sha256:${hex("service")}` },
      { ...LEGACY_SUBJECT, id: "https://target.invalid/service" },
      { ...LEGACY_SUBJECT, version: hex("build") },
      { ...LEGACY_SUBJECT, limits: ["x".repeat(200)] },
      { ...LEGACY_SUBJECT, limits: [`tok ${hex("limit")}`] },
      { ...LEGACY_SUBJECT, limits: "synthetic data" },
    ];
    for (const subject of bad) {
      assert.throws(() => importLegacyAssessment(cases, subject as never), LegacyImportError);
    }
  });

  it("lists a registered case that did not run, and a case the suite no longer has", () => {
    const withMissing = importLegacyAssessment(
      { requirements: [{ cases: [], missingCaseIds: ["CL-1/never-ran"] }], clauseCases: [] },
      LEGACY_SUBJECT
    );
    assert.equal(withMissing.rows[0]?.legacyOutcome, "not-tested");
    assert.match(withMissing.rows[0]?.reason?.text ?? "", DID_NOT_RUN);
    assert.equal(withMissing.rows[0]?.inSuite, false);
  });
});

describe("the AS and RS baseline migrates the same way", () => {
  const baseline = JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures", "legacy-as-rs-baseline.json"), "utf8")
  );
  const migrated = importLegacyAssessment(baseline, { id: "legacy-baseline", version: "baseline", limits: [] });

  it("keeps every pinned case with its tally and an incomplete verdict", () => {
    assert.equal(migrated.rows.length, Object.keys(baseline.cases).length);
    assert.ok(
      // 421: legacy RS-26 left the registered cases (maintainers' list, SKIPPED_RECORD_DISCLOSURE_CASES).
      migrated.rows.length >= 421,
      "the pinned results still cover at least the 421 cases of the first baseline that remain registered"
    );
    assert.deepEqual(
      migrated.rows.map(({ caseId }) => caseId).sort(byCodeUnit),
      Object.keys(baseline.cases).sort(byCodeUnit)
    );
    assert.doesNotThrow(() => assertNoDrops(Object.keys(baseline.cases), migrated));
    assert.ok(migrated.rows.every(({ subject }) => subject === "legacy-baseline"));
    // The tallies are the pin's own outcome counts, so a regenerated pin does not need this test edited.
    const pinned = (outcome: string) => Object.values(baseline.cases).filter((value) => value === outcome).length;
    assert.deepEqual(migrated.legacyTallies, {
      pass: pinned("pass"),
      fail: pinned("fail"),
      advisory: pinned("advisory"),
      skip: pinned("skip"),
      unsupported: pinned("unsupported"),
      "not-tested": pinned("not-tested"),
      "not-verified": pinned("not-verified"),
    });
    assert.ok(pinned("fail") > 0, "the pin holds at least one failure, so the exit code below is meaningful");
    assert.equal(migrated.exitCode, 1);
    assert.equal(migrated.counts.notApplicable, 0);
  });

  it("keeps explicit AS and RS cases one-to-one, none dropped", () => {
    const as = Object.keys(baseline.cases).find((id) => id.startsWith("AS"));
    const rs = Object.keys(baseline.cases).find((id) => id.startsWith("RS"));
    assert.ok(as && rs);
    const result = importLegacyAssessment({ cases: { [as]: "pass", [rs]: "skip" } }, LEGACY_SUBJECT);
    assert.deepEqual(
      result.rows.map(({ caseId, outcome }) => [caseId, outcome]),
      [
        [as, "pass"],
        [rs, "error"],
      ]
    );
    assert.doesNotThrow(() => assertNoDrops([as, rs], result));
    assert.throws(() => assertNoDrops([as, rs, "RS-9/x"], result), DROPPED);
  });

  it("takes each suite case's own assertion text and leaves other text out", () => {
    const known = migrated.rows.find(({ inSuite }) => inSuite);
    assert.ok(known?.assertion);
    assert.equal(known.assertion, ALL_CASES.find(({ caseId }) => caseId === known.caseId)?.assertion);
  });
});

describe("the command line migrates a legacy assessment and exits incomplete", () => {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const cli = join(here, "..", "src", "cli.ts");
  const run = promisify(execFile);
  const dir = mkdtempSync(join(tmpdir(), "o3-cli-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("writes JSON and Markdown with no leaked artifact, exits 2, and passes the classification check", async () => {
    const input = join(dir, "legacy.json");
    const subject = join(dir, "subject.json");
    const json = join(dir, "out.json");
    const md = join(dir, "out.md");
    writeFileSync(input, JSON.stringify(legacyHosted()));
    writeFileSync(subject, JSON.stringify(LEGACY_SUBJECT));
    const failure = await run(
      process.execPath,
      [
        "--import",
        "tsx",
        cli,
        "--import-legacy",
        input,
        "--subject",
        subject,
        "--json",
        json,
        "--markdown",
        md,
        "--quiet",
      ],
      { cwd: join(here, "..") }
    ).then(
      () => ({ code: 0 }),
      (error: { code: number }) => ({ code: error.code })
    );
    assert.equal(failure.code, 2);
    for (const path of [json, md]) {
      const text = readFileSync(path, "utf8");
      assert.ok(!(text.includes(LEAK) || text.includes("https://")), path);
    }
    assert.equal(JSON.parse(readFileSync(json, "utf8")).rows.length, 135);
    await assert.rejects(
      run(process.execPath, ["--import", "tsx", cli, "--check-classification", json], { cwd: join(here, "..") }),
      (error: { code: number; stdout: string }) => {
        assert.equal(error.code, 2);
        assert.deepEqual(
          JSON.parse(error.stdout).checks.map(({ status, reason }: { status: string; reason: string }) => [
            status,
            reason,
          ]),
          [
            ["incomplete", "unsupported report shape"],
            ["incomplete", "unsupported report shape"],
          ]
        );
        return true;
      }
    );
  });
});
