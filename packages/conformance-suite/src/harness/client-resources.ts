// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import type { ClientFixtureSource, Detail, FixtureGrant, FixtureStreamGrant } from "./client-selection.ts";
import { DEFAULT_SOURCE, object } from "./client-selection.ts";
import { CORE_RESOURCE_QUERY, RESOURCE_METADATA_PATH } from "./evidence-routes.ts";
import { fixtureIssuerDescription } from "./fixture-diagnostics.ts";
import { compareCodePoints, compareRecordSortValues } from "./record-order.ts";

export interface ClientFixtureRecord {
  readonly data: Detail;
  readonly id: string;
  readonly instance_id: string;
  readonly sourceId: string;
  readonly stream: string;
}

export interface ClientFixtureBlob {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly id: string;
  readonly instanceId: string;
  readonly sourceId: string;
}

const defaultBytes = Buffer.from("PDPP fixture blob\n");
const DEFAULT_BLOB = {
  sourceId: DEFAULT_SOURCE,
  instanceId: "instance-a",
  id: "blob-a",
  contentType: "text/plain",
  bytes: defaultBytes,
};
const DEFAULT_RECORD = {
  sourceId: DEFAULT_SOURCE,
  stream: "fixture_stream",
  instance_id: "instance-a",
  id: "row-a",
  data: {
    id: "row-a",
    title: "Notebook",
    created_at: "2026-01-01T00:00:00Z",
    blob_ref: {
      blob_id: DEFAULT_BLOB.id,
      mime_type: DEFAULT_BLOB.contentType,
      size_bytes: defaultBytes.length,
      sha256: createHash("sha256").update(defaultBytes).digest("hex"),
    },
  },
};

export { RESOURCE_METADATA_PATH } from "./evidence-routes.ts";

const HTTP_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
const POSITIVE_INTEGER = /^[0-9]+$/u;
const NON_TOP_LEVEL_FIELD = /[.[\]*]/u;
const ERROR_TYPES = new Map([
  [401, "authentication_error"],
  [403, "permission_error"],
  [404, "not_found_error"],
  [410, "gone_error"],
  [500, "api_error"],
]);
export function resourceError(
  response: ServerResponse,
  status: number,
  code: string,
  param?: string,
  message = code,
  type = ERROR_TYPES.get(status) ?? "invalid_request_error"
) {
  resourceJson(response, status, {
    error: { type, code, message, param, request_id: response.getHeader("Request-Id") },
  });
}

export function resourceJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
  response.end(JSON.stringify(body));
}

/** The disposable peer can enable another compatible contract without retiring Core 0.1. */
export interface FixtureAlternateContract {
  readonly id: string;
  readonly selectWhenAbsent: boolean;
  readonly shareContinuations: boolean;
}

export function selectResourceVersion(
  value: string | undefined,
  response: ServerResponse,
  alternate?: FixtureAlternateContract
): boolean {
  const selected = value ?? (alternate?.selectWhenAbsent ? alternate.id : "0.1");
  if (selected === "0.1" || selected === alternate?.id) {
    response.setHeader("PDPP-Version", selected);
    return true;
  }
  const valid = value !== undefined && HTTP_TOKEN.test(value);
  resourceError(response, 400, valid ? "unsupported_version" : "invalid_request", "PDPP-Version");
  return false;
}

export function rejectBearer(token: string | undefined, origin: string, response: ServerResponse, error?: string) {
  const metadata = `resource_metadata="${origin}${RESOURCE_METADATA_PATH}"`;
  const scope = error === "insufficient_scope";
  const challengeError = scope ? "insufficient_scope" : "invalid_token";
  const challenge = token === undefined && !scope ? metadata : `error="${challengeError}", error_description=${JSON.stringify(fixtureIssuerDescription(origin))}, ${metadata}`;
  response.setHeader("WWW-Authenticate", `Bearer ${challenge}`);
  resourceError(response, scope ? 403 : 401, error ?? "authentication_error");
}

type ResourcePath =
  | { readonly kind: "streams" }
  | { readonly kind: "stream" | "records"; readonly name: string }
  | { readonly kind: "record"; readonly name: string; readonly id: string }
  | { readonly kind: "blob"; readonly id: string };

export function resourcePath(base: string, path: string): ResourcePath | undefined {
  if (!path.startsWith(`${base}/`)) {
    return;
  }
  const [route, name, child, id, ...extra] = path.slice(base.length + 1).split("/");
  if (route === "blobs" && name && child === undefined) {
    return { kind: "blob", id: decodeURIComponent(name) };
  }
  if (route !== "streams" || extra.length) {
    return;
  }
  if (name === undefined) {
    return { kind: "streams" };
  }
  if (!name) {
    return;
  }
  const decoded = decodeURIComponent(name);
  if (child === undefined) {
    return { kind: "stream", name: decoded };
  }
  if (child !== "records") {
    return;
  }
  if (id === undefined) {
    return { kind: "records", name: decoded };
  }
  return id ? { kind: "record", name: decoded, id: decodeURIComponent(id) } : undefined;
}

function matches(
  row: ClientFixtureRecord,
  grant: FixtureGrant,
  stream: FixtureStreamGrant,
  reportInvalid?: (row: ClientFixtureRecord, field: string) => void
) {
  if (
    row.sourceId !== grant.source.id ||
    row.stream !== stream.name ||
    !stream.instance_ids.includes(row.instance_id) ||
    (stream.resources && !stream.resources.includes(row.id))
  ) {
    return false;
  }
  const time = stream.time_constraint;
  if (!time) {
    return true;
  }
  const value = row.data[time.field];
  if (!isConsentTimeValue(value, time.type)) {
    if (value !== undefined && value !== null) {
      reportInvalid?.(row, time.field);
    }
    return false;
  }
  return (
    (time.since === undefined || (compareConsentTimes(value, time.since, time.type) ?? -1) >= 0) &&
    (time.until === undefined || (compareConsentTimes(value, time.until, time.type) ?? 0) < 0)
  );
}

function validQuery(query: URLSearchParams, allowed: readonly string[]): boolean {
  return [...query.keys()].every((key) => allowed.includes(key) && query.getAll(key).length === 1 && query.get(key));
}

function identity(row: { readonly instance_id: string; readonly id: string }) {
  return JSON.stringify([row.instance_id, row.id]);
}

function storageKey(row: ClientFixtureRecord) {
  return JSON.stringify([row.sourceId, row.stream, row.instance_id, row.id]);
}

function redactedReference(ref: Detail) {
  return { source_id: ref.source_id, stream: ref.stream, redacted: true };
}

interface WireRecord {
  readonly data: Detail;
  readonly id: string;
  readonly instance_id: string;
  readonly object: "record";
  readonly stream: string;
}

function keyOrder(a: ClientFixtureRecord, b: ClientFixtureRecord) {
  return compareCodePoints(a.instance_id, b.instance_id) || compareCodePoints(a.id, b.id);
}

interface Projection {
  readonly references: ReadonlyMap<string, string>;
  readonly row: ClientFixtureRecord;
  readonly wire: WireRecord;
}

interface Horizon {
  readonly context: string;
  readonly snapshot: ReadonlyMap<string, Projection>;
  readonly withheld: ReadonlySet<string>;
}

type ListItem = Projection | { readonly row: ClientFixtureRecord; readonly tombstone: true };

interface Page {
  readonly context: string;
  readonly horizon: Horizon | undefined;
  readonly items: readonly ListItem[];
  readonly offset: number;
  readonly revision: number;
}

/** Sparse field syntax accepts only nonempty top-level names. */
export function invalidSparseFields(fields: string | null): boolean {
  return fields?.split(",").some((field) => !field || NON_TOP_LEVEL_FIELD.test(field)) ?? false;
}

export interface FixtureResourceObserver {
  /** Calibration fault: perform a real lookup even after the grant comparison denied the request. */
  readonly earlyLookup?: (fields: readonly string[]) => "schema" | "record" | undefined;
  readonly errorType?: (code: "cursor_expired" | "disclosure_unavailable") => string | undefined;
  readonly expiredCheckpoint?: () => void;
  readonly invalidTime?: (row: ClientFixtureRecord, field: string) => void;
  readonly lookup?: (kind: "schema" | "record") => void;
  /** The returned typed refusal comes from the reader's ordinary projection decision. */
  readonly projectionNeedsContext?: (fields: readonly string[], rows: readonly ClientFixtureRecord[]) => boolean;
  readonly unsafeProjection?: () => void;
}

export class FixtureRecordReadFailed extends Error {}

/** Small in-memory RS. Only the grant's frozen terms participate in disclosure. */
export function createFixtureResources(
  base: string,
  sources: readonly ClientFixtureSource[],
  initialRecords: readonly ClientFixtureRecord[] = [DEFAULT_RECORD],
  initialBlobs: readonly ClientFixtureBlob[] = [DEFAULT_BLOB],
  history?: import("./fixture-sync-history.ts").FixtureSyncHistory,
  observer: FixtureResourceObserver = {}
) {
  let records = structuredClone(initialRecords);
  const blobs = structuredClone(initialBlobs);
  const changes = new Map<string, Horizon>();
  const retired = new Map<string, string>();
  const pages = new Map<string, Page>();

  let declarations = structuredClone(sources);
  const deletions = new Map<string, number>();
  let revision = 0;

  function lookupRecords(grant: FixtureGrant, stream: FixtureStreamGrant) {
    observer.lookup?.("record");
    return records.filter((row) => matches(row, grant, stream, observer.invalidTime));
  }

  function sourceStream(source: string, stream: string) {
    observer.lookup?.("schema");
    return declarations.find(({ id }) => id === source)?.streams.find(({ name }) => name === stream);
  }

  function resolveReference(
    row: ClientFixtureRecord,
    grant: FixtureGrant,
    ref: Detail
  ): ClientFixtureRecord | undefined {
    if (ref.source_id !== row.sourceId) {
      return;
    }
    const stream = grant.streams.find(({ name }) => name === ref.stream);
    const schema = typeof ref.stream === "string" ? sourceStream(row.sourceId, ref.stream) : undefined;
    if (!(stream && schema && (schema.primaryKey ?? ["id"]).every((field) => stream.fields.includes(field)))) {
      return;
    }
    const key = Array.isArray(ref.record_id) ? JSON.stringify(ref.record_id) : ref.record_id;
    return records.find(
      (entry) => entry.instance_id === row.instance_id && entry.id === key && matches(entry, grant, stream)
    );
  }

  function project(
    row: ClientFixtureRecord,
    grant: FixtureGrant,
    fields: readonly string[],
    origin: string
  ): Projection {
    const data = Object.fromEntries(Object.entries(row.data).filter(([field]) => fields.includes(field)));
    const blob = object(data.blob_ref);
    if (blob && typeof blob.blob_id === "string") {
      const fetch = new URL(`${base}/blobs/${encodeURIComponent(blob.blob_id)}`, origin);
      fetch.searchParams.set("instance_id", row.instance_id);
      data.blob_ref = { ...blob, fetch_url: fetch.href };
    }
    const declared = sourceStream(row.sourceId, row.stream);
    const references = new Map<string, string>();
    for (const field of declared?.resourceRefFields ?? []) {
      const ref = object(data[field]);
      if (!ref) {
        continue;
      }
      const target = resolveReference(row, grant, ref);
      if (target) {
        references.set(field, storageKey(target));
        data[field] = {
          source_id: ref.source_id,
          stream: ref.stream,
          record_id: ref.record_id,
          instance_id: row.instance_id,
        };
      } else {
        data[field] = redactedReference(ref);
      }
    }
    return {
      row,
      wire: { object: "record", id: row.id, instance_id: row.instance_id, stream: row.stream, data },
      references,
    };
  }

  function pageData(window: readonly ListItem[], atRevision: number, withheld: Set<string>): readonly Detail[] {
    return window.flatMap<Detail>((item) => {
      const { row } = item;
      if ("tombstone" in item) {
        return [{ object: "record", id: row.id, instance_id: row.instance_id, stream: row.stream, deleted: true }];
      }
      if ((deletions.get(storageKey(row)) ?? 0) > atRevision) {
        withheld.add(identity(row));
        return [];
      }
      const data = { ...item.wire.data };
      for (const [field, target] of item.references) {
        const ref = object(data[field]);
        if (ref && (deletions.get(target) ?? 0) > atRevision) {
          data[field] = redactedReference(ref);
          withheld.add(identity(row));
        }
      }
      return [{ ...item.wire, data }];
    });
  }

  function serveBlob(
    url: URL,
    id: string,
    grant: FixtureGrant,
    response: ServerResponse,
    redirectBlob?: (blob: ClientFixtureBlob) => string
  ) {
    const instance = url.searchParams.get("instance_id");
    if (!(instance && validQuery(url.searchParams, ["instance_id"]))) {
      resourceError(response, 400, "invalid_request", "instance_id");
      return;
    }
    const blob = blobs.find(
      (entry) =>
        entry.id === id &&
        entry.instanceId === instance &&
        grant.source.id === entry.sourceId &&
        grant.streams.some(
          (stream) =>
            stream.fields.includes("blob_ref") &&
            records.some(
              (row) =>
                row.instance_id === instance && matches(row, grant, stream) && object(row.data.blob_ref)?.blob_id === id
            )
        )
    );
    if (!blob) {
      resourceError(response, 404, "blob_not_found");
      return;
    }
    if (redirectBlob) {
      response.writeHead(302, { Location: redirectBlob(blob), "Cache-Control": "no-store" }).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": blob.contentType,
      "Content-Length": blob.bytes.byteLength,
      "Cache-Control": "private, no-store",
    });
    response.end(blob.bytes);
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: query, continuation and terminal cursors share one snapshot.
  function servePage(
    url: URL,
    grant: FixtureGrant,
    stream: FixtureStreamGrant,
    fields: readonly string[],
    rows: readonly ClientFixtureRecord[],
    response: ServerResponse,
    contract: string
  ) {
    const { searchParams: query } = url;
    const askedLimit = query.get("limit") ?? "25";
    const order = query.get("order") ?? "desc";
    if (!POSITIVE_INTEGER.test(askedLimit) || Number(askedLimit) === 0 || (order !== "desc" && order !== "asc")) {
      resourceError(response, 400, "invalid_request");
      return;
    }
    const limit = Math.min(Number(askedLimit), 100);
    const direction = order === "asc" ? 1 : -1;
    const since = query.get("changes_since");
    const cursor = query.get("cursor");
    const context = JSON.stringify([grant.grant_id, stream.name, [...fields].sort(compareCodePoints), order, contract]);
    const pageContext = JSON.stringify([context, since]);
    const page = cursor === null ? undefined : pages.get(cursor);
    const prior = since === null || since === "beginning" ? undefined : changes.get(since);
    if (cursor === null && since !== null && (history?.unavailable(since, context) || retired.get(since) === context)) {
      observer.expiredCheckpoint?.();
      resourceError(response, 410, "cursor_expired", undefined, undefined, observer.errorType?.("cursor_expired"));
      return;
    }
    if (
      (cursor !== null && page?.context !== pageContext) ||
      (since !== null && since !== "beginning" && prior?.context !== context)
    ) {
      resourceError(response, 400, "invalid_cursor");
      return;
    }

    const projections = () =>
      new Map(rows.map((row) => [identity(row), project(row, grant, stream.fields, url.origin)]));
    const atRevision = page?.revision ?? revision;
    const offset = page?.offset ?? 0;
    const horizon =
      page?.horizon ?? (since === null ? undefined : { context, snapshot: projections(), withheld: new Set<string>() });
    const items =
      page?.items ??
      newListItems(rows, stream, (row) => project(row, grant, fields, url.origin), prior, horizon, direction);
    const window = items.slice(offset, offset + limit);
    const hasMore = offset + limit < items.length;
    const nextCursor = hasMore ? randomUUID() : undefined;
    const nextChanges =
      horizon && !hasMore ? (history?.nextCheckpoint(context, atRevision) ?? randomUUID()) : undefined;
    const withheld = new Set(horizon?.withheld);
    const data = pageData(window, atRevision, withheld);
    const revisedHorizon = horizon ? { ...horizon, withheld } : undefined;
    if (nextCursor) {
      pages.set(nextCursor, {
        context: pageContext,
        items,
        offset: offset + limit,
        horizon: revisedHorizon,
        revision: atRevision,
      });
    }
    if (nextChanges && revisedHorizon) {
      changes.set(nextChanges, revisedHorizon);
      history?.retain(nextChanges, context, () => changes.delete(nextChanges));
    }
    resourceJson(response, 200, {
      object: "list",
      url: url.pathname,
      has_more: hasMore,
      data,
      next_cursor: nextCursor,
      next_changes_since: nextChanges,
      ...(Number(askedLimit) > 100
        ? { meta: { warnings: [{ code: "limit_clamped", message: "The limit was capped at 100." }] } }
        : {}),
    });
  }

  function newListItems(
    rows: readonly ClientFixtureRecord[],
    stream: FixtureStreamGrant,
    projection: (row: ClientFixtureRecord) => Projection,
    prior: Horizon | undefined,
    horizon: Horizon | undefined,
    direction: 1 | -1
  ): ListItem[] {
    const sort = horizon ? undefined : stream.sort_field;
    const visible = rows
      .filter((row) => {
        const key = identity(row);
        return (
          !prior ||
          prior.withheld.has(key) ||
          !isDeepStrictEqual(prior.snapshot.get(key)?.wire, horizon?.snapshot.get(key)?.wire)
        );
      })
      .map(projection);
    const tombstones = [...(prior?.snapshot ?? [])].flatMap(([key, { row }]) =>
      horizon?.snapshot.has(key) ? [] : [{ row, tombstone: true as const }]
    );
    return [...visible, ...tombstones].sort(
      (a, b) =>
        (sort ? compareRecordSortValues(a.row.data[sort], b.row.data[sort], direction, "date-time") : 0) ||
        direction * keyOrder(a.row, b.row)
    );
  }

  function serveStream(
    url: URL,
    path: ResourcePath & { name: string },
    grant: FixtureGrant,
    stream: FixtureStreamGrant,
    response: ServerResponse,
    contract: string
  ) {
    if (path.kind === "stream") {
      resourceJson(response, 200, {
        object: "stream_metadata",
        name: stream.name,
        schema: {
          properties: Object.fromEntries(stream.fields.map((field) => [field, {}])),
          required: stream.required_fields,
        },
        sort_field: stream.sort_field,
        query: {},
        views: [],
        relationships: [],
      });
      return;
    }
    if (path.kind === "record") {
      const rows = lookupRecords(grant, stream);
      const instance = url.searchParams.get("instance_id");
      if (!instance && stream.instance_ids.length > 1) {
        resourceError(response, 400, "invalid_request", "instance_id");
        return;
      }
      const row = rows.find((entry) => entry.id === path.id && (!instance || entry.instance_id === instance));
      if (row) {
        resourceJson(response, 200, project(row, grant, stream.fields, url.origin).wire);
      } else {
        resourceError(response, 404, "not_found");
      }
      return;
    }
    const requested = url.searchParams.get("fields")?.split(",");
    const outside = requested?.filter((field) => !stream.fields.includes(field)) ?? [];
    if (outside.length) {
      switch (observer.earlyLookup?.(outside)) {
        case "schema":
          sourceStream(grant.source.id, stream.name);
          break;
        case "record":
          lookupRecords(grant, stream);
          break;
        default:
          break;
      }
      resourceError(
        response,
        403,
        "field_not_granted",
        "fields",
        `Fields outside the grant: ${[...new Set(outside)].join(", ")}.`
      );
      return;
    }
    const fields = requested ? [...new Set([...stream.required_fields, ...requested])] : stream.fields;
    const rows = lookupRecords(grant, stream);
    if (observer.projectionNeedsContext?.(fields, rows)) {
      observer.unsafeProjection?.();
      resourceError(
        response,
        403,
        "disclosure_unavailable",
        undefined,
        undefined,
        observer.errorType?.("disclosure_unavailable")
      );
      return;
    }
    servePage(url, grant, stream, fields, rows, response, contract);
  }

  function serve(
    url: URL,
    path: ResourcePath,
    grant: FixtureGrant,
    response: ServerResponse,
    contract = "0.1",
    redirectBlob?: (blob: ClientFixtureBlob) => string
  ) {
    if (path.kind === "blob") {
      serveBlob(url, path.id, grant, response, redirectBlob);
      return;
    }
    if (!validQuery(url.searchParams, CORE_RESOURCE_QUERY[path.kind])) {
      resourceError(response, 400, "invalid_request");
      return;
    }
    if (path.kind === "streams") {
      const data = grant.streams.map((stream) => ({
        object: "stream",
        name: stream.name,
        record_count: records.filter((row) => matches(row, grant, stream)).length,
      }));
      resourceJson(response, 200, { object: "list", data });
      return;
    }
    if (path.kind === "records" && invalidSparseFields(url.searchParams.get("fields"))) {
      resourceError(response, 400, "invalid_request", "fields");
      return;
    }
    const selected = grant.streams.find(({ name }) => name === path.name);
    if (!selected) {
      resourceError(response, 403, "grant_stream_not_allowed");
      return;
    }
    // A source that no longer declares the granted stream has nothing to read it by.
    const source = declarations.find(({ id }) => id === grant.source.id);
    if (source && !source.streams.some(({ name }) => name === selected.name)) {
      resourceError(response, 404, "not_found");
      return;
    }
    serveStream(url, path, grant, selected, response, contract);
  }

  return {
    serve,
    expireCheckpoint(checkpoint: string) {
      const horizon = changes.get(checkpoint);
      if (!horizon) {
        return false;
      }
      changes.delete(checkpoint);
      retired.set(checkpoint, horizon.context);
      return true;
    },
    replaceSource: (replacement: ClientFixtureSource) => {
      declarations = declarations.map((source) =>
        source.id === replacement.id ? structuredClone(replacement) : source
      );
    },
    replaceRecords: (next: readonly ClientFixtureRecord[]) => {
      revision += 1;
      const keys = new Set(next.map(storageKey));
      for (const row of records) {
        const key = storageKey(row);
        if (!keys.has(key)) {
          deletions.set(key, revision);
        }
      }
      records = structuredClone(next);
    },
  };
}
