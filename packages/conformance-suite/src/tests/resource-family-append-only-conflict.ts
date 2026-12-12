// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isNonDecision } from "../harness/http.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { defineCase, Observation } from "./resource-family-kit.ts";

function decide(ok: boolean, source: string, observation: string, reply: Evidence): AssertionOutcome {
  const captured = new Observation(source, true);
  captured.cite(`Captured HTTP ${reply.response.status} on the ${source.toLowerCase()} surface.`);
  captured.expect(ok, observation, observation);
  return captured.outcome();
}

function usable(reply: Evidence | undefined): reply is Evidence {
  return reply !== undefined && !isNonDecision(reply.response.status);
}

export const APPEND_ONLY_CONFLICT_CASE = {
  ...defineCase("append-only-conflict-producer-and-owner", ["4.2-2a", "4.2-2b"], async (family) => {
    const captured = await family.observeAppendOnlyConflict?.();
    if (!captured) {
      const inventory = family.profileWriteInterfaces;
      if (inventory?.names.length === 0 && inventory.source.trim()) {
        const { trigger } = requirementRecord("4.2-2a");
        if (trigger.kind !== "core-condition") {
          throw new Error("4.2-2a must have a Core condition for the receiving interface.");
        }
        const absent: AssertionOutcome = {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [
            { source: inventory.source, observation: "No profile-defined ingest or write interface is offered." },
          ],
        };
        return { byRecord: { "4.2-2a": absent, "4.2-2b": absent } };
      }
      return {
        byRecord: {
          "4.2-2a": {
            outcome: "not-run",
            reason: reason.fixture(
              "append-only-fixture-captured-profile",
              "Append-only fixture with a captured profile write decision."
            ),
          },
          "4.2-2b": {
            outcome: "not-run",
            reason: reason.fixture(
              "append-only-fixture-independent-owner",
              "Append-only fixture with independent owner before/after captures."
            ),
          },
        },
      };
    }
    const { producer: write, ownerBefore: before, ownerAfter: after } = captured.exchanges ?? {};
    const producer: AssertionOutcome = usable(write)
      ? decide(
          captured.producerReportedConflict,
          "Append-only producer write",
          `Producer reported a conflict: ${captured.producerReportedConflict}.`,
          write
        )
      : {
          outcome: "not-run",
          reason: reason.fixture(
            "captured-profile-write-response-differing",
            "A captured profile write response for the differing same-key append-only record."
          ),
        };
    const owner: AssertionOutcome =
      captured.ownerBefore !== false ||
      captured.ownerAfter === null ||
      !usable(before) ||
      !usable(after) ||
      before === after ||
      before.response.status !== 200 ||
      after.response.status !== 200
        ? {
            outcome: "not-run",
            reason: reason.fixture(
              "clean-owner-baseline-independent-post",
              "A clean owner baseline and an independent post-write capture attributable to the fixture conflict."
            ),
          }
        : decide(
            captured.ownerAfter,
            "Append-only owner conflict surface",
            `Fixture conflict visible before write: false; after write: ${captured.ownerAfter}.`,
            after
          );
    return { byRecord: { "4.2-2a": producer, "4.2-2b": owner } };
  }),
  verdict: "per-record",
} as const;
