// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { observed } from "./authorization-family-support.ts";
import { reversalOf } from "./pairwise-reversal.ts";

export interface PairwiseObservation {
  readonly stableForOneClient: boolean;
  readonly subjectId: string | undefined;
  readonly handles: readonly string[];
  readonly otherSubjectId: string | undefined;
  readonly otherHandles: readonly string[];
  /** The subject_id the RS receives through introspection: the identifier a client must not be able to recover. */
  readonly internalId: string | undefined;
  /** What the client itself holds: its client id, its redirect URI, its own grant id. */
  readonly known: readonly string[];
}

const SOURCE = "Two client-facing grant series, a second client's grant, and the RS's introspection";

/**
 * Core 2545 (AS-29b): the identifiers stay the same for one client, are never reassigned (here: the first client's
 * identifiers are never the second client's), and cannot be reversed by a client (here: they are not a known encoding or
 * digest of the internal identifier the RS knows). The reversal arm is a sample of known attacks, so a pass names it.
 */
export function pairwiseNotReversed(seen: PairwiseObservation): AssertionOutcome {
  if (!seen.stableForOneClient) {
    return observed(SOURCE, false, "", "A client's subject or instance identifier changed between its two grants.");
  }
  const given = [seen.subjectId, ...seen.handles].filter((value): value is string => !!value);
  const others = [seen.otherSubjectId, ...seen.otherHandles].filter((value): value is string => !!value);
  if (given.some((value) => others.includes(value))) {
    return observed(SOURCE, false, "", "An identifier given to one client was also given to a second client.");
  }
  const { internalId } = seen;
  if (internalId === undefined) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "authenticated-introspection-context",
        "The subject_id the RS receives through introspection, to try a client's reversal attempts against"
      ),
    };
  }
  if (internalId.length < 8) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "authenticated-introspection-context",
        "An RS-side subject_id long enough for a reversal attempt to mean something"
      ),
    };
  }
  for (const value of given) {
    if (value === internalId) {
      return observed(SOURCE, false, "", "A client-facing identifier is the internal subject identifier the RS receives.");
    }
    const reversed = reversalOf(value, internalId, seen.known);
    if (reversed !== null) {
      return observed(
        SOURCE,
        false,
        "",
        `A client-facing identifier can be reversed: it is the ${reversed}, so a client that tries it recovers the internal identifier.`
      );
    }
  }
  return observed(
    SOURCE,
    true,
    "A client's identifiers are the same in its two grants, are not any second client's, and are none of the plain, reversed, encoded or digested forms of the internal identifier (sample of known reversal attempts, with and without the client's own id, redirect URI and grant id).",
    ""
  );
}
