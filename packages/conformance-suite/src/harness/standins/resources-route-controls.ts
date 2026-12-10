// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { ClientFixtureRecord } from "../client-resources.ts";
import type {
  IntrospectionAnswerChange,
  ResourceGrant,
  ResourceProtectedRequest,
  ResourceStreamSelection,
  ResourcesFamily,
} from "../families/resources.ts";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import { resourceData } from "./resources-data.ts";

type ShapeFault =
  | "sort-by-owner-handle"
  | "freshness-by-owner-handle"
  | "records-and-freshness-by-owner-handle"
  | "invalid-before-valid";
type LocalResolution = "current" | "stale-after-revocation" | "no-revoke" | "no-lookup-observation";
interface Options {
  /** Run the stand-in's cache on real time and declare this positive-cache lifetime to the case. */
  readonly positiveCacheSeconds?: number;
  readonly localResolution?: LocalResolution;
  readonly revokedStatus?: 410 | 429 | 500 | 503;
  readonly shapeFault?: ShapeFault;
  readonly tiedDateFixture?: boolean;
}

interface Issued {
  active: boolean;
  expiresAt: number | undefined;
  firstLookup?: number;
  readonly grantId: string;
  readonly handles: Readonly<Record<string, string>>;
  readonly streams: readonly ResourceStreamSelection[];
}

type Trace = ResourceProtectedRequest & {
  readonly localAuthorization?: { readonly active: boolean; readonly expiresIn?: number };
};

const EPOCH = 1_800_000_000;
const orderedAscii = (a: string, b: string) => Number(a > b) - Number(a < b);
const RECORDS = /\/v1\/streams\/(?<name>[^/]+)(?<list>\/records)?$/u;
const BEARER = /^Bearer (?<token>\S+)$/u;

function send(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "private, no-store",
    "pdpp-version": "0.1",
  });
  response.end(JSON.stringify(body));
}

/** These synthetic dates are fixed UTC values; this is not the conformance case's date parser. */
function rankFixtureTime(a: unknown, b: unknown, direction: number, malformedFirst: boolean): number {
  const left = typeof a === "string" ? Date.parse(a) : Number.NaN;
  const right = typeof b === "string" ? Date.parse(b) : Number.NaN;
  const leftMissing = Number.isNaN(left);
  const rightMissing = Number.isNaN(right);
  if (!(leftMissing || rightMissing)) {
    return direction * (left - right);
  }
  if (leftMissing === rightMissing) {
    return 0;
  }
  if (malformedFirst && leftMissing && typeof a === "string") {
    return -1;
  }
  if (malformedFirst && rightMissing && typeof b === "string") {
    return 1;
  }
  return leftMissing ? 1 : -1;
}

function fixtureSort(
  rows: readonly ClientFixtureRecord[],
  handles: Readonly<Record<string, string>>,
  byTime: boolean,
  ascending: boolean,
  shapeFault?: ShapeFault
) {
  const direction = ascending ? 1 : -1;
  const handle = (row: ClientFixtureRecord) => handles[row.instance_id] ?? row.instance_id;
  return [...rows].sort((a, b) => {
    const byDate = byTime
      ? rankFixtureTime(a.data.created_at, b.data.created_at, direction, shapeFault === "invalid-before-valid")
      : 0;
    return byDate || direction * (orderedAscii(handle(a), handle(b)) || orderedAscii(a.id, b.id));
  });
}

function refusal(response: ServerResponse, status: 401 | 410 | 429 | 500 | 503) {
  const error = {
    401: { type: "authentication_error", code: "authentication_error" },
    410: { type: "gone_error", code: "cursor_expired" },
    429: { type: "rate_limit_error", code: "rate_limit_exceeded" },
    500: { type: "api_error", code: "api_error" },
    503: { type: "api_error", code: "temporarily_unavailable" },
  }[status];
  if (status === 401) {
    response.setHeader("www-authenticate", 'Bearer error="invalid_token"');
  }
  send(response, status, { error });
}

/** A private loopback target for pairwise identities and explicitly controlled local-token aging. */
export async function startRouteLevelResourceStandIn(options: Options = {}) {
  const seed = resourceData();
  const { instances, streams } = seed.cast;
  const allRows = seed
    .initialRecords()
    .map((row) =>
      options.tiedDateFixture &&
      row.stream === streams.primary &&
      row.id === seed.cast.records.shared &&
      row.instance_id === instances.second
        ? { ...row, data: { ...row.data, created_at: "2026-01-10T00:00:00Z" } }
        : row
    );
  const clientGrants = new Map<string, Issued>();
  const capture: Trace[] = [];
  const ownerToken = randomUUID();
  const advances: number[] = [];
  const startedAt = Date.now();
  let moved = EPOCH;
  /** Real elapsed seconds when the run declares a lifetime; the moved virtual clock otherwise. */
  const clock = () =>
    options.positiveCacheSeconds === undefined ? moved : EPOCH + (Date.now() - startedAt) / 1000;
  let revokedCount = 0;

  function freshnessFor(instancesInScope: readonly string[], owner: boolean, issued?: Issued) {
    return instancesInScope.map((instance) => ({
      instance_id: ["freshness-by-owner-handle", "records-and-freshness-by-owner-handle"].includes(
        options.shapeFault ?? ""
      )
        ? instance
        : (issued?.handles[instance] ?? instance),
      last_success_at: null,
      ...(owner && { last_failure_at: null }),
    }));
  }

  function serve(response: ServerResponse, url: URL, owner: boolean, issued: Issued | undefined) {
    const match = RECORDS.exec(url.pathname)?.groups;
    const name = match?.name;
    const selection = issued?.streams.find((stream) => stream.name === name);
    const allowed = (stream: string) =>
      owner
        ? [instances.first, instances.second]
        : (issued?.streams.find((entry) => entry.name === stream)?.instanceIds ?? []);
    if (url.pathname === "/v1/streams") {
      send(response, 200, {
        object: "list",
        data: [{ name: streams.primary, freshness: freshnessFor(allowed(streams.primary), owner, issued) }],
      });
      return;
    }
    if (!name) {
      send(response, 404, { error: { type: "not_found_error", code: "not_found" } });
      return;
    }
    const freshness = freshnessFor(allowed(name), owner, issued);
    if (match?.list === undefined) {
      send(response, 200, { object: "stream_metadata", name, freshness });
      return;
    }
    const inScope = allRows.filter((row) => row.stream === name && allowed(name).includes(row.instance_id));
    const requested = selection?.fields ?? ["id", "title", "created_at"];
    const byTime = requested.includes("created_at") && !url.searchParams.has("changes_since");
    const ascending = url.searchParams.get("order") === "asc";
    const sortHandles = options.shapeFault === "sort-by-owner-handle" ? {} : (issued?.handles ?? {});
    const sorted = fixtureSort(inScope, sortHandles, byTime, ascending, options.shapeFault);
    const limit = Number(url.searchParams.get("limit") ?? 25);
    const data = sorted.slice(0, limit).map((row) => ({
      object: "record",
      stream: row.stream,
      id: row.id,
      instance_id:
        options.shapeFault === "records-and-freshness-by-owner-handle"
          ? row.instance_id
          : (issued?.handles[row.instance_id] ?? row.instance_id),
      data: Object.fromEntries(Object.entries(row.data).filter(([field]) => requested.includes(field))),
    }));
    send(response, 200, { object: "list", data, has_more: sorted.length > limit, url: url.pathname, freshness });
  }

  function localDecision(token: string | undefined) {
    const owner = token === ownerToken;
    const issued = token ? clientGrants.get(token) : undefined;
    const expiresAt = issued?.expiresAt;
    const now = clock();
    const active = issued?.active === true && (expiresAt === undefined || now < expiresAt);
    const stale =
      options.localResolution === "stale-after-revocation" &&
      issued?.firstLookup !== undefined &&
      expiresAt === undefined &&
      now > issued.firstLookup + (options.positiveCacheSeconds ?? 60);
    const localAuthorization =
      issued && options.localResolution !== "no-lookup-observation"
        ? { active, ...(expiresAt === undefined ? {} : { expiresIn: expiresAt - now }) }
        : undefined;
    if (issued && active) {
      issued.firstLookup ??= now;
    }
    return { admitted: owner || active || stale, issued, localAuthorization, owner };
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const token = BEARER.exec(request.headers.authorization ?? "")?.groups?.token;
    const { admitted, issued, localAuthorization, owner } = localDecision(token);
    if (admitted) {
      serve(response, url, owner, issued);
    } else {
      refusal(response, options.revokedStatus ?? 401);
    }
    capture.push({
      at: clock(),
      inbound: capture.length + 1,
      path: url.pathname,
      status: response.statusCode,
      ...(localAuthorization && { localAuthorization }),
    });
  });
  const { port } = await listenLoopback(server);
  const resource = `http://127.0.0.1:${port}`;
  const family: ResourcesFamily = {
    kind: "resources",
    limits: ["Synthetic loopback route controls; no live provider or credentials."],
    queryBase: `${resource}/v1`,
    resource,
    protectedUrl: `${resource}/v1/streams`,
    ownerToken,
    resourceTopology: "co-located",
    fixture: {
      blobs: [],
      cast: seed.cast,
      sourceId: seed.sources[0]?.id ?? "https://fixture.invalid/source",
      streams: seed.streamFixtures,
      ownerAuthorizedInstances: { [streams.primary]: [instances.first, instances.second] },
    },
    grant(selection): Promise<ResourceGrant> {
      const token = randomUUID();
      const grantId = randomUUID();
      // Each grant here belongs to a different synthetic client. Both clients' handles deliberately reverse
      // cast order, and one client's handle is never reused to identify the other client's record.
      const first = `z${randomUUID().replaceAll("-", "")}`;
      const second = `a${randomUUID().replaceAll("-", "")}`;
      const handles = { [instances.first]: first, [instances.second]: second };
      clientGrants.set(token, { grantId, handles, streams: selection, active: true, expiresAt: undefined });
      return Promise.resolve({
        token,
        grantId,
        handles,
        issuedGrant: {
          client: { client_id: randomUUID() },
          streams: selection.map((chosen) => ({
            name: chosen.name,
            fields: chosen.fields,
            instance_ids: chosen.instanceIds.map((instance) => handles[instance] ?? instance),
            ...(chosen.fields.includes("created_at") && { sort_field: "created_at" }),
          })),
        },
      });
    },
    introspection: {
      ...(options.positiveCacheSeconds !== undefined && {
        lifetimes: { positiveCacheSeconds: options.positiveCacheSeconds },
      }),
      calls: () => [],
      requests: () => capture,
      advance(seconds) {
        advances.push(seconds);
        moved += seconds;
      },
      answer(token, change: IntrospectionAnswerChange) {
        const issued = clientGrants.get(token);
        if (!issued) {
          return;
        }
        if (change === "exp-soon") {
          issued.expiresAt = clock() + 5;
        } else if (change === "exp-absent") {
          issued.expiresAt = undefined;
        }
      },
      ...(options.localResolution !== "no-revoke" && {
        revoke({ token, grantId }: ResourceGrant) {
          const issued = clientGrants.get(token);
          if (!issued || issued.grantId !== grantId) {
            return Promise.reject(new Error("The local fixture did not issue this grant."));
          }
          issued.active = false;
          revokedCount += 1;
          return Promise.resolve();
        },
      }),
    },
  };
  return {
    family,
    seen: () => ({ requests: capture.length, advances: [...advances], revocations: revokedCount }),
    close: () => closeLoopback(server),
  };
}
