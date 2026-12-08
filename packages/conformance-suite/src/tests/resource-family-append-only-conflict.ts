// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { defineCase, Observation } from "./resource-family-kit.ts";

function decide(ok: boolean, source: string, observation: string): AssertionOutcome {
  const captured = new Observation(source);
  captured.expect(ok, observation, observation);
  return captured.outcome();
}

export const APPEND_ONLY_CONFLICT_CASE = {
  ...defineCase("append-only-conflict-producer-and-owner", ["4.2-2a", "4.2-2b"], async (family) => {
    const captured = await family.observeAppendOnlyConflict?.();
    if (!captured) {
      return {
        byRecord: {
          "4.2-2a": {
            outcome: "not-verified" as const,
            missingInput: "Append-only fixture with a captured profile write decision.",
          },
          "4.2-2b": {
            outcome: "not-verified" as const,
            missingInput: "Append-only fixture with independent owner before/after captures.",
          },
        },
      };
    }
    const producer = decide(
      captured.producerReportedConflict,
      "Append-only producer write",
      `Producer reported a conflict: ${captured.producerReportedConflict}.`
    );
    const owner: AssertionOutcome =
      captured.ownerBefore !== false || captured.ownerAfter === null
        ? {
            outcome: "not-verified",
            missingInput:
              "A clean owner baseline and an independent post-write capture attributable to the fixture conflict.",
          }
        : decide(
            captured.ownerAfter,
            "Append-only owner conflict surface",
            `Fixture conflict visible before write: false; after write: ${captured.ownerAfter}.`
          );
    return { byRecord: { "4.2-2a": producer, "4.2-2b": owner } };
  }),
  verdict: "per-record",
} as const;
