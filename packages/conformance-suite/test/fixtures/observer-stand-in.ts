// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A small product for the suite's observers (src/harness/observers). It serves one stream of records, one blob, the
// record reads the lookup-order wire half sends, session tokens and a version-selecting stream list. Each fault changes
// one behaviour, so a twin shows that its observer can fail. Names are invented; nothing here is a real product's.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { closeLoopback, listenLoopback } from "../../src/harness/loopback.ts";
import type { ObserverContext } from "../../src/harness/observers/context.ts";
import type { ResourceGrant, ResourcesFamily } from "../../src/harness/families/resources.ts";
import { DEFAULT_NAMES, resourceData } from "../../src/harness/standins/resources-data.ts";

export type Fault =
  | "clean"
  /** A range request is answered with the whole blob. */
  | "range-ignored"
  /** The 206 carries other bytes than the range asked for. */
  | "range-wrong-bytes"
  | "no-accept-ranges"
  /** Both the whole read and the range read return the same corrupted blob. */
  | "blob-corrupt"
  | "blob-requires-instance"
  /** Tokens carry the store revision, so a change outside the scope moves them. */
  | "revision-token"
  /** A filtered read of an absent record looks the record up first. */
  | "lookup-first"
  /** The filter is not refused at all on a held record. */
  | "filter-served"
  /** A third contract is served that the owner did not approve. */
  | "serves-unapproved"
  /** The document served for the compatible contract is not the approved one. */
  | "wrong-document"
  /** The second approved contract is answered under the first one's identifier. */
  | "substitutes";

export const OWNER = "owner-full";
export const NARROW = "owner-narrow";
export const CLIENT = "client-token";
const data = resourceData(DEFAULT_NAMES);
export const CAST = data.cast;
export const BLOB = data.blob;
export const VERSIONS = { compatible: "0.1", incompatible: "2026-12-01" } as const;
const documents: Record<string, string> = {
  "0.1": "contract document, compatible revision\n",
  "2026-12-01": "contract document, incompatible revision\n",
  "0.2": "an unapproved contract\n",
};
export const documentDigest = (version: string) => createHash("sha256").update(documents[version] ?? "").digest("hex");

export interface ObserverStandIn {
  readonly origin: string;
  readonly writes: Array<{ readonly id: string; readonly data: Record<string, unknown> }>;
  readonly grants: { count: number };
  close: () => Promise<void>;
  context: (overrides?: Partial<ObserverContext>, omit?: readonly (keyof ObserverContext)[]) => ObserverContext;
}

export async function observerStandIn(fault: Fault = "clean"): Promise<ObserverStandIn> {
  const records = new Map<string, { title: string; body: string }>(
    [CAST.records.shared, "n2", "n3", "n4"].map((id) => [id, { title: `Title ${id}`, body: `Body ${id}` }])
  );
  let revision = 0;
  const writes: ObserverStandIn["writes"] = [];
  const grants = { count: 0 };
  const token = () => (fault === "revision-token" ? `rev-${String(revision).padStart(8, "0")}` : randomBytes(12).toString("base64url"));
  const supported = new Set<string>(["0.1", "2026-12-01", ...(fault === "serves-unapproved" ? ["0.2"] : [])]);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    const bearer = (request.headers.authorization ?? "").replace("Bearer ", "");
    const owner = bearer === OWNER;
    const row = (id: string, full: boolean) => {
      const stored = records.get(id) as { title: string; body: string };
      return { id, instance_id: DEFAULT_NAMES.instances.first, data: { id, title: stored.title, ...(full && { body: stored.body }) } };
    };
    const list = (query: URLSearchParams) => {
      const ids = [...records.keys()];
      if (query.get("changes_since") === "beginning") {
        return json(200, { object: "list", has_more: false, data: ids.map((id) => row(id, owner)), next_changes_since: token() });
      }
      if (query.get("changes_since")) {
        return json(200, { object: "list", has_more: false, data: [], next_changes_since: token() });
      }
      const limit = Number(query.get("limit") ?? "100");
      return json(200, { object: "list", has_more: ids.length > limit, data: ids.slice(0, limit).map((id) => row(id, owner)), ...(ids.length > limit && { next_cursor: token() }) });
    };
    const notFound = () => json(404, { error: { type: "not_found_error", code: "not_found" } });
    const blob = /^\/v1\/blobs\/(?<id>[^/]+)$/u.exec(url.pathname)?.groups?.id;
    if (blob) {
      if (fault === "blob-requires-instance" && url.searchParams.get("instance_id") !== DEFAULT_NAMES.instances.first) {
        return response.writeHead(400).end();
      }
      if (bearer !== OWNER || blob !== BLOB.id) {
        return notFound();
      }
      const bytes = Buffer.from(fault === "blob-corrupt" ? Buffer.from(BLOB.bytes).map((byte, index) => (index === 3 ? (byte === 0 ? 1 : byte - 1) : byte)) : BLOB.bytes);
      const headers: Record<string, string> = { "content-type": BLOB.contentType, ...(fault !== "no-accept-ranges" && { "accept-ranges": "bytes" }) };
      const match = /^bytes=(\d+)-(\d+)$/u.exec(request.headers.range ?? "");
      if (!match || fault === "range-ignored") {
        return response.writeHead(200, headers).end(bytes);
      }
      const [first, last] = [Number(match[1]), Number(match[2])];
      const slice = fault === "range-wrong-bytes" ? bytes.subarray(first + 1, last + 2) : bytes.subarray(first, last + 1);
      return response.writeHead(206, { ...headers, "content-range": `bytes ${first}-${last}/${bytes.length}` }).end(slice);
    }
    const contract = /^\/v1\/contracts\/(?<version>[^/]+)$/u.exec(url.pathname)?.groups?.version;
    if (contract) {
      const served = fault === "wrong-document" && contract === "0.1" ? "a different contract document\n" : documents[contract];
      return served && supported.has(contract) ? response.writeHead(200, { "content-type": "text/plain" }).end(served) : notFound();
    }
    if (url.pathname === "/v1/streams") {
      const asked = request.headers["pdpp-version"];
      const version = typeof asked === "string" ? asked : "0.1";
      if (!supported.has(version)) {
        return json(400, { error: { type: "invalid_request_error", code: "unsupported_version", param: "PDPP-Version" } });
      }
      const selected = fault === "substitutes" && version === "2026-12-01" ? "0.1" : version;
      return json(200, { object: "list", has_more: false, data: [] }, { "PDPP-Version": selected });
    }
    const detail = /^\/v1\/streams\/notes\/records\/(?<id>[^/]+)$/u.exec(url.pathname)?.groups?.id;
    if (detail) {
      const id = decodeURIComponent(detail);
      const filtered = [...url.searchParams.keys()].some((name) => name.startsWith("filter["));
      const held = records.has(id);
      if (filtered && fault !== "filter-served" && !(fault === "lookup-first" && !held)) {
        return json(400, { error: { type: "invalid_request_error", code: "invalid_request" } });
      }
      return held ? json(200, { object: "record", ...row(id, owner) }) : notFound();
    }
    if (url.pathname === "/v1/streams/notes/records") {
      return list(url.searchParams);
    }
    return notFound();
  });
  const address = await listenLoopback(server);
  const origin = `http://127.0.0.1:${address.port}`;
  const fixture = {
    blobs: [{ bytes: BLOB.bytes, contentType: BLOB.contentType, id: BLOB.id, instanceId: DEFAULT_NAMES.instances.first, recordId: CAST.records.blobbed }],
    cast: CAST,
    sourceId: "fixture-source",
    streams: [],
    storedInstances: [DEFAULT_NAMES.instances.first],
    ownerQuery: { view: "v", pageCursor: { equivalentView: "v", narrowerScope: { token: NARROW, excludedInstance: DEFAULT_NAMES.instances.second } } },
  } as unknown as ResourcesFamily["fixture"];
  return {
    origin,
    writes,
    grants,
    close: () => closeLoopback(server),
    context: (overrides = {}, omit = []) => {
      const context: ObserverContext = {
      queryBase: `${origin}/v1`,
      fixture,
      ownerToken: OWNER,
      ownerReadScope: {},
      grant: async () => {
        grants.count += 1;
        return { grantId: "g", token: CLIENT } as unknown as ResourceGrant;
      },
      write: async (change) => {
        if (change.kind !== "patch") {
          throw new Error("this stand-in takes patches only");
        }
        revision += 1;
        const stored = records.get(change.id);
        if (stored) {
          Object.assign(stored, change.data);
        }
        writes.push({ id: change.id, data: { ...change.data } });
      },
      ...overrides,
    };
      return Object.fromEntries(Object.entries(context).filter(([name]) => !omit.includes(name as keyof ObserverContext))) as unknown as ObserverContext;
    },
  };
}
