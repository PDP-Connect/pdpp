// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ClientFilterCandidateTarget } from "../../src/candidates/client-filters.ts";

export type FilterFixtureDefect =
  | "reject-all-filters"
  | "ignore-filters"
  | "legacy-filters"
  | "upgrade-unasked"
  | "ignore-legacy-rs"
  | "round-numbers"
  | "current-declaration"
  | "reveal-unknown-field"
  | "order-sensitive-cursor"
  | "ascending-by-default"
  | "drop-tombstone";

// The adjacent integers deliberately straddle a JavaScript Number rounding
// boundary. Store fixture amounts losslessly so the oracle can detect rounding.
const LOW = 9_007_199_254_740_992n;
const HIGH = LOW + 1n;
const LABEL = "Café + tea";
const PATH = "/query/streams/orders";
const INSTANCE = "inst_fixture";
const SINCE = "2026-01-01T00:00:00Z";
const FILTER_FIELDS: Readonly<Record<string, { type: string; range: readonly string[] }>> = {
  id: { type: "string", range: [] },
  label: { type: "string", range: [] },
  amount: { type: "number", range: ["gte"] },
  day: { type: "date", range: ["lt"] },
  stamp: { type: "date-time", range: ["gte"] },
  quantity: { type: "integer", range: ["gt"] },
  open: { type: "boolean", range: [] },
};

const FILTER_SHAPE = /^filter\[(?<field>[^\]]+)\](?:\[(?<op>[^\]]+)\])?$/u;
const INTEGER_DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:e0)?$/u;
const EXPONENT_ZERO = /e0$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

// These rows are all synthetic. IDs i, j and k would match the positive query
// but are respectively outside the time, instance and resource grant scopes.
interface Row {
  amount?: bigint | string | null;
  day: string;
  id: string;
  label: string;
  open: boolean;
  otherInstance?: boolean;
  otherResource?: boolean;
  quantity: number;
  stamp: string;
}

function fixtureRows(): Row[] {
  const base = { label: LABEL, day: "2026-01-02", stamp: "2026-01-02T01:00:00Z", quantity: 1, open: true };
  return [
    { ...base, id: "a", amount: HIGH, quantity: 2, stamp: "2026-01-02T00:00:00Z" },
    { ...base, id: "b", amount: LOW, label: "Cafe\u0301 + tea" },
    { ...base, id: "c", amount: HIGH, label: "Coffee", open: false },
    { ...base, id: "d", amount: HIGH, quantity: 2, day: "2026-01-03" },
    { ...base, id: "e", amount: null },
    { ...base, id: "f" },
    { ...base, id: "g", amount: String(HIGH) },
    { ...base, id: "h", amount: HIGH + 1n, day: "2026-01-04" },
    { ...base, id: "i", amount: HIGH, stamp: "2025-12-31T00:00:00Z" },
    { ...base, id: "j", amount: HIGH, otherInstance: true },
    { ...base, id: "k", amount: HIGH, otherResource: true },
  ];
}

type Filters = readonly [string, string][];
type FixtureDefects = ReadonlySet<FilterFixtureDefect>;

function error(status: number, code: string, message: string, param?: string) {
  return {
    status,
    body: { error: { type: status === 403 ? "permission_error" : "invalid_request_error", code, message, param } },
  };
}

function invalid(param: string) {
  return error(400, "invalid_request", "Invalid filter", param);
}

// This fixture only needs integer-valued decimals and the ordinary filter
// values in the scenarios. The case oracle checks fixed record IDs.
function amountPredicate(op: string, value: string, rounded: boolean) {
  if (!INTEGER_DECIMAL.test(value)) {
    return null;
  }
  const wanted = BigInt(value.replace(EXPONENT_ZERO, ""));
  const expected = rounded ? BigInt(Number(wanted)) : wanted;
  return (row: Row) => {
    if (typeof row.amount !== "bigint") {
      return false;
    }
    const actual = rounded ? BigInt(Number(row.amount)) : row.amount;
    return op ? actual >= expected : actual === expected;
  };
}

function filterPredicate(field: string, op: string, value: string, defects: FixtureDefects) {
  switch (field) {
    case "id":
    case "label":
      return (row: Row) => row[field] === value;
    case "amount":
      return amountPredicate(op, value, defects.has("round-numbers"));
    case "quantity":
      if (!INTEGER_DECIMAL.test(value)) {
        return null;
      }
      return (row: Row) => (op ? row.quantity > Number(value) : row.quantity === Number(value));
    case "open":
      if (value !== "true" && value !== "false") {
        return null;
      }
      return (row: Row) => row.open === (value === "true");
    case "day": {
      const day = new Date(value);
      if (!DATE.test(value) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
        return null;
      }
      return (row: Row) => (op ? row.day < value : row.day === value);
    }
    case "stamp":
      return (row: Row) =>
        op ? Date.parse(row.stamp) >= Date.parse(value) : Date.parse(row.stamp) === Date.parse(value);
    default:
      return null;
  }
}

function readFilters(filters: Filters, changed: boolean, defects: FixtureDefects) {
  const fields = new Set([...Object.keys(FILTER_FIELDS), "tags"]);
  const parsed = filters.map(([param, value]) => {
    const groups = FILTER_SHAPE.exec(param)?.groups;
    return { param, field: groups?.field ?? "", op: groups?.op ?? "", value };
  });

  const denied = parsed.filter(({ field }) => !fields.has(field));
  if (denied[0]) {
    const names = [...new Set(denied.map(({ field }) => field))];
    const suffix = defects.has("reveal-unknown-field") && changed ? " (unknown)" : "";
    return error(403, "field_not_granted", `Fields not granted: ${names.join(", ")}${suffix}`, denied[0].param);
  }

  const seen = new Set<string>();
  const predicates: ((row: Row) => boolean)[] = [];
  for (const { field, op, param, value } of parsed) {
    const useCurrentRange = field === "amount" && changed && defects.has("current-declaration");
    const operators = useCurrentRange ? ["lt"] : FILTER_FIELDS[field]?.range;
    const predicate = filterPredicate(field, op, value, defects);
    if (!predicate || (op && !operators?.includes(op)) || seen.has(param)) {
      return invalid(param);
    }
    seen.add(param);
    predicates.push(predicate);
  }
  return predicates;
}

function inGrantScope(row: Row) {
  return row.stamp >= SINCE && !row.otherInstance && !row.otherResource;
}

function wireRecord(row: Row, fields: string | null) {
  const data = fields === "id" ? { id: row.id } : { id: row.id, label: row.label };
  return { object: "record", id: row.id, instance_id: INSTANCE, stream: "orders", data };
}

function grantArtifact(version: "0.1.0" | "0.2.0") {
  return {
    version,
    streams: [
      {
        name: "orders",
        fields: [...Object.keys(FILTER_FIELDS), "tags"],
        instance_ids: [INSTANCE],
        resources: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
        time_constraint: { field: "stamp", since: SINCE, type: "date-time" },
        ...(version === "0.2.0" ? { filter_fields: FILTER_FIELDS } : {}),
      },
    ],
  };
}

export async function startClientFilterFixture(defects: FixtureDefects = new Set()) {
  const rows = fixtureRows();
  const defaultOrder = defects.has("ascending-by-default") ? "asc" : "desc";
  const grants = new Map<string, "0.1.0" | "0.2.0">();
  const contexts = new Map<string, string>();
  let declarationChanged = false;
  let membershipChanged = false;
  function records(params: URLSearchParams, token: string, version: "0.1.0" | "0.2.0") {
    const rejectsClientFilters = version === "0.1.0" && !defects.has("legacy-filters");
    const filters = [...params].filter(([key]) => key.startsWith("filter["));
    const fields = params.get("fields");
    if (fields === "id,private") {
      return error(403, "field_not_granted", "Fields not granted: private", "fields");
    }
    if (filters.length && (defects.has("reject-all-filters") || rejectsClientFilters)) {
      return error(400, "invalid_request", "Grant has no client filters");
    }
    const predicates = readFilters(filters, declarationChanged, defects);
    if (!Array.isArray(predicates)) {
      return predicates;
    }

    return readPage(params, filters, token, predicates);
  }

  function readPage(params: URLSearchParams, filters: Filters, token: string, predicates: ((row: Row) => boolean)[]) {
    const fields = params.get("fields");
    const sorted = defects.has("order-sensitive-cursor")
      ? filters
      : [...filters].sort(([left], [right]) => left.localeCompare(right));
    const order = params.get("order") ?? defaultOrder;
    const context = JSON.stringify([token, sorted, order]);
    const cursor = params.get("cursor");
    const since = params.get("changes_since");
    const continuation = cursor ?? (since === "beginning" ? null : since);
    if (continuation && contexts.get(continuation) !== context) {
      return error(400, "invalid_cursor", "Filter context changed");
    }

    const visible = rows.filter(inGrantScope);
    const matching = defects.has("ignore-filters")
      ? visible
      : visible.filter((row) => predicates.every((match) => match(row)));
    const descending = order === "desc";
    if (descending) {
      matching.reverse();
    }
    const limit = Number(params.get("limit") ?? 25);
    if (continuation && since && membershipChanged) {
      return { status: 200, body: syncChanges(matching, fields, descending) };
    }
    return { status: 200, body: page(cursor ? matching.slice(1) : matching, limit, since, context, fields) };
  }

  function syncChanges(matching: readonly Row[], fields: string | null, descending: boolean) {
    const tombstone = { object: "record", id: "a", instance_id: INSTANCE, stream: "orders", deleted: true };
    const entrant = matching.filter(({ id }) => id === "c").map((row) => wireRecord(row, fields));
    const data = defects.has("drop-tombstone") ? entrant : [tombstone, ...entrant];
    if (descending) {
      data.reverse();
    }
    return {
      object: "list",
      has_more: false,
      next_changes_since: "sync-next",
      data,
    };
  }

  function page(
    remaining: readonly Row[],
    limit: number,
    since: string | null,
    context: string,
    fields: string | null
  ) {
    const data = remaining.slice(0, limit).map((row) => wireRecord(row, fields));
    if (remaining.length > limit) {
      contexts.set("page-next", context);
      return { object: "list", data, has_more: true, next_cursor: "page-next" };
    }
    if (since) {
      contexts.set("sync-next", context);
      return { object: "list", data, has_more: false, next_changes_since: "sync-next" };
    }
    return { object: "list", data, has_more: false };
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const token = req.headers.authorization?.slice("Bearer ".length) ?? "";
    const version = grants.get(token);
    if (req.headers["pdpp-version"] !== "0.1" || !version) {
      res.writeHead(401).end();
      return;
    }
    if (url.pathname === PATH) {
      res
        .writeHead(200)
        .end(JSON.stringify({ name: "orders", object: "stream_metadata", filter_fields: FILTER_FIELDS }));
      return;
    }
    if (url.pathname !== `${PATH}/records`) {
      res.writeHead(404).end();
      return;
    }
    const { body, status } = records(url.searchParams, token, version);
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const target: ClientFilterCandidateTarget = {
    baseUrl: `http://127.0.0.1:${port}`,
    streamPath: PATH,
    stream: "orders",
    instanceId: INSTANCE,
    issueGrant(requestedVersion) {
      const version = defects.has("upgrade-unasked") || requestedVersion === "0.2.0" ? "0.2.0" : "0.1.0";
      const token = `synthetic-${grants.size}`;
      grants.set(token, version);
      return Promise.resolve({ token, grant: grantArtifact(version) });
    },
    issueGrantWithLegacyRs() {
      return Promise.resolve({ grant: grantArtifact(defects.has("ignore-legacy-rs") ? "0.2.0" : "0.1.0") });
    },
    changeDeclaration() {
      declarationChanged = true;
      return Promise.resolve();
    },
    changeFilterMembership() {
      for (const row of rows) {
        if (row.id === "a") {
          row.label = "Coffee";
        }
        if (row.id === "c") {
          row.label = LABEL;
        }
      }
      membershipChanged = true;
      return Promise.resolve();
    },
  };
  return { target, close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())) };
}
