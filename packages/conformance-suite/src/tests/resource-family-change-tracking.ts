// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { ENCODED_KEY_PROBE, RESOURCE_PROBE_HEADER } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { publishedCode } from "../harness/published-failure.ts";
import { shownValue } from "../harness/shown-value.ts";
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
    const listed = family.fixture.streams.find((candidate) => candidate.name === stream)?.instanceIds.length;
    decided(
      seen,
      reply,
      isRecord(reply) && row.id === id && row.stream === stream && row.instance_id === instance && row.deleted !== true,
      isRecord(reply),
      `${failure} The read answered HTTP ${reply.status}${isRecord(reply) ? "" : `, error code ${publishedCode(errorOf(reply).code)}`}; ` +
        `the fixture lists ${shownValue(listed)} instance(s) for this stream and the owner store holds ${stored.length}.`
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
  await family.beforeOwnerDelete?.();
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
  /** Delete one record of the stream one instance holds and read it gone; `selector` is the instance_id the scope needs. */
  async function deleteFromSingleInstanceStream(stream: string, instance: string, selector: string | undefined) {
    const listing = await seen.get(family, `/streams/${stream}/records`, { token });
    const key = dataOf(listing).find((row) => object(row).instance_id === instance)?.id;
    if (!decodedListReply(listing) || typeof key !== "string") {
      seen.unresolved("A record in the single-instance owner stream");
      return;
    }
    await present(stream, key, instance, "The single-instance record did not read before deletion.", selector === undefined);
    assess(await remove(stream, key, selector), 204);
    await absent(stream, key, selector, "The single-instance record still read after a successful owner deletion.");
  }
  if (stored.length > 1 && single) {
    // Core 2336: the owner scope covers more than one instance, so `instance_id` is required for every stream
    // of that scope; the requirement depends on the query context, not on how many instances hold the stream.
    assess(await remove(single.name, records.shared), 400, "invalid_request");
    // With the selector the deletion must succeed and remove the record, even in a stream one instance holds.
    if (single.instanceIds.length === 1 && onlyInstance !== undefined) {
      await deleteFromSingleInstanceStream(single.name, onlyInstance, onlyInstance);
    }
  } else if (single?.instanceIds.length === 1 && onlyInstance !== undefined) {
    await deleteFromSingleInstanceStream(single.name, onlyInstance, undefined);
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

const recheckBlob = defineCase("blob-authorization-is-rechecked-after-removal", ["8.L2356b"], async (family) => {
  const { instances, records, selection, streams, path } = blobWitness(family);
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
  // Arrange the second observation before recording a judgement; an adapter write can throw.
  await write({ kind: "remove", stream: streams.primary, instanceId: instances.first, id: records.blobbed });
  const after = await get();
  decided(seen, before, true, true, "The blob control did not return bytes.");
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
  const { instances, records, selection, path } = blobWitness(family);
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
  if (direct(before)) {
    decided(seen, before, true, true, "The selected referencing record did not authorize its fixture blob.");
    decided(
      seen,
      after,
      blobMissing(after),
      direct(after),
      "The blob was not answered 404 blob_not_found although the frozen resource selection excluded its referencing record."
    );
  } else {
    // With no positive control, a refusal of the narrowed read cannot be told from a refusal of every blob read.
    // Only bytes served to the narrowed grant are evidence that does not need the control.
    seen.unresolved("A positive direct blob reply under the referencing-record selection");
    if (direct(after)) {
      decided(seen, after, false, true, "The blob was served even though the frozen resource selection excluded its referencing record.");
    }
  }
  return seen.outcome();
});

const DECIMAL = /^[0-9]+$/u;

const blobLength = defineCase("direct-blob-replies-name-known-byte-length", ["8.L2368a"], async (family) => {
  const { blob, selection, path, instances, records } = blobWitness(family);
  const grant = await grantOf(family, [selection]);
  const { token } = grant;
  const seen = new Observation("Direct blob size headers", true);
  const handle = servedHandle(grant, instances.first);
  const query = { instance_id: handle };
  // The same grant's ordinary detail read of the referencing record: the size the server itself states for the blob.
  const witness = await seen.get(
    family,
    `/streams/${encodeURIComponent(selection.name)}/records/${encodeURIComponent(records.blobbed)}`,
    { token, headers: PROBE_HEADERS, query }
  );
  const body = witness.status === 200 ? object(witness.json) : {};
  const record =
    body.object === "record" &&
    body.stream === selection.name &&
    body.instance_id === handle &&
    body.id === records.blobbed
      ? body
      : undefined;
  const reference = object(object(record?.data).blob_ref);
  const size = reference.size_bytes;
  if (reference.blob_id !== blob.id || typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    seen.lacks(
      reason.fixture(
        "same-grant-blob-size",
        "The resource server published no unambiguous, exactly known size for this blob in the sampled same-grant record."
      )
    );
    return seen.outcome();
  }

  for (const method of ["GET", "HEAD"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: cite GET and HEAD in request order.
    const reply = await seen.get(family, path, {
      token,
      method,
      headers: PROBE_HEADERS,
      query,
    });
    if (reply.status !== 200 || (method === "GET" && reply.body.length === 0)) {
      seen.lacks(
        reason.fixture("direct-blob-length-response", `A direct HTTP 200 ${method} response for the same blob.`)
      );
      continue;
    }
    const encoding = reply.headers.get("content-encoding");
    if (encoding !== null && encoding.toLowerCase() !== "identity") {
      seen.lacks(
        reason.fixture(
          "unencoded-blob-length",
          "An unencoded direct blob reply whose length is comparable to the record size."
        )
      );
      continue;
    }
    const length = reply.headers.get("content-length");
    // A GET body must itself hold the stated size, so a truncated or padded body cannot pass on a matching header.
    const bodyMatches = method === "HEAD" || reply.body.length === size;
    seen.expect(
      length !== null && DECIMAL.test(length) && Number(length) === size && bodyMatches,
      "The direct response counted the bytes the server reported on its same-grant record.",
      "A direct response omitted or misstated the known blob size, or its GET body did not hold that many bytes.",
      [witness, reply]
    );
  }
  return seen.outcome();
});

export const CHANGE_TRACKING_CASES = [byKey, encodedKey, deleteSelector, recheckBlob, blobFilter, blobLength] as const;
