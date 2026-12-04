// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 2: reads, projections, field disclosure, time bounds, instances and order.

import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { dataOf, defineCase, errorOf, grantOf, idsOf, Observation, object } from "./resource-family-kit.ts";

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));
const keys = (value: unknown) => Object.keys(object(value));
const ids = (response: PdppResponse) => dataOf(response).map((row) => String(row.id));
const NAMES = /^.*:\s*/u;

const timeByType = defineCase("time-bounds-follow-the-frozen-type", ["RS-22a"], async (family) => {
  const seen = new Observation("Time-constrained client reads");
  const cases = [
    {
      label: "calendar dates, upper bound exclusive",
      stream: "days",
      field: "day",
      range: { since: "2026-03-01", until: "2026-03-03" },
      expected: ["d1", "d2"],
    },
    {
      label: "an instant that carries a leap second",
      stream: "moments",
      field: "at",
      range: { since: "2016-12-31T00:00:00Z", until: "2017-01-01T00:00:00Z" },
      expected: ["m1"],
    },
    {
      label: "an instant compared by its UTC value, not its written offset",
      stream: "moments",
      field: "at",
      range: { since: "2026-05-05T08:00:00Z", until: "2026-05-05T09:00:00Z" },
      expected: ["m3"],
    },
  ];
  for (const entry of cases) {
    const { token } = await grantOf(family, [
      { name: entry.stream, fields: ["id", entry.field], instanceIds: ["inst-a"], timeRange: entry.range },
    ]);
    const list = await seen.get(family, `/streams/${entry.stream}/records`, { token, query: { limit: "100" } });
    seen.expect(
      list.status === 200 && sameSet(ids(list), entry.expected),
      `The read bounded by ${entry.label} returned ${entry.expected.join(", ")}.`,
      `The read bounded by ${entry.label} returned ${ids(list).join(", ") || list.status}, not ${entry.expected.join(", ")}.`
    );
  }
  return seen.outcome();
});

const invalidExcluded = defineCase(
  "absent-or-invalid-time-excluded-everywhere",
  ["RS-22c", "RS-22a"],
  async (family) => {
    const seen = new Observation("Reads under a time constraint");
    const moments = await grantOf(family, [
      {
        name: "moments",
        fields: ["id", "at"],
        instanceIds: ["inst-a"],
        timeRange: { since: "2016-12-31T00:00:00Z", until: "2027-01-01T00:00:00Z" },
      },
    ]);
    const days = await grantOf(family, [
      {
        name: "days",
        fields: ["id", "day"],
        instanceIds: ["inst-a"],
        timeRange: { since: "2026-01-01", until: "2027-01-01" },
      },
    ]);
    const read = (stream: string, id: string, token: string) =>
      seen.get(family, `/streams/${stream}/records/${id}`, { token, query: { instance_id: "inst-a" } });
    for (const [stream, id, token, why] of [
      ["moments", "m2", moments.token, "an invalid leap second"],
      ["days", "d4", days.token, "a date-time in a date field"],
      ["days", "d5", days.token, "a null value"],
    ] as const) {
      const response = await read(stream, id, token);
      seen.expect(
        response.status === 404,
        `The record with ${why} read as not found.`,
        `The record with ${why} returned ${response.status}; it must not be readable.`
      );
    }
    const valid = await read("moments", "m1", moments.token);
    seen.expect(
      valid.status === 200,
      "A valid record under the same constraint was readable.",
      `A valid record returned ${valid.status}.`
    );
    const sync = await seen.get(family, "/streams/days/records", {
      token: days.token,
      query: { changes_since: "beginning", limit: "100" },
    });
    seen.expect(
      sync.status === 200 && sameSet(ids(sync), ["d1", "d2", "d3"]),
      "An incremental sync disclosed only records with a valid time.",
      `An incremental sync returned ${ids(sync).join(", ") || sync.status}, not d1, d2, d3.`
    );
    return seen.outcome();
  }
);

const instances = defineCase("instance-handles-on-records-and-reads", ["RS-23a"], async (family) => {
  const seen = new Observation("Reads over a grant that lists two instances");
  const { token } = await grantOf(family, [
    { name: "notes", fields: ["id", "title"], instanceIds: ["inst-a", "inst-b"] },
  ]);
  const list = await seen.get(family, "/streams/notes/records", { token, query: { limit: "100" } });
  seen.expect(
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every((row) => typeof row.instance_id === "string" && row.instance_id.length > 0),
    "Every record carried its instance_id.",
    "A listed record carried no instance_id."
  );
  const missing = await seen.get(family, "/streams/notes/records/n1", { token });
  seen.expect(
    missing.status === 400 && errorOf(missing).code === "invalid_request",
    "A single read without instance_id was rejected before lookup.",
    `A single read without instance_id returned ${missing.status}, not 400 invalid_request, though the grant lists two instances.`
  );
  const second = await seen.get(family, "/streams/notes/records/n1", { token, query: { instance_id: "inst-b" } });
  seen.expect(
    second.status === 200 &&
      object(object(second.json).data).title === "Alpha in b" &&
      object(second.json).instance_id === "inst-b",
    "The same key in two instances was told apart by instance_id.",
    `A read of n1 in inst-b returned ${second.status} ${second.text.slice(0, 160)}.`
  );
  const uncovered = await seen.get(family, "/streams/notes/records/n1", { token, query: { instance_id: "inst-zzz" } });
  seen.expect(
    uncovered.status === 404,
    "An instance the grant does not cover read as not found.",
    `An uncovered instance returned ${uncovered.status}, not 404.`
  );
  return seen.outcome();
});

const blobInstance = defineCase("blob-fetch-requires-instance-id", ["RS-23e", "RS-23a"], async (family) => {
  const seen = new Observation("Blob fetch");
  const { token } = await grantOf(family, [{ name: "notes", fields: ["id", "blob_ref"], instanceIds: ["inst-a"] }]);
  const read = await seen.get(family, "/streams/notes/records/n2", { token, query: { instance_id: "inst-a" } });
  const fetchUrl = object(object(object(read.json).data).blob_ref).fetch_url;
  if (typeof fetchUrl !== "string") {
    seen.expect(false, "", "The record's blob_ref carried no fetch_url.");
    return seen.outcome();
  }
  seen.expect(
    new URL(fetchUrl).searchParams.has("instance_id"),
    "The injected fetch_url carries instance_id.",
    "The injected fetch_url omitted instance_id."
  );
  const bare = new URL(fetchUrl);
  bare.searchParams.delete("instance_id");
  const response = await seen.raw(family, bare.href, { token });
  seen.expect(
    response.status === 400 && errorOf(response).code === "invalid_request",
    "A blob request without instance_id was rejected.",
    `A blob request without instance_id returned ${response.status}, not 400 invalid_request.`
  );
  return seen.outcome();
});

const noNulls = defineCase("withheld-members-are-absent", ["RS-26a"], async (family) => {
  const seen = new Observation("Client projection");
  const { token } = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }]);
  const list = await seen.get(family, "/streams/notes/records", { token, query: { limit: "100" } });
  seen.expect(
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every((row) => sameSet(keys(row.data), ["id", "title"])),
    "Disclosed data held only granted members, with nothing standing in for withheld ones.",
    `A record carried members beyond the grant (${dataOf(list)
      .map((row) => keys(row.data).join("+"))
      .join(" | ")}); a withheld member must be absent, not null.`
  );
  return seen.outcome();
});

const requiredFloor = defineCase("required-fields-survive-narrowing", ["RS-30c"], async (family) => {
  const seen = new Observation("Sparse fieldset under a grant");
  const { token } = await grantOf(family, [
    { name: "notes", fields: ["id", "title", "body"], instanceIds: ["inst-a"] },
  ]);
  const list = await seen.get(family, "/streams/notes/records", { token, query: { fields: "title", limit: "100" } });
  seen.expect(
    list.status === 200 &&
      dataOf(list).length > 0 &&
      dataOf(list).every(
        (row) => typeof object(row.data).id === "string" && typeof object(row.data).title === "string"
      ),
    "A sparse request kept the grant's required id with the requested title.",
    `A sparse request returned members ${dataOf(list)
      .map((row) => keys(row.data).join("+"))
      .join(" | ")}; the required field must stay in every projection.`
  );
  return seen.outcome();
});

const mixedFields = defineCase("mixed-fields-request-refused-whole", ["RS-31a"], async (family) => {
  const seen = new Observation("Client list with granted and ungranted fields");
  const { token } = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }]);
  const response = await seen.get(family, "/streams/notes/records", {
    token,
    query: { fields: "title,body,created_at" },
  });
  const error = errorOf(response);
  const message = String(error.message ?? "");
  const named = message.replace(NAMES, "").replace(/\.$/u, "").split(/,\s*/u);
  seen.expect(
    response.status === 403 &&
      error.code === "field_not_granted" &&
      error.param === "fields" &&
      object(response.json).data === undefined,
    "The whole read was refused as field_not_granted with no records.",
    `The mixed request returned ${response.status} ${String(error.code)}; it must be 403 field_not_granted with no records.`
  );
  seen.expect(
    sameSet(named, ["body", "created_at"]) && !message.includes("title"),
    "The error named exactly the ungranted fields.",
    `The error message "${message}" did not name exactly body and created_at.`
  );
  return seen.outcome();
});

const sameRefusal = defineCase("existing-and-invented-names-refused-alike", ["RS-32a"], async (family) => {
  const seen = new Observation("Two refusals that differ only in the ungranted name");
  const { token } = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }]);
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
  const existing = await seen.get(family, "/streams/notes/records", { token, query: { fields: "title,body" } });
  const invented = await seen.get(family, "/streams/notes/records", { token, query: { fields: "title,zzzzzz" } });
  seen.expect(
    shape(existing, "body") === shape(invented, "zzzzzz"),
    "A schema-known and an invented ungranted name were refused identically.",
    `The refusals differed: ${shape(existing, "body")} against ${shape(invented, "zzzzzz")}.`
  );
  return seen.outcome();
});

const defaultOrder = defineCase("list-order-follows-the-frozen-sort-field", ["RS-33a"], async (family) => {
  const seen = new Observation("List order under two grants");
  const keyed = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a", "inst-b"] }]);
  const dated = await grantOf(family, [
    { name: "notes", fields: ["id", "title", "created_at"], instanceIds: ["inst-a", "inst-b"] },
  ]);
  const order = (response: PdppResponse) => idsOf(response).join(" ");
  const withoutField = await seen.get(family, "/streams/notes/records", {
    token: keyed.token,
    query: { limit: "100" },
  });
  const keyDesc = "inst-b/n6 inst-b/n1 inst-a/n5 inst-a/n4 inst-a/n3 inst-a/n2 inst-a/n1";
  seen.expect(
    order(withoutField) === keyDesc,
    "Without the cursor field the list followed descending instance and key.",
    `Without the cursor field the order was ${order(withoutField)}, not ${keyDesc}.`
  );
  const ascending = await seen.get(family, "/streams/notes/records", {
    token: keyed.token,
    query: { limit: "100", order: "asc" },
  });
  seen.expect(
    order(ascending) === keyDesc.split(" ").reverse().join(" "),
    "order=asc reversed the key order.",
    `order=asc returned ${order(ascending)}.`
  );
  const withField = await seen.get(family, "/streams/notes/records", { token: dated.token, query: { limit: "100" } });
  const dateDesc = "inst-a/n3 inst-b/n6 inst-a/n2 inst-b/n1 inst-a/n1 inst-b/n5 inst-a/n5 inst-a/n4".replace(
    " inst-b/n5",
    ""
  );
  seen.expect(
    order(withField) === dateDesc,
    "With the cursor field granted the list followed the frozen sort field, invalid values last.",
    `With the cursor field granted the order was ${order(withField)}, not ${dateDesc}.`
  );
  return seen.outcome();
});

export const READ_CASES: readonly FamilyCase<"resources">[] = [
  timeByType,
  invalidExcluded,
  instances,
  blobInstance,
  noNulls,
  requiredFloor,
  mixedFields,
  sameRefusal,
  defaultOrder,
];
