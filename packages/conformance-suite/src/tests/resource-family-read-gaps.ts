// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  expectBlobRefusal,
  grantOf,
  input,
  matchesResourceError,
  Observation,
  object,
  settleResourceRequests,
} from "./resource-family-kit.ts";

const recordPath = (stream: string, id: string) =>
  `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`;

const selector = defineCase("missing-instance-selector-refusals", ["RS-23f"], async (family) => {
  const { instances, records, streams } = family.fixture.cast;
  const owner = input(
    family.ownerToken,
    "The target supplies no owner credential for detail and delete selector checks."
  );
  const stream = input(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    "The target supplies no primary record fixture."
  );
  const handles = [instances.first, instances.second];
  input(
    handles.every((handle) => family.fixture.ownerAuthorizedInstances?.[stream.name]?.includes(handle)),
    "The target supplies no independently arranged owner scope covering both fixture instances."
  );
  const blob = input(
    family.fixture.blobs.find(
      ({ instanceId, recordId }) => instanceId === instances.first && recordId === records.blobbed
    ),
    "The target supplies no blob with a known readable referencing record."
  );
  const { token } = await grantOf(family, [
    { name: stream.name, instanceIds: handles, fields: [...new Set([...stream.requiredFields, "id", "blob_ref"])] },
  ]);
  const seen = new Observation("Single-record and blob requests with and without an instance selector", true);
  const path = recordPath(stream.name, records.deletable);
  const blobPath = `/blobs/${encodeURIComponent(blob.id)}`;
  const query = { instance_id: instances.first };
  const clientDetail = await seen.get(family, path, { token, query });
  const ownerDetail = await seen.get(family, path, { token: owner, query });
  const blobUrl = new URL(`${family.queryBase}${blobPath}`);
  const fetchBlob = (selected: boolean) =>
    seen.raw(family, blobUrl.href, {
      token,
      headers: { "PDPP-Version": "0.1" },
      ...(selected && { query }),
    });
  const blobControl = await fetchBlob(true);
  input(
    [clientDetail, ownerDetail].every(
      (reply) => decodedRecordReply(reply, records.deletable) && object(reply.json).instance_id === instances.first
    ),
    "The target supplies no readable disposable record under both multi-instance scopes."
  );
  input(
    blobControl.status === 302 ||
      (blobControl.status === 200 && blob.bytes !== undefined && Buffer.from(blobControl.body).equals(blob.bytes)),
    "The target supplies no authorized fetch for the named blob."
  );

  const clientMissing = await seen.get(family, path, { token });
  const ownerMissing = await seen.get(family, path, { token: owner });
  const blobMissing = await fetchBlob(false);
  const deleteMissing = await seen.get(family, path, { token: owner, method: "DELETE" });
  for (const [label, reply, control] of [
    ["client detail", clientMissing, clientDetail],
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
  input(
    deleteControl.status === 204,
    "The target supplies no successful owner delete of the same disposable record with its instance selector."
  );
  seen.cite("The explicitly selected owner delete returned HTTP 204.");
  return seen.outcome();
});

const floorSync = defineCase("sparse-floor-preserves-sync-eligibility-and-tombstones", ["RS-30d"], async (family) => {
  const { instances, records, streams } = family.fixture.cast;
  const write = input(
    family.controls?.write,
    "The target supplies no control for editing and removing fixture records."
  );
  const primary = input(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    "The target supplies no primary stream with a frozen field floor."
  );
  input(
    isDeepStrictEqual(primary.requiredFields, ["id"]),
    "The target supplies no fixture whose frozen floor consists of id."
  );
  const grantFields = ["id", "title", "created_at"];
  const { token, issuedGrant } = await grantOf(family, [
    { name: primary.name, instanceIds: [instances.first], fields: grantFields },
  ]);
  const frozen = input(
    (Array.isArray(object(issuedGrant).streams) ? (object(issuedGrant).streams as unknown[]) : [])
      .map(object)
      .find(({ name }) => name === primary.name),
    "The target supplies no issued grant showing the frozen field floor."
  );
  input(
    isDeepStrictEqual(frozen.required_fields, primary.requiredFields) && isDeepStrictEqual(frozen.fields, grantFields),
    "The issued grant does not establish the fixture's required fields and allowed projection."
  );
  const seen = new Observation("Sync with an explicit sparse request and a frozen required field", true);
  const path = `/streams/${encodeURIComponent(primary.name)}/records`;
  const query = { fields: "created_at", limit: "100" };
  const first = await seen.get(family, path, { token, query: { ...query, changes_since: "beginning" } });
  const opening = dataOf(first);
  const startingRecord = object(
    opening.find(({ id, instance_id }) => id === records.shared && instance_id === instances.first)?.data
  );
  input(
    Object.keys(startingRecord).length === 2 &&
      startingRecord.id === records.shared &&
      typeof startingRecord.created_at === "string",
    "A starting sparse row including the required id alongside the explicitly requested creation time."
  );
  const checkpoint = input(
    decodedListReply(first) &&
      object(first.json).has_more === false &&
      [records.shared, records.blobbed, records.deletable].every((id) =>
        opening.some(
          (row) =>
            row.id === id && row.instance_id === instances.first && row.deleted !== true && object(row.data).id === id
        )
      ) &&
      typeof object(first.json).next_changes_since === "string" &&
      (object(first.json).next_changes_since as string),
    "The target supplies no terminal sparse sync page containing the three floor-bounded witnesses."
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
    instance_id: instances.first,
    id: records.deletable,
    deleted: true,
  };
  seen.expectResponse(
    delta,
    decodedListReply(delta) &&
      object(delta.json).has_more === false &&
      changed.length === 2 &&
      changedRecord?.instance_id === instances.first &&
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
  const write = input(family.controls?.write, "The target supplies no control for changing individual stored fields.");
  const owner = input(family.ownerToken, "The target supplies no owner bearer for sync.");
  const view = input(family.fixture.ownerQuery?.view, "The target supplies no resolved title view for owner sync.");
  const primary = input(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    "The target supplies no primary fixture stream."
  );
  const { token, issuedGrant } = await grantOf(family, [
    { name: primary.name, instanceIds: [instances.first], fields: ["id", "title"] },
  ]);
  const frozenStreams = object(issuedGrant).streams;
  input(
    Array.isArray(frozenStreams) &&
      frozenStreams.some(
        (stream: unknown) =>
          object(stream).name === primary.name && isDeepStrictEqual(object(stream).fields, ["id", "title"])
      ),
    "The target supplies no issued grant that independently freezes id and title."
  );
  const seen = new Observation("Client and owner sync of the same projected field changes", true);
  const path = `/streams/${encodeURIComponent(primary.name)}/records`;
  const requests = [
    { label: "frozen client grant", token, query: {}, field: "title", changed: records.shared },
    { label: "owner fields", token: owner, query: { fields: "body" }, field: "body", changed: records.blobbed },
    { label: "owner view", token: owner, query: { view }, field: "title", changed: records.shared },
  ] as const;
  const open = async (context: (typeof requests)[number]) => {
    const reply = await seen.get(family, path, {
      token: context.token,
      query: { ...context.query, limit: "100", changes_since: "beginning" },
    });
    const { next_changes_since: checkpoint, has_more: more } = object(reply.json);
    input(
      decodedListReply(reply) &&
        more === false &&
        [records.shared, records.blobbed].every((id) =>
          dataOf(reply).some(
            (row) =>
              row.id === id &&
              row.instance_id === instances.first &&
              Object.keys(object(row.data)).every((field) => field === "id" || field === context.field)
          )
        ),
      `A complete opening sync with the two seeded witnesses under ${context.label}.`
    );
    return {
      ...context,
      checkpoint: input(typeof checkpoint === "string" && checkpoint, "A terminal sync checkpoint."),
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
        row.instance_id === instances.first &&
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
