// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Spec sentences that carry an uppercase MUST-family keyword but are not
// obligations, so the completeness test (test/spec-completeness.test.ts) does
// not demand a matrix clause for them.
//
// Every entry needs a one-line reason. The test fails on an entry that no
// longer matches a sentence of spec-core.md, so this list cannot rot into a
// place where unmapped obligations are quietly parked.

export interface SpecSentenceExclusion {
  readonly reason: string;
  /** The sentence, after whitespace and markdown normalization, starts with this text. */
  readonly startsWith: string;
}

export const SPEC_SENTENCE_EXCLUSIONS: readonly SpecSentenceExclusion[] = [
  {
    startsWith: 'The key words "MUST", "MUST NOT", "REQUIRED"',
    reason: "Section 2 BCP 14 definition sentence: it defines the keywords and imposes no requirement of its own.",
  },
];

/** Recommendations quoted for context, future work, or an index cross-reference. */
export const SPEC_RECOMMENDATION_EXCLUSIONS = [
  "CIMD is how deployed MCP clients present themselves:",
  "If interoperable audit or transparency events are standardized in the future,",
  "Self-export via owner token (SHOULD-level Core RS conformance, see Section 9 item 13)",
  "Deferred; owner self-export is SHOULD (Section 9).",
] as const;
