// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { TargetReviewIdentity } from "../harness/adapter.ts";
import type { Role } from "../requirements/catalog.ts";
import { clauseById } from "../requirements/matrix.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import { section9ProcedureById } from "./section9-scenarios.ts";
import type { DeploymentScope, ProductionRelease, SubjectPins } from "./subject.ts";
import { deploymentScope, readSubjectPins, SubjectPinError, subjectMismatches } from "./subject.ts";

export interface ReviewEvidenceFile {
  readonly description: string;
  readonly path: string;
  readonly sha256: string;
}

interface ReviewedTarget {
  readonly baseUrl: string;
  readonly id: string;
  readonly reviewIdentity: TargetReviewIdentity;
  /** Exact party, artifact and configuration pins. Present when the run pins a subject. */
  readonly subject?: SubjectPins;
  readonly version: string;
}

export type ReviewScope =
  | { readonly clauseId: string; readonly procedureId?: never }
  | { readonly procedureId: string; readonly clauseId?: never };

/** A human finding for one scope, role, deployed target revision, and spec snapshot. */
export type ReviewEvidence = ReviewScope & {
  readonly role: Role;
  readonly target: ReviewedTarget;
  readonly specSha256: string;
  readonly suiteSha256: string;
  readonly claim: string;
  readonly evidenceFiles: readonly ReviewEvidenceFile[];
  readonly reviewedBy: string;
  readonly reviewedOn: string;
  readonly outcome: "pass" | "fail" | "pending" | "not-applicable";
  /** For N/A: the exact planned condition and the source the reviewer cites for its absence. The Core wording is checked with the record, not here. */
  readonly absence?: { readonly condition: string; readonly source: string };
  /** Matches the supplied production release only when its pins equal the reviewed subject's; production is not observed. */
  readonly deploymentScope: DeploymentScope;
};

export interface ReviewEvidenceInput {
  readonly directory: string;
  readonly packets: unknown;
}

export class ReviewEvidenceError extends Error {}

const SHA256 = /^[a-f0-9]{64}$/u;
const REVIEW_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const ARTIFACT_PATH = /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject terminal and bidi controls in untrusted metadata.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;

export function readTargetReviewIdentity(value: unknown): TargetReviewIdentity | undefined {
  if (value === undefined) {
    return;
  }
  const { deploymentSha256, adapterFixtureSha256 } = object(value, "Target review identity");
  if (
    typeof deploymentSha256 !== "string" ||
    typeof adapterFixtureSha256 !== "string" ||
    !SHA256.test(deploymentSha256) ||
    !SHA256.test(adapterFixtureSha256)
  ) {
    throw new ReviewEvidenceError(
      "Target review identity requires lowercase deployment and adapter fixture SHA-256 digests."
    );
  }
  return { deploymentSha256, adapterFixtureSha256 };
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ReviewEvidenceError(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "" || CONTROL.test(value)) {
    throw new ReviewEvidenceError(`${label} must be nonempty single-line text.`);
  }
  return value;
}

function readArtifact(root: string, value: unknown, label: string): ReviewEvidenceFile {
  const file = object(value, "Review evidence artifact");
  const path = text(file.path, "Artifact path");
  if (!(ARTIFACT_PATH.test(path) && path.split("/").every((segment) => segment !== "." && segment !== ".."))) {
    throw new ReviewEvidenceError(
      "Review evidence artifact paths must be relative and stay under the manifest directory."
    );
  }
  const description = text(file.description, "Artifact description");
  const sha256 = text(file.sha256, "Artifact SHA-256");
  if (!SHA256.test(sha256)) {
    throw new ReviewEvidenceError(`${label} requires a lowercase SHA-256 digest.`);
  }

  // Check the canonical path too, since a symlink can leave the manifest directory.
  let resolved: string;
  try {
    resolved = realpathSync(resolve(root, path));
    const within = relative(root, resolved);
    if (
      !within ||
      within === ".." ||
      within.startsWith(`..${sep}`) ||
      isAbsolute(within) ||
      !statSync(resolved).isFile()
    ) {
      throw new ReviewEvidenceError("Artifact is outside the directory or is not a file.");
    }
  } catch {
    // biome-ignore lint/style/useErrorCause: the enclosed filesystem error may contain a private path.
    throw new ReviewEvidenceError(`${label} must be a readable regular file under the manifest directory.`);
  }
  let digest: string;
  try {
    const bytes = readFileSync(resolved);
    // A digest proves integrity, not content: an empty file is the same file whatever the claim says.
    if (bytes.length === 0) {
      throw new ReviewEvidenceError(`${label} is empty.`);
    }
    digest = createHash("sha256").update(bytes).digest("hex");
  } catch (error) {
    if (error instanceof ReviewEvidenceError) {
      throw error;
    }
    // biome-ignore lint/style/useErrorCause: keep the enclosing filesystem path out of the report error.
    throw new ReviewEvidenceError(`${label} could not be read.`);
  }
  if (digest !== sha256) {
    throw new ReviewEvidenceError(`${label} has a different SHA-256 digest.`);
  }
  return { path, description, sha256 };
}

function reviewScope(packet: Record<string, unknown>): {
  scope: ReviewScope;
  roles: readonly string[];
  condition: string | undefined;
} {
  const hasClause = "clauseId" in packet;
  const hasProcedure = "procedureId" in packet;
  if (hasClause === hasProcedure) {
    throw new ReviewEvidenceError("Review evidence requires exactly one clauseId or procedureId.");
  }
  if (hasProcedure) {
    const procedureId = text(packet.procedureId, "Review procedure ID");
    const procedure = section9ProcedureById(procedureId);
    if (!procedure) {
      throw new ReviewEvidenceError("Review evidence must name a known static Section 9 procedure.");
    }
    return { scope: { procedureId }, roles: procedure.roles, condition: procedure.condition };
  }
  const clauseId = text(packet.clauseId, "Review clause ID");
  const clause = clauseById(clauseId);
  if (clause?.level !== "must") {
    throw new ReviewEvidenceError("Review evidence must name a known MUST clause.");
  }
  return {
    scope: { clauseId },
    roles: clause.role,
    condition: clause.applicability === "always" ? undefined : clause.applicability,
  };
}

function readOutcome(
  key: string,
  packet: Record<string, unknown>,
  condition: string | undefined
): { outcome: ReviewEvidence["outcome"]; absence: ReviewEvidence["absence"] } {
  const { outcome } = packet;
  if (!(outcome === "pass" || outcome === "fail" || outcome === "pending" || outcome === "not-applicable")) {
    throw new ReviewEvidenceError(`Review evidence "${key}" requires an explicit outcome.`);
  }
  if (outcome !== "not-applicable") {
    return { outcome, absence: undefined };
  }
  if (condition === undefined) {
    throw new ReviewEvidenceError(`Review evidence "${key}" cannot waive an unconditional MUST.`);
  }
  return { outcome, absence: readAbsence(key, condition, packet.absence) };
}

/** N/A needs the exact planned condition and a named source for its absence, not only a label. This does not check the source. */
function readAbsence(
  key: string,
  condition: string | undefined,
  value: unknown
): { condition: string; source: string } {
  const absence = value === undefined ? undefined : object(value, "Review absence");
  if (!absence || absence.condition !== condition) {
    throw new ReviewEvidenceError(`Review evidence "${key}" must state the exact planned condition it finds absent.`);
  }
  return { condition: text(absence.condition, "Absence condition"), source: text(absence.source, "Absence source") };
}

function reviewDate(value: unknown, key: string): string {
  const reviewedOn = text(value, "Review date");
  const date = new Date(reviewedOn);
  if (!REVIEW_DATE.test(reviewedOn) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== reviewedOn) {
    throw new ReviewEvidenceError(`Review evidence "${key}" requires a valid YYYY-MM-DD date.`);
  }
  return reviewedOn;
}

function sameRun(
  packet: Record<string, unknown>,
  reviewedTarget: Record<string, unknown>,
  target: Omit<ReviewedTarget, "reviewIdentity">,
  reviewIdentity: TargetReviewIdentity,
  specSha256: string
): boolean {
  const reviewedIdentity = readTargetReviewIdentity(reviewedTarget.reviewIdentity);
  return (
    reviewedTarget.id === target.id &&
    reviewedTarget.version === target.version &&
    reviewedTarget.baseUrl === target.baseUrl &&
    reviewedIdentity?.deploymentSha256 === reviewIdentity.deploymentSha256 &&
    reviewedIdentity.adapterFixtureSha256 === reviewIdentity.adapterFixtureSha256 &&
    packet.specSha256 === specSha256 &&
    packet.suiteSha256 === SUITE_SHA256
  );
}

/** A packet describes the run's pinned subject exactly, or it does not match. A display version never does. */
function bindSubject(key: string, pinned: SubjectPins | undefined, claimed: unknown): SubjectPins | undefined {
  if (pinned === undefined) {
    if (claimed !== undefined) {
      throw new ReviewEvidenceError(`Review evidence "${key}" names a subject this run does not pin.`);
    }
    return;
  }
  if (claimed === undefined) {
    throw new ReviewEvidenceError(
      `Review evidence "${key}" must pin the subject, its artifacts and its configuration.`
    );
  }
  let reviewed: SubjectPins;
  try {
    reviewed = readSubjectPins(claimed, `Review evidence "${key}" subject`);
  } catch (error) {
    if (error instanceof SubjectPinError) {
      // biome-ignore lint/style/useErrorCause: the message is already a bounded, path-free description.
      throw new ReviewEvidenceError(error.message);
    }
    throw error;
  }
  const differs = subjectMismatches(pinned, reviewed);
  if (differs.length > 0) {
    throw new ReviewEvidenceError(
      `Review evidence "${key}" describes a different subject than this run (${differs.join(", ")}).`
    );
  }
  return pinned;
}

/** Verify scope and artifact contents before including the packet metadata in either report. */
export function validateReviewEvidence(
  input: ReviewEvidenceInput,
  target: Omit<ReviewedTarget, "reviewIdentity"> & {
    readonly reviewIdentity?: TargetReviewIdentity;
    readonly roles: readonly Role[];
    readonly subject?: SubjectPins;
    readonly production?: ProductionRelease;
  },
  specSha256: string
): readonly ReviewEvidence[] {
  if (!Array.isArray(input.packets)) {
    throw new ReviewEvidenceError("Review evidence manifest must be an array of packets.");
  }
  if (input.packets.length === 0) {
    return [];
  }
  const { reviewIdentity } = target;
  if (reviewIdentity === undefined) {
    throw new ReviewEvidenceError("Attaching review evidence requires a pinned deployment and adapter fixture.");
  }

  const directory = realpathSync(input.directory);
  const seen = new Set<string>();
  return input.packets.map((value) => {
    const packet = object(value, "Review evidence packet");
    const { scope, roles, condition } = reviewScope(packet);
    const id = scope.clauseId ?? scope.procedureId;
    const role = target.roles.find((claimed) => claimed === packet.role && roles.includes(claimed));
    if (!role) {
      throw new ReviewEvidenceError(`Review evidence "${id}" must name a claimed role the finding binds.`);
    }
    const key = `${id}/${role}`;
    if (seen.has(key)) {
      throw new ReviewEvidenceError(`Review evidence contains duplicate scope "${key}".`);
    }
    seen.add(key);

    const reviewedTarget = object(packet.target, "Reviewed target");
    if (!sameRun(packet, reviewedTarget, target, reviewIdentity, specSha256)) {
      throw new ReviewEvidenceError(
        `Review evidence "${key}" does not match the target, deployment, adapter fixture, locked spec, or suite revision for this run.`
      );
    }

    const subject = bindSubject(key, target.subject, reviewedTarget.subject);

    const { outcome, absence } = readOutcome(key, packet, condition);
    const { evidenceFiles } = packet;
    const reviewedOn = reviewDate(packet.reviewedOn, key);
    if (!Array.isArray(evidenceFiles) || (evidenceFiles.length === 0 && outcome !== "pending")) {
      throw new ReviewEvidenceError(`Review evidence "${key}" requires an artifact for a completed finding.`);
    }

    return {
      ...scope,
      role,
      target: {
        id: target.id,
        version: target.version,
        baseUrl: target.baseUrl,
        reviewIdentity,
        ...(subject && { subject }),
      },
      deploymentScope: subject ? deploymentScope(subject, target.production).scope : "test-deployment",
      specSha256,
      suiteSha256: SUITE_SHA256,
      claim: text(packet.claim, "Review claim"),
      reviewedBy: text(packet.reviewedBy, "Reviewer"),
      reviewedOn,
      outcome,
      ...(absence && { absence }),
      evidenceFiles: evidenceFiles.map((file, index) =>
        readArtifact(directory, file, `Review evidence ${key}, artifact ${index + 1}`)
      ),
    };
  });
}
