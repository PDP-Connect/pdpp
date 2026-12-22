// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Put the suite's authorization fixture source into a product through the product's own declared routes: the source
// the authorization cases ask a grant for, with its streams, views and presets, and one record per stream so the owner
// holds the one eligible instance (adapter contract: slots `declare` and `seed`). The suite writes the declaration and
// the records and reads them back through the owner read before a case trusts them. A refusal of a well-formed
// declaration or record is the product's answer, handed to the case unchanged. The kit only says where to send them.

import { setTimeout as sleep } from "node:timers/promises";
import { stop } from "../case-stop.ts";
import { type OwnerRecordCountObservation, ownerRecordCount } from "../core-route-reads.ts";
import {
  DECLARATION_SELECTION_FIXTURE,
  KIT_SELECTION_FIXTURE,
  SELECTION_FIXTURE,
  TIME_FIELD_DECLARATIONS,
} from "../selection-fixture.ts";
import { source as SELECTION_SOURCE } from "../standins/authorization.ts";
import { request } from "../http.ts";
import { baseValues, connectionOf, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandTemplate, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { withSourceViews } from "../kit/source-views.ts";
import { declarationDocumentMember, fixtureFieldSchema } from "./declaration-submit.ts";
import { mintedOwner } from "./minted-owner.ts";
import { sourceCredential } from "./source-connection.ts";
import { bindRetainedSelectionRead } from "./retained-selection-read.ts";

const seededOwnerQueryBase = new WeakMap<KitRun, string>();

/** Reuse a short, bounded readback wait only for the suite's own seeded records. */
export async function waitForSelectionReadback(
  read: () => Promise<boolean>,
  pause: (ms: number) => Promise<unknown> = sleep,
): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await read()) return true;
    if (attempt < 4) await pause(100);
  }
  return false;
}

const accepted = (status: number) => status >= 200 && status < 300;
/** The suite's handle for the fixture source's one connection, for kits whose routes name it and give no alias. */
export const SELECTION_CONNECTION = "suite-selection-connection";
const DATE = "2026-01-15";
const DATE_TIME = "2026-01-15T12:00:00Z";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export interface SeededSelection {
  /** The product's own handle for the owner's one instance of the source. */
  readonly instanceId: string;
  /**
   * The handle the suite wrote the records under. The owner's read under this handle returned them as `instanceId`, so the
   * two name one instance, whichever of them the product's introspection states.
   */
  readonly writtenAs: string;
  /** The Core declaration document the suite built: its own copy, the input for the requests it builds, never the product's answer. */
  readonly declaration: Readonly<Record<string, unknown>>;
  readonly readRetainedDeclaration?: () => Promise<Readonly<Record<string, unknown>> | null>;
  readonly sourceId: string;
  /**
   * The owner's own count of the records one stream of the source holds, read through the product's owner list read under
   * the credential that reads the source (minted again once it is old). Present for every stream, so a stream the seed
   * left empty is observed empty rather than assumed.
   */
  readonly countRecords: (stream: string) => Promise<OwnerRecordCountObservation>;
  /**
   * The product's own metadata for one stream of the source, as the owner reads it (`GET {query base}/streams/{stream}`);
   * undefined when the read is refused or the answer is not that stream's metadata. The suite compares it with what it declared.
   */
  readonly streamMetadata: (stream: string) => Promise<Record<string, unknown> | undefined>;
}

/**
 * The streams the seed declares but writes no record into, so the owner holds nothing there and a case that needs an
 * observed-empty stream (Core 1250, 1268, 1280) can read it so. The fixture's date-time stream is the one such stream.
 */
export const SELECTION_EMPTY_STREAMS: readonly string[] = [SELECTION_FIXTURE.dateTime];

interface Stream {
  readonly cursorField?: string;
  readonly consentTimeField?: string;
  readonly name: string;
  readonly primaryKey: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required: readonly string[];
  readonly completeSchema?: true;
  readonly resourceSelection?: false;
  /** The stream's Core selection parameters: one object, shared by the declaration document and every route template. */
  readonly selection?: { readonly fields: true; readonly resources: boolean };
  readonly views: readonly { readonly fields: readonly string[]; readonly id: string; readonly label: string }[];
}

/** Stream descriptors shared by the kit bootstrap and the authorization seed. */
function kitSelectionStreams(): Stream[] {
  const { cursorOnly, fieldFloor } = DECLARATION_SELECTION_FIXTURE;
  const { fieldsOnly, nullableTime } = KIT_SELECTION_FIXTURE;
  const strings = (fields: readonly string[]) => Object.fromEntries(fields.map((field) => [field, { type: "string" }]));
  const extra = (
    name: string,
    primaryKey: readonly string[],
    required: readonly string[],
    properties: Record<string, unknown>
  ): Stream => ({ name, primaryKey, required, properties, views: [], completeSchema: true });
  return [
    extra(fieldFloor.stream, fieldFloor.primaryKey, fieldFloor.required, strings([...fieldFloor.required, fieldFloor.removable])),
    // The dedicated empty-floor probe is not an ordinary source: Core requires
    // every primary key in the root required array. Do not publish it as a baseline.
    { ...extra(fieldsOnly.stream, ["id"], ["id"], strings(["id", fieldsOnly.field])), resourceSelection: false },
    {
      ...extra(nullableTime.stream, ["id"], ["id"], {
        ...strings(["id"]),
        [nullableTime.field]: { type: ["string", "null"], format: "date" },
      }),
      consentTimeField: nullableTime.field,
    },
    { ...extra(cursorOnly.stream, ["id"], ["id"], strings(["id", cursorOnly.cursor])), cursorField: cursorOnly.cursor },
  ];
}

/** The suite's fixture source as descriptors a route template can use, and as the Core document the cases read. */
export function selectionDescriptors(): { readonly document: Record<string, unknown>; readonly presets: readonly unknown[]; readonly streams: readonly Stream[] } {
  const streams: Stream[] = SELECTION_SOURCE.streams.map((stream) => {
    const timed = new Map<string, "date" | "date-time">();
    if (stream.consentTime) timed.set(stream.consentTime.field, stream.consentTime.type);
    if (stream.cursorField && !timed.has(stream.cursorField)) timed.set(stream.cursorField, stream.consentTime?.type ?? "date-time");
    return {
      name: stream.name,
      primaryKey: stream.primaryKey ?? ["id"],
      required: [...stream.requiredFields],
      properties: Object.fromEntries(
        stream.fields.map((field) => [field, fixtureFieldSchema(field, timed.get(field))])
      ),
      ...(stream.cursorField && { cursorField: stream.cursorField }),
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field }),
      views: Object.entries(stream.views ?? {}).map(([id, fields]) => ({ id, label: `Fixture view ${id}`, fields: [...fields] })),
    };
  });
  streams.push(...kitSelectionStreams());
  // A kit that copies {stream.selection?} into its own declaration must get the same parameters the document states;
  // left out, a product may read the omission as "no field selection" and refuse every field-narrowed request.
  const declared: Stream[] = streams.map((stream) => ({
    ...stream,
    selection: {
      fields: true,
      resources: stream.resourceSelection !== false &&
        SELECTION_SOURCE.streams.find(({ name }) => name === stream.name)?.resourceSelection !== false,
    },
  }));
  const presets = Object.entries(SELECTION_SOURCE.presets ?? {}).map(([id, members]) => ({
    id, label: "Basic selection", streams: members,
  }));
  const document = {
    protocol_version: "0.1.0",
    source: { kind: SELECTION_SOURCE.kind, id: SELECTION_SOURCE.id },
    declaration_version: SELECTION_FIXTURE.revision,
    publisher: { id: "https://pdpp-conformance.invalid/publisher/selection" },
    display: { name: "Conformance selection fixture" },
    streams: declared.map((stream) => {
      const time = TIME_FIELD_DECLARATIONS.get(stream.name);
      return {
      name: stream.name,
      semantics: "mutable_state",
      ...(stream.completeSchema && { description: stream.name }),
      // Every stream declares its label: the owner's review binds it, and the earlier step's page wording matches it.
      display: { label: stream.name, ...(time && { fields: { [time.field]: { meaning: time.meaning } } }) },
      ...(time?.mayExceed && { consent_time_content_may_exceed: true }),
      selection: stream.selection,
      primary_key: stream.primaryKey,
      schema: {
        ...(stream.completeSchema && { $schema: "https://json-schema.org/draft/2020-12/schema", additionalProperties: false }),
        type: "object",
        properties: stream.properties,
        required: stream.required,
      },
      ...(stream.cursorField && { cursor_field: stream.cursorField }),
      ...(stream.consentTimeField && { consent_time_field: stream.consentTimeField }),
      ...(stream.views.length > 0 && { views: stream.views }),
      };
    }),
    ...(presets.length > 0 && { selection_presets: presets }),
  };
  return { document, presets, streams: declared };
}

/** One record per stream, with every declared field filled: the owner then holds the source's one instance. */
function recordFor(stream: Stream): { readonly data: Record<string, unknown>; readonly id: string; readonly key: string | string[] } {
  const data = Object.fromEntries(
    Object.entries(stream.properties).map(([field, schema]) => {
      const format = object(schema).format;
      if (stream.primaryKey.length > 1 && stream.primaryKey.includes(field)) {
        return [field, field === stream.primaryKey[0] ? "Catalogue A" : "Second"];
      }
      return [field, format === "date" ? DATE : format === "date-time" ? DATE_TIME : `synthetic ${field}`];
    })
  );
  const key = stream.primaryKey.length > 1
    ? stream.primaryKey.map((field) => String(data[field]))
    : String(data[stream.primaryKey[0] ?? "id"] ?? "fixture-1");
  const id = typeof key === "string" ? key : JSON.stringify(key);
  return { id, key, data };
}

/** The selection document as the product reads it: with the stream views also listed at source level when the kit says so (sourceLevelViews). */
export function selectionDocumentFor(run: KitRun, document: Record<string, unknown>): Record<string, unknown> {
  return run.parameters.sourceLevelViews === true ? withSourceViews({ ...document, streams: Array.isArray(document.streams) ? document.streams : [] }) : document;
}

export async function seedSelectionSource(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sessionForRead?: () => Promise<RouteContext["session"]>;
  /** Streams to declare and leave without a record. The default is the fixture's observed-empty stream. */
  readonly emptyStreams?: readonly string[];
}): Promise<SeededSelection> {
  const { queryBase, run, session } = options;
  const empty = new Set(options.emptyStreams ?? SELECTION_EMPTY_STREAMS);
  const { routes = {}, sourceAliases = {}, ownerReadScope = {} } = run.parameters;
  const { declarationSubmit: declare, ingest, instanceRegister, ownerTokenMint } = routes;
  const declareDocument = declarationDocumentMember({ run, session: async () => session });
  const context = routeContext(run, session);
  const ownerToken = context.credentials.owner;
  if (!(ingest && (declareDocument || declare))) {
    throw stop.control("seed", "The declaration and ingest routes, to load the suite's authorization fixture source");
  }
  if (ownerToken === undefined) {
    throw stop.control("identities.owner", "An owner credential, to read the seeded records back");
  }
  const sourceId = SELECTION_SOURCE.id;
  const alias = sourceAliases[sourceId];
  if (alias === undefined) {
    throw stop.control("seed", "A source alias for the suite's authorization fixture source (parameters.sourceAliases)");
  }
  const { document, presets, streams } = selectionDescriptors();
  const values = {
    ...baseValues(run),
    source: sourceId,
    sourceAlias: alias,
    streams: streams.map((stream) => ({ ...stream, views: stream.views.length > 0 ? stream.views : undefined })),
    presets,
    declaration: { source: { id: sourceId, name: "Conformance selection fixture", version: SELECTION_FIXTURE.revision }, streams },
  };
  if (declareDocument !== undefined) {
    const declared = await declareDocument(selectionDocumentFor(run, document));
    if (declared === null) {
      throw stop.control("seed", "The declaration document route did not produce an admission answer");
    }
    if (!declared.accepted) {
      throw new ProductAnswer("authorization.declare", {
        status: declared.status ?? 0,
        body: declared.body,
        ...(declared.request === undefined ? {} : { request: declared.request }),
      });
    }
  } else if (declare !== undefined) {
    const declared = await callRoute(declare, values, context);
    if (!accepted(declared.reply.status)) {
      throw new ProductAnswer("authorization.declare", {
        status: declared.reply.status,
        body: declared.reply.json,
        request: { method: declare.method, url: `${run.bases.as ?? ""}` },
      });
    }
  }
  // The fixture source has one connection: the kit's handle for it (`connectionAliases`), else the suite's own. A kit
  // whose routes carry the instance ({instance} or {instanceId}) gets that handle; one that leaves it out is unaffected.
  const handle = connectionOf(run, sourceId, SELECTION_CONNECTION);
  if (handle === undefined) {
    throw stop.control("seed", "The launcher values the kit's connection handle for the authorization fixture source names (parameters.connectionAliases)");
  }
  const connection = { instance: handle, instanceId: handle };
  // A product whose owner credentials are limited to one source and connection: the kit's routes mint an owner
  // credential for the fixture's connection and register it, and that credential writes and reads the records.
  let owner = ownerToken;
  if (instanceRegister && ownerTokenMint) {
    const credential = await sourceCredential({ instanceRegister, ownerTokenMint }, { ...values, ...connection }, context, run.parameters.connectionSetup);
    if ("refused" in credential) {
      const { status, body, method, url } = credential.refused;
      throw new ProductAnswer("authorization.seed", { status, body, request: { method, url } });
    }
    owner = credential.token;
  }
  // A minted credential gets no renew: a 401 on it must not re-sign the owner and retry with the same minted token.
  const { renew: _renew, ...unrenewed } = context;
  const writer: RouteContext = { ...(owner === ownerToken ? context : unrenewed), credentials: { ...context.credentials, owner } };
  for (const stream of streams) {
    if (empty.has(stream.name)) continue;
    const row = { ...recordFor(stream), emittedAt: DATE_TIME };
    const sent = await callRoute(ingest, { ...values, ...connection, stream: stream.name, records: [row] }, writer);
    if (!accepted(sent.reply.status)) {
      throw new ProductAnswer("authorization.seed", {
        status: sent.reply.status,
        body: sent.reply.json,
        request: { method: ingest.method, url: `${run.bases.rs ?? ""}` },
      });
    }
  }
  const scope = Object.fromEntries(
    Object.entries(ownerReadScope).map(([name, value]) => [name, String(expandTemplate(value, { ...values, ...connection }, run.secrets))])
  );
  const main = SELECTION_FIXTURE.stream;
  const read = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(main)}/records`, {
    token: owner,
    query: { ...scope, limit: "10" },
  });
  const rows = Array.isArray(object(read.json).data) ? (object(read.json).data as unknown[]).map(object) : [];
  const handles = new Set(rows.map((row) => row.instance_id).filter((id): id is string => typeof id === "string"));
  const [instanceId] = [...handles];
  if (read.status !== 200 || instanceId === undefined || handles.size !== 1) {
    throw stop.fixture(
      "seed-not-present",
      instanceId === undefined
        ? "The suite's authorization fixture records cannot be read back through the owner read"
        : "The suite's authorization fixture records are stored under more than one instance"
    );
  }
  // The owner's reads of this source go under the credential minted for its connection, where the kit mints; each read
  // asks for one that is not old.
  const minted = mintedOwner(run, context, { ...values, ...connection });
  const reader = minted ? () => minted.instanceReader(handle) : () => Promise.resolve(owner);
  const countRecords = ownerRecordCount({ baseUrl: queryBase, queryBase, ownerBearer: reader, scope });
  const streamMetadata = async (stream: string): Promise<Record<string, unknown> | undefined> => {
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}`, { token: await reader(), query: scope });
    const body = object(reply.json);
    return reply.status === 200 && body.object === "stream_metadata" && body.name === stream ? body : undefined;
  };
  const readRetainedDeclaration = await bindRetainedSelectionRead({
    run, sourceId, sourceAlias: alias, session: options.sessionForRead ?? (() => Promise.resolve(session)),
  });
  seededOwnerQueryBase.set(run, queryBase);
  return { instanceId, writtenAs: handle, declaration: document, sourceId, countRecords, streamMetadata,
    ...(readRetainedDeclaration && { readRetainedDeclaration }),
  };
}

/**
 * Register one more connection of the fixture source under `handle`, and write the cast's records into it, through the
 * kit's own routes (`instanceRegister`, `ownerTokenMint` when the kit has it, `ingest`). The declaration is not sent
 * again. Read back through the same owner route already used by the first seed, when available for this run.
 */
export async function connectSelectionInstance(options: {
  readonly handle: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  /** Write no records: the connection is registered and nothing more (a second instance the owner holds). */
  readonly registerOnly?: boolean;
  /** Streams left without a record, as for the first connection (default: the fixture's observed-empty stream). */
  readonly emptyStreams?: readonly string[];
}): Promise<void> {
  const { handle, run, session } = options;
  const empty = new Set(options.emptyStreams ?? SELECTION_EMPTY_STREAMS);
  const { routes = {}, sourceAliases = {} } = run.parameters;
  const { ingest, instanceRegister, ownerTokenMint } = routes;
  const context = routeContext(run, session);
  const ownerToken = context.credentials.owner;
  const alias = sourceAliases[SELECTION_SOURCE.id];
  if (!(ingest && instanceRegister && ownerToken !== undefined && alias !== undefined)) {
    throw stop.control("seed", "The instance registration and ingest routes, an owner credential and the source alias, to connect the fixture source again");
  }
  const { streams } = selectionDescriptors();
  const values = {
    ...baseValues(run),
    source: SELECTION_SOURCE.id,
    sourceAlias: alias,
    streams: streams.map((stream) => ({ ...stream, views: stream.views.length > 0 ? stream.views : undefined })),
    instance: handle,
    instanceId: handle,
  };
  let owner = ownerToken;
  if (ownerTokenMint) {
    const credential = await sourceCredential({ instanceRegister, ownerTokenMint }, values, context, run.parameters.connectionSetup);
    if ("refused" in credential) {
      const { status, body, method, url } = credential.refused;
      throw new ProductAnswer("authorization.seed", { status, body, request: { method, url } });
    }
    owner = credential.token;
  } else {
    const registered = await callRoute(instanceRegister, values, context);
    if (!accepted(registered.reply.status) && registered.reply.status !== 409) {
      throw new ProductAnswer("authorization.seed", { status: registered.reply.status, body: registered.reply.json, request: { method: instanceRegister.method, url: registered.url } });
    }
  }
  if (options.registerOnly) return;
  const { renew: _renew, ...unrenewed } = context;
  const writer: RouteContext = { ...(owner === ownerToken ? context : unrenewed), credentials: { ...context.credentials, owner } };
  const queryBase = seededOwnerQueryBase.get(run);
  const scope = Object.fromEntries(Object.entries(run.parameters.ownerReadScope ?? {}).map(([name, value]) =>
    [name, String(expandTemplate(value, values, run.secrets))]));
  for (const stream of streams) {
    if (empty.has(stream.name)) continue;
    const row = { ...recordFor(stream), emittedAt: DATE_TIME };
    const sent = await callRoute(ingest, { ...values, stream: stream.name, records: [row] }, writer);
    if (!accepted(sent.reply.status)) {
      throw new ProductAnswer("authorization.seed", { status: sent.reply.status, body: sent.reply.json, request: { method: ingest.method, url: `${run.bases.rs ?? ""}` } });
    }
    if (queryBase !== undefined && !(await waitForSelectionReadback(async () => {
      const read = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream.name)}/records`, {
        token: owner,
        query: { ...scope, limit: "10" },
      });
      const rows = object(read.json).data;
      // By the record's id only: a product may serve another name for the connection than the one written under.
      return read.status === 200 && Array.isArray(rows) && rows.map(object).some((stored) => stored.id === row.id);
    }))) {
      throw stop.fixture("seed-not-present", "The restored authorization fixture records did not become visible through the owner read");
    }
  }
}
