// SPDX-License-Identifier: Apache-2.0

// Normalize already-observed ordinary owner-removal evidence. No operation is issued by this module.
import { createHash } from "node:crypto";
import { disposableAt, type DisposableHandle } from "./vana-ps-operator-log.ts";

export const OWNER_REMOVAL_CASE = "RS-20d/captured-owner-removal-reasons";

const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const named = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 2048;
const time = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(value) && Number.isFinite(Date.parse(value));
const kind = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_.-]{0,63}$/u.test(value);
const field = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z_][a-zA-Z0-9_.-]{0,127}$/u.test(value);

interface Identity {
  readonly base: string;
  readonly buildCommit: string;
  readonly sourceId: string;
  readonly stream: string;
  readonly instance: string;
  readonly recordId: string;
  readonly controlId: string;
}

export const ownerRemovalBinding = (identity: Identity): string => sha(JSON.stringify([
  "pdpp:owner-removal-observation:v1", identity.base, identity.buildCommit, identity.sourceId,
  identity.stream, identity.instance, identity.recordId, identity.controlId,
]));

type Witness = Readonly<{ binding: string; complete: boolean; order: number }>;
type OwnerList = Witness & Readonly<{
  provenance: "owner-query-readback"; status: number; rows: unknown;
}>;
type Delete = Witness & Readonly<{
  provenance: "independent-owner-change"; cause: "deleted"; status: number;
}>;
type Store = Witness & Readonly<{
  provenance: "authoritative-live-store-readback"; access: "outside-product-read-only"; liveKeys: unknown;
}>;
type Tombstones = Witness & Readonly<{
  provenance: "ordinary-owner-tombstone-readback"; status: number; rows: unknown;
}>;
type Narrowing = Witness & Readonly<{
  provenance: "owner-stream-metadata-readback"; status: number; rangeFilterFields: unknown;
}>;

export interface OwnerRemovalCaptureContext extends Identity {
  readonly handle: DisposableHandle;
  readonly before: OwnerList;
  readonly action: Delete;
  readonly after: OwnerList;
  readonly store: Store;
  readonly tombstones: Tombstones;
  readonly ownerQueryNarrowing: Narrowing;
}

function keys(values: unknown): readonly string[] | undefined {
  if (!Array.isArray(values) || values.length > 10000 || !values.every(named)) return undefined;
  return new Set(values).size === values.length ? values.map(sha) : undefined;
}

function listRows(rows: unknown, { stream, instance }: Identity): readonly string[] | undefined {
  if (!Array.isArray(rows) || rows.length > 10000) return undefined;
  const ids: string[] = [];
  for (const row of rows) {
    if (!record(row) || !named(row.instance_id) || !named(row.id) || (row.stream !== undefined && row.stream !== stream)) {
      return undefined;
    }
    if (row.instance_id === instance) ids.push(row.id);
  }
  return keys(ids);
}

function tombstoneRows(rows: unknown, { stream, instance }: Identity) {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 10000) return undefined;
  const allowed = new Set(["id", "instance_id", "stream", "object", "deleted", "removal", "deleted_at", "emitted_at"]);
  const ids = new Set<string>();
  const observed = [];
  for (const row of rows) {
    if (!record(row) || Object.keys(row).some((key) => !allowed.has(key)) ||
        !named(row.id) || row.instance_id !== instance || row.stream !== stream ||
        !kind(row.object) || row.deleted !== true || row.removal !== "deleted" ||
        !time(row.deleted_at) || !time(row.emitted_at) || ids.has(row.id)) return undefined;
    ids.add(row.id);
    observed.push({
      id: sha(row.id), instance_id: sha(instance), stream: sha(stream),
      object: row.object, deleted: row.deleted, removal: row.removal,
      deleted_at: row.deleted_at, emitted_at: row.emitted_at,
    });
  }
  return observed;
}

export function captureOwnerRemoval(context: OwnerRemovalCaptureContext) {
  const { base, handle, buildCommit, sourceId, stream, instance, recordId, controlId,
    before, action, after, store, tombstones, ownerQueryNarrowing: narrowing } = context;
  // An env flag, lookalike handle, or reused listener origin is not disposable authority.
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(base) || Number(base.split(":").pop()) > 65535 ||
      handle.caseId !== OWNER_REMOVAL_CASE || disposableAt(base) !== handle) return undefined;
  if (!/^[a-f0-9]{40}$/u.test(buildCommit) || ![sourceId, stream, instance, recordId, controlId].every(named) ||
      recordId === controlId) return undefined;

  const binding = ownerRemovalBinding(context);
  const stages = [before, action, after, store, tombstones, narrowing];
  if (stages.some((stage, index) => stage.binding !== binding || stage.complete !== true || !Number.isSafeInteger(stage.order) ||
      stage.order <= (stages[index - 1]?.order ?? 0))) return undefined;
  if (before.provenance !== "owner-query-readback" || before.status !== 200 ||
      after.provenance !== "owner-query-readback" || after.status !== 200 ||
      action.provenance !== "independent-owner-change" || action.cause !== "deleted" || action.status !== 204 ||
      store.provenance !== "authoritative-live-store-readback" || store.access !== "outside-product-read-only" ||
      tombstones.provenance !== "ordinary-owner-tombstone-readback" || tombstones.status !== 200 ||
      narrowing.provenance !== "owner-stream-metadata-readback" || narrowing.status !== 200 ||
      !Array.isArray(narrowing.rangeFilterFields) || narrowing.rangeFilterFields.length > 256 ||
      !narrowing.rangeFilterFields.every(field) || new Set(narrowing.rangeFilterFields).size !== narrowing.rangeFilterFields.length) {
    return undefined;
  }

  const beforeIds = listRows(before.rows, context), afterIds = listRows(after.rows, context);
  const liveIds = keys(store.liveKeys), rows = tombstoneRows(tombstones.rows, context);
  const recordDigest = sha(recordId), controlDigest = sha(controlId), instanceDigest = sha(instance);
  if (beforeIds === undefined || !beforeIds.includes(recordDigest) || !beforeIds.includes(controlDigest) ||
      afterIds === undefined || liveIds === undefined || rows === undefined) return undefined;
  const sourceDigest = sha(sourceId), streamDigest = sha(stream);
  const ownerScopeDigest = sha(JSON.stringify(["ordinary-owner", sourceId, stream, instance]));
  const queryDigest = sha(JSON.stringify(["ordinary-owner-list", sourceId, stream, instance]));
  const observed = (stage: Witness, name: string) => ({
    build: buildCommit, sourceDigest, streamDigest, ownerScopeDigest,
    alias: sha(JSON.stringify([binding, name, stage.order])), order: stage.order, complete: true as const,
  });
  const removal = (stage: Witness, name: string) => ({
    ...observed(stage, name), recordDigest, controlDigest, instanceDigest, queryDigest,
  });
  return {
    provenance: "independent-authorized-capture" as const,
    deleted: {
      before: { ...removal(before, "before"), provenance: before.provenance, recordDigests: beforeIds },
      action: { ...removal(action, "delete"), provenance: action.provenance, cause: action.cause, accepted: true },
      after: { ...removal(after, "after"), provenance: after.provenance, recordDigests: afterIds },
      store: { ...removal(store, "store"), provenance: store.provenance, access: store.access, recordDigests: liveIds },
      tombstones: { ...removal(tombstones, "tombstones"), provenance: tombstones.provenance, rows },
    },
    ownerQueryNarrowing: {
      ...observed(narrowing, "metadata"),
      provenance: narrowing.provenance, rangeFilterFields: [...narrowing.rangeFilterFields] as readonly string[],
    },
  };
}
