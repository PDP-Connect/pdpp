// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one path from an assessment to a reader. Every signed statement is screened first, so
// a statement shows only after its signature, scope, subject and freshness check out, and a
// refused one shows with its reason. A statement never changes an outcome or the exit code.

import type { OtherPartyDuty } from "../requirements/other-party.ts";
import type { AttestationContext, AttestedStatement, Refusal, RefusedStatement } from "./attestation.ts";
import { ed25519Verifier, screenAttestations, subjectSha256 } from "./attestation.ts";
import { withoutFailureExchanges } from "./failure-exchange.ts";
import type { RecordResult, RoleBasis } from "./record-result.ts";
import type { AssertionEvidence, AssessedAssertion, AssessmentReport } from "./result.ts";
import { readSubjectPins, type SubjectPins } from "./subject.ts";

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
export function readStatements(value: unknown): unknown[] {
  const list = Array.isArray(value) ? value : record(value, "The statements file").statements;
  if (!Array.isArray(list)) {
    throw new PublishInputError("The statements file must hold an array of statements.");
  }
  return list;
}

/**
 * Build the screening context from files the caller supplies. The trust root is
 * `{ "signers": {party: pem}, "reviewers"?: {party: pem}, "principals"?: {party: stableId} }` and the revocation list is an
 * array of statement digests. This function holds no trust-root policy: no key is built in.
 */
export function buildAttestationContext(input: {
  readonly now: Date;
  readonly revocations?: unknown;
  readonly subject: unknown;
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
    subject: readSubjectPins(input.subject),
    verifier: ed25519Verifier(signers, reviewers, principals),
  };
}

/** Stored screening is historical annotation, not verification in this render. */
export function withoutStoredScreening(report: AssessmentReport): AssessmentReport {
  const { slots: _slots, refused: _refused, attestationScreenedAt: _screenedAt, ...unscreened } = report;
  return unscreened;
}

/** Refuse unreadable entries without keeping unknown input in the public report. */
export function readableStatement(value: unknown): AttestedStatement | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const s = value as Record<string, unknown>;
  if (
    (s.kind !== "self-signed" && s.kind !== "reviewed") ||
    ![s.signer, s.statement, s.issuedAt, s.expiresAt, s.subjectSha256].every((field) => typeof field === "string") ||
    !Array.isArray(s.requirementIds) || !s.requirementIds.every((id) => typeof id === "string") ||
    [s.signature, s.reviewSignature, s.reviewer].some((field) => field !== undefined && typeof field !== "string")
  ) return undefined;
  return { ...s, signature: s.signature ?? "" } as AttestedStatement;
}

/**
 * Why statements screened against `claimed` cannot apply to this run: it recorded no subject digest, a malformed one, or
 * another subject's. Both the in-run screen (screenAssessment) and admissions (admissions.ts screenedSlots) refuse on it.
 */
export function wrongRun(report: AssessmentReport, claimed: SubjectPins): string | undefined {
  if (!report.subjectPinDigest) return "The run did not record subject pins.";
  if (!SHA256_DIGEST.test(report.subjectPinDigest)) return "The run's recorded subject digest is malformed.";
  return report.subjectPinDigest === subjectSha256(claimed)
    ? undefined
    : "The statement screen's subject pins disagree with the recorded run subject digest.";
}

export function screenAssessment(
  report: AssessmentReport,
  statements: readonly unknown[],
  context: AttestationContext
): AssessmentReport {
  const valid: AttestedStatement[] = [];
  const refused: RefusedStatement[] = [];
  const refusal = (statement: AttestedStatement, why: Refusal) => {
    const ids = statement.requirementIds.filter((id) => id.trim());
    refused.push({ statement, refusals: ids.length > 0 ? ids.map((requirementId) => ({ ...why, requirementId })) : [why] });
  };
  const untrusted = withoutStoredScreening(report);
  const mismatch = wrongRun(untrusted, context.subject);
  for (const [index, raw] of statements.entries()) {
    const statement = readableStatement(raw);
    if (!statement) {
      refusal({
        kind: "self-signed", signer: `Statement ${index + 1}`, statement: "", signature: "",
        requirementIds: [], issuedAt: "", expiresAt: "", subjectSha256: "",
      }, { reason: "malformed", detail: "The entry is not a readable signed-statement record." });
    } else if (mismatch) {
      refusal(statement, { reason: "wrong-subject", detail: mismatch });
    } else {
      valid.push(statement);
    }
  }
  if (mismatch) return { ...untrusted, refused };
  const screened = screenAttestations(untrusted, valid, context);
  return {
    ...screened.report,
    refused: [
      ...refused,
      ...screened.refused,
      ...screened.accepted.flatMap(({ statement, refusedSlots }) =>
        refusedSlots.length > 0 ? [{ statement, refusals: refusedSlots }] : []
      ),
    ],
    slots: screened.slots,
  };
}

/**
 * The one definition of a private source citation: a source path with an optional line number, or any file name followed
 * by a line. The website's `pdpp:refresh` scan (the website's scripts/pdpp-refresh.mjs) refuses a report with any string
 * that matches, and uses this same pattern.
 */
export const SOURCE_CITATION =
  /(?:\bsrc\/[\w./[\]-]+(?::\d+(?:[,-]\d+)*)?|\b[\w./[\]-]+\.[a-z][\w-]*:\d+(?:[,-]\d+)*)/iu;
const CITATION_WITHHELD = "[code reference withheld]";
// A citation with the line ranges and further line numbers that follow it ("file.ts:156\u2013169", "file.ts:496-642,762").
const CITATION_SPANS = new RegExp(`(?:${SOURCE_CITATION.source})(?:[,\u2013\u2014-]\\d+)*`, "giu");
const WITHHELD = "code-level evidence withheld (reviewer not recorded)";
const PRIVATE_EVIDENCE = "code-level evidence held by the reviewer";

/**
 * Every string in the value with each source citation replaced. Applied last to the public view, so no channel (evidence
 * text, a record's reasons, a declaration's reason, a signed or refused statement) carries a citation, whatever field it
 * sits in.
 */
export function withoutSourceCitations<T>(value: T): T {
  if (typeof value === "string") {
    const withheld = (span: string) => (span.endsWith(".") ? `${CITATION_WITHHELD}.` : CITATION_WITHHELD);
    return value.replace(CITATION_SPANS, withheld) as T;
  }
  if (Array.isArray(value)) {
    return value.map(withoutSourceCitations) as T;
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, withoutSourceCitations(field)])) as T;
  }
  return value;
}

/**
 * A public projection, not an attestation: no reviewer is inferred from authorship. A signed statement keeps its
 * citations in the signed text and in the private view; here each citation is replaced, so the signature in this view
 * covers the private text, not the text shown.
 */
export function publicAssessmentReport(report: AssessmentReport): AssessmentReport {
  return withoutSourceCitations(projectPublicAssessment(report));
}

/** The `AssertionEvidence` rows a public view shows for rows the plan declares, per the one projection the view uses. */
export interface PublicEvidenceForm {
  /** What the public view shows for one evidence row of a not-applicable record's basis. */
  readonly basis: (item: AssertionEvidence, declaredAnswer: boolean) => AssertionEvidence;
  /** What the public view shows for one assertion or violation evidence row. */
  readonly evidence: (item: AssertionEvidence) => AssertionEvidence;
  /** The text the view puts where it withholds a source it cannot show. */
  readonly notice: string;
  /** Whether the view withholds this source. */
  readonly privateSource: (source: string) => boolean;
}

/**
 * The one definition of how a public view shows an evidence row, built from the report the view is made from. The public
 * view and the admissions check both use it: the check can then compare a public row with the plan's declaration through
 * the same form, and a private row still has to equal the declaration exactly.
 * A source is private when it is a citation or a source the implementation statement names as a fact; a public report no
 * longer holds those fact sources, so from one the form treats only citations as private.
 */
export function publicEvidenceForm(report: AssessmentReport): PublicEvidenceForm {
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
  const evidence = (item: AssertionEvidence): AssertionEvidence =>
    withoutSourceCitations(privateSource(item.source) ? { observation: item.observation, source: notice } : item);
  const basis = (item: AssertionEvidence, declaredAnswer: boolean): AssertionEvidence =>
    declaredAnswer
      ? withoutSourceCitations({
          source: item.source,
          observation: "Product's stated reason withheld in this public report.",
        })
      : evidence(item);
  return { basis, evidence, notice, privateSource };
}

function projectPublicAssessment(report: AssessmentReport): AssessmentReport {
  const statement = report.implementationStatement;
  const form = publicEvidenceForm(report);
  const { notice, privateSource } = form;
  const replaceEvidence = ({ observation }: AssertionEvidence): AssertionEvidence => ({
    observation,
    source: notice,
  });
  const mapEvidence = (
    [first, ...rest]: readonly [AssertionEvidence, ...AssertionEvidence[]],
    project: (entry: AssertionEvidence) => AssertionEvidence
  ): readonly [AssertionEvidence, ...AssertionEvidence[]] => [project(first), ...rest.map(project)];
  const projectEvidence = form.evidence;
  const projectAssertion = (input: AssessedAssertion): AssessedAssertion => {
    const assertion = withoutFailureExchanges(input);
    switch (assertion.outcome) {
      case "pass":
      case "fail":
        return { ...assertion, evidence: mapEvidence(assertion.evidence, projectEvidence) };
      case "not-applicable":
        return {
          ...assertion,
          evidence: mapEvidence(assertion.evidence, projectEvidence),
          ...(assertion.absentPath && {
            absentPath: {
              ...assertion.absentPath,
              discovery: projectEvidence(assertion.absentPath.discovery),
              refusal: projectEvidence(assertion.absentPath.refusal),
            },
          }),
        };
      case "inconclusive":
        return assertion.evidence ? { ...assertion, evidence: assertion.evidence.map(projectEvidence) } : assertion;
      case "not-run":
        if ("violation" in assertion) {
          return {
            ...assertion,
            violation: {
              ...assertion.violation,
              evidence: mapEvidence(assertion.violation.evidence, projectEvidence),
            },
          };
        }
        // A statement residue carries the observed pass as evidence: its private sources are withheld as a pass's are.
        return assertion.evidence ? { ...assertion, evidence: assertion.evidence.map(projectEvidence) } : assertion;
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
          ...(row.absentPaths && {
            absentPaths: row.absentPaths.map((absent) => ({
              ...absent,
              evidence: mapEvidence(absent.evidence, projectEvidence),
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
                    (item) => form.basis(item, row.declaredAnswer !== undefined)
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
