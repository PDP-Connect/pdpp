// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Freshness on the resources stand-in (Core section 8.10). The peer attaches none, so this step adds it to the
// stream listing, the stream metadata and record lists after any fault has run, and declares the granularity in
// the protected resource metadata. Each freshness fault changes the one thing its case observes.

import type { ResourceFault, ResourceStreamFixture, ResourceStreamSelection } from "../families/resources.ts";
import type { collectionHistory } from "./collection-history.ts";
import type { Exchange, Reply } from "./resources-faults.ts";

/** The granularity this stand-in declares and coarsens client freshness to: the least Core allows (8.L2048a). */
export const FRESHNESS_GRANULARITY_SECONDS = 3600;
const G = FRESHNESS_GRANULARITY_SECONDS;

const none = () => undefined;

/** The freshness faults. The attach step below applies each one, so the fault table leaves the reply alone. */
export const FRESHNESS_FAULTS = {
  "8.10-1": none,
  "8.L2179a": none,
  "empty-client-freshness": none,
  "8.L2179b": none,
  "8.L2179c": none,
  "8.L2179d": none,
  "8.L2183a": none,
  "8.L2185a": none,
  "8.L2193a": none,
  "8.10-10": none,
  "8.L2195a": none,
  "8.10-5": none,
  "8.10-6": none,
  "8.L2195d": none,
  "8.L2195e": none,
  "8.L2048a": none,
  "RS-16b": none,
  "8.L2187a": none,
  "8.L2197a": none,
  "8.L2197b": none,
  "RS-25b": none,
  "RS-25c": none,
  "RS-25e": none,
} as const satisfies Partial<Record<ResourceFault, () => undefined>>;

const METADATA_PATH = "/.well-known/oauth-protected-resource";
const LISTING_PATH = "/v1/streams";
const STREAM_PATH = /^\/v1\/streams\/(?<stream>[^/]+)$/u;
const RECORDS_PATH = /^\/v1\/streams\/(?<stream>[^/]+)\/records$/u;

type Surface = "listing" | "metadata" | "records";

export interface FreshnessInputs {
  /** An instance the fixture never holds, for the fault that names one outside the grant. */
  readonly absentInstance: string;
  readonly active: ResourceFault | undefined;
  readonly exchange: Exchange;
  readonly owner: boolean;
  /** The selection the presented client token was issued for; undefined for the owner or an unknown token. */
  readonly selection: readonly ResourceStreamSelection[] | undefined;
  readonly streams: readonly ResourceStreamFixture[];
}

export interface FreshnessFront {
  /** The reply with freshness attached, where Core puts it. */
  attach: (inputs: FreshnessInputs, reply: Reply) => Reply;
  /** A write to the store. Only the fault for 8.L2187a lets it move what a client sees. */
  wrote: (active: ResourceFault | undefined) => void;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});
const floorTo = (seconds: number, granularity: number) => Math.floor(seconds / granularity) * granularity;
const instant = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

function bodyOf(reply: Reply): Record<string, unknown> | undefined {
  if (!(reply.headers["content-type"] ?? "").includes("json")) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(reply.body?.toString("utf8") ?? "");
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function withBody(reply: Reply, body: unknown): Reply {
  const { "content-length": _length, ...headers } = reply.headers;
  return { status: reply.status, headers, body: Buffer.from(JSON.stringify(body)) };
}

/** Every value moved one interval back, as a later page of a session would show it under fault 8.L2197b. */
function shifted(value: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  return value.map((entry) => {
    const row = record(entry);
    const at = typeof row.last_success_at === "string" ? Date.parse(row.last_success_at) : Number.NaN;
    return Number.isNaN(at) ? row : { ...row, last_success_at: instant(at / 1000 - G) };
  });
}

/** One stand-in's freshness. Its collections all finished before it started, so the clean values never move. */
export function freshnessFront(now = Date.now(), history?: ReturnType<typeof collectionHistory>): FreshnessFront {
  const started = Math.floor(now / 1000);
  // A collection that finished five intervals back, off an interval boundary so that coarsening shows.
  const collected = floorTo(started - 5 * G, G) + 2400;
  const failed = collected - 600;
  let moved = 0;
  /** Freshness of an open session, by the page cursor that continues it. */
  const snapshots = new Map<string, unknown>();

  function scope(inputs: FreshnessInputs, stream: string): readonly string[] | undefined {
    const fixture = inputs.streams.find(({ name }) => name === stream);
    if (fixture === undefined) {
      return undefined;
    }
    if (inputs.owner) {
      return fixture.instanceIds ?? [];
    }
    const granted = inputs.selection?.find(({ name }) => name === stream);
    return granted === undefined ? undefined : (granted.instanceIds ?? fixture.instanceIds ?? []);
  }

  function staticSuccess(active: ResourceFault | undefined, surface: Surface): number | string | null {
    const at = collected + moved;
    if (active === "8.L2195a") {
      return instant(at);
    }
    if (active === "8.L2195d") {
      return floorTo(at, G);
    }
    return instant(floorTo(at, active === "8.L2195e" && surface === "listing" ? G / 2 : G));
  }

  function clientEntry(
    active: ResourceFault | undefined,
    stream: string,
    instanceId: string,
    surface: Surface,
    selection: ResourceStreamSelection | undefined
  ): Record<string, unknown> {
    const last = history?.last(stream, instanceId, selection, G * 1000, active === "RS-25b", active === "RS-25c");
    let success = staticSuccess(active, surface);
    if (last !== undefined) {
      success = last === null ? null : instant(last);
    }
    if (active === "8.10-6") {
      // Follow the stand-in's request clock rather than the last closed collection.
      // A seeded fault must remain observable even if the two happen to share a boundary.
      const requestBoundary = floorTo(Math.floor((history?.timeline.now() ?? now) / 1000), G);
      success = instant(success === instant(requestBoundary) ? requestBoundary + G : requestBoundary);
    }
    return {
      instance_id: instanceId,
      last_success_at: success,
      collection_count: 1,
      ...(active === "RS-25e" ? { stale: true } : {}),
      ...(active === "8.L2179d" ? { stream } : {}),
      ...(active === "8.L2185a" ? { last_failure_at: instant(failed) } : {}),
      ...(active === "8.L2193a" ? { last_error_at: instant(failed) } : {}),
    };
  }

  function entries(
    inputs: FreshnessInputs,
    stream: string,
    ids: readonly string[],
    surface: Surface,
    present: readonly string[]
  ): unknown {
    const { active } = inputs;
    if (inputs.owner) {
      return ids.map((id) => ({
        instance_id: active === "8.L2183a" ? `${id}-local` : id,
        last_success_at: instant(collected + moved),
        last_failure_at: active === "8.10-10" ? "yesterday" : instant(failed),
      }));
    }
    if (active === "empty-client-freshness" && surface === "metadata") {
      return [];
    }
    let chosen = surface === "records" && active === "8.L2179b" ? ids.filter((id) => present.includes(id)) : [...ids];
    if (active === "8.L2179a") {
      chosen = [...chosen, inputs.absentInstance];
    }
    const list = chosen.map((id) =>
      clientEntry(
        active,
        stream,
        id,
        surface,
        inputs.selection?.find(({ name }) => name === stream)
      )
    );
    const [first] = list;
    if (active === "8.L2179c" && first !== undefined) {
      list.push({ ...first });
    }
    if (active === "8.10-1" && surface === "metadata") {
      return Object.fromEntries(list.map((entry) => [String(entry.instance_id), entry]));
    }
    return list;
  }

  function attachToRecords(inputs: FreshnessInputs, reply: Reply, body: Record<string, unknown>, stream: string) {
    const ids = scope(inputs, stream);
    if (ids === undefined || !Array.isArray(body.data)) {
      return reply;
    }
    const { active, exchange, owner } = inputs;
    const session = exchange.query.has("changes_since");
    const cursor = exchange.query.get("cursor");
    const kept = session && cursor !== null ? snapshots.get(cursor) : undefined;
    let freshness: unknown;
    if (kept === undefined) {
      if (session && cursor === null && !owner && active === "8.L2197a") {
        return reply;
      }
      const present = body.data
        .map((row) => record(row).instance_id)
        .filter((id): id is string => typeof id === "string");
      freshness = entries(inputs, stream, ids, "records", present);
    } else {
      freshness = !owner && active === "8.L2197b" ? shifted(kept) : kept;
    }
    // Every page of one session repeats the snapshot its first page took (8.L2197b).
    if (session && typeof body.next_cursor === "string") {
      snapshots.set(body.next_cursor, kept ?? freshness);
    }
    return withBody(reply, { ...body, freshness });
  }

  function attach(inputs: FreshnessInputs, reply: Reply): Reply {
    const { active, exchange } = inputs;
    if (exchange.method !== "GET" || reply.status !== 200) {
      return reply;
    }
    const body = bodyOf(reply);
    if (body === undefined) {
      return reply;
    }
    if (exchange.path.startsWith(METADATA_PATH)) {
      if (active === "RS-16b") {
        return reply;
      }
      const seconds = active === "8.10-5" ? G / 2 : G;
      const declared = active === "8.L2048a" ? String(seconds) : seconds;
      return withBody(reply, { ...body, pdpp_freshness_granularity_seconds: declared });
    }
    if (!(inputs.owner || inputs.selection !== undefined)) {
      return reply;
    }
    if (exchange.path === LISTING_PATH && Array.isArray(body.data)) {
      const data = body.data.map((item) => {
        const row = record(item);
        const ids = typeof row.name === "string" ? scope(inputs, row.name) : undefined;
        return ids === undefined || typeof row.name !== "string"
          ? item
          : { ...row, freshness: entries(inputs, row.name, ids, "listing", []) };
      });
      return withBody(reply, { ...body, data });
    }
    const described = STREAM_PATH.exec(exchange.path);
    if (described) {
      const stream = decodeURIComponent(described.groups?.stream ?? "");
      const ids = scope(inputs, stream);
      return ids === undefined
        ? reply
        : withBody(reply, { ...body, freshness: entries(inputs, stream, ids, "metadata", []) });
    }
    const listed = RECORDS_PATH.exec(exchange.path);
    if (listed) {
      return attachToRecords(inputs, reply, body, decodeURIComponent(listed.groups?.stream ?? ""));
    }
    return reply;
  }

  return {
    attach,
    wrote(active) {
      if (active === "8.L2187a") {
        moved = moved === 0 ? G : 0;
      }
    },
  };
}
