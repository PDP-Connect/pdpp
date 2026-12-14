// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { admissionExitCode, excludedSummary, runAdmissions } from "../src/cli/admissions.ts";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import type { AttestedStatement } from "../src/report/attestation.ts";
import {
  ed25519Verifier,
  reviewPayload,
  statementPayload,
  statementSha256,
  subjectSha256,
} from "../src/report/attestation.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { publicAssessmentReport, SOURCE_CITATION } from "../src/report/publish.ts";
import { reason as typedReason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { declarationFor } from "../src/requirements/declared-outcomes.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { admissionsBoundaryFixture } from "./fixtures/admissions-boundary.ts";
import { legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

const UNKNOWN_OPTION = /Unknown option/u;

const SIGNED_RECORD = CORE_RECORDS.find(
  (r) => r.role === "client" && r.level === "must" && r.evidenceMethod === "signed-statement"
);
const EXEC_RECORD = CORE_RECORDS.find(
  (r) => r.role === "client" && r.level === "must" && r.evidenceMethod === "exchange"
);
assert.ok(SIGNED_RECORD && EXEC_RECORD);
const required = { caseId: "executed", requirement: EXEC_RECORD };
const reported = (withStatement: boolean, withExecution: boolean) => {
  const records = withStatement ? [required.requirement, SIGNED_RECORD] : [required.requirement];
  const plan = buildAssessmentPlan({ roles: ["client"], cases: [required], records });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: withExecution
      ? [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }]
      : [],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  return { report, plan };
};
const intake = {
  roles: ["client"] as const,
  specificationVersion: SPEC_SOURCE.revision,
  completeForm: true,
  accountabilityConfirmed: true,
  reportSubjectId: "app",
  reportSubjectVersion: "1",
  dco: true,
  reproductionVerified: true,
  suiteRevision: "a".repeat(40),
  corporateIdentityAttached: true,
  accessorLegalAttestationAttached: true,
};

const programme = generateKeyPairSync("ed25519");
const proofFor = (facts: IntakeFacts) => ({
  maintainerKey: programme.publicKey.export({ type: "spki", format: "pem" }).toString(),
  signature: sign(null, admissionIntakePayload(facts), programme.privateKey).toString("base64"),
});
const fixtureAdmissions: typeof assessAdmissions = (report, intakeFacts, options) => {
  const attached =
    report && options?.statements && options.plan
      ? {
          ...assessPlan({
            subject: report.subject,
            plan: options.plan,
            results: [...report.required, ...report.should, ...report.may],
            signedStatements: options.statements,
            ...(report.suite && { suite: report.suite }),
          }),
          // A run given statements records the digest of the subject its adapter states (suite.ts); without it the
          // statements count for nothing, in the run's screen and in admissions alike.
          ...(options.context && { subjectPinDigest: subjectSha256(options.context.subject) }),
        }
      : report;
  const facts = intakeFacts && {
    ...intakeFacts,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(attached)).digest("hex"),
    ...(options?.plan && { programmePlanSha256: admissionPlanSha256(options.plan) }),
  };
  return assessAdmissions(attached, facts, {
    ...options,
    ...(facts && { programmeIntake: proofFor(facts) }),
  });
};

test("complete evidence admits; an omitted required executable cites Appendix A 6a and its requirement", () => {
  const good = reported(false, true);
  const yes = fixtureAdmissions(good.report, intake, { plan: good.plan });
  assert.equal(yes.roles[0]?.registered.eligible, true);
  // Readiness for recommendation does not itself grant Verified.
  assert.equal(yes.roles[0]?.verified.eligible, false);
  const bad = reported(false, false);
  const no = fixtureAdmissions(bad.report, intake, { plan: bad.plan });
  assert.equal(no.roles[0]?.registered.eligible, false);
  assert.ok(
    no.roles[0]?.registered.blockers.some(
      (item) => item.item === "6a" && item.requirementIds.includes(required.requirement.id)
    )
  );
});

test("a screened self-attestation closes Registered; Verified still needs a committee recommendation", () => {
  const packet = reported(true, true);
  const signer = generateKeyPairSync("ed25519"),
    reviewer = generateKeyPairSync("ed25519");
  const pins = { party: { id: "app" }, artifactSha256: ["b".repeat(64)], configSha256: "c".repeat(64) };
  const submitted = { ...intake, reportSubjectSha256: subjectSha256(pins) };
  assert.ok(SIGNED_RECORD);
  const fields = {
    signer: "app",
    reviewer: "committee",
    kind: "reviewed" as const,
    statement: "Exact residual duty.",
    requirementIds: [SIGNED_RECORD.id],
    subjectSha256: subjectSha256(pins),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2026-12-20T00:00:00Z",
  };
  const statement: AttestedStatement = {
    ...fields,
    signature: sign(null, Buffer.from(statementPayload(fields)), signer.privateKey).toString("base64"),
    reviewSignature: sign(null, Buffer.from(reviewPayload(fields)), reviewer.privateKey).toString("base64"),
  };
  const options = {
    plan: packet.plan,
    statements: [statement],
    context: {
      now: new Date("2026-12-01T00:00:00Z"),
      revokedStatementSha256: new Set<string>(),
      subject: pins,
      verifier: ed25519Verifier(
        { app: signer.publicKey.export({ type: "spki", format: "pem" }).toString() },
        { committee: reviewer.publicKey.export({ type: "spki", format: "pem" }).toString() }
      ),
    },
  };
  assert.equal(fixtureAdmissions(packet.report, submitted, options).roles[0]?.registered.eligible, true);
  const { reviewer: _reviewer, ...rest } = fields;
  const self = { ...rest, kind: "self-signed" as const };
  const selfStatement = {
    ...self,
    signature: sign(null, Buffer.from(statementPayload(self)), signer.privateKey).toString("base64"),
  };
  const selfDecision = fixtureAdmissions(packet.report, submitted, { ...options, statements: [selfStatement] });
  const mismatched = assessAdmissions(packet.report, submitted, { ...options, statements: [selfStatement] });
  assert.ok(mismatched.roles[0]?.registered.blockers.some(({ reason }) => reason.includes("screened statement set")));
  assert.equal(selfDecision.roles[0]?.registered.eligible, true);
  assert.equal(selfDecision.roles[0]?.verified.eligible, false);
  assert.deepEqual(
    selfDecision.attestedSlots?.map(({ statementSha256: digest }) => digest),
    [statementSha256(self)]
  );
  // A third party's otherwise valid statement is not a self-attestation: even
  // with "other" in the trust root, Registered stays ineligible.
  const other = generateKeyPairSync("ed25519");
  const thirdParty = { ...self, signer: "other" };
  const thirdPartyStatement = {
    ...thirdParty,
    signature: sign(null, Buffer.from(statementPayload(thirdParty)), other.privateKey).toString("base64"),
  };
  const thirdPartyDecision = fixtureAdmissions(packet.report, submitted, {
    ...options,
    statements: [thirdPartyStatement],
    context: {
      ...options.context,
      verifier: ed25519Verifier({
        app: signer.publicKey.export({ type: "spki", format: "pem" }).toString(),
        other: other.publicKey.export({ type: "spki", format: "pem" }).toString(),
      }),
    },
  });
  assert.equal(thirdPartyDecision.roles[0]?.registered.eligible, false);
  assert.deepEqual(thirdPartyDecision.attestedSlots, []);
  const revoked = {
    ...options,
    context: { ...options.context, revokedStatementSha256: new Set([statementSha256(fields)]) },
  };
  assert.equal(fixtureAdmissions(packet.report, submitted, revoked).roles[0]?.registered.eligible, false);
  assert.equal(fixtureAdmissions(packet.report, intake, options).roles[0]?.registered.eligible, false);
  for (const invalid of [
    { ...fields, subjectSha256: "d".repeat(64) },
    { ...fields, reviewer: fields.signer },
  ]) {
    const independent = invalid.reviewer !== invalid.signer;
    const resealed: AttestedStatement = {
      ...invalid,
      signature: sign(null, Buffer.from(statementPayload(invalid)), signer.privateKey).toString("base64"),
      reviewSignature: sign(
        null,
        Buffer.from(reviewPayload(invalid)),
        independent ? reviewer.privateKey : signer.privateKey
      ).toString("base64"),
    };
    const rejected = fixtureAdmissions(packet.report, submitted, {
      ...options,
      statements: [resealed],
    });
    assert.equal(rejected.roles[0]?.registered.eligible, false);
    assert.ok(rejected.roles[0]?.registered.blockers.some(({ item }) => item === "6a"));
  }
  const wrongScope = { ...fields, requirementIds: [required.requirement.id] };
  const wrongScopePacket: AttestedStatement = {
    ...wrongScope,
    signature: sign(null, Buffer.from(statementPayload(wrongScope)), signer.privateKey).toString("base64"),
    reviewSignature: sign(null, Buffer.from(reviewPayload(wrongScope)), reviewer.privateKey).toString("base64"),
  };
  assert.equal(
    fixtureAdmissions(packet.report, submitted, { ...options, statements: [wrongScopePacket] }).roles[0]?.registered
      .eligible,
    false
  );
  assert.equal(
    fixtureAdmissions(packet.report, submitted, { ...options, statements: [{ ...statement, signature: "" }] }).roles[0]
      ?.registered.eligible,
    false
  );
});

test("unexpected required rows and an intake subject mismatch cannot admit a clean report", () => {
  const good = reported(false, true);
  const extra = {
    ...good.report,
    required: [
      ...good.report.required,
      {
        caseId: "not-in-plan",
        requirement: required.requirement,
        outcome: "fail" as const,
        detail: "decoded fixture failure",
        evidence: [{ source: "fixture", observation: "refused" }] as const,
      },
    ],
  };
  const a = fixtureAdmissions(extra, intake, { plan: good.plan }).roles[0]?.registered;
  assert.equal(a?.eligible, false);
  assert.ok(
    a.blockers.some(({ item, requirementIds }) => item === "6a" && requirementIds.includes(required.requirement.id))
  );
  const b = fixtureAdmissions(good.report, { ...intake, reportSubjectVersion: "other" }, { plan: good.plan }).roles[0]
    ?.registered;
  assert.equal(b?.eligible, false);
  assert.ok(b.blockers.some(({ item }) => item === "3"));
});

test("malformed evidence and unrecognized roles return cited blockers instead of an eligible role", () => {
  const good = reported(false, true);
  const wrongShape = { ...good.report, spec: undefined } as unknown as typeof good.report;
  const malformed = fixtureAdmissions(wrongShape, intake, { plan: good.plan });
  assert.deepEqual(malformed.roles, []);
  assert.equal(malformed.inputBlockers.at(0)?.item, "6a");
  const badRoles = { ...intake, roles: ["client", "client"] as const };
  assert.equal(fixtureAdmissions(good.report, badRoles).inputBlockers.at(0)?.item, "1");
});

test("unplanned and duplicate records cannot be treated as complete evidence", () => {
  const { plan, report } = reported(false, true);
  const [row] = report.records;
  assert.ok(row);
  for (const records of [
    [...report.records, { ...row, record: { ...row.record, id: "outside-fixture-plan" }, outcome: "fail" as const }],
    [...report.records, row],
  ]) {
    const result = fixtureAdmissions({ ...report, records }, intake, { plan }).roles[0]?.registered;
    assert.equal(result?.eligible, false);
    assert.ok(result.blockers.some(({ item }) => item === "6a"));
  }
});

test("nested malformed evidence gives a reproducibility blocker", () => {
  const { plan, report } = reported(false, true);
  const [line] = report.required;
  assert.ok(line);
  const inputs: unknown[] = [
    { ...report, required: [{ ...line, evidence: [null] }] },
    { ...report, required: [{ ...line, outcome: "not-applicable", condition: null }] },
    { ...report, suite: { ...report.suite, version: 27 } },
  ];
  for (const input of inputs) {
    const result = fixtureAdmissions(input as typeof report, intake, { plan });
    assert.deepEqual(result.roles, []);
    assert.equal(result.inputBlockers.at(0)?.item, "6a");
  }
});

test("required rows are rejected if put under MAY", () => {
  const { plan, report } = reported(false, true);
  const reportInWrongBucket = { ...report, required: [], may: report.required };
  const result = fixtureAdmissions(reportInWrongBucket, intake, { plan }).roles[0]?.registered;
  assert.equal(result?.eligible, false);
  assert.ok(result.blockers.some(({ item }) => item === "6a"));
});

test("every necessary planned observation must be unique, decided, and correctly conditioned", () => {
  const { plan, report } = reported(false, true);
  const [row] = report.required;
  assert.ok(row);
  const variants: (typeof report.required)[] = [
    [row, row],
    [
      {
        ...row,
        outcome: "fail",
        detail: "fixture did not meet the required result",
        evidence: [{ source: "fixture", observation: "Wrong result" }],
      },
    ],
    [{ ...row, outcome: "not-run", reason: typedReason.fixture("missing-fixture-control", "missing fixture control") }],
    [
      {
        ...row,
        outcome: "not-applicable",
        condition: { coreLine: 1, condition: "a different condition" },
        evidence: [{ source: "fixture", observation: "observed unrelated fact" }],
      },
    ],
  ];
  for (const requiredRows of variants) {
    const decision = fixtureAdmissions({ ...report, required: requiredRows }, intake, { plan });
    assert.equal(admissionExitCode(decision, "registered"), 2);
    assert.equal(admissionExitCode(decision, "verified"), 2);
  }
});

test("Verified-only prerequisites leave a passing Registered result alone", () => {
  const { plan, report } = reported(false, true);
  const yes = fixtureAdmissions(report, intake, { plan });
  assert.equal(admissionExitCode(yes, "registered"), 0);
  assert.equal(admissionExitCode(yes, "verified"), 2);
  for (const [change, item] of [
    [{ corporateIdentityAttached: false }, "9"],
    [{ accessorLegalAttestationAttached: false }, "10"],
  ] as const) {
    const outcome = fixtureAdmissions(report, { ...intake, ...change }, { plan });
    assert.equal(admissionExitCode(outcome, "registered"), 0);
    assert.equal(admissionExitCode(outcome, "verified"), 2);
    assert.ok(outcome.roles[0]?.verified.blockers.some((blocker) => blocker.item === item));
  }
});

test("Source and Operator prerequisites cite their exact role and Appendix A item", () => {
  const { plan, report } = reported(false, true);
  const source = fixtureAdmissions(report, { ...intake, roles: ["source-declaration"], sourceUpdate: true }, { plan });
  const [sourceRole] = source.roles;
  assert.equal(sourceRole?.registered.eligible, false);
  assert.deepEqual(
    sourceRole.registered.blockers.map(({ item }) => item),
    ["6a", "7", "8", "8a"]
  );
  assert.ok(sourceRole.verified.blockers.some(({ item, reason }) => item === "9" && reason.includes("data holder")));
  const operator = fixtureAdmissions(report, { ...intake, roles: ["resource-server"] }, { plan });
  const [operatorRole] = operator.roles;
  assert.equal(operatorRole?.registered.eligible, false);
  assert.deepEqual(
    operatorRole.registered.blockers.map(({ item }) => item),
    ["6a", "11"]
  );
  assert.ok(
    operatorRole.registered.blockers.some(({ item, reason }) => item === "6a" && reason.includes("resource-server"))
  );
});

test("the admissions CLI emits a cited blocker and returns 2 on bad JSON in either file", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-admissions-json-fixture-"));
  try {
    const reportPath = join(dir, "report.json");
    const intakePath = join(dir, "intake.json");
    const { report } = reported(false, true);
    const moduleUrl = new URL("../src/cli/admissions.ts", import.meta.url);
    for (const defective of ["report", "intake"]) {
      writeFileSync(reportPath, defective === "report" ? "[" : JSON.stringify(report));
      writeFileSync(intakePath, defective === "intake" ? "[" : JSON.stringify(intake));
      for (const level of ["registered", "verified"]) {
        const args = ["--report", reportPath, "--intake", intakePath, "--level", level];
        assert.throws(
          () =>
            execFileSync(
              process.execPath,
              [
                "--import",
                "tsx",
                "--input-type=module",
                "-e",
                `import {runAdmissions} from ${JSON.stringify(moduleUrl.href)}; process.exitCode=runAdmissions(${JSON.stringify(args)});`,
              ],
              { encoding: "utf8", stdio: "pipe" }
            ),
          (error: unknown) => {
            assert.ok(error instanceof Error && "status" in error && "stdout" in error);
            assert.equal(error.status, 2);
            assert.equal(typeof error.stdout, "string");
            assert.equal(JSON.parse(String(error.stdout)).inputBlockers[0].item, "6a");
            return true;
          }
        );
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unknown IDs cannot escape into admission blockers", () => {
  const { report, plan } = reported(false, true);
  const sentinel = "synthetic opaque label";
  const [row] = report.required;
  assert.ok(row);
  const input = {
    ...report,
    required: [...report.required, { ...row, requirement: { ...row.requirement, id: sentinel } }],
  };
  const decision = assessAdmissions(input, intake, { plan });
  assert.equal(decision.roles[0]?.registered.eligible, false);
  assert.equal(JSON.stringify(decision).includes(sentinel), false);
});

test("a report with the same subject and suite must match the reproducer's digest", () => {
  const { report, plan } = reported(false, true);
  const bound = {
    ...intake,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    programmePlanSha256: admissionPlanSha256(plan),
  };
  const programmeIntake = proofFor(bound);
  assert.equal(assessAdmissions(report, bound, { plan, programmeIntake }).roles[0]?.registered.eligible, true);
  const variant = { ...report, subject: { ...report.subject, limits: ["separately supplied synthetic report"] } };
  assert.equal(assessAdmissions(variant, bound, { plan, programmeIntake }).roles[0]?.registered.eligible, false);
});

test("malformed auxiliary or intake structures return coded blockers, not a process error", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-admissions-aux-"));
  try {
    const paths = {
      report: join(dir, "report"),
      intake: join(dir, "intake"),
      statements: join(dir, "statements"),
      subject: join(dir, "subject"),
      "trust-root": join(dir, "trust-root"),
      revocations: join(dir, "revocations"),
    };
    const data = JSON.stringify(reported(false, true).report);
    const validPins = { party: { id: "app" }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
    const publicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
    const validIntake = { ...intake, reproducedReportSha256: createHash("sha256").update(data).digest("hex") };
    const tsx = import.meta.resolve("tsx");
    const url = new URL("../src/cli/admissions.ts", import.meta.url).href;
    for (const broken of ["statements", "subject", "intake"] as const) {
      writeFileSync(paths.report, data);
      writeFileSync(
        paths.intake,
        JSON.stringify(broken === "intake" ? { roles: "synthetic invalid input" } : validIntake)
      );
      writeFileSync(paths.statements, JSON.stringify(broken === "statements" ? [null] : []));
      writeFileSync(paths.subject, JSON.stringify(broken === "subject" ? {} : validPins));
      writeFileSync(paths["trust-root"], JSON.stringify({ signers: { app: publicKey } }));
      writeFileSync(paths.revocations, "[]");
      const args = Object.entries(paths).flatMap(([key, path]) => [`--${key}`, path]);
      assert.throws(
        () =>
          execFileSync(
            process.execPath,
            [
              "--import",
              tsx,
              "--input-type=module",
              "-e",
              `import {runAdmissions} from ${JSON.stringify(url)}; process.exitCode=runAdmissions(${JSON.stringify(args)});`,
            ],
            { encoding: "utf8", stdio: "pipe" }
          ),
        (error: unknown) => {
          assert.ok(error instanceof Error && "status" in error && "stdout" in error);
          assert.equal(error.status, 2);
          const output = String(error.stdout);
          assert.ok(["1", "6a"].includes(JSON.parse(output).inputBlockers[0].item));
          assert.equal(output.includes("synthetic invalid"), false);
          return true;
        }
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unsigned intake, altered signed facts and forged aggregate values cannot admit", () => {
  const { plan, report } = reported(false, true);
  const facts = {
    ...intake,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    programmePlanSha256: admissionPlanSha256(plan),
  };
  assert.equal(assessAdmissions(report, facts, { plan }).roles[0]?.registered.eligible, false);
  const programmeIntake = proofFor(facts);
  assert.equal(
    assessAdmissions(report, { ...facts, corporateIdentityAttached: false }, { plan, programmeIntake }).roles[0]
      ?.registered.eligible,
    false
  );
  for (const variant of [
    { ...report, counts: { ...report.counts, pass: legacyCounts(report).pass + 1 } },
    { ...report, exitCode: 2 as const },
  ]) {
    const decision = fixtureAdmissions(variant, intake, { plan });
    assert.equal(decision.roles[0]?.registered.eligible, false);
    assert.ok(decision.roles[0]?.registered.blockers.some(({ reason }) => reason.includes("trusted plan")));
  }
});

test("the admissions CLI rejects the removed reviewed-residual flags", () => {
  for (const flag of ["--allow-reviewed-residual", "--disallow-reviewed-residual"]) {
    assert.throws(() => runAdmissions(["--report", "report.json", "--intake", "intake.json", flag]), UNKNOWN_OPTION);
  }
});

// Admission levels by kind of report. Registered follows the role's own verdict (Governance §5.2: the suite
// "passed"); Verified is never granted by this code, it only reports readiness for the committee's recommendation.
const HOLDER_RECORD = CORE_RECORDS.find((r) => r.id === "4.6-11");
assert.ok(HOLDER_RECORD && HOLDER_RECORD.level === "must");
const declarations = {
  hostedClientService: { dataHolder: "the app", holdsRecordPayload: false as const, source: "test declaration" },
};
// The app's own pass must be on a duty the declaration leaves with the app: a pass on a duty the service holds
// names no part the suite assessed, so it is not the app's own pass.
const OWN_RECORD = CORE_RECORDS.find(
  (r) =>
    r.role === "client" && r.level === "must" && r.evidenceMethod === "exchange" && !declarationFor(r, declarations)
);
assert.ok(OWN_RECORD);
const ownRequired = { caseId: "executed", requirement: OWN_RECORD };
const otherPartyPacket = (withOwnPass: boolean) => {
  const records = withOwnPass ? [ownRequired.requirement, HOLDER_RECORD] : [HOLDER_RECORD];
  const plan = buildAssessmentPlan({
    roles: ["client"],
    cases: withOwnPass ? [ownRequired] : [],
    records,
    declarations,
  });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: withOwnPass
      ? [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }]
      : [],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  return { report, plan };
};

test("level by report kind: one observed failure blocks Registered and is cited", () => {
  const plan = buildAssessmentPlan({ roles: ["client"], cases: [required], records: [required.requirement] });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: [
      { caseId: "executed", outcome: "fail", detail: "wrong", evidence: [{ source: "fixture", observation: "wrong" }] },
    ],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const decision = fixtureAdmissions(report, intake, { plan });
  assert.equal(decision.roles[0]?.registered.eligible, false);
  assert.ok(
    decision.roles[0]?.registered.blockers.some(({ requirementIds }) => requirementIds.includes(EXEC_RECORD.id))
  );
  assert.equal(decision.roles[0]?.verified.eligibleForRecommendation, false);
});

test("level by report kind: another party's duty neither blocks Registered nor counts as a pass, and is listed", () => {
  const withOwn = otherPartyPacket(true);
  assert.equal(
    legacyRecord(withOwn.report.records.find(({ record }) => record.id === HOLDER_RECORD.id)).outcome,
    "other-party"
  );
  const decision = fixtureAdmissions(withOwn.report, intake, { plan: withOwn.plan });
  assert.equal(decision.roles[0]?.registered.eligible, true);
  assert.deepEqual(decision.roles[0]?.otherPartyRecords, [HOLDER_RECORD.id]);
  assert.equal(decision.roles[0]?.verified.eligible, false);
  // A role whose every required duty is another party's has no pass of its own: not eligible.
  const onlyTheirs = otherPartyPacket(false);
  const none = fixtureAdmissions(onlyTheirs.report, intake, { plan: onlyTheirs.plan });
  assert.equal(none.roles[0]?.registered.eligible, false);
  assert.deepEqual(none.roles[0]?.otherPartyRecords, [HOLDER_RECORD.id]);
  // The declaration counts only through the maintainer-bound plan: against the undeclared plan the rows differ.
  const plain = buildAssessmentPlan({
    roles: ["client"],
    cases: [ownRequired],
    records: [ownRequired.requirement, HOLDER_RECORD],
  });
  const unbound = fixtureAdmissions(withOwn.report, intake, { plan: plain });
  assert.equal(unbound.roles[0]?.registered.eligible, false);
});

test("level by report kind: missing signed statements are pending, not failed, and not eligible", () => {
  const packet = reported(true, true);
  const decision = fixtureAdmissions(packet.report, intake, { plan: packet.plan });
  const [role] = decision.roles;
  assert.equal(role?.registered.eligible, false);
  const pending = role?.registered.blockers.find(({ reason }) => reason.startsWith("Pending, not failed"));
  assert.deepEqual(pending?.requirementIds, [SIGNED_RECORD.id]);
  assert.ok(!role?.registered.blockers.some(({ reason }) => reason.includes("absent or does not pass")));
  assert.equal(role?.verified.eligible, false);
});

// A target declaration that shows a record's Core condition false completes the record for Registered, as the
// report's exit code already does (ISO 9646 capability-statement deselection). It stands only when it cites the
// record's own Core condition with sourced evidence and no observation of the record contradicts it.
const CONDITIONAL_RECORD = CORE_RECORDS.find((r) => r.id === "7.21-7");
assert.ok(CONDITIONAL_RECORD && CONDITIONAL_RECORD.trigger.kind === "core-condition");
const conditionalCase = { caseId: "conditional", requirement: CONDITIONAL_RECORD };
const conditionalTrigger = CONDITIONAL_RECORD.trigger;
const inapplicableDeclaration = (condition = conditionalTrigger.condition, source = "the maker's declaration") => ({
  inapplicable: [
    {
      recordId: CONDITIONAL_RECORD.id,
      condition: { coreLine: conditionalTrigger.coreLine, condition },
      evidence: [{ source, observation: "The target never takes the action the condition names." }] as const,
    },
  ],
});
const declaredPacket = (
  declaration: NonNullable<Parameters<typeof buildAssessmentPlan>[0]["declarations"]>,
  conditionalResults: readonly Parameters<typeof assessPlan>[0]["results"][number][]
) => {
  const plan = buildAssessmentPlan({
    roles: ["client"],
    cases: [required, conditionalCase],
    records: [required.requirement, CONDITIONAL_RECORD],
    declarations: declaration,
  });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: [
      { caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] },
      ...conditionalResults,
    ],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  return { report, plan };
};
const unresolvedConditional = {
  caseId: "conditional",
  outcome: "not-run" as const,
  reason: typedReason.fixture("app-input", "An input only the app holds"),
};

test("a declared Not applicable that cites the record's Core condition completes it for Registered", () => {
  const packet = declaredPacket(inapplicableDeclaration(), [unresolvedConditional]);
  const row = packet.report.records.find(({ record }) => record.id === CONDITIONAL_RECORD.id);
  assert.equal(row?.state, "not-applicable");
  assert.ok(row?.state === "not-applicable" && "shownBy" in row.basis && row.basis.shownBy === "declaration");
  const decision = fixtureAdmissions(packet.report, intake, { plan: packet.plan });
  assert.equal(decision.roles[0]?.registered.eligible, true);
  assert.equal(decision.roles[0]?.verified.eligible, false);
});

test("a declared Not applicable for another condition, or without a source, does not complete the record", () => {
  for (const declaration of [inapplicableDeclaration("Another condition."), inapplicableDeclaration(undefined, " ")]) {
    const packet = declaredPacket(declaration, [unresolvedConditional]);
    const decision = fixtureAdmissions(packet.report, intake, { plan: packet.plan });
    assert.equal(decision.roles[0]?.registered.eligible, false);
    assert.ok(
      decision.roles[0]?.registered.blockers.some(({ requirementIds }) =>
        requirementIds.includes(CONDITIONAL_RECORD.id)
      )
    );
  }
});

test("a declared Not applicable counts only through the maintainer-bound plan", () => {
  const packet = declaredPacket(inapplicableDeclaration(), [unresolvedConditional]);
  const undeclared = buildAssessmentPlan({
    roles: ["client"],
    cases: [required, conditionalCase],
    records: [required.requirement, CONDITIONAL_RECORD],
  });
  const decision = fixtureAdmissions(packet.report, intake, { plan: undeclared });
  assert.equal(decision.roles[0]?.registered.eligible, false);
});

test("a declared Not applicable never overrides an observation of the record", () => {
  const observedFailure = declaredPacket(inapplicableDeclaration(), [
    {
      caseId: "conditional",
      outcome: "fail",
      detail: "The duty was broken.",
      evidence: [{ source: "fixture", observation: "The target took the action." }],
    },
  ]);
  const failed = fixtureAdmissions(observedFailure.report, intake, { plan: observedFailure.plan });
  assert.equal(failed.roles[0]?.registered.eligible, false);
  // A record with two cases, one observed and one unresolved, keeps the observation: the declaration does not hide it.
  const second = { caseId: "second", requirement: CONDITIONAL_RECORD };
  const plan = buildAssessmentPlan({
    roles: ["client"],
    cases: [required, conditionalCase, second],
    records: [required.requirement, CONDITIONAL_RECORD],
    declarations: inapplicableDeclaration(),
  });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: [
      { caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] },
      { caseId: "conditional", outcome: "pass", evidence: [{ source: "fixture", observation: "observed" }] },
      { ...unresolvedConditional, caseId: "second" },
    ],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const mixed = fixtureAdmissions(report, intake, { plan });
  assert.equal(mixed.roles[0]?.registered.eligible, false);
});

// GOVERNANCE.md: results are published with the register entry, so the check must give the same standing on the public
// view. The public view withholds private source citations; a declared Not applicable must still count as the record's own.
const citedDeclaration = {
  inapplicable: [
    {
      recordId: CONDITIONAL_RECORD.id,
      condition: { coreLine: conditionalTrigger.coreLine, condition: conditionalTrigger.condition },
      evidence: [
        {
          source: "packages/server/src/routes/pdpp-records.ts:64",
          observation: "The route takes no such input (src/routes/pdpp-records.ts:70).",
        },
      ] as const,
    },
  ],
};

test("a declared Not applicable keeps its standing on the public view, which carries no source citation", () => {
  const packet = declaredPacket(citedDeclaration, [unresolvedConditional]);
  const view = publicAssessmentReport(packet.report);
  const shown = view.records.find(({ record }) => record.id === CONDITIONAL_RECORD.id);
  assert.ok(shown?.state === "not-applicable" && "evidence" in shown.basis);
  assert.ok(JSON.stringify(view.records).includes("[code reference withheld]"));
  assert.ok(!SOURCE_CITATION.test(JSON.stringify(view)));
  assert.ok(shown.basis.evidence.every(({ source }) => source.trim() !== ""));
  const full = fixtureAdmissions(packet.report, intake, { plan: packet.plan });
  const publicView = fixtureAdmissions(view, intake, { plan: packet.plan });
  assert.equal(full.roles[0]?.registered.eligible, true);
  assert.equal(publicView.roles[0]?.registered.eligible, true);
  assert.deepEqual(publicView.roles[0]?.registered.blockers, full.roles[0]?.registered.blockers);
});

test("the public view of a declared Not applicable still fails when its evidence or the plan's declaration differs", () => {
  const packet = declaredPacket(citedDeclaration, [unresolvedConditional]);
  const view = publicAssessmentReport(packet.report);
  const altered = {
    ...view,
    records: view.records.map((row) =>
      row.state === "not-applicable" && "evidence" in row.basis
        ? {
            ...row,
            basis: {
              ...row.basis,
              evidence: [{ ...row.basis.evidence[0], observation: "The target never needs the action." }] as const,
            },
          }
        : row
    ),
  };
  const tampered = fixtureAdmissions(altered, intake, { plan: packet.plan });
  assert.equal(tampered.roles[0]?.registered.eligible, false);
  // A private report whose evidence was rewritten to the public form is not the declaration either way round.
  const otherPlan = declaredPacket(
    {
      inapplicable: [
        {
          recordId: CONDITIONAL_RECORD.id,
          condition: { coreLine: conditionalTrigger.coreLine, condition: conditionalTrigger.condition },
          evidence: [{ source: "another/place.ts:1", observation: "Other." }] as const,
        },
      ],
    },
    [unresolvedConditional]
  ).plan;
  const wrongPlan = fixtureAdmissions(view, intake, { plan: otherPlan });
  assert.equal(wrongPlan.roles[0]?.registered.eligible, false);
});

test("a record the not-tested list holds out does not block admission, and the output names it", () => {
  const AS_RECORD = CORE_RECORDS.find(
    (r) => r.role === "authorization-server" && r.level === "must" && r.evidenceMethod === "exchange"
  );
  const listed = ["7-1382-4", "P3-5"].map((id) => CORE_RECORDS.find((r) => r.id === id));
  assert.ok(AS_RECORD && listed.every((r) => r?.level === "normative-statement"));
  const records = [AS_RECORD, ...listed.flatMap((r) => (r ? [r] : []))];
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [{ caseId: "executed", requirement: AS_RECORD }],
    records,
  });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const asIntake = { ...intake, roles: ["authorization-server"] as IntakeFacts["roles"] };
  const decision = fixtureAdmissions(report, asIntake, { plan });
  const [role] = decision.roles;
  assert.equal(role?.registered.eligible, true);
  assert.equal(role?.excluded.count, 2);
  assert.deepEqual(
    role?.excluded.records.map(({ id }) => id),
    ["7-1382-4", "P3-5"]
  );
  for (const row of role?.excluded.records ?? []) {
    assert.equal(row.quote, CORE_RECORDS.find((r) => r.id === row.id)?.text);
    assert.ok(row.reason.length > 0);
  }
  assert.deepEqual(excludedSummary(decision), ["excluded: 2 (authorization-server) 7-1382-4, P3-5"]);
  // The same record without a not-tested entry is a required record nothing decided: admission blocks on it.
  const bare = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [{ caseId: "executed", requirement: AS_RECORD }],
    records,
    notTested: [],
  });
  const bareReport = assessPlan({
    subject: report.subject,
    plan: bare,
    results: [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const blocked = fixtureAdmissions(bareReport, asIntake, { plan: bare });
  assert.equal(blocked.roles[0]?.registered.eligible, false);
  assert.equal(blocked.roles[0]?.excluded.count, 0);
});

// 8.0-1 (Core 1951) stands for admission as its required Section 8 members do. A member closed by a statement counts only
// through the signing step: unsigned, the aggregate is pending with it; screened and signed, the aggregate is the subject's.
test("the Section 8 aggregate counts a statement-closed member only when its statement is screened", () => {
  const observed = CORE_RECORDS.find(({ id }) => id === "8.L1957a");
  const aggregate = CORE_RECORDS.find(({ id }) => id === "8.0-1");
  const member = CORE_RECORDS.find(({ id }) => id === "8.3-15");
  assert.ok(observed && aggregate && member);
  const slot = { ...member, evidenceMethod: "signed-statement" as const };
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    cases: [{ caseId: "observed", requirement: observed }],
    records: [aggregate, observed, slot],
  });
  const report = assessPlan({
    subject: { id: "rs", version: "1", limits: [] },
    plan,
    results: [{ caseId: "observed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const row = report.records.find(({ record }) => record.id === "8.0-1");
  assert.equal(row?.state === "selected" && row.verdict, "not-run");
  const signer = generateKeyPairSync("ed25519"),
    reviewer = generateKeyPairSync("ed25519");
  const pins = { party: { id: "rs" }, artifactSha256: ["b".repeat(64)], configSha256: "c".repeat(64) };
  const rsIntake = {
    ...intake,
    roles: ["resource-server"] as const,
    reportSubjectId: "rs",
    reportSubjectSha256: subjectSha256(pins),
  };
  const fields = {
    signer: "rs",
    reviewer: "committee",
    kind: "reviewed" as const,
    statement: "Exact residual duty.",
    requirementIds: [slot.id],
    subjectSha256: subjectSha256(pins),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2026-12-20T00:00:00Z",
  };
  const statement: AttestedStatement = {
    ...fields,
    signature: sign(null, Buffer.from(statementPayload(fields)), signer.privateKey).toString("base64"),
    reviewSignature: sign(null, Buffer.from(reviewPayload(fields)), reviewer.privateKey).toString("base64"),
  };
  const context = {
    now: new Date("2026-12-01T00:00:00Z"),
    revokedStatementSha256: new Set<string>(),
    subject: pins,
    verifier: ed25519Verifier(
      { rs: signer.publicKey.export({ type: "spki", format: "pem" }).toString() },
      { committee: reviewer.publicKey.export({ type: "spki", format: "pem" }).toString() }
    ),
  };
  const blockersNaming = (decision: ReturnType<typeof assessAdmissions>, id: string) =>
    decision.roles[0]?.registered.blockers.filter(({ requirementIds }) => requirementIds.includes(id)) ?? [];
  const unsigned = fixtureAdmissions(report, rsIntake, { plan });
  const pending = blockersNaming(unsigned, "8.0-1");
  assert.ok(pending.length > 0, "an unsigned statement slot leaves the aggregate open");
  assert.ok(pending.every(({ reason }) => reason.startsWith("Pending, not failed")), JSON.stringify(pending));
  const signed = fixtureAdmissions(report, rsIntake, { plan, statements: [statement], context });
  assert.deepEqual(blockersNaming(signed, slot.id), []);
  assert.deepEqual(blockersNaming(signed, "8.0-1"), [], JSON.stringify(signed.roles[0]?.registered.blockers));
});

test("admissions cites only exact missing sampled deadline and owner-ending records", () => {
  const { plan, report } = admissionsBoundaryFixture();
  const result = fixtureAdmissions(report, { ...intake, roles: ["authorization-server", "resource-server"] }, { plan });
  const ids = result.roles.flatMap(({ role, registered }) =>
    registered.blockers
      .filter(({ item }) => item === "6a")
      .flatMap(({ requirementIds }) => requirementIds.map((id) => `${role}/${id}`))
  );
  assert.deepEqual(ids, ["authorization-server/7.15-4", "resource-server/8.15-8"]);
});
