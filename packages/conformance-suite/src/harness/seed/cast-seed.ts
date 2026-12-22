// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Put the suite's own cast of test records into a product through the product's declared routes, then read every
// record back through the owner read before any case trusts it (adapter contract: slots `declare` and `seed`, read-back
// `arranges`). The suite writes the records; the product only says where to send them and in what envelope. A record
// the product dropped or changed is not present, and a case that needs it stops as "fixture not present". It never
// passes or fails on records that are not there.

import { createHash } from "node:crypto";
import type { SeededStream } from "../adapter.ts";
import { stop } from "../case-stop.ts";
import type { ClientFixtureRecord } from "../client-resources.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceCast, ResourceStreamFixture, ResourcesFamily } from "../families/resources.ts";
import {
  type DeclarationControls,
  declarationControlsFromRoutes,
  freshDeclarationVersions,
  type SentDeclaration,
} from "../families/resources-from-routes.ts";
import { request, requestBytes } from "../http.ts";
import { baseValues, connectionOf, internalSubjectOf, type KitRun, ownerReadScopeOf, routeContext, validateKit } from "../kit/kit-config.ts";
import { withSourceViews } from "../kit/source-views.ts";
import { callRoute, kitFault, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { DISPOSABLE_STREAMS, DISPOSABLE_VIEW, LEGACY_STREAMS, ON_DEMAND_STREAMS } from "./legacy-extras.ts";
import { holds, routeRefusal } from "./record-writes.ts";
import { mintedOwner } from "./minted-owner.ts";
import { confirmedConnectionExpansionId } from "./connection-expansion-witness.ts";
import { DEFAULT_NAMES, type DeclaredCapabilities, resourceData } from "../standins/resources-data.ts";

type Fixture = ResourcesFamily["fixture"];
type Role = "first" | "second";

export interface StreamDescriptor {
  readonly consentTimeField?: string;
  readonly cursorField?: string;
  readonly name: string;
  /** How the product holds the stream (Core Section 4). The cast declares every stream it writes as `mutable_state`. */
  readonly semantics: "append_only" | "mutable_state";
  readonly query?: Readonly<Record<string, unknown>>;
  readonly relationships?: readonly unknown[];
  readonly views?: readonly unknown[];
  /** flip:res. What a client may select in the stream: its fields, and single records on the primary stream. */
  readonly selection?: { readonly fields: boolean; readonly resources: boolean };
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
  /** Controls built from the product's declaration routes, each present only when its route is declared. */
  readonly declarationControls: DeclarationControls;
  readonly fixture: Fixture;
  readonly readback: SeedReadback;
  /** The declaration the seed sent, as the suite wrote it: the streams a later revision starts from. */
  readonly declaration: SentDeclaration<StreamDescriptor>;
  /** One version sequence for all controls that revise the source seeded here. */
  readonly freshDeclaration: ReturnType<typeof freshDeclarationVersions>;
  /** The blobs of `extra.blobs` the product took and served back as uploaded, each named by the product's own blob id. */
  readonly extraBlobs: readonly {
    readonly blobId: string;
    readonly contentType: string;
    readonly field: string;
    readonly instanceId: string;
    readonly recordId: string;
    readonly sha256: string;
    readonly stream: string;
    readonly text: string;
  }[];
  /** The product's own handle for the first instance. */
  readonly handle: string;
  /** The data the seed stored for each record the product held, by `instance\0stream\0id` (the product's own instance handle). */
  readonly originals: ReadonlyMap<string, Record<string, unknown>>;
  /** What the product needs on an owner-token read, expanded from the kit's `ownerReadScope`. */
  readonly ownerReadScope: Readonly<Record<string, string>>;
  /** The same credential as of now: minted again once the last one is old enough to expire. */
  readonly freshOwnerReader: () => Promise<string>;
}

/**
 * Streams and rows a product's own target asks the seed to put in beside the suite's cast. The suite declares the
 * streams, sends the rows under the named instance, and reads each back itself (they appear in `readback`).
 */
export interface SeedExtra {
  /**
   * Blobs the suite uploads through the product's blob route before the row that refers to them is sent. The row carries
   * a placeholder reference in `field`; the seed replaces it with the reference the product's upload route returned.
   */
  readonly blobs?: readonly {
    readonly contentType: string;
    readonly field: string;
    readonly id: string;
    readonly instance: Role;
    readonly stream: string;
    readonly text: string;
  }[];
  readonly rows: readonly {
    readonly data: Record<string, unknown>;
    readonly id: string;
    readonly instance: Role;
    readonly stream: string;
  }[];
  readonly streams: readonly {
    /** The time field the stream's grants constrain, when it declares one. */
    readonly consentTime?: { readonly field: string; readonly type: "date" | "date-time" };
    readonly cursorField?: string;
    readonly fields: readonly string[];
    readonly name: string;
    /** A compound primary key, in order; each field is declared a required string. Absent: `id`. */
    readonly primaryKey?: readonly string[];
    readonly requiredFields?: readonly string[];
  }[];
}

const itemKey = (role: Role, stream: string, id: string) => `${role}/${stream}/${id}`;
const originalKey = (instance: string, stream: string, id: string) => `${instance}\u0000${stream}\u0000${id}`;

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
  cursorFields: Readonly<Record<string, string | undefined>>,
  declared: Readonly<Record<string, DeclaredCapabilities>>,
  primary?: string,
  primaryKeys: Readonly<Record<string, readonly string[] | undefined>> = {}
): StreamDescriptor[] {
  return streams.map((stream) => {
    const seen = new Map<string, Record<string, unknown>[]>(stream.fields.map((field) => [field, []]));
    for (const record of records.filter(({ stream: name }) => name === stream.name)) {
      for (const [field, value] of Object.entries(record.data)) {
        seen.get(field)?.push(shapeOf(value));
      }
    }
    const cursorField = cursorFields[stream.name];
    // A product is told only what the cast declares: an empty container is left out, not sent as empty.
    const { query, relationships, views } = declared[stream.name] ?? { query: {}, relationships: [], views: [] };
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
      semantics: "mutable_state",
      properties,
      required: stream.requiredFields,
      primaryKey: primaryKeys[stream.name] ?? ["id"],
      ...(primary !== undefined && { selection: { fields: true, resources: stream.name === primary } }),
      ...(cursorField && { cursorField }),
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field }),
      ...(Object.keys(query).length > 0 && { query }),
      ...(relationships.length > 0 && { relationships }),
      ...(views.length > 0 && { views }),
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
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records`, {
      token,
      query: { ...scope, limit: "100", ...(cursor && { cursor }) },
    });
    const body = object(reply.json);
    if (reply.status !== 200 || !Array.isArray(body.data)) {
      // A broken owner read is the product's answer to a well-formed read. It is not "the records are missing".
      throw routeRefusal("ownerRead", `owner read of stream ${stream}`, reply);
    }
    rows.push(...body.data.map(object));
    cursor = typeof body.next_cursor === "string" && body.has_more !== false ? body.next_cursor : undefined;
    if (!cursor) break;
  }
  return rows;
}

const accepted = (status: number) => status >= 200 && status < 300;

/**
 * Seed the cast and prove what is there. Throws a case stop when the product cannot be seeded at all (no route, a
 * refused declaration or write, no owner credential, nothing readable back).
 */
export async function seedResourceCast(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly extra?: SeedExtra;
}): Promise<SeededResources> {
  const { queryBase, run, session, extra } = options;
  validateKit(run);
  const { routes = {}, sourceAliases = {} } = run.parameters;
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
  const sourceAlias = sourceAliases[sourceId] ?? sourceId;
  // The kit's handle for the cast source's connection (`connectionAliases`), for a product that names its connections itself;
  // else the suite's own.
  const first = connectionOf(run, sourceId, DEFAULT_NAMES.instances.first);
  if (first === undefined) {
    throw stop.control("seed", "The launcher values the kit's connection handle for the cast source names (parameters.connectionAliases)");
  }
  const second = connectionOf(run, sourceId, DEFAULT_NAMES.instances.second, "second");
  if (second === undefined) {
    throw stop.control("seed", "The launcher values the kit's connection handle for the cast source's second connection names (parameters.connectionAliases)");
  }
  const planned = resourceData({ ...DEFAULT_NAMES, instances: { ...DEFAULT_NAMES.instances, first, second } }, sourceId, sourceAlias);
  const roleOf = (instance: string): Role => (instance === first ? "first" : "second");
  // A target's own streams and rows go in beside the cast; a second instance's rows go in only where the product keeps two.
  const extraRecords: ClientFixtureRecord[] = (extra?.rows ?? [])
    .filter(({ instance }) => run.multiInstance || instance === "first")
    .map(({ data, id, instance, stream }) => ({ data, id, instance_id: instance === "first" ? first : second, sourceId: DEFAULT_SOURCE, stream }));
  const extraFixtures: ResourceStreamFixture[] = (extra?.streams ?? []).map(({ consentTime, fields, name, requiredFields }) => ({
    ...(consentTime && { consentTime }),
    fields,
    instanceIds: [],
    name,
    requiredFields: requiredFields ?? ["id"],
  }));
  const records = [...planned.initialRecords(), ...extraRecords].filter((record) => run.multiInstance || record.instance_id === first);
  const cursors = {
    ...Object.fromEntries(planned.sources.flatMap(({ streams }) => streams.map(({ name, cursorField }) => [name, cursorField] as const))),
    ...Object.fromEntries((extra?.streams ?? []).map(({ cursorField, name }) => [name, cursorField] as const)),
  };
  const streams = describeStreams([...planned.streamFixtures, ...extraFixtures], records, cursors, { ...planned.declared, [LEGACY_STREAMS.disposable]: { query: {}, relationships: [], views: [{ ...DISPOSABLE_VIEW, fields: [...DISPOSABLE_VIEW.fields] }] }, [LEGACY_STREAMS.disposableOther]: { query: {}, relationships: [], views: [] } }, planned.cast.streams.primary,
    Object.fromEntries((extra?.streams ?? []).map(({ name, primaryKey }) => [name, primaryKey] as const)));
  // The product's own name for the source in its routes (`parameters.sourceAliases`).
  const caseValues = {
    ...baseValues(run),
    source: sourceId,
    sourceAlias,
    streams,
    // flip:res: a version for each submission, so a product that keeps the current revision on a repeated version is not asked twice with one.
    declaration: withSourceViews({ source: { id: sourceId, name: "Conformance suite fixture", version: "1" }, streams }),
  };

  // A refusal of a well-formed request is the product's answer (`ProductAnswer`); a credential the product does not
  // accept, or a reply the kit's route cannot be read for, is a fault in what the kit arranged (a stop naming the kit).
  const declared = await callRoute(declare, caseValues, context);
  if (!accepted(declared.reply.status)) {
    throw routeRefusal("declarationSubmit", "declaration route", declared.reply, declare.as !== "none");
  }
  // A product whose own owner credential reads and writes no records (the kit declares a registration and a mint): each
  // instance is registered and written under a credential minted for it, and the cast is read back under one minted for
  // the whole source (minted-owner.ts). Otherwise the owner's own credential writes and reads.
  const minted = mintedOwner(run, context, caseValues);
  const mintsPerInstance = minted !== undefined;
  const writerFor = (instance: string): Promise<RouteContext> => (minted ? minted.writer(instance) : Promise.resolve(context));
  // The suite's blob goes up first, because the product names it: the record that refers to it carries that name.
  const blob = planned.blob;
  const upload = routes.blobUpload;
  let storedBlob: { readonly id: string; readonly reference: Record<string, unknown> } | undefined;
  const blobbed = records.find((record) => record.id === DEFAULT_NAMES.records.blobbed && "blob_ref" in record.data);
  if (upload && blobbed) {
    const text = Buffer.from(blob.bytes).toString("utf8");
    const sent = await callRoute(
      upload,
      // flip:res: the octets for a `bodyBytes` route, and the instance the record belongs to.
      { ...caseValues, stream: blobbed.stream, id: blobbed.id, instance: blobbed.instance_id, instanceId: blobbed.instance_id, record: { key: blobbed.id }, blob: { text, bytes: blob.bytes, contentType: blob.contentType, path: "/blob_ref" } },
      await writerFor(blobbed.instance_id)
    );
    if (!accepted(sent.reply.status)) {
      // A declared upload route that refuses is the product's answer. The suite does not go on without the file.
      throw routeRefusal("blobUpload", "blob upload route", sent.reply, upload.as !== "none");
    }
    const answer = object(sent.reply.json);
    if (typeof answer.blob_id !== "string") {
      throw kitFault("routes", "blob upload route was accepted, but its reply does not carry a blob_id the suite can use.");
    }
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
  // The extra blobs go up the same way. A product that refuses one has not said anything about the rest of the seed, so the
  // blob is left out of `extraBlobs` and only the fixtures that need it stop.
  const uploadedExtra: (SeededResources["extraBlobs"][number] & { readonly reference: Record<string, unknown> })[] = [];
  for (const spec of upload ? (extra?.blobs ?? []) : []) {
    const owner = spec.instance === "first" ? first : second;
    const record = records.find((candidate) => candidate.stream === spec.stream && candidate.id === spec.id && candidate.instance_id === owner);
    if (!record) continue;
    const bytes = Buffer.from(spec.text, "utf8");
    const sent = await callRoute(upload as NonNullable<typeof upload>, { ...caseValues, stream: spec.stream, id: spec.id, instance: owner, instanceId: owner, record: { key: spec.id }, blob: { text: spec.text, bytes, contentType: spec.contentType, path: `/${spec.field}` } }, await writerFor(owner));
    const blobId = object(sent.reply.json).blob_id;
    if (!accepted(sent.reply.status) || typeof blobId !== "string") {
      process.stderr.write(`[seed] extra blob ${spec.stream}/${spec.id}.${spec.field} not uploaded: HTTP ${sent.reply.status}\n`);
      continue;
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    uploadedExtra.push({
      blobId,
      contentType: spec.contentType,
      field: spec.field,
      instanceId: owner,
      recordId: spec.id,
      reference: { blob_id: blobId, mime_type: spec.contentType, size_bytes: bytes.length, sha256 },
      sha256,
      stream: spec.stream,
      text: spec.text,
    });
  }
  const sendable = records.map((record) => {
    const own = uploadedExtra.filter((blob) => blob.stream === record.stream && blob.recordId === record.id && blob.instanceId === record.instance_id);
    if (own.length > 0) return { ...record, data: { ...record.data, ...Object.fromEntries(own.map((blob) => [blob.field, blob.reference])) } };
    return storedBlob && record === blobbed ? { ...record, data: { ...record.data, blob_ref: storedBlob.reference } } : record;
  });
  const sentData = new Map(sendable.map((record) => [itemKey(roleOf(record.instance_id), record.stream, record.id), record.data]));
  // A product that has to be told about a second instance before it takes records for it: the owner's route registers
  // it under the cast's own name. Nothing is judged from the reply; the read-back below decides what is held.
  const register = routes.instanceRegister;
  // With a credential minted per instance, the mint step registers it (writerFor).
  if (run.multiInstance && register && !mintsPerInstance) {
    const registered = await callRoute(register, { ...caseValues, instance: second, instanceId: second }, context);
    // A product that already holds the instance (a second seed, or a run against a product that kept it) answers 409:
    // that is the instance being there, which the read-back below confirms or refuses. Any other refusal is its answer.
    if (!accepted(registered.reply.status) && registered.reply.status !== 409) {
      throw routeRefusal("instanceRegister", "instance registration route", registered.reply, register.as !== "none");
    }
  }
  // Each instance's records go in under that instance's own name, so a product that keeps two instances of the
  // source can tell them apart.
  for (const stream of streams) {
    for (const instance of run.multiInstance ? [first, second] : [first]) {
      const rows = sendable
        .filter((record) => record.stream === stream.name && record.instance_id === instance)
        .map(({ id, data }) => ({ id, key: stream.primaryKey.length > 1 ? JSON.parse(id) : id, emittedAt: "2026-03-01T00:00:00Z", data }));
      if (rows.length === 0) continue;
      const sent = await callRoute(ingest, { ...caseValues, stream: stream.name, instance, instanceId: instance, records: rows }, await writerFor(instance));
      if (!accepted(sent.reply.status)) {
        throw routeRefusal("ingest", `ingest route (stream ${stream.name})`, sent.reply, ingest.as !== "none");
      }
    }
  }

  const scope = ownerReadScopeOf(run, sourceId, sourceAlias);
  // The credential the cast is read back with, and that cases read the owner's records with.
  const freshOwnerReader = minted ? () => minted.reader() : () => Promise.resolve(context.credentials.owner ?? ownerToken);
  const reader = await freshOwnerReader();
  const readBack = new Map<string, readonly Record<string, unknown>[]>();
  for (const stream of streams) {
    readBack.set(stream.name, await listStream(queryBase, reader, stream.name, scope));
  }
  const handles = [
    ...new Set(
      [...readBack.values()].flat().map((row) => row.instance_id).filter((id): id is string => typeof id === "string")
    ),
  ];
  // The product's handle for each instance of the cast: the one read back, or, for a product that keeps two, the
  // handle whose copy of the shared record carries each instance's own title.
  const handleOf = new Map<Role, string>();
  if (run.multiInstance) {
    const primary = planned.cast.streams.primary;
    for (const handle of handles) {
      const row = (readBack.get(primary) ?? []).find((candidate) => candidate.instance_id === handle && candidate.id === DEFAULT_NAMES.records.shared);
      const title = object(row?.data).title;
      if (title === DEFAULT_NAMES.titles.sharedFirst) handleOf.set("first", handle);
      else if (title === DEFAULT_NAMES.titles.sharedSecond) handleOf.set("second", handle);
    }
    if (handles.length === 1) {
      throw stop.fixture(
        "seed-not-present",
        "The product holds the suite's records under one handle only, though the suite wrote two instances: the second instance was not registered, was dropped, or was folded into the first"
      );
    }
    if (handles.length !== 2 || !handleOf.has("first") || !handleOf.has("second")) {
      throw stop.fixture(
        "seed-not-present",
        "The product keeps more than one instance of the suite's source, but the suite cannot tell which stored instance is which from what it read back"
      );
    }
  } else {
    const [only] = handles;
    if (only === undefined || handles.length > 1) {
      throw stop.fixture(
        "seed-not-present",
        only === undefined
          ? "None of the suite's test records can be read back through the owner read"
          : "The suite's test records are stored under more than one instance, so the cast cannot be mapped"
      );
    }
    handleOf.set("first", only);
  }
  const handle = handleOf.get("first") as string;
  const roleOfHandle = new Map([...handleOf].map(([role, id]) => [id, role] as const));

  const present = new Set<string>();
  const missing = new Set<string>();
  const altered = new Set<string>();
  for (const record of [...planned.initialRecords(), ...extraRecords]) {
    const role = roleOf(record.instance_id);
    const key = itemKey(role, record.stream, record.id);
    const stored = run.multiInstance || record.instance_id === first;
    // A record is matched by its instance, its stream and its id: the same id in the other instance is another record.
    const matches = stored
      ? (readBack.get(record.stream) ?? []).filter((row) => row.id === record.id && roleOfHandle.get(String(row.instance_id)) === role)
      : [];
    const [got] = matches;
    // Two rows for one record are not one record held as written: the product kept something the suite did not send.
    if (!got) missing.add(key);
    else if (matches.length === 1 && holds(sentData.get(key) ?? record.data, object(got.data))) present.add(key);
    else altered.add(key);
  }

  const names = { ...DEFAULT_NAMES, instances: { ...DEFAULT_NAMES.instances, first: handle, second: handleOf.get("second") ?? second } };
  const seeded = resourceData(names, sourceId, sourceAlias);
  const readback = { present, missing, altered };
  // Which of the suite's records the product did not hold as written, for the run's own log (record names only, no data).
  if (missing.size + altered.size > 0) process.stderr.write(`seed read-back: missing ${[...missing].join(", ") || "none"}; altered ${[...altered].join(", ") || "none"}\n`);
  if (storedBlob && blobbed && present.has(itemKey("first", blobbed.stream, blobbed.id))) {
    // The kit's upload route named the blob; the product is asked for the bytes under that name before any case relies on it.
    const fetched = await requestBytes(queryBase, `${queryBase}/blobs/${encodeURIComponent(storedBlob.id)}`, {
      token: reader,
      query: { ...scope, instance_id: handle },
    });
    const mediaType = fetched.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const held =
      fetched.status === 200 &&
      createHash("sha256").update(fetched.body).digest("hex") === storedBlob.reference.sha256 &&
      mediaType === blob.contentType.toLowerCase();
    if (!held) {
      throw stop.fixture("seed-blob", "The product does not serve the suite's blob under the name its upload route returned, so a case that reads the blob cannot be judged");
    }
  }
  // The instances the owner may read in each stream: the handles the owner's list showed. Core's list read names no
  // instance, so where the product mints a credential per connection, each is read again under its own credential; a
  // product that answers it with another instance's rows confirms none. Otherwise the list's own rows are taken by handle.
  const authorized: Record<string, string[]> = {};
  for (const stream of streams) {
    const shown = [...new Set((readBack.get(stream.name) ?? []).map((row) => row.instance_id).filter((id): id is string => typeof id === "string"))];
    const confirmed: string[] = [];
    for (const handle of shown) {
      if (!roleOfHandle.has(handle)) continue;
      const written = roleOfHandle.get(handle) === "second" ? second : first;
      const all = readBack.get(stream.name) ?? [];
      const rows =
        run.multiInstance && minted ? await listStream(queryBase, await minted.instanceReader(written), stream.name, scope) : run.multiInstance ? all.filter((row) => row.instance_id === handle) : all;
      if (rows.length > 0 && rows.every((row) => row.instance_id === handle)) confirmed.push(handle);
    }
    if (confirmed.length > 0) authorized[stream.name] = confirmed;
  }
  const freshDeclaration = freshDeclarationVersions();
  const declarationControls = declarationControlsFromRoutes({
    declaration: caseValues.declaration,
    freshDeclaration,
    ownerReadScope: scope,
    ownerToken: freshOwnerReader,
    primary: seeded.cast.streams.primary,
    queryBase,
    run,
    sourceAlias,
    ...(session && { session }),
    view: { id: seeded.ownerView, stream: seeded.cast.streams.primary },
  });
  // A stream the suite declared and wrote no record to holds nothing for the owner to list: the product lists what the store holds.
  const storedStreams = new Set(records.filter((record) => present.has(itemKey(roleOf(record.instance_id), record.stream, record.id))).map((record) => record.stream));
  const parentRelations = seeded.declared[seeded.expansion.stream]?.relationships ?? [];
  const expansionTarget = parentRelations.find(({ name }) => name === seeded.expansion.many)?.stream;
  const connectionExpansionId = confirmedConnectionExpansionId({
    expansion: seeded.expansion, targetStream: expansionTarget, present, multiInstance: run.multiInstance,
  });
  const internalSubject = internalSubjectOf(run);
  const narrower = minted && run.multiInstance && handleOf.has("second") ? { token: await minted.instanceReader(first), excludedInstance: names.instances.second } : undefined;
  const fixture: Fixture = {
    ...(internalSubject !== undefined && { internalSubjectId: internalSubject, ownerSubjectId: internalSubject }),
    ...(Object.keys(authorized).length > 0 && { ownerAuthorizedInstances: authorized }),
    // The records of the primary stream the owner may export, each one the suite wrote and read back as written.
    ownerExportRecords: {
      [seeded.cast.streams.primary]: [
        ["first", seeded.cast.records.blobbed],
        ["second", seeded.cast.records.secondOnly],
      ].flatMap(([role, id]) => (present.has(itemKey(role as Role, seeded.cast.streams.primary, id as string)) ? [id as string] : [])),
    },
    // The streams the owner's store holds are the ones the suite declared for its source and wrote a record to.
    ownerStreams: caseValues.declaration.streams.map(({ name }) => name).filter((name) => storedStreams.has(name)),
    // A stream a fixture writes only when a case asks (the instants) is empty now and may hold records by the time a case lists.
    ownerStreamsWrittenLater: caseValues.declaration.streams
      .map(({ name }) => name)
      .filter((name) => !storedStreams.has(name) && ON_DEMAND_STREAMS.has(name)),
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
    // What the suite declared is what an owner's stream metadata must show: the expectation is the suite's own seed.
    streams: seeded.streamFixtures.map((stream) => {
      const capabilities = seeded.declared[stream.name];
      return capabilities ? { ...stream, expectedOwnerMetadata: structuredClone(capabilities) } : stream;
    }),
    ownerQuery: {
      view: seeded.ownerView,
      // The relations and related records the suite declared and wrote, so a product need not describe them.
      expansion: structuredClone(seeded.expansion),
      ...(connectionExpansionId && { connectionExpansionId }),
      ...(declarationControls.changeView && { changeView: declarationControls.changeView }),
      // A product that mints an owner credential for one connection names no second subject: one more request to its own mint
      // route is the recorded exchange the cases cite for the subject leg that does not apply.
      ...(minted && { ownerSubjectExchange: async () => void (await minted.instanceReader(first)) }),
      // A product that mints an owner credential per connection gives a narrower owner session: the first connection's own.
      ...(narrower && { sessionScope: narrower, pageCursor: { equivalentView: seeded.equivalentView, narrowerScope: narrower } }),
    },
    // The instances the seed read back as held: both handles for a product that keeps two (confirmed above), else the one.
    storedInstances: run.multiInstance ? [names.instances.first, names.instances.second] : [handle],
  };
  const originals = new Map<string, Record<string, unknown>>(
    sendable
      .filter((record) => present.has(itemKey(roleOf(record.instance_id), record.stream, record.id)))
      .map((record) => [originalKey(handleOf.get(roleOf(record.instance_id)) as string, record.stream, record.id), record.data])
  );
  // Each extra blob is asked for under the name its upload returned, and counts only when it is served as it was sent.
  const extraBlobs: SeededResources["extraBlobs"][number][] = [];
  for (const { reference: _reference, ...blob } of uploadedExtra) {
    if (!present.has(itemKey(roleOf(blob.instanceId), blob.stream, blob.recordId))) {
      process.stderr.write(`[seed] extra blob ${blob.stream}/${blob.recordId}.${blob.field} dropped: its record was not read back\n`);
      continue;
    }
    const instanceId = handleOf.get(roleOf(blob.instanceId)) as string;
    const fetched = await requestBytes(queryBase, `${queryBase}/blobs/${encodeURIComponent(blob.blobId)}`, {
      token: reader,
      query: { ...scope, instance_id: instanceId },
    });
    const mediaType = fetched.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (fetched.status === 200 && createHash("sha256").update(fetched.body).digest("hex") === blob.sha256 && mediaType === blob.contentType.toLowerCase()) {
      extraBlobs.push({ ...blob, instanceId });
    } else {
      // The published line says how the blob differs, not what the product served: its media type is the product's text.
      const served = mediaType === undefined ? "no media type" : mediaType === blob.contentType.toLowerCase() ? "the media type sent" : "another media type";
      process.stderr.write(`[seed] extra blob ${blob.stream}/${blob.recordId}.${blob.field} not served as sent: HTTP ${Number.isSafeInteger(fetched.status) ? fetched.status : 0}, ${served}\n`);
    }
  }
  return { declaration: caseValues.declaration, declarationControls, extraBlobs, fixture, freshDeclaration, freshOwnerReader, readback, handle, originals, ownerReadScope: scope };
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

/**
 * The streams the seed loaded, as a case reads them (`TargetAdapter.setup`): every fact is one the suite wrote into its own
 * declaration or read back from the product, the primary stream first. Undeclared semantics are not synthesized.
 */
export function seededStreamsOf(seeded: Pick<SeededResources, "declaration" | "fixture" | "readback">): SeededStream[] {
  const primary = seeded.fixture.cast.streams.primary;
  const ordered = [...seeded.fixture.streams].sort((a, b) => Number(b.name === primary) - Number(a.name === primary));
  const heldIn = (name: string) =>
    [...seeded.readback.present].map((key) => key.split("/") as [Role, string, string]).filter(([, stream]) => stream === name);
  const cast = ordered.map((stream) => {
    const declared = seeded.declaration.streams.find(({ name }) => name === stream.name);
    return {
      name: stream.name,
      fields: [...stream.fields],
      primaryKey: [...(declared?.primaryKey ?? ["id"])],
      recordCount: heldIn(stream.name).length,
      ...(declared?.semantics && { semantics: declared.semantics }),
      ...(declared?.cursorField && { cursorField: declared.cursorField }),
      // The suite wrote the declaration, so what an unnarrowed `["*"]` request is permitted is known without asking the
      // product: every field the declared schema names (Core Section 6, a wildcard expands to the stream's declared fields).
      expectedUnnarrowedWildcardFields: [...stream.fields],
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field, consentTimeFieldFormat: stream.consentTime.type }),
      ...(stream.expectedOwnerMetadata && { expectedOwnerMetadata: structuredClone(stream.expectedOwnerMetadata) }),
    } satisfies SeededStream;
  });
  // The streams the suite wrote for the owner-delete cases (legacy-extras.ts): each record it read back as written is
  // declared disposable, and a stream with none is left out.
  const disposable = seeded.declaration.streams
    .filter(({ name }) => DISPOSABLE_STREAMS.has(name) && !cast.some((stream) => stream.name === name))
    .flatMap((declared): SeededStream[] => {
      const records = heldIn(declared.name).map(([role, , id]) => ({ id, instanceId: seeded.fixture.cast.instances[role] }));
      const format = object(object(declared.properties)[declared.consentTimeField ?? ""]).format;
      return records.length === 0
        ? []
        : [
            {
              name: declared.name,
              fields: Object.keys(object(declared.properties)),
              primaryKey: [...(declared.primaryKey ?? ["id"])],
              recordCount: records.length,
              ...(declared.semantics && { semantics: declared.semantics }),
              disposableOwnerRecords: records,
              // The suite wrote the declaration, so the fields the owner's schema must name as required are its own.
              expectedOwnerMetadata: {
                schemaRequired: [...declared.required],
                schemaFieldTypes: Object.fromEntries(Object.entries(object(declared.properties)).flatMap(([field, shape]) => typeof object(shape).type === "string" ? [[field, object(shape).type as string]] : [])),
                ...(declared.views && declared.views.length > 0 && { views: structuredClone(declared.views) }),
              },
              ...(declared.cursorField && { cursorField: declared.cursorField }),
              ...(declared.consentTimeField && (format === "date" || format === "date-time") && { consentTimeField: declared.consentTimeField, consentTimeFieldFormat: format }),
            },
          ];
    });
  // The suite's compound-key stream holds the one record the compound-key encoding rule reads, and its declaration, as the product accepted it, is what the owner schema rule reads.
  const compound = seeded.declaration.streams
    .filter(({ name, primaryKey }) => name === LEGACY_STREAMS.compoundKey && (primaryKey?.length ?? 0) > 1)
    .map((declared): SeededStream => ({
      name: declared.name,
      fields: Object.keys(object(declared.properties)),
      primaryKey: [...(declared.primaryKey ?? [])],
      recordCount: heldIn(declared.name).length,
      ...(declared.semantics && { semantics: declared.semantics }),
    }));
  return [...cast, ...disposable, ...compound];
}
