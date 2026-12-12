// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The publisher and collection-runtime checks as registered family cases, so each record they judge is planned and
// counted like any other tested record. Document cases inspect the published content. Only inventory measured
// independently for the run can establish that a deployment condition is absent.

import type { PublisherDocumentsFamily, PublisherProcedureBindings } from "../harness/families/publisher-documents.ts";
import type { FamilyCase, FamilyRunContext, PerRecordOutcomes } from "../harness/runner.ts";
import { stop } from "../harness/stop.ts";
import { inspectProfilePublisherEvidence, parseProfileFeatureInventory } from "../profile-publisher.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { digest as subjectDigest } from "../report/shareable.ts";
import { INPUT, reason, type NeedCode, type Reason } from "../report/verdict.ts";
import type { ExternalClauseActor, Role } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { EVIDENCE_PROFILE_RULES, inspectEvidenceProfile } from "./evidence-profile.ts";
import type { Finding } from "./finding.ts";
import { classificationStatus, InvalidPublisherDocument, object, parseDocument, sha256, text } from "./finding.ts";
import { inspectProcessingProfile, PROCESSING_PROFILE_RULES } from "./processing-profile.ts";
import { inspectRegistryEntry, REGISTRY_ENTRY_RULES } from "./registry-entry.ts";
import { inspectReportVerdicts, REPORT_VERDICT_RULES } from "./report-verdicts.ts";
import { inspectRuntimeRecords, RUNTIME_RECORD_RULES } from "./runtime-records.ts";

type Records = readonly [string, ...string[]];
type Inspection =
  | { readonly source: string; readonly findings: readonly Finding[] }
  | { readonly source: string; readonly invalid: string }
  | { readonly source: string; readonly subjectNeed: Reason<NeedCode> };

/** One finding as the outcome of the record it judges. A pass and a fail name what the check read. */
function outcomeOf(actor: ExternalClauseActor, source: string, finding: Finding | undefined): AssertionOutcome {
  if (!finding) {
    return {
      outcome: "error",
      reason: reason.suiteError(`The ${source} check returned no finding for this record.`),
    };
  }
  const evidence = [{ source, observation: `${finding.rule}: ${finding.reason}` }] as const;
  if (finding.status === "pass") {
    return { outcome: "pass", evidence };
  }
  if (finding.status === "fail") {
    return { outcome: "fail", detail: finding.reason, evidence };
  }
  if (finding.status === "not-applicable") {
    if (finding.condition && finding.evidence) {
      return { outcome: "not-applicable", condition: finding.condition, evidence: finding.evidence };
    }
    return {
      outcome: "not-run",
      reason: missingInventory,
      evidence,
    };
  }
  return {
    outcome: "not-run",
    reason: finding.need ??
      reason.input(INPUT.artifact(actor), `An artefact that shows ${finding.rule}; ${source}: ${finding.reason}`),
    evidence,
  };
}

function absent(records: Records, actor: ExternalClauseActor, what: string): PerRecordOutcomes {
  const missing = reason.input(INPUT.artifact(actor), what);
  return { byRecord: Object.fromEntries(records.map((id) => [id, { outcome: "not-run", reason: missing }])) };
}

/** A registered case over one artefact. `rule` maps a record to the finding's rule id when the two differ. */
export function publisherCase(
  caseId: string,
  records: Records,
  actor: ExternalClauseActor,
  read: (
    family: PublisherDocumentsFamily,
    context?: FamilyRunContext,
    roles?: readonly Role[]
  ) => Promise<Inspection | string>,
  rule: (record: string) => string = (record) => record
): FamilyCase<"publisherDocuments"> {
  return {
    caseId,
    family: "publisherDocuments",
    requirements: records.map(requirementRecord) as unknown as FamilyCase<"publisherDocuments">["requirements"],
    verdict: "per-record",
    async run(family, context, roles) {
      const inspection = await read(family, context, roles);
      if (typeof inspection === "string") {
        return absent(records, actor, inspection);
      }
      const { source } = inspection;
      if ("subjectNeed" in inspection) {
        return {
          byRecord: Object.fromEntries(records.map((id) => [id, unbound(source, inspection.subjectNeed)])),
        };
      }
      if ("invalid" in inspection) {
        return {
          byRecord: Object.fromEntries(
            records.map((id) => [
              id,
              outcomeOf(actor, source, { rule: rule(id), status: "fail", reason: inspection.invalid }),
            ])
          ),
        };
      }
      const byRule = new Map<string, Finding>();
      for (const finding of inspection.findings) {
        if (byRule.has(finding.rule)) {
          throw stop.suiteError(`The ${caseId} check returned a duplicate finding for ${finding.rule}. ${source}.`);
        }
        byRule.set(finding.rule, finding);
      }
      return {
        byRecord: Object.fromEntries(
          records.map((id) => [id, outcomeOf(actor, source, byRule.get(rule(id)))] as const)
        ),
      };
    },
  };
}

const captured = (what: string, bytes: Uint8Array) => `Document evidence from ${what} (SHA-256 ${sha256(bytes)})`;

const missingInventory = reason.input(
  INPUT.publisherIndependentInventoryMissing,
  "Supply an independent deployment inventory measured for this run."
);

function unbound(source: string, need: Reason<NeedCode>): AssertionOutcome {
  return {
    outcome: "not-run",
    reason: { ...need, text: `${need.text} ${source}.` },
    evidence: [{ source, observation: need.text }],
  };
}

function subjectNeed(document: Record<string, unknown>, context: FamilyRunContext | undefined, member?: Member) {
  const published = member === "assessment" || member === "shareableReport";
  const { id, version } = object(
    member === "report" || member === "shareableReport" ? document.target : document.subject
  );
  const { targetId, targetVersion } = context ?? {};
  if (!(text(id) && text(version) && text(targetId) && text(targetVersion))) {
    return reason.input(
      INPUT.publisherSubjectMissing,
      "Supply the subject identity and revision for both the publisher evidence and the run."
    );
  }
  if (
    (id === targetId && version === targetVersion) ||
    (published && id === subjectDigest(targetId) && version === subjectDigest(targetVersion))
  ) {
    return;
  }
  return reason.input(
    INPUT.publisherSubjectMismatch,
    "Supply a document for the subject identity and revision under test."
  );
}

type Member = "assessment" | "report" | "registryEntry" | "runtimeOutput" | "shareableReport";

/** Read the first supplied member, in order, as a JSON document. */
type Inspect = (bytes: Uint8Array, roles?: readonly Role[]) =>
  { findings: readonly Finding[] } | Promise<{ findings: readonly Finding[] }>;

const document =
  (what: string, members: readonly Member[], inspect: Inspect) =>
  async (family: PublisherDocumentsFamily, context?: FamilyRunContext, roles?: readonly Role[]) => {
    const member = members.find((candidate) => family[candidate] !== undefined);
    const bytes = member && family[member];
    if (!bytes) {
      return `The ${what} as published, by exact bytes`;
    }
    const source = captured(what, bytes);
    try {
      const document = parseDocument(bytes);
      const { findings } = await inspect(bytes, roles);
      const need = subjectNeed(document, context, member);
      return need ? { source, subjectNeed: need } : { source, findings };
    } catch (error) {
      if (!(error instanceof InvalidPublisherDocument)) {
        throw error;
      }
      return { source, invalid: error.message };
    }
  };

const REPORT_CLASSIFICATION: Readonly<Record<string, string>> = { "HD-report-1": "9.4-1", "IR-report-1": "9.5-1" };
const PROFILE_OBSERVATION_CLAUSES = ["7.3-11", "7.8-2", "8.17-2"] as const;
const profileObservationCaseId = "publisher/profile-observations";

async function profileApplicabilityOutcome(
  source: string,
  result: ReturnType<typeof inspectProfilePublisherEvidence>,
  context: FamilyRunContext | undefined
): Promise<AssertionOutcome> {
  const { clauseId, profile } = result;
  const { trigger } = requirementRecord(clauseId);
  if (trigger.kind === "unconditional") {
    throw stop.suiteError(`No Core condition to assess for ${clauseId}.`);
  }
  const deploymentSha256 = context?.reviewIdentity?.deploymentSha256;
  const capture = deploymentSha256 && (await context?.captureProfileFeatureInventory?.(clauseId));
  if (!capture) {
    return unbound(source, missingInventory);
  }
  const inventorySha256 = typeof capture.document === "string" ? sha256(capture.document) : undefined;
  const inventorySource = `Measured profile feature inventory (SHA-256 ${inventorySha256 ?? "unavailable"})`;
  if (
    capture.deploymentSha256 !== deploymentSha256 ||
    deploymentSha256 !== profile.deploymentSha256 ||
    typeof capture.binding !== "string" ||
    sha256(capture.binding) !== profile.bindingSha256 ||
    inventorySha256 !== profile.featureInventorySha256
  ) {
    return unbound(
      inventorySource,
      reason.input(
        INPUT.publisherIndependentInventoryMismatch,
        "The independent feature inventory must match this run's deployment and the profile binding and inventory pins."
      )
    );
  }
  if (parseProfileFeatureInventory(capture.document)?.[clauseId] !== false) {
    return unbound(
      inventorySource,
      reason.input(
        INPUT.publisherIndependentInventoryNoAbsence,
        `The independent feature inventory does not establish the Core condition as absent for ${clauseId}.`
      )
    );
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: inventorySource,
        observation: `The measured inventory records the condition for ${clauseId} as absent on deployment SHA-256 ${deploymentSha256}.`,
      },
      {
        source,
        observation: "The observation file's subject, deployment and inventory pins match the run evidence.",
      },
    ],
  };
}

function procedureNeed(
  profile: unknown,
  binding: PublisherProcedureBindings[keyof PublisherProcedureBindings],
  context: FamilyRunContext | undefined
) {
  const need = subjectNeed({ subject: binding?.subject }, context);
  if (need) {
    return need;
  }
  if (profile !== binding?.profile) {
    return reason.input(
      INPUT.publisherSubjectMismatch,
      "Supply the executable selected by the kit for this subject and revision."
    );
  }
  return undefined;
}

function procedureAbsenceClaims(files: PublisherDocumentsFamily["profileObservations"]): readonly Finding[] {
  const need = reason.input(
    INPUT.publisherIndependentInventoryMissing,
    "A document claiming absence leaves this rule open. Supply the bound processing-profile procedure."
  );
  return PROCESSING_PROFILE_RULES.flatMap((rule) => {
    const bytes = files && Object.hasOwn(files, rule) ? files[rule] : undefined;
    if (!bytes) {
      return [];
    }
    try {
      const claim = parseDocument(bytes);
      return claim.clauseId === rule && claim.applicability === "not-applicable"
        ? [{ rule, status: "incomplete", reason: need.text, need }]
        : [];
    } catch (error) {
      if (!(error instanceof InvalidPublisherDocument)) {
        throw error;
      }
      return [];
    }
  });
}

async function profileObservationOutcome(
  clause: string,
  bytes: Uint8Array | undefined,
  context?: FamilyRunContext
): Promise<AssertionOutcome> {
  const actor = "profile-publisher";
  if (bytes === undefined) {
    return {
      outcome: "not-run",
      reason: reason.input(INPUT.artifact(actor), `The profile publisher's observation file for ${clause}`),
    };
  }
  const source = captured(`observation file for ${clause}`, bytes);
  try {
    const document = parseDocument(bytes);
    const result = inspectProfilePublisherEvidence(bytes);
    if (result.clauseId !== clause) {
      throw new InvalidPublisherDocument("The observation file names a different clause.");
    }
    // Malformed evidence is a document failure even before the supplied subject can be compared.
    const need = result.malformedEvidence ? undefined : subjectNeed(document, context);
    if (need) {
      return unbound(source, need);
    }
    if (result.requiresIndependentInventory) {
      return profileApplicabilityOutcome(source, result, context);
    }
    return outcomeOf(actor, source, {
      rule: clause,
      status: result.status,
      reason: result.malformedEvidence
        ? result.findings.map(({ reason }) => reason).join("; ")
        : result.findings.map(({ check, status, reason: detail }) => `${check} ${status}: ${detail}`).join("; "),
    });
  } catch (error) {
    if (!(error instanceof InvalidPublisherDocument)) {
      throw error;
    }
    return outcomeOf(actor, source, { rule: clause, status: "fail", reason: error.message });
  }
}

export const PUBLISHER_DOCUMENT_CASES: readonly FamilyCase<"publisherDocuments">[] = [
  publisherCase(
    "publisher/runtime-record-envelope",
    RUNTIME_RECORD_RULES as unknown as Records,
    "collection-runtime",
    document("runtime output", ["runtimeOutput"], inspectRuntimeRecords)
  ),
  publisherCase(
    "publisher/report-classification",
    ["HD-report-1", "IR-report-1"],
    "conformance-report-publisher",
    document("shareable conformance report or assessment", ["shareableReport", "assessment"], async (bytes, roles) => {
      // Loaded only when a report is read, after every module has loaded: the classification check reads the suite's
      // case list, which reads this registry.
      // biome-ignore lint/suspicious/noImportCycles: a dynamic import that runs only after the registry has loaded.
      const { inspectReportClassification } = await import("../report/classification.ts");
      const { checks } = inspectReportClassification(bytes, roles);
      if (checks.some(({ clauseId }) => clauseId === "migrated-legacy-assessment")) {
        throw new InvalidPublisherDocument("Supply a shareable report or assessment with Section 9 observations.");
      }
      return {
        findings: checks.map(({ clauseId, status, invalid }) => ({
          rule: clauseId,
          status: classificationStatus(status),
          reason: invalid.length ? `misclassified-or-unclassified: ${invalid.join(", ")}` : status,
        })),
      };
    }),
    (record) => REPORT_CLASSIFICATION[record] ?? record
  ),
  publisherCase(
    "publisher/report-verdicts",
    REPORT_VERDICT_RULES as unknown as Records,
    "conformance-report-publisher",
    document("conformance report", ["report", "shareableReport", "assessment"], inspectReportVerdicts)
  ),
  publisherCase(
    "publisher/registry-entry-cessation",
    REGISTRY_ENTRY_RULES as unknown as Records,
    "registry-maintainer",
    document("registry entry", ["registryEntry"], inspectRegistryEntry)
  ),
  {
    caseId: profileObservationCaseId,
    family: "publisherDocuments",
    requirements: PROFILE_OBSERVATION_CLAUSES.map(
      requirementRecord
    ) as unknown as FamilyCase<"publisherDocuments">["requirements"],
    verdict: "per-record",
    async run(family, context) {
      const files = family.profileObservations ?? {};
      const byRecord = Object.fromEntries(
        await Promise.all(
          PROFILE_OBSERVATION_CLAUSES.map(async (clause) => [
            clause,
            await profileObservationOutcome(clause, Object.hasOwn(files, clause) ? files[clause] : undefined, context),
          ] as const)
        )
      );
      const suiteErrors = Object.entries(files)
        .filter(([clause]) => ![...PROFILE_OBSERVATION_CLAUSES, ...PROCESSING_PROFILE_RULES].some((known) => known === clause))
        .map(([clause, bytes]) => ({
          caseId: `${profileObservationCaseId}@${/^[a-zA-Z0-9._-]+$/u.test(clause) ? clause : sha256(clause)}`,
          outcome: "error" as const,
          unplanned: true as const,
          reason: reason.suiteError(
            `Unknown profile observation routing key ${JSON.stringify(clause)}. ${captured("observation file", bytes)}.`
          ),
        }));
      return { byRecord, suiteErrors };
    },
  },
  publisherCase(
    "publisher/evidence-profile-procedure",
    EVIDENCE_PROFILE_RULES as unknown as Records,
    "profile-publisher",
    async ({ evidenceProfile }, context) => {
      if (!evidenceProfile) {
        return "The evidence profile's attester, independent verifier and type declarations (openEvidenceProfile's profile form)";
      }
      const need = procedureNeed(evidenceProfile, context?.publisherProcedureBindings?.evidenceProfile, context);
      if (need) {
        return { source: "Supplied evidence-profile procedure", subjectNeed: need };
      }
      return {
        source: `Procedure evidence from evidence profile "${evidenceProfile.name}" run through its attester and verifier "${evidenceProfile.verifier.name}"`,
        findings: (await inspectEvidenceProfile(evidenceProfile)).findings,
      };
    }
  ),
  publisherCase(
    "publisher/processing-profile-procedure",
    PROCESSING_PROFILE_RULES as unknown as Records,
    "profile-publisher",
    async ({ processingProfile, profileObservations }, context) => {
      const wanted = "The processing profile's registration and its credential verifier with a disposable signer";
      if (!processingProfile) {
        const claims = procedureAbsenceClaims(profileObservations);
        if (!claims.length) {
          return wanted;
        }
        return {
          source: "Supplied procedure applicability claim",
          findings: PROCESSING_PROFILE_RULES.map((rule) => claims.find((claim) => claim.rule === rule) ?? {
            rule, status: "incomplete", reason: wanted,
          }),
        };
      }
      const need = procedureNeed(processingProfile, context?.publisherProcedureBindings?.processingProfile, context);
      if (need) {
        return { source: "Supplied processing-profile procedure", subjectNeed: need };
      }
      return {
        source: `Procedure evidence from processing profile registration and credential verifier "${processingProfile.verifier.name}"`,
        findings: (await inspectProcessingProfile(processingProfile)).findings,
      };
    }
  ),
];
