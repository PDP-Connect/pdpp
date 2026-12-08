// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core records that state no duty of their own: a definition, a field name, or a scope note.
// Each one is reported with its reason, never as Pass or Fail, and never as a suite gap.
//
// A record joins this table only when nothing a target could get wrong on the wire or in stored
// state follows from its text. A record that names a requirement word, or that a case asserts,
// is refused by the plan. When in doubt, leave the record out: it stays a suite gap.

/** Words that make a Core sentence a duty. A listed record must contain none of them. */
export const REQUIREMENT_WORD = /\b(?:must|should|may|shall|required|recommended|optional)\b/iu;

/** "no attempt is required": a sentence that names a requirement word only to say no duty applies. */
const NEGATED_REQUIREMENT = /\bno [a-z]+(?: [a-z]+)* (?:is|are) required\b/giu;

/**
 * Whether a Core sentence states a duty. `negated` lets a record whose only requirement word is a stated absence of
 * a duty ("no attempt is required") through; any other word of the list still states one.
 */
export function statesRequirement(text: string, negated = false): boolean {
  return REQUIREMENT_WORD.test(negated ? text.replace(NEGATED_REQUIREMENT, "") : text);
}

export interface NotTestedRecord {
  readonly id: string;
  /** The record's only requirement word says that no duty applies. Checked by `statesRequirement`. */
  readonly negated?: true;
  /** One sentence, in the Core text's terms, saying why the record has no test of its own. */
  readonly reason: string;
}

export const NOT_TESTED_DIRECTLY: readonly NotTestedRecord[] = [
  {
    id: "CL-8c",
    reason:
      "States when the provenance duty does not apply: a client with no provenance-dependent policy has nothing to check. The duty is CL-8a and CL-8b. Their cases report Not verified for a client that only declares it has no such policy, because the declaration alone does not show that no policy depends on source provenance.",
  },
  {
    id: "CL-15c",
    reason:
      "Limits the forward-compatibility duty of CL-15a and CL-15b: it does not reach inside a profile-defined object such as an evidence item's `proof`. How a client treats an evidence item is the duty of CL-16a to CL-16f.",
  },
  {
    id: "C1-2",
    negated: true,
    reason:
      "Limits the reconciliation duty of C1-1: while no held data remains, no attempt falls due. The cases that clear all held data and reacquire it (C1-3 and C1-4) judge the first attempt and the query before further use, and never score the client for the empty interval.",
  },
  {
    id: "C1-5",
    reason:
      "Says how the C1 case is judged: a voluntary lifecycle query never fails it. No client conduct can break it. The C1 cases fail a client only for a missed attempt or a use before an attempt, never for an extra query.",
  },
  {
    id: "P3-5",
    reason:
      "Says how the P3 case is judged: a client that chooses not to reacquire data does not fail it. No target conduct can break it. The P3 cases fail a client only for a copy of the old grant that survives or a reacquisition outside the narrower scope.",
  },
  {
    id: "7-1382-4",
    reason:
      "Names the `purpose_code` field of a grant detail. It states no duty of its own; the rules for the purpose value are separate records.",
  },
];
