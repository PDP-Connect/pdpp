// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { CaseStop, established, needed } from "../harness/case-stop.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  expectBlobRefusal,
  grantOf,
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
  established(
    handles.every((handle) => family.fixture.ownerAuthorizedInstances?.[stream.name]?.includes(handle)),
    reason.fixture(
      "independently-arranged-owner-scope-covering",
      "The target supplies no independently arranged owner scope covering both fixture instances."
    )
  );
  const blob = needed(
    family.fixture.blobs.find(
      ({ instanceId, recordId }) => instanceId === instances.first && recordId === records.blobbed
    ),
    reason.fixture(
      "blob-known-readable-referencing-record",
      "The target supplies no blob with a known readable referencing record."
    )
  );
  const seen = new Observation("Single-record and blob requests with and without an instance selector", true);
  const path = recordPath(stream.name, records.deletable);
  const blobPath = `/blobs/${encodeURIComponent(blob.id)}`;
  // The owner scope covers both instances without a client grant, so the owner legs are decided first. Core 1398 and
  // 1184/1210 do not oblige an AS to issue a client grant that lists two instances of one stream (fan-in): the client
  // legs need that grant, and its refusal leaves them undecided unless an owner leg already failed.
  const query = { instance_id: instances.first };
  const ownerDetail = await seen.get(family, path, { token: owner, query });
  established(
    decodedRecordReply(ownerDetail, records.deletable) && object(ownerDetail.json).instance_id === instances.first,
    reason.fixture(
      "readable-disposable-record-both-multi",
      "The target supplies no readable disposable record under both multi-instance scopes."
    )
  );
  const ownerMissing = await seen.get(family, path, { token: owner });
  const deleteMissing = await seen.get(family, path, { token: owner, method: "DELETE" });
  for (const [label, reply] of [
    ["owner detail", ownerMissing],
    ["owner delete", deleteMissing],
  ] as const) {
    seen.expectResponse(
      reply,
      matchesResourceError(reply, "invalid_request"),
      `The ${label} without instance_id returned 400 invalid_request.`,
      `The ${label} without instance_id did not return 400 invalid_request.`,
      `the ${label} without instance_id`
    );
    seen.cite(`The explicit selector control for ${label} returned HTTP ${ownerDetail.status}.`);
  }
  let grant: Awaited<ReturnType<typeof grantOf>>;
  try {
    grant = await grantOf(family, [
      { name: stream.name, instanceIds: handles, fields: [...new Set([...stream.requiredFields, "id", "blob_ref"])] },
    ]);
  } catch (error) {
    if (seen.failed && (error instanceof CaseStop || error instanceof ProductAnswer)) {
      return seen.outcome();
    }
    throw error;
  }
  const { token } = grant;
  // The client selects the instance by its grant's handle (Core 2183).
  const clientQuery = { instance_id: servedHandle(grant, instances.first) };
  const clientDetail = await seen.get(family, path, { token, query: clientQuery });
  const blobUrl = new URL(`${family.queryBase}${blobPath}`);
  const fetchBlob = (selected: boolean) =>
    seen.raw(family, blobUrl.href, {
      token,
      headers: { "PDPP-Version": "0.1" },
      ...(selected && { query: clientQuery }),
    });
  const blobControl = await fetchBlob(true);
  established(
    decodedRecordReply(clientDetail, records.deletable) &&
      object(clientDetail.json).instance_id === clientQuery.instance_id,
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

  const clientMissing = await seen.get(family, path, { token });
  const blobMissing = await fetchBlob(false);
  seen.expectResponse(
    clientMissing,
    matchesResourceError(clientMissing, "invalid_request"),
    "The client detail without instance_id returned 400 invalid_request.",
    "The client detail without instance_id did not return 400 invalid_request.",
    "the client detail without instance_id"
  );
  seen.cite(`The explicit selector control for client detail returned HTTP ${clientDetail.status}.`);
  expectBlobRefusal(
    seen,
    blobMissing,
    matchesResourceError(blobMissing, "invalid_request"),
    "The blob fetch without instance_id returned 400 invalid_request.",
    "The blob fetch without instance_id did not return 400 invalid_request."
  );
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
  const delta = await seen.get(family, path, { token, query: { ...query, changes_since: checkpoint } });
  const changed = dataOf(delta);
  const changedRecord = changed.find(({ id }) => id === records.shared);
  const exactTombstone = {
    object: "record",
    stream: primary.name,
    instance_id: handle,
    id: records.deletable,
    deleted: true,
  };
  seen.expectResponse(
    delta,
    decodedListReply(delta) &&
      object(delta.json).has_more === false &&
      changed.length === 2 &&
      changedRecord?.instance_id === handle &&
      changedRecord.deleted !== true &&
      isDeepStrictEqual(changedRecord.data, startingRecord) &&
      changed.some((row) => isDeepStrictEqual(row, exactTombstone)),
    "The authorized change survived sparse projection, the hidden edit was omitted, and the tombstone kept its exact shape.",
    "The sparse sync changed eligibility or changed the exact client tombstone shape.",
    "the resumed sparse sync after the three independent fixture changes"
  );
  return seen.outcome();
});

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
