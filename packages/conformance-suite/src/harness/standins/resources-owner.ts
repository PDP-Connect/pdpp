// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { compareConsentTimes, isConsentTimeValue } from "../../source/consent-time.ts";
import type { ClientFixtureBlob } from "../client-resources.ts";
import { resourcePath } from "../client-resources.ts";
import type { ResourceFault } from "../families/resources.ts";
import { compareCodePoints, compareRecordSortValues } from "../record-order.ts";
import type { Exchange, Reply } from "./resources-faults.ts";
import { jsonReply } from "./resources-faults.ts";
import type {
  OwnerBinding,
  OwnerField,
  OwnerRow,
  OwnerScope,
  OwnerStream,
  RangeOperator,
} from "./resources-owner-data.ts";

const BASE = "/v1";
const FILTER = /^filter\[(?<field>[^.[\]*]+)\](?:\[(?<operator>[^[\]]+)\])?$/u;
const LIMIT = /^expand_limit\[(?<relation>[^[\]]+)\]$/u;
const INTEGER = /^[0-9]+$/u;
const VERSION_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;

type Json = Record<string, unknown>;
type Predicate = (row: OwnerRow) => boolean;
type Expansion = OwnerStream["relationships"][number] & { readonly limit: number };

function object(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

class QueryError extends Error {
  readonly code: string;
  readonly param: string | undefined;
  readonly status: number;

  constructor(code = "invalid_request", param?: string, status = 400) {
    super(code);
    this.code = code;
    this.param = param;
    this.status = status;
  }
}

function fieldOf(stream: OwnerStream, name: string): OwnerField | undefined {
  return Object.hasOwn(stream.schema.properties, name) ? stream.schema.properties[name] : undefined;
}

function exact(value: string, type: OwnerField["type"]): unknown {
  if (type === "string") {
    return value;
  }
  if (type === "boolean" && (value === "true" || value === "false")) {
    return value === "true";
  }
  if ((type === "integer" || type === "number") && value.trim()) {
    const numeric = Number(value);
    if (type === "integer" ? Number.isInteger(numeric) : Number.isFinite(numeric)) {
      return numeric;
    }
  }
  throw new QueryError();
}

function inRange(comparison: number, operator: string): boolean {
  switch (operator) {
    case "gte":
      return comparison >= 0;
    case "gt":
      return comparison > 0;
    case "lte":
      return comparison <= 0;
    case "lt":
      return comparison < 0;
    default:
      return false;
  }
}

// Core 2221, 2234–2237, 2241 and 2257. Request predicates never supply authority.
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: field and operator validation precede typed predicate construction.
function predicates(query: URLSearchParams, stream: OwnerStream, fault: ResourceFault | undefined): Predicate[] {
  const filters: Predicate[] = [];
  for (const [key, value] of query) {
    if (!key.startsWith("filter[")) {
      continue;
    }
    if (fault === "owner-filters-not-offered" || fault === "owner-range-filters-advertised-not-served") {
      throw new QueryError("invalid_request", key);
    }
    const match = FILTER.exec(key)?.groups;
    const name = match?.field ?? "";
    const operator = match?.operator;
    const field = fieldOf(stream, name);
    if (
      !field ||
      field.type === "object" ||
      field.type === "array" ||
      (operator && !["gte", "gt", "lte", "lt"].includes(operator))
    ) {
      if (fault === "8.L2235a") {
        continue;
      }
      const code = field || !match ? "invalid_request" : "unknown_field";
      throw new QueryError(fault === "8.L2257a" ? "invalid_expand" : code, key);
    }
    if (!operator) {
      const wanted = exact(value, field.type);
      filters.push((row) => row.data[name] === wanted);
      continue;
    }
    if (!stream.query.range_filters?.[name]?.includes(operator as RangeOperator)) {
      if (fault === "8.L2241a") {
        continue;
      }
      throw new QueryError("invalid_request", key);
    }
    const { format } = field;
    if (format) {
      if (!isConsentTimeValue(value, format)) {
        if (fault === "8.L2241b") {
          continue;
        }
        throw new QueryError("invalid_request", key);
      }
      filters.push((row) => {
        const item = row.data[name];
        const compared =
          fault === "RS-22d" && typeof item === "string" && isConsentTimeValue(item, format)
            ? compareCodePoints(item, value)
            : compareConsentTimes(item, value, format);
        return compared !== undefined && inRange(compared, operator);
      });
    } else {
      const bound = exact(value, field.type);
      filters.push((row) => {
        const item = row.data[name];
        if (typeof item === "number" && typeof bound === "number") {
          return inRange(item - bound, operator);
        }
        return (
          typeof item === "string" && typeof bound === "string" && inRange(compareCodePoints(item, bound), operator)
        );
      });
    }
  }
  return filters;
}

// Core 2224–2225, 2243 and 2259. A listed relation alone does not authorize expansion.
function expansions(query: URLSearchParams, stream: OwnerStream, fault: ResourceFault | undefined): Expansion[] {
  const selected = query.getAll("expand[]");
  if (fault === "owner-expansions-not-offered" && selected.length > 0) {
    throw new QueryError("invalid_expand", "expand[]");
  }
  const requestedLimits = new Map<string, number>();
  for (const [key, value] of query) {
    const name = LIMIT.exec(key)?.groups?.relation;
    if (!name) {
      continue;
    }
    if (!(selected.includes(name) && INTEGER.test(value)) || Number(value) === 0) {
      throw new QueryError("invalid_request", key);
    }
    requestedLimits.set(name, Number(value));
  }
  return [...new Set(selected)].flatMap((name) => {
    const relation = stream.relationships.find((item) => item.name === name);
    const capability = stream.query.expand?.find((item) => item.name === name);
    if (!relation && fault === "8.L2259b") {
      return [];
    }
    if (!relation || (!capability && fault !== "8.L2243a")) {
      throw new QueryError("invalid_expand", "expand[]");
    }
    const asked = requestedLimits.get(name);
    if (asked !== undefined && relation.cardinality !== "has_many" && fault !== "8.L2243b") {
      throw new QueryError("invalid_request");
    }
    return [{ ...relation, limit: Math.min(asked ?? capability?.default_limit ?? 25, capability?.max_limit ?? 100) }];
  });
}

function selectFields(stream: OwnerStream, query: URLSearchParams, fault: ResourceFault | undefined): string[] {
  const fields = query.get("fields");
  const view = query.get("view");
  if (fields !== null && view !== null && fault !== "8.L2222b") {
    throw new QueryError();
  }
  const resolved = view === null ? undefined : stream.views.find(({ id }) => id === view);
  if (view !== null && !resolved) {
    throw new QueryError("invalid_request", "view");
  }
  const asked = fields?.split(",") ?? resolved?.fields ?? Object.keys(stream.schema.properties);
  if (asked.some((field) => !fieldOf(stream, field))) {
    throw new QueryError("unknown_field", "fields");
  }
  // Core 2223, 2236–2237. Required fields come from today's schema without a client grant.
  return [...new Set([...stream.schema.required, ...asked])];
}

const storageKey = (row: OwnerRow) => JSON.stringify([row.subject, row.sourceId, row.stream, row.instance_id, row.id]);
const wireKey = (wire: Json) => JSON.stringify([wire.instance_id, wire.id]);

interface Item {
  readonly reference: OwnerRow | undefined;
  readonly row: OwnerRow;
  readonly tombstone?: true;
  readonly wire: Json;
}

interface Horizon {
  readonly context: string;
  readonly snapshot: ReadonlyMap<string, Item>;
  readonly withheld: Set<string>;
}
interface Page {
  readonly context: string;
  readonly horizon: Horizon | undefined;
  readonly items: readonly Item[];
  readonly offset: number;
  readonly revision: number;
}

function boundInstance(row: OwnerRow, scope: OwnerScope): OwnerBinding | undefined {
  if (row.subject === scope.subject) {
    return scope.bindings.find(
      (binding) => binding.source_id === row.sourceId && binding.rs_instance === row.instance_id
    );
  }
  return undefined;
}

function ownerReply(status: number, value: unknown, requestId: string): Reply {
  return jsonReply(status, value, {
    "PDPP-Version": "0.1",
    "Request-Id": requestId,
    "Cache-Control": "private, no-store",
  });
}

function positiveLimit(value: string): number {
  if (!INTEGER.test(value) || Number(value) === 0) {
    throw new QueryError("invalid_request", "limit");
  }
  return Number(value);
}

function checkQuery(kind: string, query: URLSearchParams) {
  const list = kind === "records";
  const detail = kind === "record";
  for (const [key, value] of query) {
    const expanded = (list || detail) && (key === "expand[]" || LIMIT.test(key));
    const allowed =
      expanded ||
      ((detail || kind === "blob") && key === "instance_id") ||
      (list &&
        (["order", "limit", "cursor", "changes_since", "fields", "view"].includes(key) || key.startsWith("filter[")));
    if (!(allowed && value) || (key !== "expand[]" && query.getAll(key).length !== 1)) {
      throw new QueryError("invalid_request", key);
    }
  }
}

/** Owner read authority and current declarations. Client grants are absent from this handler (Core 1960, 2107–2110). */
export function ownerReads(
  initialDeclarations: readonly OwnerStream[],
  seeded: readonly OwnerRow[],
  blob: ClientFixtureBlob,
  scopeProbeStream: string,
  primaryStream: string,
  cursorFaults: {
    readonly ignoreView?: boolean;
    readonly prematureHistoryLoss?: boolean;
    readonly blobIgnoresReadOperation?: boolean;
    readonly resolveCrossSource?: boolean;
    readonly redactSameSource?: boolean;
  } = {},
  history?: import("../fixture-sync-history.ts").FixtureSyncHistory
) {
  let declarations = initialDeclarations;
  let records = seeded;
  let revision = 0;
  const deletions = new Map<string, { revision: number; at: string }>();
  const changes = new Map<string, Horizon>();
  const pages = new Map<string, Page>();

  function project(row: OwnerRow, scope: OwnerScope, fields: readonly string[], origin: string): Item {
    const instance = boundInstance(row, scope)?.instance_id ?? row.instance_id;
    const data = Object.fromEntries(Object.entries(row.data).filter(([field]) => fields.includes(field)));
    const blobRef = object(data.blob_ref);
    if (typeof blobRef.blob_id === "string") {
      const url = new URL(`${BASE}/blobs/${encodeURIComponent(blobRef.blob_id)}`, origin);
      url.searchParams.set("instance_id", instance);
      data.blob_ref = { ...blobRef, fetch_url: url.href };
    }
    const folder = object(data.folder);
    const reference = records.find(
      (candidate) =>
        candidate.stream === folder.stream &&
        candidate.id === folder.record_id &&
        candidate.sourceId === folder.source_id &&
        (cursorFaults.resolveCrossSource || candidate.sourceId === row.sourceId) &&
        candidate.instance_id === row.instance_id &&
        !cursorFaults.redactSameSource &&
        // The cross-source fault resolves the link although the reader's bearer names only this source.
        (cursorFaults.resolveCrossSource || boundInstance(candidate, scope))
    );
    if (typeof folder.stream === "string") {
      data.folder = reference
        ? { ...folder, instance_id: boundInstance(reference, scope)?.instance_id ?? reference.instance_id }
        : { source_id: folder.source_id, stream: folder.stream, redacted: true };
    }
    return { row, reference, wire: { object: "record", stream: row.stream, id: row.id, instance_id: instance, data } };
  }

  function expanded(
    item: Item,
    requested: readonly Expansion[],
    scope: OwnerScope,
    origin: string,
    fault?: ResourceFault
  ): Json {
    if (!requested.length) {
      return item.wire;
    }
    const { row: parent } = item;
    const include = (row: OwnerRow, relation: Expansion) =>
      row.stream === relation.stream &&
      row.data[relation.foreign_key] === parent.id &&
      (fault === "8.L2243c" || row.instance_id === parent.instance_id) &&
      (fault === "8.L2259c" || (row.sourceId === parent.sourceId && boundInstance(row, scope)));
    return {
      ...item.wire,
      expanded: Object.fromEntries(
        requested.map((relation) => {
          const stream = declarations.find(({ name }) => name === relation.stream);
          const matches = records
            .filter((row) => include(row, relation))
            .sort((a, b) => compareCodePoints(a.id, b.id))
            .slice(0, relation.limit)
            .map((row) => project(row, scope, Object.keys(stream?.schema.properties ?? {}), origin).wire);
          return [relation.name, relation.cardinality === "has_many" ? matches : (matches[0] ?? null)];
        })
      ),
    };
  }

  function pageItem(item: Item, atRevision: number, horizon?: Horizon): Json[] {
    if (!horizon || item.tombstone) {
      return [item.wire];
    }
    if ((deletions.get(storageKey(item.row))?.revision ?? 0) > atRevision) {
      horizon.withheld.add(wireKey(item.wire));
      return [];
    }
    const { reference } = item;
    if (reference && (deletions.get(storageKey(reference))?.revision ?? 0) > atRevision) {
      horizon.withheld.add(wireKey(item.wire));
      const data = object(item.wire.data);
      const { source_id, stream } = object(data.folder);
      return [{ ...item.wire, data: { ...data, folder: { source_id, stream, redacted: true } } }];
    }
    return [item.wire];
  }

  function removed(item: Item): Item {
    const { row, wire } = item;
    const deletedAt = deletions.get(storageKey(row))?.at;
    return {
      row,
      tombstone: true,
      reference: undefined,
      wire: {
        object: "record",
        stream: wire.stream,
        id: wire.id,
        instance_id: wire.instance_id,
        deleted: true,
        removal: deletedAt ? "deleted" : "left_query",
        ...(deletedAt && { deleted_at: deletedAt, emitted_at: new Date().toISOString() }),
      },
    };
  }

  // Core 2245, 2247, 2251 and 2253–2255. Store projections at the selected horizon, keyed by the owner handle.
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: paging commits one snapshot, its exact query context and its checkpoint together.
  function list(
    exchange: Exchange,
    stream: OwnerStream,
    scope: OwnerScope,
    rows: readonly OwnerRow[],
    origin: string,
    fault?: ResourceFault
  ): Json {
    const { query } = exchange;
    const since = query.get("changes_since");
    const cursor = query.get("cursor");
    if (since !== null && [...query.keys()].some((name) => name === "expand[]" || LIMIT.test(name))) {
      throw new QueryError();
    }
    const fields = selectFields(stream, query, fault);
    const filters = predicates(query, stream, fault);
    const requested = expansions(query, stream, fault);
    const order = query.get("order") ?? "desc";
    if (order !== "asc" && order !== "desc") {
      throw new QueryError("invalid_request", "order");
    }
    const direction = order === "asc" ? 1 : -1;
    const asked = positiveLimit(query.get("limit") ?? "25");
    const limit = Math.min(asked, 100);
    const parameters = [...query].filter(
      ([key]) => !["limit", "cursor", "changes_since", "order", "view"].includes(key)
    );
    const context = JSON.stringify([
      scope.subject,
      [...scope.bindings]
        .map((binding) => JSON.stringify([binding.source_id, binding.instance_id, binding.rs_instance]))
        .sort(compareCodePoints),
      stream.name,
      "0.1",
      order,
      since === null ? null : query.get("view"),
      new URLSearchParams(parameters.sort(([left], [right]) => compareCodePoints(left, right))).toString(),
      fault === "8.L2253b" && query.has("view") ? [] : [...fields].sort(compareCodePoints),
    ]);
    const pageContext = JSON.stringify([context, since, cursorFaults.ignoreView ? null : query.get("view")]);
    const page = cursor === null ? undefined : pages.get(cursor);
    if (since !== null && cursor === null && cursorFaults.prematureHistoryLoss && query.has("view")) {
      history?.discard(since);
    }
    const prior = since === null || since === "beginning" ? undefined : changes.get(since);
    if (since !== null && cursor === null && history?.unavailable(since, context)) {
      throw new QueryError("cursor_expired", undefined, 410);
    }
    if (
      (cursor !== null && page?.context !== pageContext) ||
      (since !== null && since !== "beginning" && prior?.context !== context)
    ) {
      throw new QueryError("invalid_cursor");
    }
    const visible = rows.filter((row) => filters.every((accept) => accept(row)));
    const horizon =
      page?.horizon ??
      (since === null
        ? undefined
        : {
            context,
            snapshot: new Map(
              visible.map((row) => {
                const item = project(
                  row,
                  scope,
                  fault === "8.L2251c" ? Object.keys(stream.schema.properties) : fields,
                  origin
                );
                return [wireKey(item.wire), item];
              })
            ),
            withheld: new Set<string>(),
          });
    const sort = since === null ? stream.cursor_field : undefined;
    const effectiveSort = fault === "8.L2245a" && sort === "current" ? "previous" : sort;
    const format = effectiveSort ? fieldOf(stream, effectiveSort)?.format : undefined;
    const items =
      page?.items ??
      [
        ...visible
          .map((row) => {
            const servedFields =
              fault === "8.L2236b" && stream.name === primaryStream && query.get("fields") === "body"
                ? stream.schema.required
                : fields;
            const item = project(row, scope, servedFields, origin);
            return { ...item, wire: expanded(item, requested, scope, origin, fault) };
          })
          .filter(({ wire }) => {
            const key = wireKey(wire);
            return (
              !prior ||
              prior.withheld.has(key) ||
              !isDeepStrictEqual(prior.snapshot.get(key)?.wire, horizon?.snapshot.get(key)?.wire)
            );
          }),
        ...[...(prior?.snapshot ?? [])].flatMap(([key, item]) => (horizon?.snapshot.has(key) ? [] : [removed(item)])),
      ].sort(
        (a, b) =>
          (effectiveSort && format
            ? compareRecordSortValues(a.row.data[effectiveSort], b.row.data[effectiveSort], direction, format)
            : 0) ||
          direction *
            (compareCodePoints(String(a.wire.instance_id), String(b.wire.instance_id)) ||
              compareCodePoints(a.row.id, b.row.id))
      );
    const offset = page?.offset ?? 0;
    const atRevision = page?.revision ?? revision;
    const hasMore = offset + limit < items.length;
    const nextCursor = hasMore ? randomUUID() : undefined;
    const nextChanges = horizon && !hasMore ? randomUUID() : undefined;
    const outputHorizon = horizon && { ...horizon, withheld: new Set(horizon.withheld) };
    const data = items.slice(offset, offset + limit).flatMap((item) => pageItem(item, atRevision, outputHorizon));
    if (nextCursor) {
      pages.set(nextCursor, {
        context: pageContext,
        offset: offset + limit,
        items,
        revision: atRevision,
        horizon: outputHorizon,
      });
    }
    if (nextChanges && outputHorizon) {
      changes.set(nextChanges, outputHorizon);
      history?.retain(nextChanges, context, () => changes.delete(nextChanges));
    }
    return {
      object: "list",
      url: exchange.path,
      data,
      has_more: hasMore,
      next_cursor: nextCursor,
      next_changes_since: nextChanges,
      ...(asked > 100 && { meta: { warnings: [{ code: "limit_clamped", message: "The limit was capped at 100." }] } }),
    };
  }

  // Seed placements describe which streams each fixture connection declares, even after deleting all rows.
  const placements = new Map(declarations.map(({ name }) => [name, seeded.filter(({ stream }) => name === stream)]));
  const bindingsFor = (name: string, scope: OwnerScope) =>
    (placements.get(name) ?? []).flatMap((record) => {
      const binding = boundInstance(record, scope);
      return binding ? [binding] : [];
    });

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the route switch keeps each operation's scope and protocol refusal together.
  function read(exchange: Exchange, scope: OwnerScope, origin: string, fault?: ResourceFault): Reply | undefined {
    const requestId = `stand-in-${randomBytes(4).toString("hex")}`;
    try {
      const path = resourcePath(BASE, exchange.path);
      if (!path || (exchange.method !== "GET" && !(path.kind === "blob" && exchange.method === "HEAD"))) {
        return undefined;
      }
      const { headers }: { headers: Partial<Exchange["headers"]> } = exchange;
      const version = headers["pdpp-version"];
      if (version !== undefined && version !== "0.1") {
        throw new QueryError(VERSION_TOKEN.test(version) ? "unsupported_version" : "invalid_request", "PDPP-Version");
      }
      checkQuery(path.kind, exchange.query);
      const scoped = records.filter((record) => boundInstance(record, scope));
      const ok = (value: unknown) => ownerReply(200, value, requestId);
      if (path.kind === "streams") {
        return ok({
          object: "list",
          data: declarations.flatMap(({ name }) =>
            bindingsFor(name, scope).length
              ? [{ object: "stream", name, record_count: scoped.filter((record) => record.stream === name).length }]
              : []
          ),
        });
      }
      const instance = exchange.query.get("instance_id");
      if (path.kind === "blob") {
        if (!instance) {
          throw new QueryError("invalid_request", "instance_id");
        }
        const visible =
          path.id === blob.id &&
          (scope.operations === undefined ||
            (scope.operations.includes("blob") &&
              (cursorFaults.blobIgnoresReadOperation || scope.operations.includes("record")))) &&
          scoped.some(
            (record) =>
              record.sourceId === blob.sourceId &&
              record.instance_id === blob.instanceId &&
              boundInstance(record, scope)?.instance_id === instance &&
              object(record.data.blob_ref).blob_id === blob.id
          );
        if (!visible) {
          throw new QueryError("blob_not_found", undefined, 404);
        }
        return {
          status: 200,
          headers: {
            "PDPP-Version": "0.1",
            "Request-Id": requestId,
            "Content-Type": blob.contentType,
            "Content-Length": String(blob.bytes.byteLength),
            "Cache-Control": "private, no-store",
          },
          body: exchange.method === "HEAD" ? undefined : Buffer.from(blob.bytes),
        };
      }
      // "record" covers every stream and record path; "record-detail" covers one record's detail only.
      if (
        scope.operations &&
        !scope.operations.some(
          (operation) => operation === "record" || (path.kind === "record" && operation === "record-detail")
        )
      ) {
        throw new QueryError("insufficient_scope", undefined, 403);
      }
      const stream = declarations.find(({ name }) => name === path.name);
      const bindings = new Set(bindingsFor(path.name, scope));
      if (!(stream && bindings.size)) {
        throw new QueryError("not_found", undefined, 404);
      }
      const pool = fault === "8.L2236a" && path.name === scopeProbeStream ? records : scoped;
      const rows = pool.filter(({ stream: name }) => name === path.name);
      if (path.kind === "stream") {
        const { expand: _declared, ...withoutExpansion } = stream.query;
        const { range_filters: _ranges, ...withoutRanges } = stream.query;
        return ok({
          object: "stream_metadata",
          ...stream,
          ...(fault === "owner-expansions-not-offered" && { query: withoutExpansion }),
          // A target that offers no owner filters declares no range filter; the other fault keeps the declaration.
          ...(fault === "owner-filters-not-offered" && { query: withoutRanges }),
          primary_key: ["id"],
          selection: { fields: true, resources: false },
        });
      }
      if (path.kind === "records") {
        return ok(list(exchange, stream, scope, rows, origin, fault));
      }
      if (!instance && bindings.size > 1) {
        throw new QueryError("invalid_request", "instance_id");
      }
      const row = rows.find(
        (candidate) =>
          "id" in path &&
          candidate.id === path.id &&
          (!instance || boundInstance(candidate, scope)?.instance_id === instance)
      );
      if (!row) {
        throw new QueryError("not_found", undefined, 404);
      }
      return ok(
        expanded(
          project(row, scope, Object.keys(stream.schema.properties), origin),
          expansions(exchange.query, stream, fault),
          scope,
          origin,
          fault
        )
      );
    } catch (error) {
      const failure = error instanceof URIError ? new QueryError() : error;
      if (!(failure instanceof QueryError)) {
        throw failure;
      }
      const wrongExpandType = fault === "8.L2415a" && failure.code === "invalid_expand";
      const errorType =
        { 403: "permission_error", 404: "not_found_error", 410: "gone_error" }[failure.status] ??
        "invalid_request_error";
      return ownerReply(
        failure.status,
        {
          error: {
            type: wrongExpandType ? "permission_error" : errorType,
            code: failure.code,
            param: failure.param,
            message: failure.code,
            request_id: requestId,
          },
        },
        requestId
      );
    }
  }

  return {
    read,
    replaceProperties(name: string, properties: OwnerStream["schema"]["properties"]) {
      declarations = declarations.map((stream) =>
        stream.name === name ? { ...stream, schema: { ...stream.schema, properties } } : stream
      );
    },
    replace(next: readonly OwnerRow[]) {
      revision += 1;
      const keys = new Set(next.map(storageKey));
      for (const row of records) {
        const key = storageKey(row);
        if (!keys.has(key)) {
          deletions.set(key, { revision, at: new Date().toISOString() });
        }
      }
      records = next;
    },
  };
}
