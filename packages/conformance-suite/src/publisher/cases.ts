// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The publisher and collection-runtime checks as registered family cases, so each record they judge is planned and
// counted like any other tested record. Document cases inspect the published content. The tested configuration
// supplies scope for publisher duties tied to a Core role.

import type { PublisherDocumentsFamily } from "../harness/families/publisher-documents.ts";
import type { FamilyCase, FamilyRunContext, PerRecordOutcomes } from "../harness/runner.ts";
import { inspectProfilePublisherEvidence } from "../profile-publisher.ts";
import type { ClaimedRoleScope } from "../report/record-result.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import type { ExternalClauseActor } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { EVIDENCE_PROFILE_RULES, inspectEvidenceProfile } from "./evidence-profile.ts";
import type { Finding } from "./finding.ts";
import { classificationStatus, sha256 } from "./finding.ts";
import { inspectProcessingProfile, PROCESSING_PROFILE_RULES } from "./processing-profile.ts";
import { inspectRegistryEntry, REGISTRY_ENTRY_RULES } from "./registry-entry.ts";
import type { PublisherRoleExclusion } from "./report-scope.ts";
import { inspectReportVerdicts, REPORT_VERDICT_RULES } from "./report-verdicts.ts";
import { inspectRuntimeRecords, RUNTIME_RECORD_RULES } from "./runtime-records.ts";

type Records = readonly [string, ...string[]];
type PublisherInspection = {
  readonly findings: readonly Finding[];
  readonly roleExclusions?: Readonly<Record<string, PublisherRoleExclusion>>;
};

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
  if (finding.status === "not-applicable" && finding.condition) {
    return { outcome: "not-applicable", condition: finding.condition, evidence };
  }
  return {
    outcome: "not-run",
    reason: reason.input(INPUT.artifact(actor), `An artefact that shows ${finding.rule}; ${source}: ${finding.reason}`),
  };
}

function absent(records: Records, actor: ExternalClauseActor, what: string): PerRecordOutcomes {
  const missing = reason.input(INPUT.artifact(actor), what);
  return { byRecord: Object.fromEntries(records.map((id) => [id, { outcome: "not-run", reason: missing }])) };
}

/** A registered case over one artefact. `rule` maps a record to the finding's rule id when the two differ. */
function publisherCase(
  caseId: string,
  records: Records,
  actor: ExternalClauseActor,
  read: (
    family: PublisherDocumentsFamily,
    context?: FamilyRunContext,
    claimedRoleScope?: ClaimedRoleScope
  ) => Promise<(PublisherInspection & { readonly source: string }) | string>,
  rule: (record: string) => string = (record) => record
): FamilyCase<"publisherDocuments"> {
  return {
    caseId,
    family: "publisherDocuments",
    requirements: records.map(requirementRecord) as unknown as FamilyCase<"publisherDocuments">["requirements"],
    verdict: "per-record",
    async run(family, context, claimedRoleScope) {
      const read_ = await read(family, context, claimedRoleScope);
      if (typeof read_ === "string") {
        return absent(records, actor, read_);
      }
      const { source, findings, roleExclusions } = read_;
      const byRule = new Map(findings.map((finding) => [finding.rule, finding]));
      return {
        byRecord: Object.fromEntries(
          records.map((id) => [id, roleExclusions?.[id] ?? outcomeOf(actor, source, byRule.get(rule(id)))] as const)
        ),
      };
    },
  };
}

const captured = (what: string, bytes: Uint8Array) => `Captured ${what} (SHA-256 ${sha256(bytes)})`;

type Member = "assessment" | "report" | "registryEntry" | "runtimeOutput" | "shareableReport";

/** Read the first supplied member, in order, as a JSON document. */
type Inspect = (
  bytes: Uint8Array,
  claimedRoleScope?: ClaimedRoleScope
) => PublisherInspection | Promise<PublisherInspection>;

const document =
  (what: string, members: readonly Member[], inspect: Inspect) =>
  async (family: PublisherDocumentsFamily, _context?: FamilyRunContext, claimedRoleScope?: ClaimedRoleScope) => {
    const bytes = members.map((member) => family[member]).find((value) => value !== undefined);
    if (!bytes) {
      return `The ${what} as published, by exact bytes`;
    }
    try {
      return { ...(await inspect(bytes, claimedRoleScope)), source: captured(what, bytes) };
    } catch {
      return `The ${what} as published: the supplied bytes are not a document this check reads`;
    }
  };

const REPORT_CLASSIFICATION: Readonly<Record<string, string>> = { "HD-report-1": "9.4-1", "IR-report-1": "9.5-1" };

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
    document(
      "shareable conformance report or assessment",
      ["assessment", "shareableReport", "report"],
      async (bytes) => {
        // Loaded only when a report is read, after every module has loaded: the classification check reads the suite's
        // case list, which reads this registry.
        // biome-ignore lint/suspicious/noImportCycles: a dynamic import that runs only after the registry has loaded.
        const { inspectReportClassification } = await import("../report/classification.ts");
        return {
          findings: inspectReportClassification(bytes).checks.map(({ clauseId, status, reason: findingReason }) => ({
            rule: clauseId,
            status: classificationStatus(status),
            reason: findingReason,
          })),
        };
      }
    ),
    (record) => REPORT_CLASSIFICATION[record] ?? record
  ),
  publisherCase(
    "publisher/report-verdicts",
    REPORT_VERDICT_RULES as unknown as Records,
    "conformance-report-publisher",
    document("conformance report", ["assessment", "report", "shareableReport"], inspectReportVerdicts)
  ),
  publisherCase(
    "publisher/registry-entry-cessation",
    REGISTRY_ENTRY_RULES as unknown as Records,
    "registry-maintainer",
    document("registry entry", ["registryEntry"], inspectRegistryEntry)
  ),
  publisherCase(
    "publisher/profile-observations",
    ["7.3-11", "7.8-2", "8.17-2"],
    "profile-publisher",
    // biome-ignore lint/suspicious/useAwait: every reader shares the asynchronous signature of the procedure checks.
    async (family) => {
      const files = family.profileObservations;
      if (!files || Object.keys(files).length === 0) {
        return "The profile publisher's observation file for each clause (src/profile-publisher.ts)";
      }
      const findings: Finding[] = [];
      const sources: string[] = [];
      for (const [clause, bytes] of Object.entries(files)) {
        sources.push(captured(`observation file for ${clause}`, bytes));
        let result: ReturnType<typeof inspectProfilePublisherEvidence> | undefined;
        try {
          result = inspectProfilePublisherEvidence(bytes);
        } catch {
          result = undefined;
        }
        if (result?.clauseId !== clause) {
          findings.push({
            rule: clause,
            status: "incomplete",
            reason: "not-a-version-1-observation-file-for-this-clause",
          });
          continue;
        }
        findings.push({
          rule: clause,
          // A synthetic file stays incomplete by design (src/profile-publisher.ts); not-applicable needs its evidence.
          status: result.status === "not-applicable" ? "incomplete" : result.status,
          reason: result.findings.map((row) => `${row.check} ${row.status}`).join("; "),
        });
      }
      return { source: sources.join("; "), findings };
    }
  ),
  publisherCase(
    "publisher/evidence-profile-procedure",
    EVIDENCE_PROFILE_RULES as unknown as Records,
    "profile-publisher",
    async (family) =>
      family.evidenceProfile
        ? {
            source: `Evidence profile "${family.evidenceProfile.name}" run through its attester and verifier "${family.evidenceProfile.verifier.name}"`,
            findings: (await inspectEvidenceProfile(family.evidenceProfile)).findings,
          }
        : "The evidence profile's attester, independent verifier and type declarations (openEvidenceProfile's profile form)"
  ),
  publisherCase(
    "publisher/processing-profile-procedure",
    PROCESSING_PROFILE_RULES as unknown as Records,
    "profile-publisher",
    async (family) =>
      family.processingProfile
        ? {
            source: `Processing profile registration and credential verifier "${family.processingProfile.verifier.name}"`,
            findings: (await inspectProcessingProfile(family.processingProfile)).findings,
          }
        : "The processing profile's registration and its credential verifier with a disposable signer"
  ),
];
