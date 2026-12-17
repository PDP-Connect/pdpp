// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The selection fixture the authorization cases request, served by the Vana Personal Server.
//
// The authorization cases ask for the suite's own synthetic source (SELECTION_FIXTURE in
// harness/selection-fixture.ts), never for a product source. This module writes that source as a
// Core SourceDeclaration the boot script hands the server, and seeds one record per stream through
// the owner ingest route so the server has an instance to resolve.
//
// Nothing here is tailored to what the server understands. The declaration is written in Core's
// shape (per-stream `views` with `id`, `selection_presets` with `id`); a server that reads another
// shape answers the cases that rely on them as it really does.

import {
  adapterStep,
  SELECTION_FIXTURE as FIXTURE,
  ProductAnswer,
  DECLARATION_SELECTION_FIXTURE as SEEDS,
} from "@pdpp/conformance-suite";
import { writeQuery } from "./vana-ps-owner.ts";
import { inAccountEntry } from "./vana-account-routes.ts";

/** The view AS-13a names on a sort stream; unique per stream because Vana's views are source-level. */
export function chronologicalViewName(stream: string): string {
  return `chronological-${stream}`;
}

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const SEED_DAY = "2026-01-15";
const SEED_INSTANT = "2026-01-15T00:00:00Z";

/** The declared stream the owner holds no record in: the case that needs an empty stream reads it, never seeds it. */
export const VANA_SELECTION_EMPTY_STREAM: string = FIXTURE.dateTime;
/** The stream whose schema requires no field: the empty required floor the owner review must show explicitly. */
export const VANA_SELECTION_EMPTY_FLOOR = "fixture_empty_floor";
/** The stream that supports field selection only: `selection.resources` is false. */
export const VANA_SELECTION_FIELDS_ONLY = "fixture_fields_only";
/** The stream whose consent-time field admits null in its schema. */
export const VANA_SELECTION_NULLABLE_TIME = { stream: "fixture_nullable_time", field: "reported_day" } as const;
/** The stream that declares a cursor field and no consent-time field: a time_range on it must be refused. */
export const VANA_SELECTION_CURSOR_ONLY = SEEDS.cursorOnly;
/** The declared meaning of the date-time consent field of `FIXTURE.dateTime`. */
export const VANA_SELECTION_INSTANT_MEANING = "The instant the source recorded the event.";

interface FixtureStream {
  /**
   * The consent-time field. `meaning` is its declared display meaning, `nullable` admits null in its schema, and
   * `contentMayExceed` declares `consent_time_content_may_exceed` on the stream.
   */
  readonly consent?: {
    readonly contentMayExceed?: boolean;
    readonly field: string;
    readonly format: "date" | "date-time";
    readonly meaning?: string;
    readonly nullable?: boolean;
  };
  readonly cursor?: string;
  readonly fields: readonly string[];
  readonly name: string;
  readonly primaryKey?: readonly string[];
  readonly required: readonly string[];
  readonly resources?: boolean;
  readonly views?: Readonly<Record<string, readonly string[]>>;
}

/** The fixture streams the authorization cases select from. */
export const VANA_SELECTION_STREAMS: readonly FixtureStream[] = [
  {
    name: FIXTURE.stream,
    fields: [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable, FIXTURE.outside, FIXTURE.timeField],
    required: [FIXTURE.floor],
    consent: { field: FIXTURE.timeField, format: "date" },
    cursor: FIXTURE.timeField,
    views: { summary: [FIXTURE.minimum] },
    resources: true,
  },
  { name: FIXTURE.optional, fields: [FIXTURE.floor, FIXTURE.minimum], required: [FIXTURE.floor], resources: true },
  {
    name: FIXTURE.dateTime,
    fields: [FIXTURE.floor, FIXTURE.minimum, FIXTURE.instantField],
    required: [FIXTURE.floor],
    consent: { field: FIXTURE.instantField, format: "date-time", meaning: VANA_SELECTION_INSTANT_MEANING },
    cursor: FIXTURE.instantField,
    resources: true,
  },
  ...[SEEDS.dates, SEEDS.instants].map(
    ({ stream, cursor, consent, format }): FixtureStream => ({
      name: stream,
      fields: [FIXTURE.floor, cursor, consent],
      required: [FIXTURE.floor],
      consent: { field: consent, format },
      cursor,
      // One view per stream: Vana keeps views at source level and refuses one naming a field its stream lacks.
      views: { [chronologicalViewName(stream)]: [cursor] },
      resources: true,
    })
  ),
  {
    name: SEEDS.compound.stream,
    fields: SEEDS.compound.key,
    required: SEEDS.compound.key,
    primaryKey: SEEDS.compound.key,
    resources: true,
  },
  {
    name: SEEDS.period.stream,
    fields: [FIXTURE.floor, SEEDS.period.field],
    required: [FIXTURE.floor],
    consent: { field: SEEDS.period.field, format: "date", meaning: SEEDS.period.meaning, contentMayExceed: true },
    resources: true,
  },
  {
    name: SEEDS.fieldFloor.stream,
    fields: [...SEEDS.fieldFloor.primaryKey, "edition", SEEDS.fieldFloor.removable],
    required: SEEDS.fieldFloor.required,
    primaryKey: SEEDS.fieldFloor.primaryKey,
    resources: true,
  },
  {
    name: VANA_SELECTION_EMPTY_FLOOR,
    fields: [FIXTURE.floor, FIXTURE.minimum],
    required: [],
    resources: true,
  },
  {
    name: VANA_SELECTION_FIELDS_ONLY,
    fields: [FIXTURE.floor, FIXTURE.minimum],
    required: [FIXTURE.floor],
    resources: false,
  },
  {
    name: VANA_SELECTION_NULLABLE_TIME.stream,
    fields: [FIXTURE.floor, VANA_SELECTION_NULLABLE_TIME.field],
    required: [FIXTURE.floor],
    consent: { field: VANA_SELECTION_NULLABLE_TIME.field, format: "date", nullable: true },
    resources: true,
  },
  {
    name: VANA_SELECTION_CURSOR_ONLY.stream,
    fields: [FIXTURE.floor, VANA_SELECTION_CURSOR_ONLY.cursor],
    required: [FIXTURE.floor],
    cursor: VANA_SELECTION_CURSOR_ONLY.cursor,
    resources: true,
  },
];

/** The connector name the server derives from a source id: its last path segment. */
export const VANA_SELECTION_CONNECTOR = FIXTURE.source.split("/").filter(Boolean).pop() ?? "selection";

function property(stream: FixtureStream, field: string): Json {
  if (stream.consent?.field === field) {
    return { type: stream.consent.nullable === true ? ["string", "null"] : "string", format: stream.consent.format };
  }
  if (SEEDS.instants.cursor === field || FIXTURE.instantField === field) {
    return { type: "string", format: "date-time" };
  }
  return SEEDS.dates.cursor === field ? { type: "string", format: "date" } : { type: "string" };
}

/** The Core SourceDeclaration of the selection fixture. The boot script writes it beside the others. */
export function vanaSelectionDeclaration(): Json {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: FIXTURE.source },
    declaration_version: FIXTURE.revision,
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Conformance selection fixture" },
    selection_presets: [{ id: "basic", label: "basic", streams: [{ name: FIXTURE.stream, view: "summary" }] }],
    streams: VANA_SELECTION_STREAMS.map((stream) => ({
      name: stream.name,
      description: stream.name,
      display: {
        label: stream.name,
        // What the owner's review says a time bound on the field means, where the fixture declares one.
        ...(stream.consent?.meaning === undefined
          ? {}
          : { fields: { [stream.consent.field]: { meaning: stream.consent.meaning } } }),
      },
      semantics: "mutable_state",
      schema: {
        $schema: SCHEMA_DIALECT,
        type: "object",
        properties: Object.fromEntries(stream.fields.map((field) => [field, property(stream, field)])),
        required: [...stream.required],
        additionalProperties: false,
      },
      primary_key: [...(stream.primaryKey ?? [FIXTURE.floor])],
      ...(stream.cursor ? { cursor_field: stream.cursor } : {}),
      ...(stream.consent ? { consent_time_field: stream.consent.field } : {}),
      ...(stream.consent?.contentMayExceed === true ? { consent_time_content_may_exceed: true } : {}),
      selection: { fields: true, resources: stream.resources === true },
      ...(stream.views
        ? { views: Object.entries(stream.views).map(([id, fields]) => ({ id, label: id, fields: [...fields] })) }
        : {}),
    })),
    extensions: {},
  };
}

/** The scope rows the server needs to serve the fixture: one per stream, `<connector>.<stream>`. */
export function vanaSelectionScopes(): string[] {
  return VANA_SELECTION_STREAMS.map((stream) => `${VANA_SELECTION_CONNECTOR}.${stream.name}`);
}

/** The declared consent-time format of a fixture stream's field, read from the declaration this module wrote. */
export function vanaSelectionTimeType(stream: string, field: string): "date" | "date-time" | undefined {
  const declared = VANA_SELECTION_STREAMS.find((entry) => entry.name === stream);
  return declared?.consent?.field === field ? declared.consent.format : undefined;
}

function seedRecord(stream: FixtureStream): Json {
  if (stream.name === SEEDS.compound.stream) {
    const [id = "", edition = ""] = SEEDS.compound.components;
    return { [SEEDS.compound.key[0]]: id, [SEEDS.compound.key[1]]: edition };
  }
  const seeds: Readonly<Record<string, string>> = { date: SEED_DAY, "date-time": SEED_INSTANT };
  return Object.fromEntries(
    stream.fields.map((field) => {
      const { format } = property(stream, field);
      return [field, field === FIXTURE.floor ? "r1" : (seeds[String(format)] ?? "x")];
    })
  );
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

/**
 * Seed one record per fixture stream, except the empty one, in the server's single instance for the fixture source. The handle
 * is learned the way an owner learns it: the server's own review of a selection names it.
 */
export async function seedVanaSelectionFixture(input: {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly purposeCode: string;
  /** The owner's bearer, scoped to the source it is asked for. */
  readonly ownerBearer: (sourceId: string) => Promise<string>;
  /** The version the owner's review actually identified while opening this fixture. */
  readonly observedDeclarationRevision?: (revision: string) => void;
  readonly http?: Fetch;
}): Promise<string> {
  const http = input.http ?? fetch;
  const owner = await input.ownerBearer(FIXTURE.source);
  const headers = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
  const authorizeUrl = `${input.baseUrl}/pdpp/v1/authorize`;
  let handle: unknown;
  if (inAccountEntry()) {
    // Account entry: the kit opens no owner session of its own, not even one left undecided to read a handle from. The
    // owner's connection list names the fixture source's one connection, the handle a review would show. The declaration
    // revision a review would identify is not observed here.
    const listUrl = `${input.baseUrl}/pdpp/connections?${new URLSearchParams({ source_id: FIXTURE.source })}`;
    const listed = await adapterStep("selection-fixture.connections", () => http(listUrl, { headers }), {
      request: { method: "GET", url: `${input.baseUrl}/pdpp/connections` },
    });
    const listing = object(await listed.json().catch(() => undefined)).connections;
    const ids = (Array.isArray(listing) ? listing : [])
      .map((entry) => object(entry).connection_id)
      .filter((id): id is string => typeof id === "string");
    [handle] = ids.length === 1 ? ids : [];
  } else {
    // Seeding calls are product calls: the server's refusal goes to the suite as it answered (adapterStep).
    const opened = await adapterStep("selection-fixture.authorize", () => http(authorizeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        code_challenge: PKCE_CHALLENGE,
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: FIXTURE.source },
            purpose_code: input.purposeCode,
            access_mode: "continuous",
            streams: [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }],
          },
        ],
      }),
    }), { request: { method: "POST", url: authorizeUrl } });
    const session = object(await opened.json().catch(() => undefined)).session_id;
    if (!(opened.status === 201 && typeof session === "string")) {
      throw new ProductAnswer("selection-fixture.authorize", {
        status: opened.status,
        request: { method: "POST", url: authorizeUrl },
      });
    }
    const reviewUrl = `${input.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`;
    const reviewed = await adapterStep("selection-fixture.review", () => http(reviewUrl, { headers }), {
      request: { method: "GET", url: `${input.baseUrl}/pdpp/v1/authorize/{session}/review` },
    });
    const data = object(object(object(await reviewed.json().catch(() => undefined)).review).data);
    const [stream] = (data.streams ?? []) as unknown[];
    [handle] = (object(stream).instance_ids ?? []) as unknown[];
    if (typeof handle !== "string") {
      throw new ProductAnswer("selection-fixture.review", {
        status: reviewed.status,
        request: { method: "GET", url: `${input.baseUrl}/pdpp/v1/authorize/{session}/review` },
      });
    }
    if (typeof data.source_declaration_version === "string") {
      input.observedDeclarationRevision?.(data.source_declaration_version);
    }
  }
  if (typeof handle !== "string") {
    throw new ProductAnswer("selection-fixture.connections", { status: 0, request: { method: "GET", url: `${input.baseUrl}/pdpp/connections` } });
  }
  // The probe session is left undecided; it expires on its own and grants nothing.
  for (const fixture of VANA_SELECTION_STREAMS) {
    if (fixture.name === VANA_SELECTION_EMPTY_STREAM) {
      continue;
    }
    const record = seedRecord(fixture);
    const key = (fixture.primaryKey ?? [FIXTURE.floor]).map((member) => String(record[member]));
    // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
    const ingestUrl = `${input.baseUrl}/v1/streams/${encodeURIComponent(fixture.name)}/records/ingest?${writeQuery(FIXTURE.source)}`;
    const response = await adapterStep(
      "selection-fixture.ingest",
      () =>
        http(ingestUrl, {
          method: "POST",
          headers,
          body: JSON.stringify([
            {
              instance: handle,
              key: key.length === 1 ? key[0] : key,
              emitted_at: new Date().toISOString(),
              data: record,
            },
          ]),
        }),
      { request: { method: "POST", url: `${input.baseUrl}/v1/streams/${fixture.name}/records/ingest` } }
    );
    const body = object(await response.json().catch(() => undefined));
    const rejected = Array.isArray(body.rejected) ? body.rejected.length : -1;
    if (rejected !== 0) {
      // A 2xx that rejects a record: the answer, for the suite to attribute.
      throw new ProductAnswer("selection-fixture.ingest", {
        status: response.status,
        body,
        request: { method: "POST", url: `${input.baseUrl}/v1/streams/${fixture.name}/records/ingest` },
      });
    }
  }
  return handle;
}
