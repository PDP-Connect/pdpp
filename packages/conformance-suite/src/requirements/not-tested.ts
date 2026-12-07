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

export interface NotTestedRecord {
  readonly id: string;
  /** One sentence, in the Core text's terms, saying why the record has no test of its own. */
  readonly reason: string;
}

export const NOT_TESTED_DIRECTLY: readonly NotTestedRecord[] = [
  {
    id: "7-1382-4",
    reason:
      "Names the `purpose_code` field of a grant detail. It states no duty of its own; the rules for the purpose value are separate records.",
  },
];
