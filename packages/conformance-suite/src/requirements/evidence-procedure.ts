// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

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

/** A shared setup can cover clauses with distinct proof requirements. List the
 * review-only clauses explicitly so deleting a case cannot waive execution. */
export function withReviewOnlyClauses(
  mixed: EvidenceProcedure & { readonly method: "mixed-evidence"; readonly review: string },
  reviewOnlyClauses: readonly string[]
): readonly EvidenceProcedure[] {
  return [mixed, { ...mixed, id: `${mixed.id}-review`, clauseIds: reviewOnlyClauses, method: "deployment-review" }];
}
