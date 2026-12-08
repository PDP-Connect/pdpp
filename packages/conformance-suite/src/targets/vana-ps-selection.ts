// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The selection fixture the authorization cases request, served by the Vana Personal Server.
//
// The authorization cases ask for the suite's own synthetic source (SELECTION_FIXTURE in
// harness/selection-fixture.ts), never for a product source. This module writes that source as a
// Core SourceDeclaration the boot script hands the server, and seeds one record per stream through
// the owner ingest route so the server has an instance to resolve. The streams match what the
// DataConnect target registers for the same cases (selectionSource in data-connect-families.ts).
//
// Nothing here is tailored to what the server understands. The declaration is written in Core's
// shape (per-stream `views` with `id`, `selection_presets` with `id`); a server that reads another
// shape answers the cases that rely on them as it really does.

import { MissingFamilyInput } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE, DECLARATION_SELECTION_FIXTURE as SEEDS } from "../harness/selection-fixture.ts";
import { writeQuery } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const SEED_DAY = "2026-01-15";
const SEED_INSTANT = "2026-01-15T00:00:00Z";

interface FixtureStream {
  readonly consent?: { readonly field: string; readonly format: "date" | "date-time" };
  readonly cursor?: string;
  readonly fields: readonly string[];
  readonly name: string;
  readonly primaryKey?: readonly string[];
  readonly required: readonly string[];
  readonly resources?: boolean;
  readonly views?: Readonly<Record<string, readonly string[]>>;
}

/** The fixture streams, as the DataConnect target registers them for the same cases. */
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
    fields: [FIXTURE.floor, FIXTURE.instantField],
    required: [FIXTURE.floor],
    consent: { field: FIXTURE.instantField, format: "date-time" },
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
      views: { chronological: [cursor] },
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
    consent: { field: SEEDS.period.field, format: "date" },
    resources: true,
  },
];

/** The connector name the server derives from a source id: its last path segment. */
export const VANA_SELECTION_CONNECTOR = FIXTURE.source.split("/").filter(Boolean).pop() ?? "selection";

function property(stream: FixtureStream, field: string): Json {
  if (stream.consent?.field === field) {
    return { type: "string", format: stream.consent.format };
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
      display: { label: stream.name },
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
 * Seed one record per fixture stream in the server's single instance for the fixture source. The handle
 * is learned the way an owner learns it: the server's own review of a selection names it.
 */
export async function seedVanaSelectionFixture(input: {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly purposeCode: string;
  /** The owner's bearer, scoped to the source it is asked for. */
  readonly ownerBearer: (sourceId: string) => Promise<string>;
  readonly http?: Fetch;
}): Promise<string> {
  const http = input.http ?? fetch;
  const owner = await input.ownerBearer(FIXTURE.source);
  const headers = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
  const opened = await http(`${input.baseUrl}/pdpp/v1/authorize`, {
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
  });
  const session = object(await opened.json().catch(() => undefined)).session_id;
  if (!(opened.status === 201 && typeof session === "string")) {
    throw new MissingFamilyInput(
      `The selection fixture source served by the server (authorize answered ${opened.status})`
    );
  }
  const reviewed = await http(`${input.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, { headers });
  const [stream] = (object(object(object(await reviewed.json().catch(() => undefined)).review).data).streams ??
    []) as unknown[];
  const [handle] = (object(stream).instance_ids ?? []) as unknown[];
  if (typeof handle !== "string") {
    throw new MissingFamilyInput(
      `The server's instance handle for the selection fixture (review answered ${reviewed.status})`
    );
  }
  // The probe session is left undecided; it expires on its own and grants nothing.
  for (const fixture of VANA_SELECTION_STREAMS) {
    const record = seedRecord(fixture);
    const key = (fixture.primaryKey ?? [FIXTURE.floor]).map((member) => String(record[member]));
    // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
    const response = await http(
      `${input.baseUrl}/v1/streams/${encodeURIComponent(fixture.name)}/records/ingest?${writeQuery(FIXTURE.source)}`,
      {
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
      }
    );
    const body = object(await response.json().catch(() => undefined));
    const rejected = Array.isArray(body.rejected) ? body.rejected.length : -1;
    if (!response.ok || rejected !== 0) {
      throw new MissingFamilyInput(
        `A selection fixture record the server stores (${fixture.name} ingest answered ${response.status})`
      );
    }
  }
  return handle;
}
