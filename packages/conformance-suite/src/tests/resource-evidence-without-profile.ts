// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { CoreContractUnavailable } from "../harness/http.ts";
import { IncompleteExchange } from "../harness/incomplete-exchange.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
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

const absent = (row: Readonly<Record<string, unknown>>) =>
  !Object.hasOwn(row, "evidence") || (Array.isArray(row.evidence) && row.evidence.length === 0);

function sampledRead(seen: Observation, caseId: string, assertion: string): AssertionOutcome {
  const outcome = seen.sampledOutcome(caseId, assertion);
  return outcome.outcome === "pass" && !outcome.testedOn
    ? { outcome: "not-verified", missingInput: "A captured exchange for the named evidence sample" }
    : outcome;
}

export async function withoutEvidenceProfile(family: ResourcesFamily, caseId: string) {
  const { streams, instances, records } = family.fixture.cast;
  const declared = "The deployed evidence profile's producer, fixture and named independent verifier";
  if (family.fixture.evidenceProfile) {
    throw new MissingFamilyInput(declared, { owner: "target" });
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
    throw new MissingFamilyInput("An ordinary decoded record read to observe delivery without an evidence profile", {
      owner: "target",
    });
  }
  if (!absent(row)) {
    throw new MissingFamilyInput(declared, { owner: "target" });
  }
  seen.expect(
    true,
    "The ordinary record read delivered no evidence. Core 4.7 line 466 permits a server with no evidence type to deliver none.",
    "",
    [reply]
  );
  const sampled = (id: string) =>
    sampledRead(
      seen,
      `${caseId}@${id}`,
      "Ordinary client record read without an evidence item; item shape, references and verification were not exercised."
    );
  // The ordinary read observed one record's delivery. A condition counts as absent for what that read showed, and the
  // evidence says so: it does not claim the deployment has no composed binding, unchecked item or ingest path.
  const delivery = seen.outcome();
  const read = `The ordinary client read of record ${records.shared} delivered no evidence item`;
  const conditional = (id: Parameters<typeof evidenceConditionAbsent>[0], showed: string) =>
    delivery.outcome === "pass"
      ? evidenceConditionAbsent(
          id,
          `${read}, so ${showed} Other records, owner reads and any evidence ingest path were not observed.`,
          delivery.evidence
        )
      : delivery;
  const composedBinding = "no composed binding or mapping item was observed in it.";
  const uncheckedItem = "no item the server cannot check was passed through in it.";
  const perRecordDecision = "no per-record delivery decision was observed in it.";
  return {
    byRecord: {
      "4.7-8a": conditional("4.7-8a", composedBinding),
      "4.7-8b": conditional("4.7-8b", composedBinding),
      "4.7-28.1": sampled("4.7-28.1"),
      "4.7-28.2a": sampled("4.7-28.2a"),
      "4.7-28.2b": sampled("4.7-28.2b"),
      "4.7-28.3": sampled("4.7-28.3"),
      "4.7-28.4": sampled("4.7-28.4"),
      "4.7-29a": conditional("4.7-29a", uncheckedItem),
      "RS-28a": sampled("RS-28a"),
      "RS-28b": conditional("RS-28b", perRecordDecision),
      "RS-28c": sampled("RS-28c"),
      "RS-28d": await tombstoneWithoutEvidence(family, `${caseId}@RS-28d`, { base, stream, instanceId, handle, token }),
      "RS-28e": await ownerWithoutEvidence(family, base, records.shared, instanceId),
    },
  };
}

async function ownerWithoutEvidence(
  family: ResourcesFamily,
  base: string,
  id: string,
  instanceId: string
): Promise<AssertionOutcome> {
  const seen = new Observation("Owner record read without an evidence profile", true);
  const missing = "An ordinary decoded owner read to observe owner evidence delivery";
  if (!family.ownerToken) {
    seen.unresolved(missing);
    return seen.outcome();
  }
  try {
    const reply = await seen.get(family, `${base}/${encodeURIComponent(id)}`, {
      token: family.ownerToken,
      query: instanceQuery(family, instanceId),
    });
    const row = object(reply.json);
    if (reply.status !== 200 || row.object !== "record" || row.id !== id || row.instance_id !== instanceId) {
      seen.unresolved(missing);
    } else if (absent(row)) {
      seen.expect(true, "The owner read delivered no evidence, as permitted by Core 4.7 lines 449 and 466.", "", [
        reply,
      ]);
    } else {
      seen.unresolved("The owner evidence type's profile and independent verifier");
    }
  } catch (error) {
    if (!(error instanceof IncompleteExchange || error instanceof CoreContractUnavailable)) {
      throw error;
    }
    seen.unresolved(missing);
  }
  return seen.outcome();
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
    return { outcome: "not-verified", missingInput: "A record write and deletion for a resumed sync tombstone" };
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
        outcome: "not-verified",
        missingInput: "A live record in the baseline sync and its completed checkpoint",
      };
    }
    if (!absent(live)) {
      return { outcome: "not-verified", missingInput: "The sync evidence type's profile and independent verifier" };
    }
    const after = await read(checkpoint);
    const matching = dataOf(after).filter(record);
    if (after.status !== 200 || !matching.some(({ deleted }) => deleted === true)) {
      return { outcome: "not-verified", missingInput: "A decoded tombstone after the fixture record was deleted" };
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
    if (
      !(
        error instanceof MissingFamilyInput ||
        error instanceof IncompleteExchange ||
        error instanceof CoreContractUnavailable
      )
    ) {
      throw error;
    }
    seen.unresolved("A completed sync across a fixture record deletion");
    return seen.outcome();
  }
}
