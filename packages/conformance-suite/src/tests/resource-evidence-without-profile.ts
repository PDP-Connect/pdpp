// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isStop, stop } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  grantOf,
  instanceQuery,
  Observation,
  object,
  servedHandle,
} from "./resource-family-kit.ts";

/**
 * The delivery duties of Core 459 and 2607. Core 466 states their condition itself: "A resource server that implements
 * no evidence type delivers no evidence and still conforms." Each is Not applicable only when the client and owner reads
 * the case made served no evidence item, never from an inventory or declaration the adapter supplies.
 */
const DELIVERY_RECORDS = [
  "4.7-28.1",
  "4.7-28.2a",
  "4.7-28.2b",
  "4.7-28.3",
  "4.7-28.4",
  "RS-28a",
  "RS-28c",
  "RS-28e",
] as const;

export function evidenceConditionAbsent(
  recordId: "4.7-8a" | "4.7-8b" | "4.7-29a" | "RS-28b" | (typeof DELIVERY_RECORDS)[number],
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

const DECLARED = "The deployed evidence profile's producer, fixture and named independent verifier";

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
  if (family.fixture.evidenceProfile) {
    throw stop.fixture("declared", DECLARED);
  }
  const stream = streams.primary;
  const instanceId = instances.first;
  const related = family.fixture.streams.find(({ name }) => name === streams.related);
  const grant = await grantOf(family, [
    { name: stream, fields: ["id", "title"], instanceIds: [instanceId] },
    ...(related?.instanceIds.includes(instanceId)
      ? [{ name: related.name, fields: [...new Set([...related.requiredFields, "id"])], instanceIds: [instanceId] }]
      : []),
  ]);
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
    throw stop.fixture("declared", DECLARED);
  }
  const delivery = await deliveryAbsent(family, {
    token,
    detail: reply,
    detailSeen: seen,
    clientStreams: [stream, ...(related?.instanceIds.includes(instanceId) ? [related.name] : [])],
  });
  // Core 4.7 line 466 makes these duties conditional on the product implementing an evidence type. No HTTP answer
  // states which types it implements, and the adapter's own inventory (a label and a hash) is a claim, not an answer,
  // so it never decides "not applicable". The sampled record's absent evidence member shows nothing about the rest.
  const conditional = (_id: Parameters<typeof evidenceConditionAbsent>[0]): AssertionOutcome => ({
    outcome: "not-run",
    reason: reason.fixture(
      "evidence-type-inventory-over-http",
      "A product answer that shows which evidence types it implements, or a positive item that exercises this Core condition. Core defines no HTTP surface that publishes the set, so an inventory the adapter supplies does not decide it."
    ),
  });
  return {
    byRecord: {
      "4.7-8a": conditional("4.7-8a"),
      "4.7-8b": conditional("4.7-8b"),
      "4.7-28.1": delivery("4.7-28.1"),
      "4.7-28.2a": delivery("4.7-28.2a"),
      "4.7-28.2b": delivery("4.7-28.2b"),
      "4.7-28.3": delivery("4.7-28.3"),
      "4.7-28.4": delivery("4.7-28.4"),
      "4.7-29a": conditional("4.7-29a"),
      "RS-28a": delivery("RS-28a"),
      "RS-28b": conditional("RS-28b"),
      "RS-28c": delivery("RS-28c"),
      "RS-28d": await tombstoneWithoutEvidence(family, `${caseId}@RS-28d`, { base, stream, instanceId, handle, token }),
      "RS-28e": delivery("RS-28e"),
    },
  };
}

type DeliveryRecord = (typeof DELIVERY_RECORDS)[number];

/**
 * Reads the case makes to see whether the product delivers any evidence item, on the client token and on the owner
 * token: the client detail read the caller already made, a list read of each granted stream, an owner detail read of
 * the shared record and an owner list read of every fixture stream. An item on any of them is a stop (an evidence
 * profile exists and is not declared); an empty `evidence` array means the same as no member (Core 416). The sample is
 * the first page of up to 100 records per stream, so it shows what was read, not every record.
 */
async function deliveryAbsent(
  family: ResourcesFamily,
  {
    token,
    detail,
    detailSeen,
    clientStreams,
  }: { token: string; detail: PdppResponse; detailSeen: Observation; clientStreams: readonly string[] }
): Promise<(id: DeliveryRecord) => AssertionOutcome> {
  const { records, instances, streams } = family.fixture.cast;
  const owner = family.ownerToken;
  if (!owner) {
    const missing: AssertionOutcome = {
      outcome: "not-run",
      reason: reason.control(
        "resources.ownerToken",
        "An owner bearer to read the same streams, so that delivery on owner-token reads is observed"
      ),
    };
    return () => missing;
  }
  const unread: AssertionOutcome = {
    outcome: "not-run",
    reason: reason.fixture(
      "ordinary-decoded-client-owner-reads-observe-delivery",
      "Ordinary decoded client and owner list and detail reads of the fixture streams, to observe whether any evidence item is delivered"
    ),
  };
  const listing = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;
  const lists = (seen: Observation, bearer: string, names: readonly string[]) =>
    Promise.all(names.map((name) => seen.get(family, listing(name), { token: bearer, query: { limit: "100" } })));

  const clientSeen = new Observation("Client reads without an evidence profile", true);
  clientSeen.adopt(detailSeen, detail);
  const clientLists = await lists(clientSeen, token, clientStreams);
  const ownerSeen = new Observation("Owner reads without an evidence profile", true);
  const ownerDetail = await ownerSeen.get(family, `${listing(streams.primary)}/${encodeURIComponent(records.shared)}`, {
    token: owner,
    query: instanceQuery(family, instances.first),
  });
  const ownerNames = family.fixture.streams.map(({ name }) => name);
  const ownerLists = await lists(ownerSeen, owner, ownerNames);

  const decoded =
    decodedRecordReply(detail, records.shared) &&
    decodedRecordReply(ownerDetail, records.shared) &&
    [...clientLists, ...ownerLists].every(decodedListReply);
  if (!decoded) {
    return () => unread;
  }
  const clientRows = [object(detail.json), ...clientLists.flatMap(dataOf)];
  const ownerRows = [object(ownerDetail.json), ...ownerLists.flatMap(dataOf)];
  if (![...clientRows, ...ownerRows].every(absent)) {
    throw stop.fixture("declared", DECLARED);
  }
  clientSeen.expect(
    true,
    `${clientRows.length} client records over ${clientStreams.join(", ")} carried no evidence member.`,
    "",
    [detail, ...clientLists]
  );
  ownerSeen.expect(
    true,
    `${ownerRows.length} owner records over ${ownerNames.join(", ")} carried no evidence member.`,
    "",
    [ownerDetail, ...ownerLists]
  );
  const [client, owned] = [clientSeen.outcome(), ownerSeen.outcome()];
  if (client.outcome !== "pass" || owned.outcome !== "pass") {
    return () => unread;
  }
  const why =
    "Core 4.7 line 466: a resource server that implements no evidence type delivers no evidence and still conforms. " +
    "Detail and first-page list reads on the client token and on the owner token delivered no evidence item (an empty array reads as none, Core 416).";
  const evidence: [AssertionEvidence, ...AssertionEvidence[]] = [...client.evidence, ...owned.evidence];
  return (id) => evidenceConditionAbsent(id, why, evidence);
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
