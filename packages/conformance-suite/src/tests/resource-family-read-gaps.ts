// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  expectBlobRefusal,
  type GrantFor,
  grantOf,
  grantsOf,
  matchesResourceError,
  Observation,
  object,
  servedHandle,
  settleResourceRequests,
} from "./resource-family-kit.ts";

const recordPath = (stream: string, id: string) =>
  `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`;

const selector = defineCase("missing-instance-selector-refusals", ["RS-23f"], async (family) => {
  const { instances, records, streams } = family.fixture.cast;
  const owner = needed(
    family.ownerToken,
    reason.control(
      "resources.ownerToken",
      "The target supplies no owner credential for detail and delete selector checks."
    )
  );
  const stream = needed(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    reason.fixture("primary-record-fixture", "The target supplies no primary record fixture.")
  );
  const handles = [instances.first, instances.second];
  const blob = needed(
    family.fixture.blobs.find(
      ({ instanceId, recordId }) => instanceId === instances.first && recordId === records.blobbed
    ),
    reason.fixture(
      "blob-known-readable-referencing-record",
      "The target supplies no blob with a known readable referencing record."
    )
  );
  // The server may not issue fan-in (Core 1184, 1398). On that named refusal the client reads under the first
  // instance's own grant: the client's reads that omit instance_id, which only a grant over several instances makes
  // refusable, are not arranged, and the owner's reads, whose scope covers both instances, decide.
  const issuedFor = await grantsOf(family, [
    { name: stream.name, instanceIds: handles, fields: [...new Set([...stream.requiredFields, "id", "blob_ref"])] },
  ]);
  const grant = (issuedFor.issued[0] as GrantFor).grant;
  const { token } = grant;
  const seen = new Observation("Single-record and blob requests with and without an instance selector", true);
  // Core 2602 binds the refusal to a query context that covers more than one instance. Each context's own list read
  // shows which instances it covers: the grant's served handles for the client, the owner's handles for the owner.
  const covered = async (bearer: string) => {
    const seenHandles = new Set<string>();
    let cursor: string | undefined;
    for (let index = 0; index < 25; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each page needs the preceding cursor, sent with the same request context.
      const page = await seen.get(family, `/streams/${encodeURIComponent(stream.name)}/records`, {
        token: bearer,
        query: { limit: "100", ...(cursor && { cursor }) },
      });
      if (!decodedListReply(page)) {
        return seenHandles;
      }
      for (const { instance_id } of dataOf(page)) {
        if (typeof instance_id === "string") {
          seenHandles.add(instance_id);
        }
      }
      const next = object(page.json).next_cursor;
      if (object(page.json).has_more !== true || typeof next !== "string") {
        return seenHandles;
      }
      cursor = next;
    }
    return seenHandles;
  };
  const clientCovered = await covered(token);
  const ownerCovered = await covered(owner);
  established(
    // On the named fan-in refusal the grant lists the first instance only; the owner's scope still covers both.
    (issuedFor.fanInRefused ? [instances.first] : handles).every((handle) =>
      clientCovered.has(servedHandle(grant, handle))
    ),
    reason.fixture(
      "client-grant-covering-both-instances",
      "The issued client grant's own list read does not cover both fixture instances."
    )
  );
  established(
    handles.every((handle) => ownerCovered.has(handle)),
    reason.fixture(
      "owner-scope-covering-both-instances",
      "The owner's own list read does not cover both fixture instances."
    )
  );
  const path = recordPath(stream.name, records.deletable);
  const blobPath = `/blobs/${encodeURIComponent(blob.id)}`;
  // The owner selects the instance by the owner's handle, the client by its grant's handle (Core 2183).
  const query = { instance_id: instances.first };
  const clientQuery = { instance_id: servedHandle(grant, instances.first) };
  const clientDetail = await seen.get(family, path, { token, query: clientQuery });
  const ownerDetail = await seen.get(family, path, { token: owner, query });
  const blobUrl = new URL(`${family.queryBase}${blobPath}`);
  const fetchBlob = (selected: boolean) =>
    seen.raw(family, blobUrl.href, {
      token,
      headers: { "PDPP-Version": "0.1" },
      ...(selected && { query: clientQuery }),
    });
  const blobControl = await fetchBlob(true);
  established(
    (
      [
        [clientDetail, clientQuery.instance_id],
        [ownerDetail, instances.first],
      ] as const
    ).every(
      ([reply, handle]) => decodedRecordReply(reply, records.deletable) && object(reply.json).instance_id === handle
    ),
    reason.fixture(
      "readable-disposable-record-both-multi",
      "The target supplies no readable disposable record under both multi-instance scopes."
    )
  );
  established(
    blobControl.status === 302 ||
      (blobControl.status === 200 && blob.bytes !== undefined && Buffer.from(blobControl.body).equals(blob.bytes)),
    reason.fixture("authorized-fetch-named-blob", "The target supplies no authorized fetch for the named blob.")
  );

  const clientMissing = issuedFor.fanInRefused ? undefined : await seen.get(family, path, { token });
  const ownerMissing = await seen.get(family, path, { token: owner });
  const blobMissing = issuedFor.fanInRefused ? undefined : await fetchBlob(false);
  await family.beforeOwnerDelete?.();
  const deleteMissing = await seen.get(family, path, { token: owner, method: "DELETE" });
  for (const [label, reply, control] of [
    ...(clientMissing ? ([["client detail", clientMissing, clientDetail]] as const) : []),
    ["owner detail", ownerMissing, ownerDetail],
    ["owner delete", deleteMissing, ownerDetail],
  ] as const) {
    seen.expectResponse(
      reply,
      matchesResourceError(reply, "invalid_request"),
      `The ${label} without instance_id returned 400 invalid_request.`,
      `The ${label} without instance_id did not return 400 invalid_request.`,
      `the ${label} without instance_id`
    );
    seen.cite(`The explicit selector control for ${label} returned HTTP ${control.status}.`);
  }
  if (blobMissing) {
    expectBlobRefusal(
      seen,
      blobMissing,
      matchesResourceError(blobMissing, "invalid_request"),
      "The blob fetch without instance_id returned 400 invalid_request.",
      "The blob fetch without instance_id did not return 400 invalid_request."
    );
  }
  if (issuedFor.fanInRefused) {
    seen.cite(
      "The client's reads without instance_id were not arranged: the server refused a grant over two instances with unsupported_instance_fan_in, which Core 1398 does not oblige."
    );
  }
  seen.expect(true, "The explicitly selected blob fetch delivered the authorized blob.", "", [blobControl]);
  if (seen.failed) {
    return seen.outcome();
  }
  const deleteControl = await seen.get(family, path, { token: owner, query, method: "DELETE" });
  established(
    deleteControl.status === 204,
    reason.fixture(
      "successful-owner-delete-disposable-record",
      "The target supplies no successful owner delete of the same disposable record with its instance selector."
    )
  );
  seen.cite("The explicitly selected owner delete returned HTTP 204.");
  return seen.outcome();
});

const floorSync = defineCase("sparse-floor-preserves-sync-eligibility-and-tombstones", ["RS-30d"], async (family) => {
  const { instances, records, streams } = family.fixture.cast;
  const write = needed(
    family.controls?.write,
    reason.control(
      "resources.controls.write",
      "The target supplies no control for editing and removing fixture records."
    )
  );
  const primary = needed(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    reason.fixture(
      "primary-stream-frozen-field-floor",
      "The target supplies no primary stream with a frozen field floor."
    )
  );
  established(
    isDeepStrictEqual(primary.requiredFields, ["id"]),
    reason.fixture(
      "fixture-whose-frozen-floor-consists",
      "The target supplies no fixture whose frozen floor consists of id."
    )
  );
  const grantFields = ["id", "title", "created_at"];
  const grant = await grantOf(family, [{ name: primary.name, instanceIds: [instances.first], fields: grantFields }]);
  const { token, issuedGrant } = grant;
  const handle = servedHandle(grant, instances.first);
  const frozen = needed(
    (Array.isArray(object(issuedGrant).streams) ? (object(issuedGrant).streams as unknown[]) : [])
      .map(object)
      .find(({ name }) => name === primary.name),
    reason.fixture(
      "issued-grant-showing-frozen-field",
      "The target supplies no issued grant showing the frozen field floor."
    )
  );
  established(
    isDeepStrictEqual(frozen.required_fields, primary.requiredFields) && isDeepStrictEqual(frozen.fields, grantFields),
    reason.fixture(
      "issued-grant-does-not-establish",
      "The issued grant does not establish the fixture's required fields and allowed projection."
    )
  );
  const seen = new Observation("Sync with an explicit sparse request and a frozen required field", true);
  const path = `/streams/${encodeURIComponent(primary.name)}/records`;
  const query = { fields: "created_at", limit: "100" };
  const first = await seen.get(family, path, { token, query: { ...query, changes_since: "beginning" } });
  const opening = dataOf(first);
  const startingRecord = object(
    opening.find(({ id, instance_id }) => id === records.shared && instance_id === handle)?.data
  );
  established(
    Object.keys(startingRecord).length === 2 &&
      startingRecord.id === records.shared &&
      typeof startingRecord.created_at === "string",
    reason.fixture(
      "starting-sparse-row-including-required",
      "A starting sparse row including the required id alongside the explicitly requested creation time."
    )
  );
  const checkpoint = established(
    decodedListReply(first) &&
      object(first.json).has_more === false &&
      [records.shared, records.blobbed, records.deletable].every((id) =>
        opening.some(
          (row) => row.id === id && row.instance_id === handle && row.deleted !== true && object(row.data).id === id
        )
      ) &&
      typeof object(first.json).next_changes_since === "string" &&
      (object(first.json).next_changes_since as string),
    reason.fixture(
      "terminal-sparse-sync-page-containing",
      "The target supplies no terminal sparse sync page containing the three floor-bounded witnesses."
    )
  );
  const scope = { stream: primary.name, instanceId: instances.first };
  await write({ ...scope, kind: "patch", id: records.shared, data: { title: "Changed authorized title" } });
  await write({ ...scope, kind: "patch", id: records.blobbed, data: { body: "Changed withheld text" } });
  await write({ ...scope, kind: "remove", id: records.deletable });
  const replies: PdppResponse[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let terminal = false;
  for (let page = 0; page < 100; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page provides the next cursor for this session.
    const delta = await seen.get(family, path, { token, query: { ...query, changes_since: checkpoint, cursor } });
    if (!decodedListReply(delta)) {
      break;
    }
    replies.push(delta);
    const envelope = object(delta.json);
    if (envelope.has_more === false) {
      terminal =
        typeof envelope.next_changes_since === "string" &&
        envelope.next_changes_since.length > 0 &&
        envelope.next_cursor === undefined;
      break;
    }
    const next = envelope.next_cursor;
    if (
      typeof next !== "string" ||
      next.length === 0 ||
      cursors.has(next) ||
      envelope.next_changes_since !== undefined
    ) {
      break;
    }
    cursors.add(next);
    cursor = next;
  }
  if (!terminal) {
    seen.unresolved("A complete, decoded resumed sparse sync through its terminal page.");
    return seen.outcome();
  }

  const changed = replies.flatMap(dataOf);
  const changedRecord = changed.find(({ id }) => id === records.shared);
  const exactTombstone = {
    object: "record",
    stream: primary.name,
    instance_id: handle,
    id: records.deletable,
    deleted: true,
  };
  seen.expect(
    changed.length === 2 &&
      changedRecord?.instance_id === handle &&
      changedRecord.deleted !== true &&
      isDeepStrictEqual(changedRecord.data, startingRecord) &&
      changed.some((row) => isDeepStrictEqual(row, exactTombstone)),
    "The authorized change survived sparse projection, the hidden edit was omitted, and the tombstone kept its exact shape.",
    "The sparse sync changed eligibility or changed the exact client tombstone shape.",
    replies
  );
  return seen.outcome();
});

export function noteExpiredProjectionCheckpoint(
  seen: Observation,
  reply: Parameters<Observation["expectResponse"]>[0],
  label: string
): boolean {
  if (reply.status !== 410 || !matchesResourceError(reply, "cursor_expired")) {
    return false;
  }
  seen.unresolved(`the resumed sync under ${label}, whose checkpoint expired`);
  return true;
}

const projection = defineCase("sync-uses-client-grant-and-owner-projections", ["RS-7c"], async (family) => {
  const { instances, records, streams } = family.fixture.cast;
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "The target supplies no control for changing individual stored fields.")
  );
  const owner = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "The target supplies no owner bearer for sync.")
  );
  const view = needed(
    family.fixture.ownerQuery?.view,
    reason.fixture("owner-query-view", "The target supplies no resolved title view for owner sync.")
  );
  const primary = needed(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    reason.fixture("primary-fixture-stream", "The target supplies no primary fixture stream.")
  );
  const grant = await grantOf(family, [
    { name: primary.name, instanceIds: [instances.first], fields: ["id", "title"] },
  ]);
  const { token, issuedGrant } = grant;
  const frozenStreams = object(issuedGrant).streams;
  established(
    Array.isArray(frozenStreams) &&
      frozenStreams.some(
        (stream: unknown) =>
          object(stream).name === primary.name && isDeepStrictEqual(object(stream).fields, ["id", "title"])
      ),
    reason.fixture(
      "issued-grant-independently-freezes-id",
      "The target supplies no issued grant that independently freezes id and title."
    )
  );
  const seen = new Observation("Client and owner sync of the same projected field changes", true);
  const path = `/streams/${encodeURIComponent(primary.name)}/records`;
  // Each context reads the instance by its own handle: the client's grant handle or the owner's (Core 2183).
  const clientHandle = servedHandle(grant, instances.first);
  const requests = [
    { label: "frozen client grant", token, handle: clientHandle, query: {}, field: "title", changed: records.shared },
    {
      label: "owner fields",
      token: owner,
      handle: instances.first,
      query: { fields: "body" },
      field: "body",
      changed: records.blobbed,
    },
    {
      label: "owner view",
      token: owner,
      handle: instances.first,
      query: { view },
      field: "title",
      changed: records.shared,
    },
  ] as const;
  const open = async (context: (typeof requests)[number]) => {
    const reply = await seen.get(family, path, {
      token: context.token,
      query: { ...context.query, limit: "100", changes_since: "beginning" },
    });
    const { next_changes_since: checkpoint, has_more: more } = object(reply.json);
    established(
      decodedListReply(reply) &&
        more === false &&
        [records.shared, records.blobbed].every((id) =>
          dataOf(reply).some(
            (row) =>
              row.id === id &&
              row.instance_id === context.handle &&
              Object.keys(object(row.data)).every((field) => field === "id" || field === context.field)
          )
        ),
      reason.fixture(
        "complete-opening-sync-two-seeded",
        `A complete opening sync with the two seeded witnesses under ${context.label}.`
      )
    );
    return {
      ...context,
      checkpoint: established(
        typeof checkpoint === "string" && checkpoint,
        reason.fixture("terminal-sync-checkpoint", "A terminal sync checkpoint.")
      ),
    };
  };
  const contexts = await settleResourceRequests(requests.map(open));
  const scope = { stream: primary.name, instanceId: instances.first };
  const title = "Changed visible title";
  const body = "Changed stored body";
  await write({ ...scope, kind: "patch", id: records.shared, data: { title } });
  await write({ ...scope, kind: "patch", id: records.blobbed, data: { body } });
  const probes = await settleResourceRequests(
    contexts.map(async (context) => ({
      context,
      reply: await seen.get(family, path, {
        token: context.token,
        query: { ...context.query, limit: "100", changes_since: context.checkpoint },
      }),
    }))
  );
  for (const { context, reply } of probes) {
    // Core :321 allows expiry; this reply says nothing about the projection of the changed records.
    if (noteExpiredProjectionCheckpoint(seen, reply, context.label)) {
      continue;
    }
    const [row] = dataOf(reply);
    seen.expectResponse(
      reply,
      decodedListReply(reply) &&
        object(reply.json).has_more === false &&
        dataOf(reply).length === 1 &&
        row?.id === context.changed &&
        row.instance_id === context.handle &&
        row.deleted !== true &&
        isDeepStrictEqual(row.data, { id: context.changed, [context.field]: context.field === "title" ? title : body }),
      `The ${context.label} disclosed exactly its changed projection and omitted the other edit.`,
      `The ${context.label} disclosed the wrong eligibility set or projection after the paired edits.`,
      `the resumed sync under ${context.label}`
    );
  }
  return seen.outcome();
});

export const READ_GAP_CASES = [selector, floorSync, projection];
