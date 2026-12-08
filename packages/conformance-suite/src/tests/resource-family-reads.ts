// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 2: reads, projections, field disclosure, time bounds, instances and order.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import { SPARSE_LIST_PROBE_LIMIT } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  errorOf,
  fetchUrlOf,
  grantOf,
  idsOf,
  input,
  instanceQuery,
  joinOutcomes,
  Observation,
  object,
  observeLeg,
  resourceDecision,
  worst,
} from "./resource-family-kit.ts";

/** Equal as multisets: a value listed twice is not the same as two different values. */
const sameSet = (a: readonly string[], b: readonly string[]) => {
  const sorted = (values: readonly string[]) => [...values].sort((x, y) => x.localeCompare(y));
  const [left, right] = [sorted(a), sorted(b)];
  return left.length === right.length && left.every((value, index) => value === right[index]);
};
const keys = (value: unknown) => Object.keys(object(value));
const ids = (response: PdppResponse) => dataOf(response).map((row) => String(row.id));

const timeByType = defineCase("time-bounds-follow-the-frozen-type", ["RS-22a", "7-1402-8"], async (family) => {
  const { instances, time } = family.fixture.cast;
  const seen = new Observation("Time-constrained client reads", true);
  for (const entry of time.probes) {
    // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
    const { token } = await grantOf(family, [
      { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
    ]);
    const list = await seen.get(family, `/streams/${entry.stream}/records`, { token, query: { limit: "100" } });
    seen.expectResponse(
      list,
      list.status === 200 && sameSet(ids(list), entry.expected),
      "The time-bounded read returned the expected fixture records.",
      "The time-bounded read did not return the expected fixture records.",
      "A protocol decision for the list resource-server reply"
    );
  }
  return seen.outcome();
});

const invalidExcluded = defineCase(
  "absent-or-invalid-time-excluded-everywhere",
  ["RS-22c", "RS-22a", "RS-22b"],
  async (family) => {
    const { instances, time } = family.fixture.cast;
    const seen = new Observation("Reads under a time constraint", true);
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
          "An incremental sync did not match the expected time-constrained records.",
          "A protocol decision for the sync resource-server reply"
        );
      }
    }
    return seen.outcome();
  }
);

const instanceHandles = defineCase(
  "instance-handles-on-records-and-reads",
  ["RS-23a", "RS-23d", "8.L2336a", "8.L2336d", "8.13-6"],
  async (family) => {
    const { instances, records, streams: names, titles } = family.fixture.cast;
    const listed = [instances.first, instances.second];
    const { token } = await grantOf(family, [{ name: names.primary, fields: ["id", "title"], instanceIds: listed }]);
    // One observation per record: the same exchange feeds each, and a record is judged only on the legs it cites.
    const handles = new Observation("Every record of a list over a grant that lists two instances", true);
    const pairing = new Observation("The same key in two instances, each paired with its own handle", true);
    const syncRows = new Observation("Every record of a sync session over the same grant", true);
    const tombstone = new Observation("The tombstone of a record removed mid-session", true);
    const selected = new Observation("A single-record read with instance_id", true);
    const required = new Observation("Single-record reads without instance_id", true);
    const uncovered = new Observation("A single-record read with an instance the grant does not list", true);

    const list = await handles.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
    handles.expectResponse(
      list,
      list.status === 200 &&
        dataOf(list).length > 0 &&
        dataOf(list).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
      "Every record carried one of the handles its grant lists.",
      "A listed record had a handle outside the grant.",
      "A protocol decision for the list resource-server reply"
    );
    pairing.adopt(handles, list);
    const handleOf = (instance: string) =>
      dataOf(list).find((row) => row.id === records.shared && row.instance_id === instance);
    pairing.expect(
      object(handleOf(instances.first)?.data).title === titles.sharedFirst &&
        object(handleOf(instances.second)?.data).title === titles.sharedSecond,
      "The same key in two instances carried the handle of the instance that holds it.",
      "The shared record's rows did not pair each title with its own instance handle.",
      decodedListReply(list) ? [list] : []
    );

    await observeSyncHandles(family, syncRows, tombstone, token);

    const missing = await required.get(family, `/streams/${names.primary}/records/${records.shared}`, { token });
    required.expectResponse(
      missing,
      missing.status === 400 && errorOf(missing).code === "invalid_request",
      "A single read without instance_id was rejected before lookup.",
      `A single read without instance_id returned ${missing.status}, not 400 invalid_request, though the grant lists two instances.`,
      "A protocol decision for the missing resource-server reply"
    );
    // The requirement turns on the query context alone: a key held in one instance is refused the same way.
    const missingOnce = await required.get(family, `/streams/${names.primary}/records/${records.secondOnly}`, {
      token,
    });
    required.expectResponse(
      missingOnce,
      missingOnce.status === 400 && errorOf(missingOnce).code === "invalid_request",
      "A key held in one instance, read without instance_id, was rejected too.",
      `A key held in one instance, read without instance_id, returned ${missingOnce.status}, not 400 invalid_request.`,
      "A protocol decision for the single-instance resource-server reply"
    );

    const second = await selected.get(family, `/streams/${names.primary}/records/${records.shared}`, {
      token,
      query: { instance_id: instances.second },
    });
    selected.expectResponse(
      second,
      second.status === 200 &&
        object(object(second.json).data).title === titles.sharedSecond &&
        object(second.json).instance_id === instances.second,
      "The same key in two instances was told apart by instance_id.",
      `A read of ${records.shared} in ${instances.second} returned HTTP ${second.status} or an unexpected decoded record.`,
      "A protocol decision for the second resource-server reply"
    );

    const outside = await uncovered.get(family, `/streams/${names.primary}/records/${records.shared}`, {
      token,
      query: { instance_id: instances.absent },
    });
    uncovered.expectDecision(
      resourceDecision(
        outside,
        () =>
          outside.status === 404 &&
          errorOf(outside).code === "not_found" &&
          errorOf(outside).type === "not_found_error",
        "decoded refusal or served record for the uncovered instance",
        decodedRecordReply(outside, records.shared)
      ),
      "An instance the grant does not cover read as not found.",
      "The uncovered instance did not produce the required not_found refusal."
    );

    return {
      byRecord: {
        "RS-23a": joinOutcomes([handles.outcome(), syncRows.outcome(), tombstone.outcome(), selected.outcome()]),
        "RS-23d": joinOutcomes([pairing.outcome(), syncRows.outcome(), tombstone.outcome(), selected.outcome()]),
        "8.L2336a": selected.outcome(),
        "8.L2336d": required.outcome(),
        "8.13-6": uncovered.outcome(),
      },
    };
  }
);

/**
 * A sync session over the same grant. The rows are judged on the first page; the tombstone of a record removed
 * mid-session, found by resuming from the cursor, is judged on the tombstone observation alone.
 */
async function observeSyncHandles(family: ResourcesFamily, rows: Observation, tombstone: Observation, token: string) {
  const { instances, records, streams: names } = family.fixture.cast;
  const write = family.controls?.write;
  const path = `/streams/${names.primary}/records`;
  const listed = [instances.first, instances.second];
  const first = await rows.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
  const resume = object(first.json).next_changes_since;
  rows.expectResponse(
    first,
    first.status === 200 &&
      dataOf(first).length > 0 &&
      dataOf(first).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
    "Every record in a sync session carried one of the grant's handles.",
    "A sync record carried a handle that was not one of the grant's handles.",
    "A protocol decision for the first resource-server reply"
  );
  await observeLeg(tombstone, async () => {
    if (typeof resume !== "string") {
      tombstone.expect(
        false,
        "",
        `The first sync page returned ${first.status} and carried no next_changes_since to resume from.`
      );
      return;
    }
    if (!write) {
      // The tombstone is the only observation that needs a write: what was seen above still decides.
      throw new MissingFamilyInput("A control that changes the store's records");
    }
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    const second = await tombstone.get(family, path, { token, query: { changes_since: resume, limit: "100" } });
    const gone = dataOf(second).find((row) => row.deleted === true && row.id === records.deletable);
    tombstone.expectResponse(
      second,
      second.status === 200 && gone?.instance_id === instances.first,
      "A tombstone carried the handle of the instance the record was removed from.",
      "The resumed sync did not provide the fixture tombstone with its expected instance handle.",
      "A protocol decision for the second resource-server reply"
    );
  });
}

const blobInstance = defineCase("blob-fetch-requires-instance-id", ["RS-23e", "8.15-1", "8.15-2"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const located = new Observation("Blob reference on a record read", true);
  const selected = new Observation("Blob fetch with instance_id", true);
  const bare = new Observation("Blob fetch without instance_id", true);
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
  ]);
  const read = await located.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
    token,
    query: instanceQuery(family, instances.first),
  });
  const fetchUrl = fetchUrlOf(read);
  if (fetchUrl === undefined) {
    const body = object(object(read.json).data);
    if (read.status === 200 && typeof body.id === "string" && typeof body.instance_id === "string") {
      located.expect(false, "", "The decoded record's blob_ref carried no fetch_url.");
    } else {
      located.unresolved("A decoded seed record with its fixture blob reference.");
    }
    const blocked: AssertionOutcome = {
      outcome: "not-verified",
      missingInput: "A blob fetch_url to test, from the record read",
    };
    return { byRecord: { "RS-23e": located.outcome(), "8.15-1": blocked, "8.15-2": blocked } };
  }
  located.expectResponse(
    read,
    read.status === 200 && new URL(fetchUrl).searchParams.get("instance_id") === instances.first,
    "The injected fetch_url carries the instance_id of the record's instance.",
    "The record read did not supply the expected instance selector in the blob reference.",
    "A protocol decision for the read resource-server reply"
  );
  // The intact URL must fetch the blob, or a refusal of the bare URL shows nothing about the selector.
  const blobId = object(object(object(read.json).data).blob_ref).blob_id;
  const expectedBlob = family.fixture.blobs.find(
    ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
  );
  const known = expectedBlob?.bytes;
  let controlPassed = false;
  const selectedOutcome = await observeLeg(selected, async () => {
    if (!expectedBlob || known === undefined) {
      throw new MissingFamilyInput("The independently named blob fixture and its bytes.");
    }
    const control = await selected.raw(family, fetchUrl, { token });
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
        selected.expect(false, "", "The server refused the intact blob URL for the authorized fixture.");
        return;
      }
      if (control.status === 200 && control.body.length > 0) {
        selected.expect(
          false,
          "",
          "The decoded intact blob response did not match the known fixture bytes or identity."
        );
        return;
      }
      throw new MissingFamilyInput("A working blob URL control with the known bytes and instance handle.");
    }
    controlPassed = true;
    selected.expect(true, "The intact blob URL with instance_id served the known fixture bytes.", "", [control]);
  });
  const bareOutcome = await observeLeg(bare, async () => {
    if (!controlPassed || known === undefined) {
      throw new MissingFamilyInput("A working blob URL control with the known bytes and instance handle.");
    }
    const bareUrl = new URL(fetchUrl);
    bareUrl.searchParams.delete("instance_id");
    const response = await bare.raw(family, bareUrl.href, { token });
    const error = errorOf(response);
    const decision =
      response.status >= 400 &&
      response.status < 500 &&
      ![408, 429].includes(response.status) &&
      typeof error.code === "string" &&
      typeof error.type === "string";
    const served = response.status === 200 && Buffer.from(response.body).equals(Buffer.from(known));
    bare.expectDecision(
      decision || served
        ? { decision: "decoded", reply: response, matches: response.status === 400 && error.code === "invalid_request" }
        : { decision: "missing", missingInput: "a decoded missing-instance refusal or the known blob bytes" },
      "A blob request without instance_id was rejected.",
      "A decoded blob response without instance_id did not satisfy the required refusal."
    );
  });
  return {
    byRecord: {
      "RS-23e": joinOutcomes([located.outcome(), selectedOutcome, bareOutcome]),
      "8.15-1": joinOutcomes([selectedOutcome, bareOutcome]),
      "8.15-2": bareOutcome,
    },
  };
});

const noNulls = defineCase("withheld-members-are-absent", ["RS-26a", "4.3-3", "4.7-20"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Client projection", true);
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
    "A record carried members beyond the grant.",
    "A protocol decision for the list resource-server reply"
  );
  return seen.outcome();
});

const requiredFloor = defineCase(
  "required-fields-survive-narrowing",
  ["RS-30c", "8.L2223b", "4.3-1"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const seen = new Observation("Sparse fieldset under a grant", true);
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
      "A sparse request dropped the grant's required id or the requested title.",
      "A protocol decision for the list resource-server reply"
    );
    return seen.outcome();
  }
);

// One exchange, three observations: the whole-read refusal decides RS-31a, 8.L2223a and 4.7-16; the
// error's `param` and its named fields decide 4.7-17a and 4.7-17b, and are judged on their own.
const mixedFields: FamilyCase<"resources"> = {
  ...defineCase(
    "mixed-fields-request-refused-whole",
    ["RS-31a", "8.L2223a", "4.7-16", "4.7-17a", "4.7-17b", "RS-31b"],
    async (family) => {
      const { instances, streams: names } = family.fixture.cast;
      const refusal = new Observation("Client list with granted and ungranted fields", true);
      const param = new Observation("Error param of the mixed fields refusal", true);
      const message = new Observation("Error message of the mixed fields refusal", true);
      const { token } = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
      ]);
      const response = await refusal.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { fields: "title,body,created_at" },
      });
      param.adopt(refusal, response);
      message.adopt(refusal, response);
      const error = errorOf(response);
      const fieldTokens = String(error.message ?? "").match(/[A-Za-z_][A-Za-z0-9_]*/gu) ?? [];
      const named = [...new Set(fieldTokens.filter((field) => ["title", "body", "created_at"].includes(field)))];
      refusal.expectResponse(
        response,
        response.status === 403 && error.code === "field_not_granted" && object(response.json).data === undefined,
        "The whole read was refused as field_not_granted with no records.",
        "The mixed request did not yield 403 field_not_granted with no records.",
        "A protocol decision for the response resource-server reply"
      );
      param.expect(
        error.param === "fields",
        "The error's param was fields.",
        "The error's param was not fields.",
        response.json === undefined ? [] : [response]
      );
      message.expect(
        sameSet(named, ["body", "created_at"]),
        "The error named exactly the ungranted fields.",
        "The error message did not name exactly body and created_at.",
        response.json === undefined ? [] : [response]
      );
      return {
        byRecord: {
          "RS-31a": refusal.outcome(),
          "8.L2223a": refusal.outcome(),
          "4.7-16": refusal.outcome(),
          "4.7-17a": param.outcome(),
          "4.7-17b": message.outcome(),
          "RS-31b": message.outcome(),
        },
      };
    }
  ),
  verdict: "per-record",
};

const sameRefusal = defineCase("existing-and-invented-names-refused-alike", ["RS-32a", "4.7-18"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Two refusals that differ only in the ungranted name", true);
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
    `The refusals were ${existing.status} and ${invented.status}; each must be 403 field_not_granted with no records.`,
    [existing, invented].filter((reply) => typeof errorOf(reply).code === "string")
  );
  seen.expect(
    shape(existing, "body") === shape(invented, "zzzzzz"),
    "A schema-known and an invented ungranted name were refused identically.",
    "The normalized refusals differed.",
    [existing, invented].filter((reply) => typeof errorOf(reply).code === "string")
  );
  return seen.outcome();
});

// Three observations: the default key order decides RS-33a, 8.L2245d and 8.L2220a (its direction
// judged with the explicit `order=asc`); the frozen sort field decides 8.L2245b.
const defaultOrder: FamilyCase<"resources"> = {
  ...defineCase(
    "list-order-follows-the-frozen-sort-field",
    ["RS-33a", "8.L2245d", "8.L2220a", "8.L2245b", "8.L2245c", "8.L2245h", "7-1401-5", "RS-33b"],
    async (family) => {
      const { instances, streams: names, orders } = family.fixture.cast;
      const keyed = new Observation("List order without the cursor field", true);
      const direction = new Observation("List order under order=asc without the cursor field", true);
      const dated = new Observation("List order with the cursor field granted", true);
      const byKey = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first, instances.second] },
      ]);
      const byDate = await grantOf(family, [
        {
          name: names.primary,
          fields: ["id", "title", "created_at"],
          instanceIds: [instances.first, instances.second],
        },
      ]);
      const order = (response: PdppResponse) => idsOf(response).join(" ");
      const withoutField = await keyed.get(family, `/streams/${names.primary}/records`, {
        token: byKey.token,
        query: { limit: "100" },
      });
      const keyDesc = orders.key.join(" ");
      keyed.expectResponse(
        withoutField,
        withoutField.status === 200 && order(withoutField) === keyDesc,
        "Without the cursor field the list followed descending instance and key.",
        "The list did not fall back to descending record-key order.",
        "A protocol decision for the withoutField resource-server reply"
      );
      const ascending = await direction.get(family, `/streams/${names.primary}/records`, {
        token: byKey.token,
        query: { limit: "100", order: "asc" },
      });
      direction.expectResponse(
        ascending,
        ascending.status === 200 && order(ascending) === keyDesc.split(" ").reverse().join(" "),
        "order=asc reversed the key order.",
        "Ascending order did not follow the expected key order.",
        "A protocol decision for the ascending resource-server reply"
      );
      const withField = await dated.get(family, `/streams/${names.primary}/records`, {
        token: byDate.token,
        query: { limit: "100" },
      });
      const dateDesc = orders.time.join(" ");
      dated.expectResponse(
        withField,
        withField.status === 200 && order(withField) === dateDesc,
        "With the cursor field granted the list followed the frozen sort field, invalid values last.",
        "The list did not follow the expected time order when the sort field was granted.",
        "A protocol decision for the withField resource-server reply"
      );
      const defaultDirection = worst(keyed.outcome(), direction.outcome());
      return {
        byRecord: {
          "RS-33a": keyed.outcome(),
          "8.L2245d": defaultDirection,
          "8.L2220a": defaultDirection,
          "8.L2245b": dated.outcome(),
          "8.L2245c": dated.outcome(),
          "8.L2245h": dated.outcome(),
          "7-1401-5": keyed.outcome(),
          "RS-33b": dated.outcome(),
        },
      };
    }
  ),
  verdict: "per-record",
};

// A list without `limit` is one page of 25; a `limit` above 100 is bounded to 100 with a limit_clamped warning.
// The store is filled past 100 records for the probe and emptied again, so the page sizes are observable.
const FILL_COUNT = 101;
const pageSize: FamilyCase<"resources"> = {
  ...defineCase("default-page-and-clamped-limit", ["8.L2218a", "8.L2218b", "8.L2232c"], async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const write = input(family.controls?.write, "A control that changes the store's records");
    const fill = Array.from({ length: FILL_COUNT }, (_, index) => `page-fill-${index}`);
    const defaults = new Observation("Client record list with no limit", true);
    const clampPage = new Observation("Client record list with limit 500: page size", true);
    const clampWarning = new Observation("Client record list with limit 500: warning", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const path = `/streams/${names.primary}/records`;
    try {
      for (const id of fill) {
        // biome-ignore lint/performance/noAwaitInLoops: the store applies each seeded record before the next.
        await write({
          kind: "upsert",
          stream: names.primary,
          instanceId: instances.first,
          id,
          data: { id, title: id },
        });
      }
      const list = await defaults.get(family, path, { token });
      defaults.expectResponse(
        list,
        list.status === 200 && dataOf(list).length === 25 && object(list.json).has_more === true,
        "A list with no limit returned the default 25 records and more to come.",
        `A list with no limit returned ${dataOf(list).length} records; the default page is 25.`,
        "A protocol decision for the default-page resource-server reply"
      );
      const clamped = await clampPage.get(family, path, { token, query: { limit: "500" } });
      clampPage.expectResponse(
        clamped,
        clamped.status === 200 && dataOf(clamped).length === 100,
        "A limit of 500 returned a page of 100 records.",
        `A limit of 500 returned ${clamped.status} with ${dataOf(clamped).length} records; the page is clamped to 100.`,
        "A protocol decision for the clamped resource-server reply"
      );
      const { warnings: clampWarnings } = object(object(clamped.json).meta);
      const warnings: readonly unknown[] = Array.isArray(clampWarnings) ? clampWarnings : [];
      clampWarning.adopt(clampPage, clamped);
      clampWarning.expectResponse(
        clamped,
        clamped.status === 200 && warnings.some((warning) => object(warning).code === "limit_clamped"),
        "The clamped page carried a limit_clamped warning.",
        "The clamped page carried no limit_clamped warning, so a client cannot tell it was bounded.",
        "A protocol decision for the clamped resource-server reply"
      );
      const clampOutcome = joinOutcomes([clampPage.outcome(), clampWarning.outcome()]);
      return {
        byRecord: {
          "8.L2218a": defaults.outcome(),
          "8.L2218b": clampOutcome,
          "8.L2232c": clampOutcome,
        },
      };
    } finally {
      for (const id of fill) {
        // biome-ignore lint/performance/noAwaitInLoops: the store applies each removal before the next.
        await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id });
      }
    }
  }),
  verdict: "per-record",
};

// Core 2223: `fields` names top-level fields only; a dotted name is refused with 400 invalid_request.
const topLevelFields = defineCase("fields-are-top-level-names-only", ["8.L2223c"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Client list with a nested name in fields", true);
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const response = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "id,title.x" },
  });
  seen.expectDecision(
    resourceDecision(
      response,
      () => response.status === 400 && errorOf(response).code === "invalid_request",
      "decoded invalid_request or a decoded list response",
      decodedListReply(response)
    ),
    "A dotted name in fields was refused as invalid_request.",
    `A dotted name in fields returned ${response.status}; fields names top-level fields only.`
  );
  return seen.outcome();
});

// Core 2212: grant scope and a narrower request are both applied to a stream list.
const grantAndRequestedProjection = defineCase(
  "client-list-applies-grant-and-request-projection",
  ["8.L2212a"],
  async (family) => {
    const { instances, streams, records } = family.fixture.cast;
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    const { token: broad } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first, instances.second] },
    ]);
    const { token: narrow } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const seen = new Observation("Client stream list with an explicit sparse fieldset", true);
    const both = await seen.get(family, path, { token: broad, query: { limit: SPARSE_LIST_PROBE_LIMIT } });
    const first = await seen.get(family, path, { token: narrow, query: { limit: SPARSE_LIST_PROBE_LIMIT } });
    if (
      object(both.json).has_more !== false ||
      !decodedListReply(both) ||
      !dataOf(both).some((row) => row.id === records.secondOnly && row.instance_id === instances.second)
    ) {
      return seen.unobservable("A broad list control showing a fixture row in the other instance");
    }
    if (
      object(first.json).has_more !== false ||
      !decodedListReply(first) ||
      !dataOf(first).some(
        (row) =>
          row.id === records.shared && row.instance_id === instances.first && typeof object(row.data).title === "string"
      )
    ) {
      return seen.unobservable("A narrowed control showing the granted title before sparse projection");
    }
    const projected = await seen.get(family, path, {
      token: narrow,
      query: { limit: SPARSE_LIST_PROBE_LIMIT, fields: "id" },
    });
    if (decodedListReply(projected) && object(projected.json).has_more === true) {
      return seen.unobservable("A complete sparse list for the narrowed fixture grant");
    }
    const expected = dataOf(both)
      .filter((row) => row.instance_id === instances.first)
      .map((row) => `${row.instance_id}/${row.id}`);
    seen.expect(true, "The broad and instance-restricted controls supplied comparable rows.", "", [both, first]);
    seen.expectDecision(
      resourceDecision(
        projected,
        () =>
          projected.status === 200 &&
          sameSet(idsOf(projected), expected) &&
          dataOf(projected).every(
            (row) =>
              row.instance_id === instances.first &&
              object(row.data).id === row.id &&
              Object.keys(object(row.data)).every((key) => key === "id")
          ),
        "decoded client sparse list or structured refusal",
        decodedListReply(projected)
      ),
      "The same granted instance was served and the sparse request withheld the granted title.",
      "The sparse client list did not apply both the grant's instance restriction and the explicit fieldset."
    );
    return seen.outcome();
  }
);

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
  pageSize,
  topLevelFields,
  grantAndRequestedProjection,
];
