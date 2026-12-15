// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Put the suite's own cast of test records into a product through the product's declared routes, then read every
// record back through the owner read before any case trusts it (adapter contract: slots `declare` and `seed`, read-back
// `arranges`). The suite writes the records; the product only says where to send them and in what envelope. A record
// the product dropped or changed is not present, and a case that needs it stops as "fixture not present". It never
// passes or fails on records that are not there.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { stop } from "../case-stop.ts";
import type { ClientFixtureRecord } from "../client-resources.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceCast, ResourceStreamFixture, ResourcesFamily } from "../families/resources.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandTemplate, type RouteContext } from "../kit/route-template.ts";
import { DEFAULT_NAMES, resourceData } from "../standins/resources-data.ts";

type Fixture = ResourcesFamily["fixture"];
type Role = "first" | "second";

interface StreamDescriptor {
  readonly consentTimeField?: string;
  readonly cursorField?: string;
  readonly name: string;
  readonly primaryKey: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required: readonly string[];
}

/** What went into the product and what came back, as `role/stream/id` (role is the cast's `first` or `second` instance). */
export interface SeedReadback {
  readonly altered: ReadonlySet<string>;
  readonly missing: ReadonlySet<string>;
  readonly present: ReadonlySet<string>;
}

export interface SeededResources {
  readonly fixture: Fixture;
  readonly readback: SeedReadback;
  /** The product's own handle for the first instance. */
  readonly handle: string;
  /** The data the seed stored for each record of the first instance, by `stream\0id`. */
  readonly originals: ReadonlyMap<string, Record<string, unknown>>;
  /** What the product needs on an owner-token read, expanded from the kit's `ownerReadScope`. */
  readonly ownerReadScope: Readonly<Record<string, string>>;
}

const itemKey = (role: Role, stream: string, id: string) => `${role}/${stream}/${id}`;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The JSON-schema shape of one value: scalars by type, objects with their members, arrays by their first item. */
function shapeOf(value: unknown): Record<string, unknown> {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) return value.length === 0 ? { type: "array" } : { type: "array", items: shapeOf(value[0]) };
  if (typeof value === "object") {
    return {
      type: "object",
      properties: Object.fromEntries(Object.entries(value).map(([name, member]) => [name, shapeOf(member)])),
      required: Object.keys(value),
    };
  }
  return { type: typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value };
}

/** Merge what several records show for one field: a null beside a shape makes the type nullable. */
function merge(shapes: readonly Record<string, unknown>[]): Record<string, unknown> {
  const real = shapes.filter(({ type }) => type !== "null");
  const base = real[0] ?? { type: "string" };
  return real.length < shapes.length && real.length > 0 ? { ...base, type: [base.type, "null"] } : base;
}

/** A neutral JSON-schema description of each stream, taken from the values the suite is about to write. */
function describeStreams(
  streams: readonly ResourceStreamFixture[],
  records: readonly ClientFixtureRecord[],
  cursorFields: Readonly<Record<string, string | undefined>>
): StreamDescriptor[] {
  return streams.map((stream) => {
    const seen = new Map<string, Record<string, unknown>[]>(stream.fields.map((field) => [field, []]));
    for (const record of records.filter(({ stream: name }) => name === stream.name)) {
      for (const [field, value] of Object.entries(record.data)) {
        seen.get(field)?.push(shapeOf(value));
      }
    }
    const cursorField = cursorFields[stream.name];
    // The fields the stream's time rules name carry the format the declaration gives them.
    const timed = new Set([stream.consentTime?.field, cursorField]);
    const properties = Object.fromEntries(
      [...seen].map(([field, shapes]) => [
        field,
        timed.has(field) ? { ...merge(shapes), format: stream.consentTime?.type ?? "date-time" } : merge(shapes),
      ])
    );
    return {
      name: stream.name,
      properties,
      required: stream.requiredFields,
      primaryKey: ["id"],
      ...(cursorField && { cursorField }),
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field }),
    };
  });
}

async function listStream(
  queryBase: string,
  token: string,
  stream: string,
  scope: Readonly<Record<string, string>>
): Promise<readonly Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are read in order.
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records`, {
      token,
      query: { ...scope, limit: "100", ...(cursor && { cursor }) },
    });
    const body = object(reply.json);
    if (reply.status !== 200 || !Array.isArray(body.data)) {
      return rows;
    }
    rows.push(...body.data.map(object));
    cursor = typeof body.next_cursor === "string" && body.has_more !== false ? body.next_cursor : undefined;
    if (!cursor) break;
  }
  return rows;
}

/** Every member the suite sent is held as sent. A product may add members of its own (a blob reference's `fetch_url`). */
function holds(sent: unknown, got: unknown): boolean {
  if (typeof sent === "object" && sent !== null && !Array.isArray(sent)) {
    const held = object(got);
    return Object.entries(sent).every(([field, value]) => holds(value, held[field]));
  }
  return isDeepStrictEqual(sent, got);
}
const sameValues = (sent: Record<string, unknown>, got: Record<string, unknown>) => holds(sent, got);

const accepted = (status: number) => status >= 200 && status < 300;

/**
 * Seed the cast and prove what is there. Throws a case stop when the product cannot be seeded at all (no route, a
 * refused declaration or write, no owner credential, nothing readable back).
 */
export async function seedResourceCast(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
}): Promise<SeededResources> {
  const { queryBase, run, session } = options;
  const { routes = {}, sourceAliases = {}, ownerReadScope = {} } = run.parameters;
  const { declarationSubmit: declare, ingest } = routes;
  const context = routeContext(run, session);
  const ownerToken = context.credentials.owner;
  if (!(declare && ingest)) {
    throw stop.control("seed", "The declaration and ingest routes, to load the suite's test records");
  }
  if (ownerToken === undefined) {
    throw stop.control("identities.owner", "An owner credential, to read the seeded records back");
  }
  const sourceId = DEFAULT_SOURCE;
  const planned = resourceData(DEFAULT_NAMES, sourceId);
  const first = DEFAULT_NAMES.instances.first;
  const roleOf = (instance: string): Role => (instance === first ? "first" : "second");
  const records = planned.initialRecords().filter((record) => run.multiInstance || record.instance_id === first);
  const cursors = Object.fromEntries(
    planned.sources.flatMap(({ streams }) => streams.map(({ name, cursorField }) => [name, cursorField] as const))
  );
  const streams = describeStreams(planned.streamFixtures, records, cursors);
  const caseValues = {
    ...baseValues(run),
    source: sourceId,
    // The product's own name for the source in its routes (`parameters.sourceAliases`).
    sourceAlias: sourceAliases[sourceId] ?? sourceId,
    streams,
    declaration: { source: { id: sourceId, name: "PDPP conformance fixture" }, streams },
  };

  const declared = await callRoute(declare, caseValues, context);
  if (!accepted(declared.reply.status)) {
    throw stop.fixture("seed-declaration", `The product refused the suite's source declaration with HTTP ${declared.reply.status}`);
  }
  // The suite's blob goes up first, because the product names it: the record that refers to it carries that name.
  const blob = planned.blob;
  const upload = routes.blobUpload;
  let storedBlob: { readonly id: string; readonly reference: Record<string, unknown> } | undefined;
  const blobbed = records.find((record) => record.id === DEFAULT_NAMES.records.blobbed && "blob_ref" in record.data);
  if (upload && blobbed) {
    const text = Buffer.from(blob.bytes).toString("utf8");
    const sent = await callRoute(
      upload,
      { ...caseValues, stream: blobbed.stream, id: blobbed.id, blob: { text, contentType: blob.contentType, path: "/blob_ref" } },
      context
    );
    const answer = object(sent.reply.json);
    if (accepted(sent.reply.status) && typeof answer.blob_id === "string") {
      storedBlob = {
        id: answer.blob_id,
        reference: {
          blob_id: answer.blob_id,
          mime_type: blob.contentType,
          size_bytes: blob.bytes.length,
          sha256: createHash("sha256").update(blob.bytes).digest("hex"),
        },
      };
    }
  }
  const sendable = records.map((record) =>
    storedBlob && record === blobbed ? { ...record, data: { ...record.data, blob_ref: storedBlob.reference } } : record
  );
  const sentData = new Map(sendable.map((record) => [itemKey(roleOf(record.instance_id), record.stream, record.id), record.data]));
  for (const stream of streams) {
    const rows = sendable.filter((record) => record.stream === stream.name).map(({ id, data }) => ({ id, key: id, emittedAt: "2026-03-01T00:00:00Z", data }));
    // biome-ignore lint/performance/noAwaitInLoops: one stream's records, then the next.
    const sent = await callRoute(ingest, { ...caseValues, stream: stream.name, records: rows }, context);
    if (!accepted(sent.reply.status)) {
      throw stop.fixture("seed-records", `The product refused the suite's records for one stream with HTTP ${sent.reply.status}`);
    }
  }

  const scope = Object.fromEntries(
    Object.entries(ownerReadScope).map(([name, value]) => [name, String(expandTemplate(value, caseValues, run.secrets))])
  );
  const readBack = new Map<string, readonly Record<string, unknown>[]>();
  for (const stream of streams) {
    // biome-ignore lint/performance/noAwaitInLoops: one stream's read, then the next.
    readBack.set(stream.name, await listStream(queryBase, ownerToken, stream.name, scope));
  }
  const handles = new Set(
    [...readBack.values()].flat().map((row) => row.instance_id).filter((id): id is string => typeof id === "string")
  );
  const [handle] = [...handles];
  if (handle === undefined || handles.size > 1) {
    throw stop.fixture(
      "seed-not-present",
      handle === undefined
        ? "None of the suite's test records can be read back through the owner read"
        : "The suite's test records are stored under more than one instance, so the cast cannot be mapped"
    );
  }

  const present = new Set<string>();
  const missing = new Set<string>();
  const altered = new Set<string>();
  for (const record of planned.initialRecords()) {
    const key = itemKey(roleOf(record.instance_id), record.stream, record.id);
    const stored = run.multiInstance || record.instance_id === first;
    const got = stored ? (readBack.get(record.stream) ?? []).find((row) => row.id === record.id) : undefined;
    if (!got) missing.add(key);
    else if (sameValues(sentData.get(key) ?? record.data, object(got.data))) present.add(key);
    else altered.add(key);
  }

  const names = { ...DEFAULT_NAMES, instances: { ...DEFAULT_NAMES.instances, first: handle } };
  const seeded = resourceData(names, sourceId);
  const readback = { present, missing, altered };
  const fixture: Fixture = {
    blobs: storedBlob
      ? [
          {
            bytes: blob.bytes,
            contentType: blob.contentType,
            id: storedBlob.id,
            instanceId: handle,
            recordId: DEFAULT_NAMES.records.blobbed,
          },
        ]
      : [],
    cast: guardCast(seeded.cast, names.instances, readback, run.multiInstance),
    sourceId,
    streams: seeded.streamFixtures,
    ...(run.multiInstance ? {} : { storedInstances: [handle] }),
  };
  const originals = new Map<string, Record<string, unknown>>(
    sendable.filter((record) => run.multiInstance || record.instance_id === first).map((record) => [`${record.stream}\u0000${record.id}`, record.data])
  );
  return { fixture, readback, handle, originals, ownerReadScope: scope };
}

/**
 * The cast, where a name that points at a record the product does not hold is a stop when a case reads it. The cast's
 * records and lists are read by name, so the stop happens at the case that needs them and no other case is affected.
 */
export function guardCast(
  cast: ResourceCast,
  instances: ResourceCast["instances"],
  readback: SeedReadback,
  multiInstance: boolean
): ResourceCast {
  const primary = cast.streams.primary;
  const held = (role: Role, stream: string, id: string) => readback.present.has(itemKey(role, stream, id));
  const roleOf = (instance: string): Role => (instance === instances.first ? "first" : "second");
  const notPresent = (what: string) =>
    stop.fixture("seed-not-present", `The product does not hold the suite's seeded ${what}, so a case that needs it cannot be judged`);

  const records = new Proxy(cast.records, {
    get(target, name: string | symbol) {
      if (typeof name !== "string") {
        return Reflect.get(target, name);
      }
      const id = (target as Record<string, string>)[name];
      const inFirst = ["shared", "blobbed", "deletable", "nullTime", "invalidTime"].includes(name);
      const inSecond = name === "secondOnly" && multiInstance;
      if ((inFirst && !held("first", primary, id as string)) || (inSecond && !held("second", primary, id as string))) {
        throw notPresent(`${name} record`);
      }
      return id;
    },
  });
  const order = (list: readonly string[], label: string) => {
    for (const entry of list) {
      const [instance, id] = entry.split("/") as [string, string];
      if ((multiInstance || instance === instances.first) && !held(roleOf(instance), primary, id)) {
        throw notPresent(`records of the ${label} order`);
      }
    }
    return list;
  };
  const time = (() => {
    const expectedIds = (probe: ResourceCast["time"]["probes"][number]) => probe.expected;
    return {
      get probes() {
        for (const probe of cast.time.probes) {
          if (!expectedIds(probe).every((id) => held("first", probe.stream, id))) throw notPresent("time probe records");
        }
        return cast.time.probes;
      },
      get constrained() {
        for (const item of cast.time.constrained) {
          const ids = [item.valid, ...item.invalid.map(({ id }) => id), ...(item.synced ?? [])];
          if (!ids.every((id) => held("first", item.stream, id))) throw notPresent("time constraint records");
        }
        return cast.time.constrained;
      },
    };
  })();
  return {
    ...cast,
    records,
    orders: {
      get key() {
        return order(cast.orders.key, "key");
      },
      get time() {
        return order(cast.orders.time, "time");
      },
    },
    time,
  };
}
