// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AUTHORIZATION_PROCEDURES } from "./evidence-authorization.ts";
import { LIFECYCLE_PROCEDURES } from "./evidence-lifecycle.ts";
import { RESOURCE_PROCEDURES } from "./evidence-resource.ts";
import { SOURCE_PROCEDURES } from "./evidence-source.ts";
import type { ClauseEntry } from "./matrix.ts";

export interface EvidenceProcedure {
  readonly applicabilityEvidence: string;
  readonly clauseIds: readonly string[];
  readonly controls: string;
  readonly id: string;
  /** A repeatable assertion is eligible for executable coverage, even when it needs an adapter. */
  readonly method: "executable-coverage" | "deployment-review" | "specification-review" | "mixed-evidence";
  readonly observe: string;
  /** Companion contracts required by this procedure. By default the scope is the locked Core contract. */
  readonly profileScope?: string;
  /** A finding for the part of the clause the executable observations cannot establish. */
  readonly review?: string;
  readonly setup: string;
}

export const EVIDENCE_DECISIONS = {
  pass: "The controls reach their intended outcomes and all parts of the cited clause match the captured observations.",
  fail: "With working controls, the captured observation contradicts a requirement in the cited clause.",
  incomplete:
    "A control, required path, fixture capability, or observation is missing or inconclusive. Record which evidence is missing.",
  notApplicable:
    "A condition in the locked clause demonstrably does not hold for this deployed role. Attach the named applicability evidence for the exact deployment and, when applicable, the exact profile version.",
} as const;

export const EVIDENCE_PROCEDURES: readonly EvidenceProcedure[] = [
  ...SOURCE_PROCEDURES,
  ...AUTHORIZATION_PROCEDURES,
  ...LIFECYCLE_PROCEDURES,
  ...RESOURCE_PROCEDURES,
];

const BY_CLAUSE = new Map(
  EVIDENCE_PROCEDURES.flatMap((procedure) => procedure.clauseIds.map((id) => [id, procedure] as const))
);

export function evidenceProcedureFor(clause: ClauseEntry): EvidenceProcedure | undefined {
  return clause.level === "must" ? BY_CLAUSE.get(clause.clauseId) : undefined;
}

export function evidenceGapNote(clause: ClauseEntry): string | undefined {
  const procedure = evidenceProcedureFor(clause);
  if (
    procedure &&
    !clause.gapNote &&
    (clause.caseIds.length === 0 || clause.partial || clause.observable === "review-only")
  ) {
    return `Pending evidence procedure: ${procedure.id}.`;
  }
  return clause.gapNote;
}

function validateEvidenceSurface(clause: ClauseEntry, procedure: EvidenceProcedure): void {
  if (procedure.method === "executable-coverage" && clause.observable === "review-only") {
    throw new Error(
      `MUST clause ${clause.clauseId} is review-only but procedure ${procedure.id} requires only executable evidence.`
    );
  }
  if (procedure.method === "mixed-evidence" && clause.observable !== "review-only" && !clause.partial) {
    throw new Error(`MUST clause ${clause.clauseId} must remain partial until its mixed evidence is complete.`);
  }
}

function validateProcedureText(procedure: EvidenceProcedure): void {
  for (const field of ["setup", "controls", "observe", "applicabilityEvidence"] as const) {
    if (!procedure[field]?.trim()) {
      throw new Error(`Evidence procedure ${procedure.id} is missing ${field}.`);
    }
  }
  if (procedure.profileScope !== undefined && !procedure.profileScope.trim()) {
    throw new Error(`Evidence procedure ${procedure.id} has an empty profile scope.`);
  }
  if (procedure.method === "mixed-evidence" && !procedure.review?.trim()) {
    throw new Error(`Mixed evidence procedure ${procedure.id} must describe the review.`);
  }
}

/** Check closure against the locked inventory, including clauses that already have cases. */
export function validateEvidenceProcedures(
  clauses: readonly ClauseEntry[],
  procedures: readonly EvidenceProcedure[] = EVIDENCE_PROCEDURES
): void {
  const missing = new Map(clauses.filter(({ level }) => level === "must").map((clause) => [clause.clauseId, clause]));
  const procedureIds = new Set<string>();
  for (const procedure of procedures) {
    if (procedureIds.has(procedure.id) || procedure.id.trim() === "" || procedure.clauseIds.length === 0) {
      throw new Error(`Duplicate or empty evidence procedure: ${procedure.id}.`);
    }
    procedureIds.add(procedure.id);
    validateProcedureText(procedure);
    for (const clauseId of procedure.clauseIds) {
      const clause = missing.get(clauseId);
      if (!clause) {
        throw new Error(`Evidence procedure ${procedure.id} names an unknown or repeated MUST clause: ${clauseId}.`);
      }
      validateEvidenceSurface(clause, procedure);
      missing.delete(clauseId);
    }
  }
  if (missing.size > 0) {
    throw new Error(`Missing evidence procedures for MUST clauses: ${[...missing.keys()].join(", ")}.`);
  }
}
