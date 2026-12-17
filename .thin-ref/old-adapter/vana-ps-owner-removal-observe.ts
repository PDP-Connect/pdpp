// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The observer for the owner-removal receipt (RS-20d, 8.14-3). On the disposable server only, it does what the owner does
// through ordinary routes and reads the result back three ways, then hands the stages to the assembler
// (vana-ps-owner-removal.ts), which turns them into digests:
//   1. the owner's own list of the stream, before and after;
//   2. the owner's DELETE of one record (the product's ordinary owner exit path: DELETE /v1/streams/{stream}/records/{id});
//   3. the live set of the server's own record store, read from outside the product with the file opened read-only;
//   4. the owner's changes_since session that spans the delete, which carries the ordinary tombstone;
//   5. the owner's stream metadata, which says whether any owner range filter exists.
// A step the product answers unexpectedly returns undefined; a receipt is never partial or invented.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { captureOwnerRemoval, OWNER_REMOVAL_CASE, ownerRemovalBinding, type OwnerRemovalCaptureContext } from "./vana-ps-owner-removal.ts";
import { disposableAt, type DisposableHandle } from "./vana-ps-operator-log.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export interface OwnerRemovalObservation {
  readonly base: string;
  readonly http: Fetch;
  readonly ownerToken: string;
  readonly handle: DisposableHandle;
  readonly buildCommit: string;
  readonly sourceId: string;
  readonly stream: string;
  readonly instance: string;
  readonly recordId: string;
  readonly controlId: string;
}

const STORE_FILE = "index.db";

/** The live (not deleted) record keys of one stream of one instance, from the server's own store, opened read-only. */
export function readLiveKeys(stateDir: string, instance: string, stream: string): string[] | undefined {
  const path = join(stateDir, STORE_FILE);
  if (!existsSync(path)) return undefined;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db
      .prepare("SELECT record_key FROM pdpp_records WHERE instance = ? AND stream = ? AND deleted = 0")
      .all(instance, stream) as { record_key: string }[];
    return rows.map((row) => row.record_key);
  } finally {
    db.close();
  }
}

const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** Every page of an owner read; `status` is the first page's. */
async function pages(http: Fetch, url: URL, token: string): Promise<{ status: number; rows: unknown[]; checkpoint?: string } | undefined> {
  const rows: unknown[] = [];
  let status = 0;
  let checkpoint: string | undefined;
  for (let page = 0; page < 200; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are read in order
    const response = await http(url, { headers: { authorization: `Bearer ${token}` } });
    if (page === 0) status = response.status;
    if (response.status !== 200) return { status: response.status, rows };
    const body = object(await response.json().catch(() => undefined));
    if (!Array.isArray(body.data)) return undefined;
    rows.push(...body.data);
    if (body.has_more !== true) {
      if (typeof body.next_changes_since === "string") checkpoint = body.next_changes_since;
      return { status, rows, ...(checkpoint ? { checkpoint } : {}) };
    }
    if (typeof body.next_cursor !== "string") return undefined;
    url.searchParams.set("cursor", body.next_cursor);
  }
  return undefined;
}

export async function observeOwnerRemoval(c: OwnerRemovalObservation) {
  const { base, http, ownerToken, handle, stream, instance, recordId, controlId } = c;
  const stateDir = handle.stateDir;
  // Before any request: only the throwaway server the launcher opened for this case may be deleted from.
  if (!stateDir || handle.caseId !== OWNER_REMOVAL_CASE || disposableAt(base) !== handle) return undefined;
  const listUrl = (extra: Record<string, string> = {}) => {
    const url = new URL(`${base}/v1/streams/${encodeURIComponent(stream)}/records`);
    url.searchParams.set("limit", "100");
    for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
    return url;
  };
  let order = 0;
  const stage = () => ({ binding: "", complete: true, order: (order += 1) });
  const before = await pages(http, listUrl(), ownerToken);
  const opening = await pages(http, listUrl({ changes_since: "beginning" }), ownerToken);
  if (before?.status !== 200 || opening?.status !== 200 || opening.checkpoint === undefined) return undefined;
  const beforeStage = { ...stage(), provenance: "owner-query-readback" as const, status: before.status, rows: before.rows };

  const deleteUrl = `${base}/v1/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(recordId)}?${new URLSearchParams({ instance_id: instance })}`;
  const deleted = await http(deleteUrl, { method: "DELETE", headers: { authorization: `Bearer ${ownerToken}` } });
  const actionStage = { ...stage(), provenance: "independent-owner-change" as const, cause: "deleted" as const, status: deleted.status };

  const after = await pages(http, listUrl(), ownerToken);
  if (after?.status !== 200) return undefined;
  const afterStage = { ...stage(), provenance: "owner-query-readback" as const, status: after.status, rows: after.rows };

  const live = readLiveKeys(stateDir, instance, stream);
  if (live === undefined) return undefined;
  const storeStage = { ...stage(), provenance: "authoritative-live-store-readback" as const, access: "outside-product-read-only" as const, liveKeys: live };

  const resumed = await pages(http, listUrl({ changes_since: opening.checkpoint }), ownerToken);
  if (resumed?.status !== 200) return undefined;
  const tombstoneStage = { ...stage(), provenance: "ordinary-owner-tombstone-readback" as const, status: resumed.status, rows: resumed.rows };

  const metadata = await http(`${base}/v1/streams/${encodeURIComponent(stream)}`, { headers: { authorization: `Bearer ${ownerToken}` } });
  const declared = object(await metadata.json().catch(() => undefined));
  // The metadata must have decoded as a stream description (a body that names the stream or its schema); an unreadable
  // answer is not "no filters". Core 2241: owner range filters exist only for fields the stream declares, so a description
  // with no range_filters member declares none.
  if (metadata.status !== 200 || !["name", "stream", "schema", "primary_key", "cursor_field"].some((key) => key in declared)) return undefined;
  const ranges = object(object(declared.query).range_filters);
  const declaredFields = Object.entries(ranges).filter(([, operators]) => Array.isArray(operators) && operators.length > 0);
  // Core 2241 offers owner range filters on current-capability reads and 2588 makes them optional. The field counts as one
  // the owner can narrow a sync query by only when the product also serves it on an owner `changes_since` read; the
  // product answers its own invalid_request there, so a record cannot leave an owner sync query by any ordinary change.
  const rangeFilterFields: string[] = [];
  for (const [field, operators] of declaredFields) {
    // biome-ignore lint/performance/noAwaitInLoops: one probe per declared field, in declaration order
    const probe = await http(
      listUrl({ [`filter[${field}][${String((operators as unknown[])[0])}]`]: "2026-01-01T00:00:00Z", changes_since: "beginning", limit: "1" }),
      { headers: { authorization: `Bearer ${ownerToken}` } }
    );
    if (probe.status === 200) rangeFilterFields.push(field);
  }
  const narrowingStage = { ...stage(), provenance: "owner-stream-metadata-readback" as const, status: metadata.status, rangeFilterFields };

  const identity = { base, buildCommit: c.buildCommit, sourceId: c.sourceId, stream, instance, recordId, controlId };
  // The binding names the exact request identity; the assembler recomputes it and refuses a stage that carries another.
  const binding = ownerRemovalBinding(identity);
  const bound = <T extends { binding: string }>(value: T): T => ({ ...value, binding });
  const context: OwnerRemovalCaptureContext = {
    ...identity,
    handle,
    before: bound(beforeStage),
    action: bound(actionStage),
    after: bound(afterStage),
    store: bound(storeStage),
    tombstones: bound(tombstoneStage),
    ownerQueryNarrowing: bound(narrowingStage),
  };
  return captureOwnerRemoval(context);
}
