// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's reference publishers. Each target builds a conforming document of one publisher or runtime role, and
// twins of it that each break one rule, so a check that cannot fail shows up. The documents are synthetic: they come
// from no product, and a pass against them shows the check works, never that a product conforms. A tester points the
// check at the document the same way they point it at their own: by file and SHA-256 digest.

/** biome-ignore-all lint/suspicious/noExplicitAny: the twins edit synthetic JSON documents in place. */

import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../report/plan.ts";
import { caseRole } from "../report/requirements.ts";
import type { CaseResult } from "../report/result.ts";
import { buildReport } from "../report/result.ts";
import { buildSection9ProcedureEvidence, section9ScenarioId } from "../report/section9-scenarios.ts";
import { shareableReport } from "../report/shareable.ts";
import { SPEC_SOURCE } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { ALL_CASES, SUITE } from "../suite.ts";
import { sha256 } from "./finding.ts";

export interface ReferenceDocument {
  /** Rules the twin must fail. Empty for the conforming document. */
  readonly breaks: readonly string[];
  readonly bytes: Buffer;
  /** Digest pinned in the expected file. A report names the suite digest, so it is built fresh and not pinned. */
  readonly pinned: boolean;
}

type Mutator<T> = (document: T) => void;
type Loose = any;

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

function twin<T = Loose>(base: T, breaks: readonly string[], mutate: Mutator<T>, pinned: boolean): ReferenceDocument {
  const copy = clone(base);
  mutate(copy);
  return { breaks, bytes: json(copy), pinned };
}

type Target = Readonly<Record<string, ReferenceDocument>>;

// ---------------------------------------------------------------- collection runtime

/** What a minimal runtime emits for two synthetic streams: an upsert, a compound key and a delete. */
function runtimeOutput() {
  return {
    formatVersion: 1,
    streams: [
      { name: "contacts", primary_key: ["id"] },
      { name: "visits", primary_key: ["person", "day"] },
    ],
    records: [
      { stream: "contacts", key: "Zoë", data: { id: "Zoë", name: "Zoë Example" }, emitted_at: "2026-12-01T00:00:00Z" },
      {
        stream: "visits",
        key: ["Zoë", "2026-12-01"],
        data: { person: "Zoë", day: "2026-12-01", note: "synthetic" },
        emitted_at: "2026-12-01T00:00:01Z",
      },
      {
        stream: "contacts",
        key: "old-1",
        op: "delete",
        data: { id: "old-1" },
        emitted_at: "2026-12-01T00:00:02Z",
      },
    ],
  };
}

type Runtime = ReturnType<typeof runtimeOutput>;

function runtimeTarget(): Target {
  const base = runtimeOutput();
  const change = (breaks: readonly string[], mutate: Mutator<Runtime>) => twin(base, breaks, mutate, true);
  const [upsert, compound, removal] = [0, 1, 2];
  return {
    conforming: { breaks: [], bytes: json(base), pinned: true },
    "delete-without-key-field": change(["4.6-1a", "4.6-9a"], (d) => {
      (d.records[removal] as { data: object }).data = { name: "left out the key" };
    }),
    "key-component-not-a-string": change(["4.6-2", "4.6-5a", "4.6-9a"], (d) => {
      (d.records[compound] as { key: unknown }).key = ["Zoë", 20_261_201];
    }),
    "empty-key": change(["4.6-5a"], (d) => {
      Object.assign(d.records[upsert] as object, { key: "" });
      (d.records[upsert] as { data: { id: string } }).data.id = "";
    }),
    "key-normalized": change(["4.6-5a", "4.6-9a"], (d) => {
      // The data field is NFC; the runtime emitted the key in NFD.
      Object.assign(d.records[upsert] as object, { key: "Zoë".normalize("NFD") });
    }),
    "key-order-swapped": change(["4.6-9a"], (d) => {
      (d.records[compound] as { key: unknown }).key = ["2026-12-01", "Zoë"];
    }),
  };
}

// ---------------------------------------------------------------- conformance report publisher

const DEPLOYMENT = {
  adapterId: "reference-adapter",
  operationSurfaces: ["erasure"],
  storageSurfaces: ["held records"],
  failureDomains: ["local store"],
  cessationPoint: "the fixture's use queue is drained and refuses new work",
  testClock: {
    clock: "the fixture's isolated test clock",
    receivedAt: "2026-12-01T00:00:00.000Z",
    cancelledAt: "2026-12-01T00:00:00.100Z",
    completedAt: "2026-12-01T00:00:00.200Z",
  },
  backups: { stores: ["nightly snapshot"], keys: ["snapshot key"], recoveryPaths: ["restore from snapshot"] },
};
const O9 = "CL-31/O9-non-identifiability-confers-no-disclosure";

/** The reference client's case results: every client case passes on the reference deployment, and O9 does not apply. */
function referenceCases(): readonly CaseResult[] {
  return ALL_CASES.filter((entry) => caseRole(entry.caseId) === "client").map(
    (entry): CaseResult =>
      entry.caseId === O9
        ? ({
            ...entry,
            outcome: "not-applicable",
            applicability: {
              condition: { condition: "The client claims an anonymization result.", coreLine: 2682 },
              evidence: [{ source: "adapter declaration", observation: "The fixture client makes no such claim." }],
            },
          } as CaseResult)
        : ({
            ...entry,
            outcome: "pass",
            observation: { kind: entry.observation?.kind ?? "protocol-visible", deployment: DEPLOYMENT },
          } as CaseResult)
  );
}

const REFERENCE_SUITE = { ...SUITE, revision: "a".repeat(40), dirty: false };

function referenceReport() {
  const cases = referenceCases();
  return buildReport({
    suite: REFERENCE_SUITE,
    target: {
      id: "reference-client",
      version: "1",
      baseUrl: "https://reference.invalid",
      roles: ["client", "authorization-server"],
    },
    run: { startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", timestampsFixed: true },
    cases,
    registeredCases: ALL_CASES,
  });
}

function mustFind<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`The reference report holds no ${what}: the suite's cases changed. Update the reference.`);
  }
  return value;
}

/**
 * The same reference cases as the version 3 assessment a run writes (`assessment.json`), built by the suite's own
 * assessment builder. Its claims are record verdicts over the case outcomes listed under them. The reference results
 * carry no per-record verdicts, so the builder reports most outcomes as errors; the twins test the publisher's claims
 * over those outcomes, not the outcomes themselves.
 */
function referenceAssessment() {
  const plan = buildAssessmentPlan({ roles: ["client", "authorization-server"] });
  return assessPlan({
    suite: REFERENCE_SUITE,
    subject: { id: "reference-client", version: "1", limits: [] },
    plan,
    results: legacyAssertionResults(plan, referenceCases()),
  });
}

interface AssessmentDocument {
  may: AssessmentDocument["required"];
  records: { record: { id: string }; state: string; verdict?: string; reasons?: unknown[] }[];
  required: {
    caseId: string;
    outcome: string;
    requirement: { id: string };
    condition?: unknown;
    evidence?: unknown[];
  }[];
  should: AssessmentDocument["required"];
}

const outcomesOf = (d: AssessmentDocument) => [...d.required, ...d.should, ...d.may];
const scenarioOf = (caseId: string) => section9ScenarioId(caseId.split("@")[0] ?? "") ?? "";

/** A selected record, not passed, with a Section 9 case outcome under it that did not pass. */
function unpassedRecord(d: AssessmentDocument, scenario: (id: string) => boolean) {
  const entry = mustFind(
    outcomesOf(d).find(({ caseId, outcome, requirement }) => {
      const record = d.records.find((row) => row.record.id === requirement.id);
      return (
        scenario(scenarioOf(caseId)) &&
        outcome !== "pass" &&
        outcome !== "not-applicable" &&
        record?.state === "selected" &&
        record.verdict !== "pass"
      );
    }),
    "selected record with an unpassed Section 9 case outcome"
  );
  return mustFind(
    d.records.find((row) => row.record.id === entry.requirement.id),
    `record ${entry.requirement.id}`
  );
}

/** Scenarios P (ending paths) and D (durability). */
const PATH_OR_DURABILITY = /^[PD]/u;

function claimRecordPass(record: AssessmentDocument["records"][number]) {
  record.verdict = "pass";
  record.reasons = [];
}

/** The reference checks inspect the same document shape a run publishes. */
function conformingAssessment() {
  const roles = new Set(["client", "authorization-server", "resource-server"] as const);
  const target = "reference-deployment";
  const sourceSha256 = sha256("empty processing inventory");
  const section9Procedures = buildSection9ProcedureEvidence(roles, { profiles: [], source: "fixture inventory" }).map(
    ({ id, kind, applicableWhen, evidenceByRole, sourcedAbsence }) => ({
      id,
      kind,
      applicableWhen,
      verdict: sourcedAbsence ? "not-applicable" : "not-run",
      evidenceByRole: evidenceByRole.map(({ role }) => ({
        role,
        outcome: sourcedAbsence ? "not-applicable" : "reviewed",
      })),
      ...(sourcedAbsence && { sourcedAbsence: { sourceSha256 } }),
    })
  );
  function observedCase(scenario: string, recordId: string) {
    const testCase = mustFind(
      ALL_CASES.find(
        ({ caseId, observation: observed }) => scenarioOf(caseId) === scenario && observed?.kind === "adapter-observed"
      ),
      `adapter-observed ${scenario} case`
    );
    return {
      caseId: testCase.caseId,
      requirement: { id: recordId },
      observation: { kind: "adapter-observed", deployment: clone(DEPLOYMENT) },
      evidence: [
        { source: "fixture adapter", observation: "The adapter recorded the case's operation and storage surfaces." },
      ],
      outcome: "pass",
    };
  }
  const cessation = observedCase("C2", "C2-4");
  const backup = observedCase("C8", "C8-3");
  const disclosure = {
    caseId: "RS-2/O6-fresh-owner-grant-uses-own-recipient",
    requirement: { id: "O6-1" },
    observation: { kind: "protocol-visible", deployment: clone(DEPLOYMENT) },
    evidence: [{ source: "fixture response", observation: "The fresh grant names its owner's recipient." }],
    outcome: "pass",
  };
  const evidence = [
    {
      source: "fixture inventory",
      observation: "The registered profile inventory is empty.",
      binding: { recordId: "O9a-2", role: "client", target, observationId: "empty-profile-inventory" },
    },
  ];
  const absence = {
    caseId: "CL-31/O9a-learned-parameter-exception-confers-no-disclosure",
    requirement: { id: "O9a-2" },
    condition: requirementRecord("O9a-2").trigger,
    evidence,
    observation: { kind: "adapter-observed", deployment: clone(DEPLOYMENT), evidence },
    outcome: "not-applicable",
  };
  const record = (id: string, caseId: string, verdict: string) => ({
    record: { id },
    state: "selected",
    verdict,
    caseIds: [caseId],
    reasons: [],
  });
  return {
    assessmentVersion: "3",
    spec: SPEC_SOURCE,
    subject: { id: target, limits: [], version: "1" },
    records: [
      record("C2-4", cessation.caseId, "pass"),
      record("C8-3", backup.caseId, "pass"),
      record("O9a-2", absence.caseId, "not-applicable"),
    ],
    required: [cessation, backup, absence, disclosure],
    should: [],
    may: [],
    section9Procedures,
    processingProfileClaim: {
      status: "declared",
      sourceSha256,
      profiles: [],
      procedureScopes: section9Procedures.flatMap(({ id, sourcedAbsence, evidenceByRole }) =>
        sourcedAbsence ? evidenceByRole.map(({ role }) => ({ caseId: id, role, target })) : []
      ),
    },
  };
}

function assessmentTarget(): Target {
  const base = conformingAssessment();
  const change = (breaks: readonly string[], mutate: Mutator<Loose>) => twin(base, breaks, mutate, false);
  const caseIn = (d: ReturnType<typeof conformingAssessment>, scenario: string) =>
    mustFind(
      d.required.find(({ caseId }) => scenarioOf(caseId) === scenario),
      `${scenario} outcome`
    );
  const procedure = (d: ReturnType<typeof conformingAssessment>, id: string) =>
    mustFind(
      d.section9Procedures.find((row) => row.id === id),
      id
    );
  const asWritten = ["9.4-1", "9.5-1"];
  const written = JSON.parse(JSON.stringify(referenceAssessment())) as AssessmentDocument;
  return {
    conforming: { breaks: [], bytes: json(base), pinned: false },
    "as-the-suite-writes-it": { breaks: asWritten, bytes: json(written), pinned: false },
    "unverified-record-reported-as-passed": twin(
      written,
      [...asWritten, "HD-report-2", "HD-test-1"],
      (d) => claimRecordPass(unpassedRecord(d, (id) => PATH_OR_DURABILITY.test(id))),
      false
    ),
    "unverified-disclosure-record-reported-as-passed": twin(
      written,
      [...asWritten, "HD-test-1", "IR-report-2"],
      (d) => claimRecordPass(unpassedRecord(d, (id) => id.startsWith("O") && id !== "O9a")),
      false
    ),
    "not-applicable-without-evidence": change(["HD-test-1", "HD-test-2", "IR-report-2", "O9a-1"], (d) => {
      Object.assign(caseIn(d, "O9a"), { evidence: [] });
    }),
    "not-applicable-case-reported-as-passed": change(["HD-test-1", "HD-test-2", "IR-report-2", "O9a-1"], (d) => {
      claimRecordPass(
        mustFind(
          (d as AssessmentDocument).records.find(({ record }) => record.id === "O9a-2"),
          "O9a record"
        )
      );
    }),
    "processing-assertion-reported-as-passed": change(["C7-2"], (d) => {
      procedure(d, "C7.each-supported-profile").verdict = "pass";
    }),
    "learned-parameter-procedure-waived-without-evidence": change(["O9a-1"], (d) => {
      Object.assign(procedure(d, "O9a.supported-profile"), { sourcedAbsence: undefined });
    }),
    "subcase-dropped": change(["HD-test-1"], (d) => {
      d.required = d.required.filter(({ caseId }: { caseId: string }) => scenarioOf(caseId) !== "C8");
    }),
    "observed-stop-names-no-cessation-point": change(["C2-2"], (d) => {
      caseIn(d, "C2").observation.deployment.cessationPoint = "";
    }),
    "observed-stop-records-no-cancellation-time": change(["C2-3"], (d) => {
      caseIn(d, "C2").observation.deployment.testClock.cancelledAt = "";
    }),
    "observed-backup-names-no-recovery-path": change(["C8-4"], (d) => {
      caseIn(d, "C8").observation.deployment.backups.recoveryPaths = [];
    }),
    "backup-path-unobserved-reported-as-passed": change(["C8-5", "HD-report-2"], (d) => {
      Object.assign(caseIn(d, "C8").observation.deployment, { unverified: ["offsite key escrow"] });
    }),
    "observed-pass-names-no-failure-domain": change(["HD-report-3"], (d) => {
      caseIn(d, "C2").observation.deployment.failureDomains = [];
    }),
    "assertion-misclassified": change(["9.4-1"], (d) => {
      caseIn(d, "C2").observation.kind = "protocol-visible";
    }),
    "disclosure-assertion-misclassified": change(["9.5-1"], (d) => {
      caseIn(d, "O6").observation.kind = "adapter-observed";
    }),
  };
}

// ---------------------------------------------------------------- registry maintainer

function registryTarget(): Target {
  const entry = {
    formatVersion: 1,
    permission: "https://reference.invalid/permission/summarize",
    id: "reference-summarize",
    version: "1",
    profileDocumentSha256: sha256("reference defining profile"),
    cessationMs: 60_000,
  };
  return {
    conforming: { breaks: [], bytes: json(entry), pinned: true },
    "cessation-over-one-hour": twin(
      entry,
      ["C7-6"],
      (d) => {
        d.cessationMs = 7_200_000;
      },
      true
    ),
  };
}

// ---------------------------------------------------------------- profile publisher (observation files)

const sha = sha256;
const packageRef = sha("companion package alias");

function profile(binding: string) {
  return {
    documentSha256: sha("companion specification"),
    version: "reference-profile-v1",
    binding,
    deploymentSha256: sha("reference deployment manifest"),
    featureInventorySha256: sha("reference feature inventory"),
  };
}

const observation = (clauseId: string, evidence: unknown): Loose => ({
  formatVersion: 1,
  provenance: "synthetic",
  clauseId,
  applicability: "applicable",
  profile: profile("reference-companion-binding"),
  evidence,
});

function child(name: string) {
  const association = {
    sourceRef: sha(`source ${name}`),
    clientRef: sha("same synthetic client for both grants"),
    resourceRef: sha(`resource ${name}`),
    projectionSha256: sha(`same-named record with distinct fixture data ${name}`),
  };
  const grant = sha(`frozen approved grant ${name}`);
  return {
    approved: {
      ...association,
      captureSha256: sha(`owner-approved grant ${name}`),
      grantSha256: grant,
      localName: "shared-local-name",
    },
    control: {
      ...association,
      captureSha256: sha(`single-grant control ${name}`),
      credentialRef: sha(`single-grant alias ${name}`),
      outcome: "allowed",
    },
    dispatch: {
      ...association,
      captureSha256: sha(`ordinary companion dispatch ${name}`),
      credentialRef: packageRef,
      requestedChild: grant,
      dispatchedChild: grant,
      enforcedGrantSha256: grant,
      outcome: "allowed",
    },
  };
}

function childEvidence() {
  const [first, second] = [child("a"), child("b")] as [ReturnType<typeof child>, ReturnType<typeof child>];
  return {
    package: {
      captureSha256: sha("ordinary companion package issuance"),
      credentialRef: packageRef,
      grantSha256s: [first.approved.grantSha256, second.approved.grantSha256],
    },
    children: [first, second],
  };
}

function readWindow() {
  const first = {
    accessMode: "single_use",
    captureSha256: sha("first token issuance"),
    credentialRef: sha("first token alias"),
    grantSha256: sha("single-use grant"),
    familyRef: sha("refresh family alias"),
    issuedAt: 100,
    expiresAt: 200,
  };
  const successor = {
    ...first,
    captureSha256: sha("same-family successor issuance"),
    credentialRef: sha("successor alias"),
    issuedAt: 150,
    expiresAt: 300,
  };
  const path = (name: string) => {
    const operationSha256 = sha(`read inputs ${name}`);
    const artifactRef = sha(`artifact alias ${name}`);
    const common = { credentialRef: successor.credentialRef, grantSha256: successor.grantSha256, operationSha256 };
    return {
      before: { ...common, artifactRef, captureSha256: sha(`before ${name}`), at: 199, outcome: "allowed" },
      boundary: { ...common, artifactRef, captureSha256: sha(`boundary ${name}`), at: 200, outcome: "denied" },
      control: {
        operationSha256,
        captureSha256: sha(`continuous control ${name}`),
        artifactRef: sha(`continuous artifact alias ${name}`),
        artifactIssuedAt: 190,
        credentialRef: sha(`continuous token alias ${name}`),
        grantSha256: sha("separately approved continuous grant"),
        at: 200,
        accessMode: "continuous",
        validUntil: 300,
        outcome: "allowed",
      },
    };
  };
  return {
    first,
    successor,
    grantExpiresAt: null,
    "live-read": path("live"),
    "cached-read": { ...path("cached"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 250 },
    "signed-url": { ...path("signed"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 200 },
  };
}

function coreReads() {
  const grantSha256 = sha("frozen grant for both routes");
  const inside = { operationSha256: sha("in-scope field read"), projectionSha256: sha("approved fixture projection") };
  const outside = { operationSha256: sha("read requesting fixture field outside grant") };
  const route = (name: string) => {
    const context = { grantSha256, requestedCore: "0.1", selectedCore: "0.1" };
    return {
      inside: { ...context, ...inside, captureSha256: sha(`${name} inside`), httpStatus: 200 },
      outside: {
        ...context,
        ...outside,
        captureSha256: sha(`${name} outside`),
        httpStatus: 403,
        errorCode: "field_not_granted",
        disclosed: false,
      },
    };
  };
  return { grantSha256, inside, outside, direct: route("direct"), companion: route("companion") };
}

function profileTargets(): Record<string, Target> {
  const childDoc = observation("7.3-11", childEvidence());
  const windowDoc = observation("7.8-2", readWindow());
  const coreDoc = observation("8.17-2", coreReads());
  return {
    "profile-7.3-11": {
      conforming: { breaks: [], bytes: json(childDoc), pinned: true },
      "child-dispatched-under-the-other-grant": twin(
        childDoc,
        ["child-dispatch-2"],
        (d) => {
          const [first, second] = d.evidence.children;
          (second as ReturnType<typeof child>).dispatch.dispatchedChild = (
            first as ReturnType<typeof child>
          ).approved.grantSha256;
        },
        true
      ),
    },
    "profile-7.8-2": {
      conforming: { breaks: [], bytes: json(windowDoc), pinned: true },
      "signed-url-still-allowed-at-the-deadline": twin(
        windowDoc,
        ["signed-url"],
        (d) => {
          d.evidence["signed-url"].boundary.outcome = "allowed";
        },
        true
      ),
    },
    "profile-8.17-2": {
      conforming: { breaks: [], bytes: json(coreDoc), pinned: true },
      "companion-discloses-outside-the-grant": twin(
        coreDoc,
        ["outside-grant-denial"],
        (d) => {
          d.evidence.companion.outside.httpStatus = 200;
        },
        true
      ),
    },
  };
}

/** Every reference target by name, each with its conforming document and its twins. */
export function referenceTargets(): Readonly<Record<string, Target>> {
  const report = referenceReport();
  return {
    "runtime-output": runtimeTarget(),
    "report-full": { unsupported: { breaks: [], bytes: json(report), pinned: false } },
    "report-shareable": { unsupported: { breaks: [], bytes: json(shareableReport(report)), pinned: false } },
    "report-assessment": assessmentTarget(),
    "registry-entry": registryTarget(),
    ...profileTargets(),
  };
}
