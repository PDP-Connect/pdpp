// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one path from an assessment to a reader. Every signed statement is screened first, so
// a statement shows only after its signature, scope, subject and freshness check out, and a
// refused one shows with its reason. A statement never changes an outcome or the exit code.

import type { OtherPartyDuty } from "../requirements/other-party.ts";
import type { AttestationContext, AttestedStatement } from "./attestation.ts";
import { ed25519Verifier, screenAttestations } from "./attestation.ts";
import { withoutFailureExchanges } from "./failure-exchange.ts";
import type { RecordResult, RoleBasis } from "./record-result.ts";
import type { AssertionEvidence, AssessedAssertion, AssessmentReport } from "./result.ts";
import type { SubjectPins } from "./subject.ts";

export class PublishInputError extends Error {}
const SHA256_DIGEST = /^[a-f0-9]{64}$/u;

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new PublishInputError(`${what} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function keyTable(value: unknown, what: string): Record<string, string> {
  const table = record(value ?? {}, what);
  if (!Object.values(table).every((pem) => typeof pem === "string")) {
    throw new PublishInputError(`${what} must map each party to a PEM public key.`);
  }
  return table as Record<string, string>;
}

/** Read a statements file: an array, or `{ "statements": [...] }`. Shape is checked by screening, not here. */
export function readStatements(value: unknown): AttestedStatement[] {
  const list = Array.isArray(value) ? value : record(value, "The statements file").statements;
  if (!Array.isArray(list)) {
    throw new PublishInputError("The statements file must hold an array of statements.");
  }
  return list as AttestedStatement[];
}

/**
 * Build the screening context from files the caller supplies. The trust root is
 * `{ "signers": {party: pem}, "reviewers"?: {party: pem}, "principals"?: {party: stableId} }` and the revocation list is an
 * array of statement digests. This function holds no trust-root policy: no key is built in.
 */
export function buildAttestationContext(input: {
  readonly now: Date;
  readonly revocations?: unknown;
  readonly subject: SubjectPins;
  readonly trustRoot: unknown;
}): AttestationContext {
  const root = record(input.trustRoot, "The trust root");
  const signers = keyTable(root.signers, "The trust root signers");
  if (Object.keys(signers).length === 0) {
    throw new PublishInputError("The trust root must name at least one signer.");
  }
  const reviewers = root.reviewers === undefined ? undefined : keyTable(root.reviewers, "The trust root reviewers");
  const principals = root.principals === undefined ? undefined : keyTable(root.principals, "The trust root principals");
  const revoked = input.revocations === undefined ? [] : input.revocations;
  if (
    !(Array.isArray(revoked) && revoked.every((digest) => typeof digest === "string" && SHA256_DIGEST.test(digest)))
  ) {
    throw new PublishInputError("The revocation list must be an array of lowercase SHA-256 statement digests.");
  }
  return {
    now: input.now,
    revokedStatementSha256: new Set(revoked),
    subject: input.subject,
    verifier: ed25519Verifier(signers, reviewers, principals),
  };
}

/** Screen `statements` against `report`. The result carries accepted statements, refusals and closed slots. */
export function screenAssessment(
  report: AssessmentReport,
  statements: readonly AttestedStatement[],
  context: AttestationContext
): AssessmentReport {
  const screened = screenAttestations(report, statements, context);
  return {
    ...screened.report,
    // A statement accepted for some slots still shows why it could not close the others.
    refused: [
      ...screened.refused,
      ...screened.accepted.flatMap(({ statement, refusedSlots }) =>
        refusedSlots.length > 0 ? [{ statement, refusals: refusedSlots }] : []
      ),
    ],
    slots: screened.slots,
  };
}

const SOURCE_CITATION = /(?:\bsrc\/[\w./[\]-]+(?::\d+(?:[,-]\d+)*)?|\b[\w./[\]-]+\.[a-z][\w-]*:\d+(?:[,-]\d+)*)/iu;
const WITHHELD = "code-level evidence withheld (reviewer not recorded)";
const PRIVATE_EVIDENCE = "code-level evidence held by the reviewer";

/** A public projection, not an attestation: no reviewer is inferred from authorship. */
export function publicAssessmentReport(report: AssessmentReport): AssessmentReport {
  const statement = report.implementationStatement;
  const reviewer = statement?.reviewer?.trim();
  const notice = statement
    ? `reviewed against ${statement.revision}${reviewer ? ` by ${reviewer}` : " (reviewer not recorded)"}; ${reviewer ? PRIVATE_EVIDENCE : "code-level evidence withheld"}`
    : WITHHELD;
  const targetSources = new Set<string>();
  for (const evidence of Object.values(statement?.facts ?? {})) {
    for (const item of evidence) {
      targetSources.add(item.source);
    }
  }
  const privateSource = (source: string): boolean => targetSources.has(source) || SOURCE_CITATION.test(source);
  const replaceEvidence = ({ observation }: AssertionEvidence): AssertionEvidence => ({
    observation,
    source: notice,
  });
  const mapEvidence = (
    [first, ...rest]: readonly [AssertionEvidence, ...AssertionEvidence[]],
    project: (entry: AssertionEvidence) => AssertionEvidence
  ): readonly [AssertionEvidence, ...AssertionEvidence[]] => [project(first), ...rest.map(project)];
  const projectEvidence = (item: AssertionEvidence): AssertionEvidence =>
    privateSource(item.source) ? replaceEvidence(item) : item;
  const projectAssertion = (input: AssessedAssertion): AssessedAssertion => {
    const assertion = withoutFailureExchanges(input);
    switch (assertion.outcome) {
      case "pass":
      case "fail":
      case "not-applicable":
        return { ...assertion, evidence: mapEvidence(assertion.evidence, projectEvidence) };
      case "inconclusive":
        return assertion.evidence ? { ...assertion, evidence: assertion.evidence.map(projectEvidence) } : assertion;
      case "not-run":
        return "violation" in assertion
          ? {
              ...assertion,
              violation: {
                ...assertion.violation,
                evidence: mapEvidence(assertion.violation.evidence, projectEvidence),
              },
            }
          : assertion;
      default:
        return assertion;
    }
  };
  const projectDuty = (duty: OtherPartyDuty): OtherPartyDuty =>
    privateSource(duty.declarationSource) ? { ...duty, declarationSource: notice } : duty;
  const projectRole = (basis: RoleBasis): RoleBasis =>
    basis.duty ? { ...basis, duty: projectDuty(basis.duty) } : basis;
  const projectRecord = (row: RecordResult): RecordResult => {
    const declaredAnswer = row.declaredAnswer
      ? { declaredAnswer: { recordId: row.declaredAnswer.recordId, status: row.declaredAnswer.status } }
      : {};
    switch (row.state) {
      case "selected":
        return {
          ...row,
          ...declaredAnswer,
          ...(row.scope && { scope: { ...row.scope, remainder: projectRole(row.scope.remainder) } }),
          ...(row.violations && {
            violations: row.violations.map((violation) => ({
              ...violation,
              evidence: mapEvidence(violation.evidence, projectEvidence),
            })),
          }),
        };
      case "not-applicable":
        return {
          ...row,
          ...declaredAnswer,
          basis:
            "evidence" in row.basis
              ? {
                  ...row.basis,
                  evidence: mapEvidence(
                    row.basis.evidence,
                    row.declaredAnswer
                      ? ({ source }) => ({
                          source,
                          observation: "Product's stated reason withheld in this public report.",
                        })
                      : projectEvidence
                  ),
                }
              : projectRole(row.basis),
        };
      default:
        return row;
    }
  };
  return {
    ...report,
    ...(statement && {
      implementationStatement: {
        ...statement,
        facts: Object.fromEntries(
          Object.entries(statement.facts).map(([name, evidence]) => [name, mapEvidence(evidence, replaceEvidence)])
        ),
      },
    }),
    records: report.records.map(projectRecord),
    required: report.required.map(projectAssertion),
    should: report.should.map(projectAssertion),
    may: report.may.map(projectAssertion),
  };
}
