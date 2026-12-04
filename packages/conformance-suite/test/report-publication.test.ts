// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Publication: one report path in which every signed statement is screened before it can show,
// a legacy assessment moves in without losing a case, and nothing ends in a false green.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, statementPayload, statementSha256, subjectSha256 } from "../src/report/attestation.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessmentView } from "../src/report/assessment-view.ts";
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
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const SUBJECT: SubjectPins = {
  party: { id: "app-one", clientId: "client-1" },
  artifactSha256: [hex("image-a")],
  configSha256: hex("config"),
};
const PRODUCTION = { artifactSha256: [hex("image-a")], configSha256: hex("config") };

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
    target: { id: "t", version: "1", baseUrl: "https://t.invalid", reviewIdentity: identity, ...(subject && { subject }) },
    specSha256: SPEC_SOURCE.sha256,
    suiteSha256: SUITE_SHA256,
    claim: "The client behaves as described.",
    reviewedBy: "Reviewer",
    reviewedOn: "2026-01-02",
    outcome: "pass",
    evidenceFiles: [{ path: "capture.txt", description: "capture", sha256: createHash("sha256").update(bytes).digest("hex") }],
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

  it("attributes the review to production only when the production release equals the tested pins", () => {
    const pinned = { ...target, roles: [...target.roles], subject: SUBJECT };
    assert.equal(build({ ...pinned, production: PRODUCTION }, [packet(SUBJECT)]).reviewEvidence[0]?.deploymentScope, "production");
    const drifted = { artifactSha256: [hex("image-b")], configSha256: hex("config") };
    assert.equal(build({ ...pinned, production: drifted }, [packet(SUBJECT)]).reviewEvidence[0]?.deploymentScope, "test-deployment");
  });

  it("carries an adapter's subject and production release from setup into the report", async () => {
    const adapter = Object.assign(new ReferenceTargetAdapter(), { subject: SUBJECT, production: PRODUCTION });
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
const verifier = ed25519Verifier({ "Operator Inc": pem(signerKeys.publicKey), Committee: pem(reviewerKeys.publicKey) });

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

const planFor = (roles: readonly ClauseRole[]) => buildAssessmentPlan({ roles });
const assess = (plan: AssessmentPlan) =>
  assessPlan({ subject: { id: "operator-app", version: "1", limits: ["synthetic data"] }, plan, results: [] });

describe("a statement is screened before the report shows it", () => {
  const plan = planFor(["client"]);
  const slot = plan.entries.find((entry) => entry.kind === "statement-slot");
  const uncased = plan.entries.find(
    (entry) => entry.kind === "gap" && entry.record.evidenceMethod !== "signed-statement"
  );
  assert.ok(slot && uncased, "the client plan has a statement slot and an unobserved duty");
  const report = assess(plan);

  it("closes a planned statement slot, counts it as attested, and leaves the outcome and exit code alone", () => {
    const published = screenAssessment(report, [statement([slot.record.id])], context());
    assert.equal(published.slots?.length, 1);
    assert.equal(published.slots?.[0]?.requirementId, slot.record.id);
    assert.equal(published.slots?.[0]?.label, "Attested, not reviewed");
    assert.equal(published.counts.attested, 1);
    const record = published.records.find(({ record: r }) => r.id === slot.record.id);
    assert.equal(record?.outcome, "not-verified");
    assert.equal(published.exitCode, 2);
    assert.equal(published.counts.pass, report.counts.pass);
  });

  it("refuses a statement for a duty that needs an observation and says why", () => {
    const published = screenAssessment(report, [statement([uncased.record.id])], context());
    assert.equal(published.slots?.length, 0);
    assert.equal(published.counts.attested, 0);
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
      assert.equal(published.counts.attested, 0, reason);
      assert.equal(published.slots?.length, 0, reason);
      assert.ok(published.refused?.some(({ refusals }) => refusals.some((r) => r.reason === reason)), reason);
    }
  });

  it("shows refusal reasons in the text and Markdown renderings and counts attested by screened slots", () => {
    const published = screenAssessment(report, [statement([slot.record.id]), statement([uncased.record.id])], context());
    for (const output of [renderAssessmentText(published), renderAssessmentMarkdown(published)]) {
      assert.match(output, /executable-observation-required/u);
      assert.match(output, /Attested, not reviewed/u);
    }
    const client = assessmentView(published).roles.find(({ role }) => role === "client");
    assert.equal(client?.counts.attested, 1);
  });

  it("does not count a statement that was never screened", () => {
    const unscreened = { ...report, signedStatements: [statement([slot.record.id])] };
    assert.equal(assessmentView(unscreened).roles.find(({ role }) => role === "client")?.counts.attested, 0);
    assert.match(renderAssessmentText(unscreened), /Not screened/u);
  });
});

describe("the rendered report names every unverified duty and why", () => {
  const report = assess(planFor(["client"]));
  const text = renderAssessmentText(report);

  it("lists each in-scope duty with no case and says who must supply what is missing", () => {
    assert.match(text, /assessment incomplete \(\d+ Not verified/u);
    assert.doesNotMatch(text, /\(0 Not verified\)/u);
    const gap = report.records.find(({ basis }) => basis === "no-case");
    assert.ok(gap);
    assert.ok(text.includes(gap.record.id));
    assert.ok(text.includes(gap.missingInputs[0] ?? "no missing input"));
  });

  it("states how many records are in scope and how many belong to unclaimed roles", () => {
    assert.match(text, new RegExp(`${report.counts.inScope} in scope`, "u"));
    assert.match(text, new RegExp(`${report.counts.outOfScope} .*unclaimed`, "u"));
  });
});
