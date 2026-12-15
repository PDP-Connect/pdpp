// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A reading is a person's statement about product text, not an observation. Some Core duties ask the product to "state",
// "describe" or "keep apart" something, and no field of any reply decides whether the words do that. The run captures
// the exact text the product served and leaves the duty waiting for a statement (`statement pending`). A signer reads
// that text and signs a statement bound to its digest; if the product serves different text, the digest differs and
// the statement closes nothing. A closed duty reads `attested`, never `observed`.
//
// This file defines what a reading is and how its digest is made. The screen that binds a statement to the digest is in
// attestation.ts; the cases that leave a reading are in tests/reading-statement.ts.

import { createHash } from "node:crypto";

/** The text a case captured and could not judge, as a signer must read it. */
export interface ReadingToSign {
  /** What the signer is asked to judge about the text, in plain words (one clause of one Core record). */
  readonly asks: string;
  /** The kind of text: which section or notice of which owner surface. Part of the digest. */
  readonly kind: string;
  /** `readingSha256(kind, text, asks)`. A statement names this digest to say which words it read. */
  readonly sha256: string;
  /** The exact text, as captured. */
  readonly text: string;
}

/**
 * The digest a statement binds to: the kind, the exact captured text and the question asked of it, with no
 * normalisation. The question is in the digest, so rewording it leaves no earlier signature standing for the new one.
 * Without a question the digest is of the kind and the text alone.
 */
export function readingSha256(kind: string, text: string, asks?: string): string {
  const bound = asks === undefined ? `${kind}\n${text}` : `${kind}\n${text}\n${asks}`;
  return createHash("sha256").update(bound, "utf8").digest("hex");
}

export function readingOf(kind: string, text: string, asks: string): ReadingToSign {
  return { kind, text, asks, sha256: readingSha256(kind, text, asks) };
}

/** True when every digest the run needs is among the digests the statements name. */
export function readingsCovered(needed: ReadonlySet<string>, named: ReadonlySet<string>): boolean {
  return [...needed].every((digest) => named.has(digest));
}
