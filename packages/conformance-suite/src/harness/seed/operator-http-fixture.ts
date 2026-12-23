// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The HTTP facts and captures the contract-version, projection and time-window cases take from outside the responses under test
// (`operatorHttpFixture`), made by the suite from a kit's routes. Each capture opens a fresh instance of the suite's operator
// source (`seed/operator-fixture.ts`), writes the rows it needs through the kit's `ingest` route, has the owner approve an
// ordinary client grant over that instance on the product's own pages, and reads the client list over `node:http`, which
// shows the trailer section a `fetch` reply hides (Core 2494 asks that the version header is not in a trailer).
//
// Nothing here answers for the product. A step the product refuses leaves that member out, and the case that needs it stays
// not run naming it.

import { request as httpRequest } from "node:http";
import type { DeclarationOutcome, IssuedGrant } from "../adapter.ts";
import { randomUUID } from "node:crypto";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { CORE_HTTP_VERSION } from "../http.ts";
import type { KitRun } from "../kit/kit-config.ts";
import type { OperatorHttpFixture, OperatorRead } from "../operator-http.ts";
import { OWNER_LIST_SORT_WITNESSES, RECORD_LIST_TIME_WINDOW } from "../operator-http.ts";
import type { FixtureSemantics, RecordOperatorFixture } from "../record-operator-fixture.ts";
import { OPERATOR_SOURCE } from "./operator-fixture.ts";

type Json = Record<string, unknown>;

/** An identifier no Core 0.1 deployment is required to serve (Core 2247, 2482). */
export const UNSERVED_VERSION = "0.2";

const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** A loopback http(s) origin, by address or by the name RFC 6761 section 6.3 reserves for it; undefined otherwise. */
function loopbackOrigin(value: string | undefined): string | undefined {
  const url = value === undefined ? null : URL.parse(value);
  return url && (url.protocol === "http:" || url.protocol === "https:") && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ? url.origin : undefined;
}

export interface OperatorHttpParts {
  /** The browser origin `{app}` and the resource server's own base, as the launcher reported them. */
  readonly run: KitRun;
  /** The product's Core query base path, such as `/v1`. */
  readonly queryBase: () => string;
  /** A fresh disposable instance of the operator source's stream of this semantics (`kitRecordOperatorFixture`). */
  readonly open: (semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>;
  /** A revision of the operator source's declaration, sent through the kit's declaration route (`submitDeclarationDocument`). */
  readonly publish?: (document: Readonly<Record<string, unknown>>) => Promise<DeclarationOutcome | null>;
  /** The product's introspection of one token (the resource server's channel, Core 1957). */
  readonly introspect?: (token: string, asOwner?: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /** A credential of the owner that reads every connection of the operator source, minted when asked (so it is current after a restart). */
  readonly ownerReader?: () => Promise<string | undefined>;
  /** One grant the owner approves on the product's own pages. */
  readonly grant: (selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }) => Promise<ResourceGrant>;
}

/** An ordinary client list read: the response's headers and trailer section as the wire delivered them. */
export function captureList(
  base: string,
  path: string,
  token: string,
  scope: { readonly grantId: string; readonly stream: string } | undefined,
  query: Readonly<Record<string, string>>,
  version?: string
): Promise<OperatorRead | null> {
  const url = new URL(`${base.replace(/\/$/u, "")}${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(version && { "pdpp-version": version }) };
  return new Promise((resolve) => {
    const req = httpRequest(url, { method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", () => resolve(null));
      res.on("end", () => {
        const pairs = (raw: readonly string[]): [string, string][] => {
          const out: [string, string][] = [];
          for (let at = 0; at + 1 < raw.length; at += 2) out.push([raw[at] as string, raw[at + 1] as string]);
          return out;
        };
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          body = undefined;
        }
        resolve({
          ...(scope && { clientRecordScope: scope }),
          query,
          ...(version && { requestedVersion: version }),
          request: { method: "GET", url: `${url.origin}${url.pathname}`, headerNames: Object.keys(headers) },
          response: { body, headers: pairs(res.rawHeaders), status: res.statusCode ?? 0, trailers: pairs(res.rawTrailers) },
        });
      });
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

/**
 * The product acknowledged this very revision: its reply names the version and a digest, at the top of the body or where the
 * kit's `declarationDocumentSubmit` route says (`returns.declarationVersion`, `returns.retainedDigest`).
 */
function admits(published: Awaited<ReturnType<NonNullable<OperatorHttpParts["publish"]>>> | undefined, version: string): boolean {
  if (!published?.accepted) return false;
  const body = object(published.body);
  return (body.version === version && typeof body.digest === "string") || (published.decisionSource === "decoded-admission" && published.retainedDigest !== undefined);
}

interface Opened {
  readonly fixture: RecordOperatorFixture;
  readonly stream: string;
}

async function written(
  parts: OperatorHttpParts,
  rows: readonly { readonly id: string; readonly data: Json; readonly at: string }[]
): Promise<Opened | undefined> {
  const fixture = await parts.open("mutable_state");
  if (fixture === null) return undefined;
  for (const row of rows) {
    const decision = await fixture.write({ stream: fixture.stream, key: row.id, emitted_at: row.at, data: row.data });
    if (decision !== "accepted") return undefined;
  }
  return { fixture, stream: fixture.stream };
}

const FIELDS = ["id", "label"] as const;

/** The grant the owner approves over one disposable instance, and the client's handle for that instance. */
async function granted(
  parts: OperatorHttpParts,
  opened: Opened,
  fields: readonly string[],
  timeRange?: { readonly since?: string; readonly until?: string }
) {
  const selection: ResourceStreamSelection = {
    name: opened.stream,
    fields,
    instanceIds: [opened.fixture.instanceId],
    ...(timeRange && { timeRange }),
  };
  const given = await parts.grant([selection], { sourceId: OPERATOR_SOURCE.id });
  return { given, handle: given.handles?.[opened.fixture.instanceId] ?? opened.fixture.instanceId };
}

/** The stream the owner-sort case declares, with `cursor` as its cursor field. Both date fields are in the schema; `current_at` is nullable and optional. */
export const OWNER_SORT_STREAM = "sort_witnesses";
const OWNER_SORT_LIMIT = "6";
function ownerSortStream(cursor: "prior_at" | "current_at"): Json {
  return {
    name: OWNER_SORT_STREAM,
    description: "Six synthetic records whose cursor field a later declaration moves from prior_at to current_at.",
    display: { label: OWNER_SORT_STREAM },
    semantics: "mutable_state",
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { id: { type: "string" }, prior_at: { type: "string", format: "date" }, current_at: { type: ["string", "null"], format: "date" } },
      required: ["id", "prior_at"],
      additionalProperties: false,
    },
    primary_key: ["id"],
    cursor_field: cursor,
    selection: { fields: true, resources: false },
  };
}

/** The witness as a record: `current_at` is null for e and left out for f. */
function sortRow(id: keyof typeof OWNER_LIST_SORT_WITNESSES): Json {
  const seed: { readonly prior_at: string; readonly current_at?: string | null } = OWNER_LIST_SORT_WITNESSES[id];
  return { id, prior_at: seed.prior_at, ...("current_at" in seed && { current_at: seed.current_at }) };
}

export function kitOperatorHttpFixture(parts: OperatorHttpParts): (() => Promise<OperatorHttpFixture | null>) | undefined {
  const { run } = parts;
  const rs = run.bases.rs;
  if (rs === undefined) return undefined;
  const base = rs.replace(/\/$/u, "");
  const app = loopbackOrigin(run.bases.app);
  const policy = run.parameters.operatorHttp?.browser;
  const browser = app !== undefined && policy !== undefined && app !== URL.parse(base)?.origin ? { origin: app, ...policy } : undefined;
  const listPath = (stream: string) => `${parts.queryBase().replace(/\/$/u, "")}/streams/${encodeURIComponent(stream)}/records`;
  const read = (opened: Opened, given: ResourceGrant) =>
    (query: Readonly<Record<string, string>>, version?: string) =>
      captureList(base, listPath(opened.stream), given.token, { grantId: given.grantId, stream: opened.stream }, query, version);
  const rowOf = (opened: Opened, handle: string, id: string, data: Json) => ({ object: "record", id, instance_id: handle, stream: opened.stream, data });
  const none = <T>(promise: Promise<T | undefined>): Promise<T | undefined> => promise.catch(() => undefined);

  const projection = async (): Promise<OperatorHttpFixture["projection"] | undefined> => {
    const id = "projection-1";
    const data = { id, label: "Projection label", event_at: "2026-02-03T04:05:06Z" };
    const opened = await written(parts, [{ id, data, at: "2026-02-03T04:05:06Z" }]);
    if (!opened) return undefined;
    const { given, handle } = await granted(parts, opened, FIELDS);
    const get = read(opened, given);
    const implicit = await get({ limit: "10" });
    const explicit = await get({ limit: "10" }, CORE_HTTP_VERSION);
    // The expected row is what the producer wrote, narrowed to the approved fields, in the client's own handle.
    return implicit && explicit ? { explicit, implicit, rows: [rowOf(opened, handle, id, { id, label: data.label })] } : undefined;
  };

  const oneContract = async (): Promise<OperatorHttpFixture["oneContract"] | undefined> => {
    const seeded = ["contract-1", "contract-2"].map((id, at) => ({ id, data: { id, label: `${id}-label`, event_at: `2026-02-0${at + 1}T00:00:00Z` }, at: `2026-02-0${at + 1}T00:00:00Z` }));
    const opened = await written(parts, seeded);
    if (!opened) return undefined;
    const { given, handle } = await granted(parts, opened, FIELDS);
    const get = read(opened, given);
    const first = await get({ limit: "1" }, CORE_HTTP_VERSION);
    const cursor = object(first?.response.body).next_cursor;
    if (!(first && typeof cursor === "string")) return undefined;
    const next = { limit: "1", cursor };
    const [original, unserved, list, unservedList] = await Promise.all([
      get(next, CORE_HTTP_VERSION),
      get(next, UNSERVED_VERSION),
      get({ limit: "10" }, CORE_HTTP_VERSION),
      get({ limit: "10" }, UNSERVED_VERSION),
    ]);
    if (!(original && unserved && list && unservedList)) return undefined;
    // Default order of a client list is descending by canonical key (Core 2220, 2245).
    const rows = [...seeded].reverse().map(({ id, data }) => rowOf(opened, handle, id, { id, label: data.label }));
    return { first, list, original, rows, unserved, unservedList };
  };

  const timeWindow = async (): Promise<OperatorHttpFixture["recordListTimeWindow"] | undefined> => {
    const seeded = {
      before: { id: "window-before", time: RECORD_LIST_TIME_WINDOW.before },
      atSince: { id: "window-at-since", time: RECORD_LIST_TIME_WINDOW.atSince },
      inside: { id: "window-inside", time: RECORD_LIST_TIME_WINDOW.inside },
      atUntil: { id: "window-at-until", time: RECORD_LIST_TIME_WINDOW.atUntil },
    } as const;
    const opened = await written(parts, Object.values(seeded).map(({ id, time }) => ({ id, data: { id, label: id, event_at: time }, at: time })));
    if (!opened) return undefined;
    const fields = ["id", "label", "event_at"];
    const unboundedGrant = await granted(parts, opened, fields);
    const boundedGrant = await granted(parts, opened, fields, { since: RECORD_LIST_TIME_WINDOW.since, until: RECORD_LIST_TIME_WINDOW.until });
    const query = { limit: "10" };
    const unbounded = await read(opened, unboundedGrant.given)(query);
    const bounded = await read(opened, boundedGrant.given)(query);
    const issuedOf = (given: ResourceGrant): unknown => given.issuedGrant;
    return unbounded && bounded
      ? {
          bounded: { grant: issuedOf(boundedGrant.given), read: bounded },
          field: "event_at",
          seededRecords: seeded,
          unbounded: { grant: issuedOf(unboundedGrant.given), read: unbounded },
        }
      : undefined;
  };

  // A retained grant outlives a later revision of the declaration (Core 0.1). The revision is the kit's declared document under
  // a version of this run's own; it counts only when the product's reply names that version and a digest. The grant's own
  // issuance, the read made after the revision, and the product's introspection of the same token are three separate captures.
  const retainedGrant = async (): Promise<OperatorHttpFixture["retainedGrant"] | undefined> => {
    const revision = run.parameters.operatorHttp?.retainedRevision;
    if (!(revision && parts.publish && parts.introspect)) return undefined;
    const id = "retained-1";
    const data = { id, label: "Retained grant row", event_at: "2026-02-03T04:05:06Z" };
    const opened = await written(parts, [{ id, data, at: data.event_at }]);
    if (!opened) return undefined;
    const { given, handle } = await granted(parts, opened, ["id", "label"]);
    const version = `retained-${randomUUID()}`;
    const published = await parts.publish({ ...revision, declaration_version: version });
    if (!admits(published, version)) return undefined;
    const got = await read(opened, given)({}, CORE_HTTP_VERSION);
    // Asked by the owner credential of the source the grant reads: another source's owner sees the token as inactive.
    const asked = await parts.introspect(given.token, opened.fixture.ownerToken);
    const details = object(asked.body).authorization_details;
    const resolved = (Array.isArray(details) ? details : []).map(object).find(({ type }) => type === DATA_ACCESS);
    if (!(got && resolved?.grant && given.issuedGrant !== undefined)) return undefined;
    return {
      currentDeclarationRevision: version,
      issuedGrant: given.issuedGrant,
      read: got,
      resolvedGrant: resolved.grant,
      rows: [rowOf(opened, handle, id, { id, label: data.label })],
    };
  };

  // The sort stream is added to the kit's declared operator revision, so the kit declares nothing more. The cursor field moves
  // from prior_at to current_at between two revisions; one grant per connection is approved under the first, so each keeps the
  // prior sort field, and the owner's lists are read after the second. The product may restart after each admitted revision.
  const ownerListSort = async (): Promise<NonNullable<OperatorHttpFixture["ownerListSort"]> | { readonly missing: string }> => {
    const revision = run.parameters.operatorHttp?.retainedRevision;
    const streams = Array.isArray(revision?.streams) ? (revision.streams as unknown[]) : undefined;
    if (!(revision && streams && parts.publish && parts.ownerReader)) return { missing: "a retained stream declaration, publish route and owner read credential" };
    const publish = async (cursor: "prior_at" | "current_at") => {
      const version = `sort-${cursor}-${randomUUID()}`;
      const published = await parts.publish?.({ ...revision, declaration_version: version, streams: [...streams, ownerSortStream(cursor)] });
      return admits(published, version) ? version : undefined;
    };
    const priorVersion = await publish("prior_at");
    if (!priorVersion) return { missing: "an accepted prior declaration for the sort witness stream" };
    const opened = [await parts.open("mutable_state"), await parts.open("mutable_state")];
    if (!(opened[0] && opened[1])) return { missing: "two writable fixture instances" };
    // Instances are ordered by their instance id, the order the case expects its two witnesses in.
    const pair: readonly [RecordOperatorFixture, RecordOperatorFixture] = opened[0].instanceId < opened[1].instanceId ? [opened[0], opened[1]] : [opened[1], opened[0]];
    for (const id of Object.keys(OWNER_LIST_SORT_WITNESSES) as (keyof typeof OWNER_LIST_SORT_WITNESSES)[]) {
      const row = sortRow(id);
      const decision = await pair[OWNER_LIST_SORT_WITNESSES[id].instance]?.write({ stream: OWNER_SORT_STREAM, key: id, emitted_at: "2026-01-01T00:00:00Z", data: row });
      if (decision !== "accepted") return { missing: "accepted seeds for each independently chosen row" };
    }
    // One grant per connection: a deployment need not issue one over more than one instance of a stream (Core 1184, 1398).
    const fields = ["id", "prior_at", "current_at"];
    const clients: { readonly given: ResourceGrant; readonly handle: string; readonly opened: Opened }[] = [];
    for (const fixture of pair) {
      const held: Opened = { fixture, stream: OWNER_SORT_STREAM };
      const { given, handle } = await granted(parts, held, fields);
      if (given.issuedGrant === undefined) return { missing: "one historical approved grant for each instance" };
      clients.push({ given, handle, opened: held });
    }
    const currentVersion = await publish("current_at");
    const ownerToken = currentVersion ? await parts.ownerReader() : undefined;
    if (!(currentVersion && ownerToken && clients[0] && clients[1])) return { missing: "the accepted current declaration, owner credential and both historical grants" };
    const ownerOf = (order: "asc" | "desc") =>
      captureList(base, listPath(OWNER_SORT_STREAM), ownerToken, undefined, { limit: OWNER_SORT_LIMIT, order }, CORE_HTTP_VERSION);
    const clientAsc = async ({ given, opened: held }: (typeof clients)[number]) => read(held, given)({ limit: OWNER_SORT_LIMIT, order: "asc" }, CORE_HTTP_VERSION);
    const reads = [await clientAsc(clients[0]), await clientAsc(clients[1])];
    const [ascending, descending] = [await ownerOf("asc"), await ownerOf("desc")];
    if (!(reads[0] && reads[1] && ascending && descending)) return { missing: "both retained client lists and both ordered owner lists" };
    const stamp = (captured: OperatorRead) => ({ ...captured, stream: OWNER_SORT_STREAM });
    return {
      client: {
        grants: [
          { grant: clients[0].given.issuedGrant, asc: stamp(reads[0]) },
          { grant: clients[1].given.issuedGrant, asc: stamp(reads[1]) },
        ],
      },
      currentDeclaration: { sourceId: OPERATOR_SOURCE.id, version: currentVersion, stream: OWNER_SORT_STREAM, cursorField: "current_at", primaryKey: ["id"] },
      instances: [
        { owner: pair[0].instanceId, client: clients[0].handle },
        { owner: pair[1].instanceId, client: clients[1].handle },
      ],
      owner: {
        scope: { sourceId: OPERATOR_SOURCE.id, stream: OWNER_SORT_STREAM, instanceIds: pair.map(({ instanceId }) => instanceId) },
        asc: stamp(ascending),
        desc: stamp(descending),
      },
      priorDeclaration: { sourceId: OPERATOR_SOURCE.id, version: priorVersion, stream: OWNER_SORT_STREAM, cursorField: "prior_at" },
      seededRecords: OWNER_LIST_SORT_WITNESSES,
    };
  };

  let captures: Promise<Pick<OperatorHttpFixture, "oneContract" | "ownerListSort" | "ownerListSortMissing" | "projection" | "recordListTimeWindow" | "retainedGrant">> | undefined;
  const capture = async () => {
    // One owner browser, so the grants are approved one at a time.
    const first = await none(projection());
    const second = await none(oneContract());
    const third = await none(timeWindow());
    const fourth = await none(retainedGrant());
    const fifth = await ownerListSort().catch(() => ({ missing: "the ordered capture did not complete" } as const));
    const sort = "missing" in fifth ? { ownerListSortMissing: fifth.missing } : { ownerListSort: fifth };
    return { ...sort, ...(first && { projection: first }), ...(second && { oneContract: second }), ...(third && { recordListTimeWindow: third }), ...(fourth && { retainedGrant: fourth }) };
  };
  return async () => {
    captures ??= capture();
    return { resourceId: base, ...(browser && { browser }), ...(await captures) };
  };
}

export type { IssuedGrant };
