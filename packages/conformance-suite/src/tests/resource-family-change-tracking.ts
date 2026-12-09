// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { ENCODED_KEY_PROBE, RESOURCE_PROBE_HEADER } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  errorOf,
  grantOf,
  Observation,
  object,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";

const PROBE_HEADERS = { [RESOURCE_PROBE_HEADER]: "record-blob" };

const isRecord = (reply: PdppResponse) =>
  reply.status === 200 && object(reply.json).object === "record" && typeof object(reply.json).id === "string";
const notFound = (reply: PdppResponse) => reply.status === 404 && errorOf(reply).code === "not_found";
const blobMissing = (reply: PdppResponse) => reply.status === 404 && errorOf(reply).code === "blob_not_found";

function decided(seen: Observation, reply: PdppResponse, okay: boolean, accepted: boolean, failure: string) {
  seen.expectDecision(
    resourceDecision(reply, () => okay, "decoded deciding resource exchange", accepted),
    "The captured resource exchange matched the fixture.",
    failure
  );
}

const byKey = defineCase("single-read-returns-the-chosen-key", ["8.L2334a"], async (family) => {
  const { records, streams, instances, titles } = family.fixture.cast;
  const grant = await grantOf(family, [
    { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const { token } = grant;
  // The client names and reads the instance by the grant's handle (Core 2183, 2336).
  const handle = servedHandle(grant, instances.first);
  const seen = new Observation("Primary-key lookup", true);
  const get = (id: string) =>
    seen.get(family, `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(id)}`, {
      token,
      headers: PROBE_HEADERS,
      query: { instance_id: handle },
    });
  const found = await get(records.shared);
  const body = object(found.json);
  decided(
    seen,
    found,
    isRecord(found) &&
      body.id === records.shared &&
      body.stream === streams.primary &&
      body.instance_id === handle &&
      object(body.data).title === titles.sharedFirst,
    isRecord(found),
    "The record requested by primary key was not returned."
  );
  const missing = await get(records.absent);
  decided(seen, missing, notFound(missing), isRecord(missing), "A known absent key did not return not_found.");
  return seen.outcome();
});

const encodedKey = defineCase("single-read-decodes-canonical-key-once", ["8.L2334b"], async (family) => {
  const { streams, instances } = family.fixture.cast;
  const write = needed(
    family.controls?.write,
    reason.control(
      "resources.controls.write",
      "The fixture can store a canonical key containing reserved and non-ASCII characters"
    )
  );
  const grant = await grantOf(family, [
    { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const { token } = grant;
  const alreadyEncoded = encodeURIComponent(ENCODED_KEY_PROBE);
  for (const id of [ENCODED_KEY_PROBE, alreadyEncoded]) {
    // biome-ignore lint/performance/noAwaitInLoops: arrange both distinct spellings in one store.
    await write({
      kind: "upsert",
      id,
      stream: streams.primary,
      instanceId: instances.first,
      data: { id, title: "Synthetic key probe" },
    });
  }
  const seen = new Observation("Canonical keys with encoded path characters", true);
  for (const id of [ENCODED_KEY_PROBE, alreadyEncoded]) {
    // biome-ignore lint/performance/noAwaitInLoops: cite the two path spellings in fixture order.
    const reply = await seen.get(
      family,
      `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(id)}`,
      { token, headers: PROBE_HEADERS, query: { instance_id: servedHandle(grant, instances.first) } }
    );
    decided(
      seen,
      reply,
      isRecord(reply) && object(reply.json).id === id,
      isRecord(reply),
      "The path did not select the canonical key after exactly one decode."
    );
  }
  return seen.outcome();
});

const deleteSelector = defineCase("owner-delete-obeys-instance-selector", ["8.L2345c"], async (family) => {
  const token = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "Owner token authorized to delete fixture records")
  );
  const { streams, records, instances } = family.fixture.cast;
  const stored = family.fixture.storedInstances ?? [instances.first, instances.second];
  const single = family.fixture.streams.find((stream) => stream.name === streams.unrelated);
  const seen = new Observation("Owner deletions under single- and multi-instance scopes", true);
  const path = (stream: string, id: string) =>
    `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`;
  const remove = (stream: string, id: string, instance_id?: string) =>
    seen.get(family, path(stream, id), { method: "DELETE", token, headers: PROBE_HEADERS, query: { instance_id } });
  const read = (stream: string, id: string, instance_id?: string) =>
    seen.get(family, path(stream, id), { token, headers: PROBE_HEADERS, query: { instance_id } });
  async function present(stream: string, id: string, instance: string, failure: string, implicit = false) {
    const reply = await read(stream, id, implicit ? undefined : instance);
    const row = object(reply.json);
    decided(
      seen,
      reply,
      isRecord(reply) && row.id === id && row.stream === stream && row.instance_id === instance && row.deleted !== true,
      isRecord(reply),
      failure
    );
  }
  async function absent(stream: string, id: string, instance: string | undefined, failure: string) {
    const reply = await read(stream, id, instance);
    decided(seen, reply, notFound(reply), isRecord(reply), failure);
  }
  function assess(reply: PdppResponse, status: number, code?: string) {
    decided(
      seen,
      reply,
      reply.status === status && (code === undefined || errorOf(reply).code === code),
      reply.status === 204,
      "The owner deletion did not obey the selector required by its scope."
    );
  }
  if (stored.includes(instances.second)) {
    async function bothPresent(failure: string) {
      await present(streams.primary, records.shared, instances.first, failure);
      await present(streams.primary, records.shared, instances.second, failure);
    }
    await bothPresent("A seeded record did not read before the multi-instance delete attempts.");
    assess(await remove(streams.primary, records.shared), 400, "invalid_request");
    await bothPresent("Rejecting a delete without an instance removed or hid a record.");
    assess(await remove(streams.primary, records.shared, instances.absent), 404, "not_found");
    await bothPresent("Rejecting a delete with a foreign instance removed or hid a record.");
    assess(await remove(streams.primary, records.shared, instances.first), 204);
    await absent(
      streams.primary,
      records.shared,
      instances.first,
      "The selected record still read after a successful owner deletion."
    );
    await present(
      streams.primary,
      records.shared,
      instances.second,
      "Deleting in one instance removed or hid the other instance's record."
    );
  } else {
    seen.unresolved("A multi-instance owner scope with a stored record");
  }
  const onlyInstance = single?.instanceIds[0];
  if (single?.instanceIds.length === 1 && onlyInstance !== undefined) {
    const listing = await seen.get(family, `/streams/${single.name}/records`, { token });
    const key = dataOf(listing)[0]?.id;
    if (!decodedListReply(listing) || typeof key !== "string") {
      seen.unresolved("A record in the single-instance owner stream");
    } else {
      await present(single.name, key, onlyInstance, "The single-instance record did not read before deletion.", true);
      assess(await remove(single.name, key), 204);
      await absent(
        single.name,
        key,
        undefined,
        "The single-instance record still read after a successful owner deletion."
      );
    }
  } else {
    seen.unresolved("An owner-authorized stream scoped to one instance");
  }
  return seen.outcome();
});

function blobWitness(family: ResourcesFamily) {
  const { records, instances, streams } = family.fixture.cast;
  const blob = needed(
    family.fixture.blobs.find(
      (candidate) => candidate.recordId === records.blobbed && candidate.instanceId === instances.first
    ),
    reason.fixture("blob-linked-only-chosen-fixture", "The blob linked only from the chosen fixture record")
  );
  return {
    blob,
    instances,
    records,
    streams,
    path: `/blobs/${encodeURIComponent(blob.id)}`,
    selection: { name: streams.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
  };
}
const direct = (response: PdppResponse) => response.status === 200 && response.body.length > 0;

/**
 * The blob_refs that this grant can read for one blob, from its ordinary record list (Core 2356-2358: a blob is served
 * only through a record the token may read). Undefined when the list is not a complete decoded page, so the
 * caller cannot say how many readable references exist.
 */
async function readableReferences(
  seen: Observation,
  family: ResourcesFamily,
  grant: Awaited<ReturnType<typeof grantOf>>,
  stream: string,
  instance: string,
  blobId: string
): Promise<readonly Record<string, unknown>[] | undefined> {
  const listing = await seen.get(family, `/streams/${encodeURIComponent(stream)}/records`, {
    token: grant.token,
    query: { limit: "100" },
  });
  if (!decodedListReply(listing) || object(listing.json).has_more !== false) {
    return undefined;
  }
  const handle = servedHandle(grant, instance);
  return (
    dataOf(listing)
      .filter((row) => row.instance_id === handle && object(object(row.data).blob_ref).blob_id === blobId)
      // One record is one reference, however many times another rule's fault lists it.
      .filter((row, index, all) => all.findIndex((other) => other.id === row.id) === index)
      .map((row) => object(object(row.data).blob_ref))
  );
}

const recheckBlob = defineCase("blob-authorization-is-rechecked-after-removal", ["8.L2356b"], async (family) => {
  const { blob, instances, records, selection, streams, path } = blobWitness(family);
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "A control to remove the only referencing fixture record")
  );
  const grant = await grantOf(family, [selection]);
  const { token } = grant;
  const seen = new Observation("The same bearer and blob before and after reference removal", true);
  const query = { instance_id: servedHandle(grant, instances.first) };
  const get = () => seen.get(family, path, { token, headers: PROBE_HEADERS, query });
  const before = await get();
  if (!direct(before)) {
    seen.unresolved("A positive direct blob control before removing its sole reference");
    return seen.outcome();
  }
  // Core 2356 and 2364 require refusal only when no readable reference remains: establish that this record is the only one.
  const heldBefore = await readableReferences(seen, family, grant, streams.primary, instances.first, blob.id);
  if (heldBefore?.length !== 1) {
    seen.unresolved("A single readable reference to the blob before its removal");
    return seen.outcome();
  }
  // Arrange the second observation before recording a judgement; an adapter write can throw.
  await write({ kind: "remove", stream: streams.primary, instanceId: instances.first, id: records.blobbed });
  const after = await get();
  decided(seen, before, true, true, "The blob control did not return bytes.");
  const heldAfter = await readableReferences(seen, family, grant, streams.primary, instances.first, blob.id);
  if (heldAfter?.length !== 0) {
    seen.unresolved("Removal of the only readable reference to the blob, as the same grant lists records");
    return seen.outcome();
  }
  decided(
    seen,
    after,
    blobMissing(after),
    direct(after),
    "The old authorization still served a blob with no readable reference."
  );
  return seen.outcome();
});

const blobFilter = defineCase("blob-reference-respects-frozen-record-filter", ["8.L2359a"], async (family) => {
  const { blob, instances, records, selection, streams, path } = blobWitness(family);
  const control = await grantOf(family, [{ ...selection, resources: [records.blobbed] }]);
  const narrowed = await grantOf(family, [{ ...selection, resources: [records.shared] }]);
  const seen = new Observation("Exact grants to one referring and one non-referring record", true);
  const get = (grant: typeof control) =>
    seen.get(family, path, {
      token: grant.token,
      headers: PROBE_HEADERS,
      query: { instance_id: servedHandle(grant, instances.first) },
    });
  const before = await get(control);
  const after = await get(narrowed);
  // Core 2359 refuses only when no record the grant selects refers to the blob. The second grant selects exactly
  // one record by key: read that record under the grant and see that it holds no reference to this blob.
  const selected = await seen.get(
    family,
    `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`,
    { token: narrowed.token, query: { instance_id: servedHandle(narrowed, instances.first) } }
  );
  const selectedBody = object(selected.json);
  if (
    !(selected.status === 200 && selectedBody.object === "record") ||
    object(object(selectedBody.data).blob_ref).blob_id === blob.id
  ) {
    seen.unresolved("A second grant whose selected record holds no reference to the blob");
    return seen.outcome();
  }
  if (direct(before)) {
    decided(seen, before, true, true, "The selected referencing record did not authorize its fixture blob.");
  } else {
    seen.unresolved("A positive direct blob reply under the referencing-record selection");
  }
  decided(
    seen,
    after,
    blobMissing(after),
    direct(after),
    "The blob was served even though the frozen resource selection excluded its referencing record."
  );
  return seen.outcome();
});

const blobLength = defineCase("direct-blob-replies-name-known-byte-length", ["8.L2368a"], async (family) => {
  const { blob, selection, path, instances, streams } = blobWitness(family);
  const bytes = needed(
    blob.bytes,
    reason.fixture("independently-known-fixture-blob-length", "An independently known fixture blob length")
  );
  const grant = await grantOf(family, [selection]);
  const { token } = grant;
  const seen = new Observation("Direct blob size headers", true);
  // Core 2368 requires Content-Length only "if known". The resource server states what it knows in the record's
  // blob_ref.size_bytes; an adapter-held fixture size alone does not show the response length is known to it.
  const declared = await readableReferences(seen, family, grant, streams.primary, instances.first, blob.id);
  const serverKnowsSize = declared?.length === 1 && declared[0]?.size_bytes === bytes.byteLength;
  for (const method of ["GET", "HEAD"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: cite GET and HEAD in request order.
    const reply = await seen.get(family, path, {
      token,
      method,
      headers: PROBE_HEADERS,
      query: { instance_id: servedHandle(grant, instances.first) },
    });
    const directResponse = reply.status === 200 && (method === "HEAD" || reply.body.length > 0);
    const length = reply.headers.get("content-length");
    if (directResponse && length === null && !serverKnowsSize) {
      seen.unresolved(`A ${method} direct response with no Content-Length where the server's own size is not shown`);
      continue;
    }
    decided(
      seen,
      reply,
      directResponse && length === String(bytes.byteLength),
      directResponse,
      "A direct response omitted or misstated the known blob size."
    );
  }
  return seen.outcome();
});

export const CHANGE_TRACKING_CASES = [byKey, encodedKey, deleteSelector, recheckBlob, blobFilter, blobLength] as const;
