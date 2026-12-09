// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isStop, stop } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { dataOf, grantOf, instanceQuery, Observation, object, servedHandle } from "./resource-family-kit.ts";

export function evidenceConditionAbsent(
  recordId: "4.7-8a" | "4.7-8b" | "4.7-29a" | "RS-28b",
  observation: string,
  evidence: readonly [AssertionEvidence, ...AssertionEvidence[]]
): AssertionOutcome {
  const { trigger } = requirementRecord(recordId);
  if (trigger.kind !== "core-condition") {
    throw new Error(`${recordId} has no Core condition for record evidence.`);
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [{ source: "Core 4.7 record evidence", observation }, ...evidence],
  };
}

const INVENTORY_SHA256 = /^[0-9a-f]{64}$/u;

const absent = (row: Readonly<Record<string, unknown>>) =>
  !Object.hasOwn(row, "evidence") || (Array.isArray(row.evidence) && row.evidence.length === 0);

function sampledRead(seen: Observation, caseId: string, assertion: string): AssertionOutcome {
  const outcome = seen.sampledOutcome(caseId, assertion);
  return outcome.outcome === "pass" && !outcome.testedOn
    ? {
        outcome: "not-run",
        reason: reason.fixture(
          "captured-exchange-named-evidence-sample",
          "A captured exchange for the named evidence sample"
        ),
      }
    : outcome;
}

export async function withoutEvidenceProfile(family: ResourcesFamily, caseId: string) {
  const { streams, instances, records } = family.fixture.cast;
  const declared = "The deployed evidence profile's producer, fixture and named independent verifier";
  if (family.fixture.evidenceProfile) {
    throw stop.fixture("declared", declared);
  }
  const stream = streams.primary;
  const instanceId = instances.first;
  const grant = await grantOf(family, [{ name: stream, fields: ["id", "title"], instanceIds: [instanceId] }]);
  const { token } = grant;
  // A client read carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
  const handle = servedHandle(grant, instanceId);
  const base = `/streams/${encodeURIComponent(stream)}/records`;
  const seen = new Observation("Ordinary record read without an evidence profile", true);
  const reply = await seen.get(family, `${base}/${encodeURIComponent(records.shared)}`, {
    token,
    query: instanceQuery(family, handle),
  });
  const row = object(reply.json);
  if (
    reply.status !== 200 ||
    row.object !== "record" ||
    row.id !== records.shared ||
    row.deleted === true ||
    row.instance_id !== handle ||
    row.stream !== stream
  ) {
    throw stop.fixture(
      "ordinary-decoded-record-read-observe",
      "An ordinary decoded record read to observe delivery without an evidence profile"
    );
  }
  if (!absent(row)) {
    throw stop.fixture("declared", declared);
  }
  const inventory = family.fixture.evidenceTypeInventory;
  const missingItem: AssertionOutcome = {
    outcome: "not-run",
    reason: reason.fixture(
      "independently-prepared-evidence-item-positive",
      "An independently prepared evidence item and positive verification control for this duty; the sampled record delivered no item."
    ),
  };
  const conditional = (id: Parameters<typeof evidenceConditionAbsent>[0]): AssertionOutcome =>
    inventory && inventory.types.length === 0 && inventory.source.trim() && INVENTORY_SHA256.test(inventory.sha256)
      ? evidenceConditionAbsent(
          id,
          "Core 4.7 line 466: the independently read inventory contains no implemented evidence type.",
          [
            {
              source: inventory.source,
              observation: `Complete empty evidence-type inventory (SHA-256 ${inventory.sha256}).`,
            },
          ]
        )
      : {
          outcome: "not-run",
          reason: reason.fixture(
            "independently-observed-evidence-type-inventory",
            "An independently observed evidence-type inventory or a positive item that exercises this Core condition."
          ),
        };
  return {
    byRecord: {
      "4.7-8a": conditional("4.7-8a"),
      "4.7-8b": conditional("4.7-8b"),
      "4.7-28.1": missingItem,
      "4.7-28.2a": missingItem,
      "4.7-28.2b": missingItem,
      "4.7-28.3": missingItem,
      "4.7-28.4": missingItem,
      "4.7-29a": conditional("4.7-29a"),
      "RS-28a": missingItem,
      "RS-28b": conditional("RS-28b"),
      "RS-28c": missingItem,
      "RS-28d": await tombstoneWithoutEvidence(family, `${caseId}@RS-28d`, { base, stream, instanceId, handle, token }),
      "RS-28e": missingItem,
    },
  };
}

async function tombstoneWithoutEvidence(
  family: ResourcesFamily,
  caseId: string,
  {
    base,
    stream,
    instanceId,
    handle,
    token,
  }: { base: string; stream: string; instanceId: string; handle: string; token: string }
): Promise<AssertionOutcome> {
  const write = family.controls?.write;
  if (!write) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "record-write-deletion-resumed-sync",
        "A record write and deletion for a resumed sync tombstone"
      ),
    };
  }

  const seen = new Observation("Sync tombstone without an evidence profile", true);
  const id = randomUUID();
  const read = (changes_since: string) =>
    seen.get(family, base, { token, query: { changes_since, fields: "title", limit: "100" } });
  const record = (row: Readonly<Record<string, unknown>>) =>
    row.id === id && row.stream === stream && row.instance_id === handle && row.object === "record";
  try {
    await write({ kind: "upsert", stream, instanceId, id, data: { id, title: "Tombstone control" } });
    const before = await read("beginning").finally(() => write({ kind: "remove", stream, instanceId, id }));
    const live = dataOf(before).find(record);
    const checkpoint = object(before.json).next_changes_since;

    if (before.status !== 200 || !live || live.deleted === true || typeof checkpoint !== "string" || !checkpoint) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "live-record-baseline-sync-completed",
          "A live record in the baseline sync and its completed checkpoint"
        ),
      };
    }
    if (!absent(live)) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "sync-evidence-type-profile-independent",
          "The sync evidence type's profile and independent verifier"
        ),
      };
    }
    const after = await read(checkpoint);
    const matching = dataOf(after).filter(record);
    if (after.status !== 200 || !matching.some(({ deleted }) => deleted === true)) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "decoded-tombstone-fixture-record-was",
          "A decoded tombstone after the fixture record was deleted"
        ),
      };
    }
    seen.expect(
      matching.every((row) => row.deleted === true && !Object.hasOwn(row, "evidence")),
      "Core 4.7 line 468: the tombstone omitted the evidence member. The live record had no evidence to renew.",
      "The deleted record carried an evidence member or was also returned as a live record.",
      [before, after]
    );
    return sampledRead(
      seen,
      caseId,
      "Deletion followed by a resumed sync returning a tombstone; evidence-only change eligibility was not exercised."
    );
  } catch (error) {
    if (!(isStop(error) || isStop(error) || isStop(error))) {
      throw error;
    }
    seen.unresolved("A completed sync across a fixture record deletion");
    return seen.outcome();
  }
}
