// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 2: reads, projections, field disclosure, time bounds, instances and order.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import {
  dataOf,
  decodedRecordReply,
  defineCase,
  errorOf,
  fetchUrlOf,
  grantOf,
  idsOf,
  instanceQuery,
  Observation,
  object,
  resourceDecision,
} from "./resource-family-kit.ts";

/** Equal as multisets: a value listed twice is not the same as two different values. */
const sameSet = (a: readonly string[], b: readonly string[]) => {
  const sorted = (values: readonly string[]) => [...values].sort((x, y) => x.localeCompare(y));
  const [left, right] = [sorted(a), sorted(b)];
  return left.length === right.length && left.every((value, index) => value === right[index]);
};
const keys = (value: unknown) => Object.keys(object(value));
const ids = (response: PdppResponse) => dataOf(response).map((row) => String(row.id));

const timeByType = defineCase("time-bounds-follow-the-frozen-type", ["RS-22a"], async (family) => {
  const { instances, time } = family.fixture.cast;
  const seen = new Observation("Time-constrained client reads");
  for (const entry of time.probes) {
    // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
    const { token } = await grantOf(family, [
      { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
    ]);
    const list = await seen.get(family, `/streams/${entry.stream}/records`, { token, query: { limit: "100" } });
    seen.expectResponse(
      list,
      list.status === 200 && sameSet(ids(list), entry.expected),
      `The read bounded by ${entry.label} returned ${entry.expected.join(", ")}.`,
      `The read bounded by ${entry.label} returned ${ids(list).join(", ") || list.status}, not ${entry.expected.join(", ")}.`,
      "A protocol decision for the list resource-server reply"
    );
  }
  return seen.outcome();
});

const invalidExcluded = defineCase(
  "absent-or-invalid-time-excluded-everywhere",
  ["RS-22c", "RS-22a"],
  async (family) => {
    const { instances, time } = family.fixture.cast;
    const seen = new Observation("Reads under a time constraint");
    for (const entry of time.constrained) {
      if (seen.failed) {
        return seen.outcome();
      }
      // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
      const { token } = await grantOf(family, [
        { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
      ]);
      const read = (id: string) =>
        seen.get(family, `/streams/${entry.stream}/records/${id}`, {
          token,
          query: instanceQuery(family, instances.first),
        });
      for (const { id, why } of entry.invalid) {
        // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
        const response = await read(id);
        seen.expectDecision(
          resourceDecision(
            response,
            () =>
              response.status === 404 &&
              errorOf(response).code === "not_found" &&
              errorOf(response).type === "not_found_error",
            "decoded refusal or served record for invalid time",
            decodedRecordReply(response, id)
          ),
          `The record with ${why} read as not found.`,
          `The record with ${why} returned ${response.status}; it must not be readable.`
        );
      }
      const valid = await read(entry.valid);
      seen.expectResponse(
        valid,
        valid.status === 200 && object(object(valid.json).data).id === entry.valid,
        "A valid record under the same constraint was readable.",
        `A valid record returned ${valid.status}${valid.status === 200 ? " without the record in its envelope" : ""}.`,
        "A protocol decision for the valid resource-server reply"
      );
      if (entry.synced) {
        const sync = await seen.get(family, `/streams/${entry.stream}/records`, {
          token,
          query: { changes_since: "beginning", limit: "100" },
        });
        seen.expectResponse(
          sync,
          sync.status === 200 && sameSet(ids(sync), entry.synced),
          "An incremental sync disclosed only records with a valid time.",
          `An incremental sync returned ${ids(sync).join(", ") || sync.status}, not ${entry.synced.join(", ")}.`,
          "A protocol decision for the sync resource-server reply"
        );
      }
    }
    return seen.outcome();
  }
);

const instanceHandles = defineCase("instance-handles-on-records-and-reads", ["RS-23a"], async (family) => {
  const { instances, records, streams: names, titles } = family.fixture.cast;
  const seen = new Observation("Reads over a grant that lists two instances");
  const listed = [instances.first, instances.second];
  const { token } = await grantOf(family, [{ name: names.primary, fields: ["id", "title"], instanceIds: listed }]);
  const list = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
  seen.expectResponse(
    list,
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
    "Every record carried one of the handles its grant lists.",
    `A listed record carried ${dataOf(list)
      .map((row) => JSON.stringify(row.instance_id))
      .join(", ")}, not one of the grant's handles (${listed.join(", ")}).`,
    "A protocol decision for the list resource-server reply"
  );
  const handleOf = (instance: string) =>
    dataOf(list).find((row) => row.id === records.shared && row.instance_id === instance);
  seen.expect(
    object(handleOf(instances.first)?.data).title === titles.sharedFirst &&
      object(handleOf(instances.second)?.data).title === titles.sharedSecond,
    "The same key in two instances carried the handle of the instance that holds it.",
    `The shared record's rows did not pair each title with its own instance handle (${dataOf(list)
      .filter((row) => row.id === records.shared)
      .map((row) => `${String(row.instance_id)}=${String(object(row.data).title)}`)
      .join(", ")}).`
  );
  const missing = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, { token });
  seen.expectResponse(
    missing,
    missing.status === 400 && errorOf(missing).code === "invalid_request",
    "A single read without instance_id was rejected before lookup.",
    `A single read without instance_id returned ${missing.status}, not 400 invalid_request, though the grant lists two instances.`,
    "A protocol decision for the missing resource-server reply"
  );
  const second = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
    token,
    query: { instance_id: instances.second },
  });
  seen.expectResponse(
    second,
    second.status === 200 &&
      object(object(second.json).data).title === titles.sharedSecond &&
      object(second.json).instance_id === instances.second,
    "The same key in two instances was told apart by instance_id.",
    `A read of ${records.shared} in ${instances.second} returned HTTP ${second.status} or an unexpected decoded record.`,
    "A protocol decision for the second resource-server reply"
  );
  const uncovered = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
    token,
    query: { instance_id: instances.absent },
  });
  seen.expectDecision(
    resourceDecision(
      uncovered,
      () =>
        uncovered.status === 404 &&
        errorOf(uncovered).code === "not_found" &&
        errorOf(uncovered).type === "not_found_error",
      "decoded refusal or served record for the uncovered instance",
      decodedRecordReply(uncovered, records.shared)
    ),
    "An instance the grant does not cover read as not found.",
    "The uncovered instance did not produce the required not_found refusal."
  );
  await observeSyncHandles(family, seen, token);
  return seen.outcome();
});

/** A sync session over the same grant: every row and the tombstone of a record removed mid-session carry the grant's handle. */
async function observeSyncHandles(family: ResourcesFamily, seen: Observation, token: string) {
  const { instances, records, streams: names } = family.fixture.cast;
  const write = family.controls?.write;
  const path = `/streams/${names.primary}/records`;
  const listed = [instances.first, instances.second];
  const first = await seen.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
  const resume = object(first.json).next_changes_since;
  // The first page's handles are judged whether or not it can be resumed, and whether or not a write can follow.
  seen.expectResponse(
    first,
    first.status === 200 &&
      dataOf(first).length > 0 &&
      dataOf(first).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
    "Every record in a sync session carried one of the grant's handles.",
    `A record in a sync session carried ${dataOf(first)
      .map((row) => JSON.stringify(row.instance_id))
      .join(", ")}, not one of the grant's handles.`,
    "A protocol decision for the first resource-server reply"
  );
  if (typeof resume !== "string") {
    seen.expect(
      false,
      "",
      `The first sync page returned ${first.status} and carried no next_changes_since to resume from.`
    );
    return;
  }
  if (!write) {
    // The tombstone is the only observation that needs a write: what was seen above still decides.
    seen.unobservable("A control that changes the store's records");
    return;
  }
  await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
  const second = await seen.get(family, path, { token, query: { changes_since: resume, limit: "100" } });
  const gone = dataOf(second).find((row) => row.deleted === true && row.id === records.deletable);
  seen.expectResponse(
    second,
    second.status === 200 && gone?.instance_id === instances.first,
    "A tombstone carried the handle of the instance the record was removed from.",
    `The resumed sync returned ${second.status}; the tombstone of ${records.deletable} carried ${JSON.stringify(gone?.instance_id)}, not ${instances.first}${gone ? "" : " (no tombstone was served)"}.`,
    "A protocol decision for the second resource-server reply"
  );
}

const blobInstance = defineCase("blob-fetch-requires-instance-id", ["RS-23e", "RS-23a"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Blob fetch");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
  ]);
  const read = await seen.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
    token,
    query: instanceQuery(family, instances.first),
  });
  const fetchUrl = fetchUrlOf(read);
  if (fetchUrl === undefined) {
    const body = object(object(read.json).data);
    if (read.status === 200 && typeof body.id === "string" && typeof body.instance_id === "string") {
      seen.expect(false, "", "The decoded record's blob_ref carried no fetch_url.");
      return seen.outcome();
    }
    return seen.unobservable("A decoded seed record with its fixture blob reference.");
  }
  seen.expectResponse(
    read,
    read.status === 200 && new URL(fetchUrl).searchParams.get("instance_id") === instances.first,
    "The injected fetch_url carries the instance_id of the record's instance.",
    `The record read returned ${read.status}; its fetch_url carried instance_id ${JSON.stringify(new URL(fetchUrl).searchParams.get("instance_id"))}, not ${instances.first}.`,
    "A protocol decision for the read resource-server reply"
  );
  // The intact URL must fetch the blob, or a refusal of the bare URL shows nothing about the selector.
  const blobId = object(object(object(read.json).data).blob_ref).blob_id;
  const expectedBlob = family.fixture.blobs.find(
    ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
  );
  if (!expectedBlob?.bytes) {
    return seen.unobservable("The independently named blob fixture and its bytes.");
  }
  const known = expectedBlob.bytes;
  const control = await seen.raw(family, fetchUrl, { token });
  const controlMatches =
    blobId === expectedBlob.id && control.status === 200 && Buffer.from(control.body).equals(Buffer.from(known));
  if (!controlMatches) {
    const refusal = errorOf(control);
    if (
      control.status >= 400 &&
      control.status < 500 &&
      ![408, 429].includes(control.status) &&
      typeof refusal.code === "string" &&
      typeof refusal.type === "string"
    ) {
      seen.expect(false, "", "The server refused the intact blob URL for the authorized fixture.");
      return seen.outcome();
    }
    if (control.status === 200 && control.body.length > 0) {
      seen.expect(false, "", "The decoded intact blob response did not match the known fixture bytes or identity.");
      return seen.outcome();
    }
    return seen.unobservable("A working blob URL control with the known bytes and instance handle.");
  }
  const bare = new URL(fetchUrl);
  bare.searchParams.delete("instance_id");
  const response = await seen.raw(family, bare.href, { token });
  const error = errorOf(response);
  const decision =
    response.status >= 400 &&
    response.status < 500 &&
    ![408, 429].includes(response.status) &&
    typeof error.code === "string" &&
    typeof error.type === "string";
  const served = response.status === 200 && Buffer.from(response.body).equals(Buffer.from(known));
  seen.expectDecision(
    decision || served
      ? { decision: "decoded", matches: response.status === 400 && error.code === "invalid_request" }
      : { decision: "missing", missingInput: "a decoded missing-instance refusal or the known blob bytes" },
    "A blob request without instance_id was rejected.",
    "A decoded blob response without instance_id did not satisfy the required refusal."
  );
  return seen.outcome();
});

const noNulls = defineCase("withheld-members-are-absent", ["RS-26a"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Client projection");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const list = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
  seen.expectResponse(
    list,
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every((row) => sameSet(keys(row.data), ["id", "title"])),
    "Disclosed data held only granted members, with nothing standing in for withheld ones.",
    `A record carried members beyond the grant (${dataOf(list)
      .map((row) => keys(row.data).join("+"))
      .join(" | ")}); a withheld member must be absent, not null.`,
    "A protocol decision for the list resource-server reply"
  );
  return seen.outcome();
});

const requiredFloor = defineCase("required-fields-survive-narrowing", ["RS-30c"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Sparse fieldset under a grant");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title", "body"], instanceIds: [instances.first] },
  ]);
  const list = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title", limit: "100" },
  });
  seen.expectResponse(
    list,
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every(
        (row) => typeof object(row.data).id === "string" && typeof object(row.data).title === "string"
      ),
    "A sparse request kept the grant's required id with the requested title.",
    `A sparse request returned members ${dataOf(list)
      .map((row) => keys(row.data).join("+"))
      .join(" | ")}; the required field must stay in every projection.`,
    "A protocol decision for the list resource-server reply"
  );
  return seen.outcome();
});

const mixedFields = defineCase("mixed-fields-request-refused-whole", ["RS-31a"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Client list with granted and ungranted fields");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const response = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title,body,created_at" },
  });
  const error = errorOf(response);
  const message = String(error.message ?? "");
  const fieldTokens = message.match(/[A-Za-z_][A-Za-z0-9_]*/gu) ?? [];
  const named = [...new Set(fieldTokens.filter((field) => ["title", "body", "created_at"].includes(field)))];
  seen.expectResponse(
    response,
    response.status === 403 &&
      error.code === "field_not_granted" &&
      error.param === "fields" &&
      object(response.json).data === undefined,
    "The whole read was refused as field_not_granted with no records.",
    `The mixed request returned ${response.status} ${String(error.code)}; it must be 403 field_not_granted with no records.`,
    "A protocol decision for the response resource-server reply"
  );
  seen.expect(
    sameSet(named, ["body", "created_at"]),
    "The error named exactly the ungranted fields.",
    `The error message "${message}" did not name exactly body and created_at.`
  );
  return seen.outcome();
});

const sameRefusal = defineCase("existing-and-invented-names-refused-alike", ["RS-32a"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Two refusals that differ only in the ungranted name");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const shape = (response: PdppResponse, name: string) => {
    const error = errorOf(response);
    const { request_id: _id, ...rest } = error;
    const headers = Object.fromEntries(
      [...response.headers].filter(([header]) => !["date", "request-id", "content-length"].includes(header))
    );
    return JSON.stringify({
      status: response.status,
      headers,
      error: { ...rest, message: String(rest.message ?? "").replaceAll(name, "<name>") },
    });
  };
  const existing = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title,body" },
  });
  const invented = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title,zzzzzz" },
  });
  const refused = (response: PdppResponse) =>
    response.status === 403 &&
    errorOf(response).code === "field_not_granted" &&
    object(response.json).data === undefined;
  seen.expect(
    refused(existing) && refused(invented),
    "Both requests were refused as field_not_granted with no records.",
    `The refusals were ${existing.status} and ${invented.status}; each must be 403 field_not_granted with no records.`
  );
  seen.expect(
    shape(existing, "body") === shape(invented, "zzzzzz"),
    "A schema-known and an invented ungranted name were refused identically.",
    `The refusals differed: ${shape(existing, "body")} against ${shape(invented, "zzzzzz")}.`
  );
  return seen.outcome();
});

const defaultOrder = defineCase("list-order-follows-the-frozen-sort-field", ["RS-33a"], async (family) => {
  const { instances, streams: names, orders } = family.fixture.cast;
  const seen = new Observation("List order under two grants");
  const keyed = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first, instances.second] },
  ]);
  const dated = await grantOf(family, [
    { name: names.primary, fields: ["id", "title", "created_at"], instanceIds: [instances.first, instances.second] },
  ]);
  const order = (response: PdppResponse) => idsOf(response).join(" ");
  const withoutField = await seen.get(family, `/streams/${names.primary}/records`, {
    token: keyed.token,
    query: { limit: "100" },
  });
  const keyDesc = orders.key.join(" ");
  seen.expectResponse(
    withoutField,
    withoutField.status === 200 && order(withoutField) === keyDesc,
    "Without the cursor field the list followed descending instance and key.",
    `Without the cursor field the read returned ${withoutField.status} in order ${order(withoutField)}, not ${keyDesc}.`,
    "A protocol decision for the withoutField resource-server reply"
  );
  const ascending = await seen.get(family, `/streams/${names.primary}/records`, {
    token: keyed.token,
    query: { limit: "100", order: "asc" },
  });
  seen.expectResponse(
    ascending,
    ascending.status === 200 && order(ascending) === keyDesc.split(" ").reverse().join(" "),
    "order=asc reversed the key order.",
    `order=asc returned ${ascending.status} ${order(ascending)}.`,
    "A protocol decision for the ascending resource-server reply"
  );
  const withField = await seen.get(family, `/streams/${names.primary}/records`, {
    token: dated.token,
    query: { limit: "100" },
  });
  const dateDesc = orders.time.join(" ");
  seen.expectResponse(
    withField,
    withField.status === 200 && order(withField) === dateDesc,
    "With the cursor field granted the list followed the frozen sort field, invalid values last.",
    `With the cursor field granted the read returned ${withField.status} in order ${order(withField)}, not ${dateDesc}.`,
    "A protocol decision for the withField resource-server reply"
  );
  return seen.outcome();
});

export const READ_CASES: readonly FamilyCase<"resources">[] = [
  timeByType,
  invalidExcluded,
  instanceHandles,
  blobInstance,
  noNulls,
  requiredFloor,
  mixedFields,
  sameRefusal,
  defaultOrder,
];
