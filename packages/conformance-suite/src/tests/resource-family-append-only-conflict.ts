// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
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

/** The whole body the recorder kept for an exchange, else the report's cut of it. */
const fullBody = (reply: Evidence) => reply.wire?.response.body ?? reply.response.body;

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

type Captured = NonNullable<Awaited<ReturnType<NonNullable<ResourcesFamily["observeAppendOnlyConflict"]>>>>;

interface ConflictFixture {
  readonly instanceId: string;
  readonly key: string;
  readonly first: unknown;
  readonly differing: unknown;
}

/** The body as sent names one record with the fixture's instance and key and the differing data, unequal to the first. */
function sentDifferingWrite(write: Evidence, fixture: ConflictFixture): boolean {
  if (sameJson(fixture.first, fixture.differing) || write.request.method !== "POST" || !write.wire?.request.body) {
    return false;
  }
  let sent: unknown;
  try {
    sent = JSON.parse(write.wire.request.body);
  } catch {
    return false;
  }
  const records: unknown[] = Array.isArray(sent) ? sent : [sent];
  const [record] = records;
  if (records.length !== 1 || record === null || typeof record !== "object") {
    return false;
  }
  const { key, instance, data } = record as Record<string, unknown>;
  return sameJson(key, fixture.key) && instance === fixture.instanceId && sameJson(data, fixture.differing);
}

/** String values in the differing data that the first record does not hold: what only the conflicting write carries. */
function differingValues(fixture: ConflictFixture): string[] {
  const leaves = (value: unknown): string[] => {
    if (typeof value === "string") {
      return [value];
    }
    return value !== null && typeof value === "object" ? Object.values(value).flatMap(leaves) : [];
  };
  const first = new Set(leaves(fixture.first));
  return leaves(fixture.differing).filter((value) => value.length >= 8 && !first.has(value) && value !== fixture.key);
}

/**
 * 4.2-2b decoded from the owner's own reads: the same reads before and after the differing write, each answered 200, with
 * the fixture record shown in both sets. The conflict is visible when an after read carries a conflict mark or a value
 * only the differing write holds; a before read that already does leaves no clean baseline.
 */
function ownerVisibility(
  captured: Captured,
  fixture: ConflictFixture | undefined,
  marks: readonly string[]
): AssertionOutcome {
  const before = captured.exchanges?.ownerReadsBefore ?? [];
  const after = captured.exchanges?.ownerReadsAfter ?? [];
  const notRun: AssertionOutcome = {
    outcome: "not-run",
    reason: reason.fixture(
      "clean-owner-baseline-independent-post",
      "A clean owner baseline and an independent post-write capture attributable to the fixture conflict."
    ),
  };
  const shown = (reads: readonly Evidence[], values: readonly string[]) =>
    reads.find((read) => values.some((value) => fullBody(read).includes(value)));
  if (
    fixture === undefined ||
    before.length === 0 ||
    before.length !== after.length ||
    before.some((read, index) => read === after[index] || read.request.url !== after[index]?.request.url) ||
    [...before, ...after].some((read) => read.request.method !== "GET" || read.response.status !== 200) ||
    shown(before, [fixture.key]) === undefined ||
    shown(after, [fixture.key]) === undefined
  ) {
    return notRun;
  }
  const signs = [...marks, ...differingValues(fixture)];
  if (signs.length === 0 || shown(before, signs) !== undefined) {
    return notRun;
  }
  const visible = shown(after, signs);
  const [firstAfter] = after;
  if (firstAfter === undefined) {
    return notRun;
  }
  return decide(
    visible !== undefined,
    "Append-only owner conflict surface",
    `Owner reads after the conflicting write (${after.length}) show it: ${visible !== undefined}; the same reads before it showed nothing.`,
    visible ?? firstAfter
  );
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
    const { producer: write } = captured.exchanges ?? {};
    const { fixture } = captured;
    const marks = (captured.conflictMarks ?? []).filter((mark) => mark.length > 0);
    // 4.2-2a observes only the producer's report. Duplicate invariance (stored record, emitted_at, no version or change
    // event) is 4.2-1a and 4.2-1b, judged by their own cases; nothing here claims it.
    const tied = usable(write) && fixture !== undefined && sentDifferingWrite(write, fixture);
    const reported = tied && marks.length > 0 ? marks.some((mark) => fullBody(write).includes(mark)) : undefined;
    const producer: AssertionOutcome =
      tied && reported !== undefined
        ? decide(
            reported,
            "Append-only producer write",
            `The producer's answer to the same-key write with different data names the conflict: ${reported}.`,
            write
          )
        : {
            outcome: "not-run",
            reason: reason.fixture(
              "captured-profile-write-response-differing",
              "A captured profile write response, tied to the same-key write with different data, and the profile's conflict marks."
            ),
          };
    const owner = ownerVisibility(captured, fixture, marks);
    return { byRecord: { "4.2-2a": producer, "4.2-2b": owner } };
  }),
  verdict: "per-record",
} as const;
