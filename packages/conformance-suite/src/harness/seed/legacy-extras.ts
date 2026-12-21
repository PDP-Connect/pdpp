// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The extra streams and rows the suite's own record fixtures need beside the cast (the fixtures that cases which read
// a sparse record, one stored instance, an owner list order, a stored reference or an exact instant ask for). The suite
// decides the shapes here; a product's kit declares none of them. They go into the product through the same declaration
// and ingest routes as the cast, and each is read back before a fixture relies on it (`seedResourceCast`, `extra`).

import { DEFAULT_SOURCE } from "../client-selection.ts";
import { compareCodePoints } from "../record-order.ts";
import { CODE_POINT_KEYS, DEFAULT_NAMES } from "../standins/resources-data.ts";
import type { SeedExtra } from "./cast-seed.ts";

/** The names of the streams the fixtures add, so a fixture and the seed cannot drift apart. */
export const LEGACY_STREAMS = {
  /** An owner list ordered by a date-time cursor field, with ties, a null, an absent value and an invalid one. */
  ownerOrder: "legacy_owner_order",
  /** An owner list of a stream with no cursor field, ordered by instance and then key. */
  ownerKeyOrder: "legacy_owner_key_order",
  /** Records whose `ref` field points at a record of the cast's related stream. */
  referrers: "legacy_referrers",
  /** The record the referring records point at: held by the first instance only, with a date-time the lookup grants bound. */
  referenceTargets: "legacy_reference_targets",
  /** Empty at seed time: a fixture writes the instants a case names. */
  instants: "legacy_instants",
  /** One record with a granted field and two fields no grant covers (generated `pdpp_fixture_` names). */
  fieldRefusal: "legacy_field_refusal",
  /** Records that refer to blobs: in a granted field, in a field a projection leaves out, and outside a time window. */
  blobs: "legacy_blobs",
  /** A record in a stream the blob grants leave out, with its own blob. */
  blobsOutside: "legacy_blobs_outside",
  /** Records only the owner-delete cases touch: each is declared disposable, so a case may remove one. */
  disposable: "legacy_disposable",
  /** A second stream of disposable records: the cursor cases change only the stream, so they need another stream the same grant or owner scope covers. */
  disposableOther: "legacy_disposable_other",
  /** A stream whose primary key is two string fields: the owner schema rule on a compound key (RS-14) reads its declaration, and the compound-key encoding rule (RS-1) reads its one record. */
  compoundKey: "legacy_compound_key",
} as const;

/** The compound-key stream's one record: its key is the two components, and the product serves it as their canonical JSON array. */
export const COMPOUND_KEY_RECORD = { owner_id: "owner-1", item_id: "item-1" } as const;
export const COMPOUND_KEY_ID = JSON.stringify([COMPOUND_KEY_RECORD.owner_id, COMPOUND_KEY_RECORD.item_id]);

/** Streams empty at seed time that a fixture may write to later in the run: an owner listing may name them once it has. */
export const ON_DEMAND_STREAMS: ReadonlySet<string> = new Set([LEGACY_STREAMS.instants]);
/** The streams whose every record the suite declares disposable (`SeededStream.disposableOwnerRecords`). */
export const DISPOSABLE_STREAMS: ReadonlySet<string> = new Set([LEGACY_STREAMS.disposable, LEGACY_STREAMS.disposableOther]);
/** The disposable stream's records: enough to delete one and still list, with distinct instants. */
/** The one view the disposable stream's declaration publishes: the label, without the note. */
export const DISPOSABLE_VIEW = { id: "label", label: "Disposable label", fields: ["id", "label"] } as const;
export const DISPOSABLE_OTHER_IDS = ["other_1", "other_2", "other_3"] as const;
export const DISPOSABLE_IDS = ["disp_1", "disp_2", "disp_3", "disp_4", "disp_5", "disp_6"] as const;

export const FIELD_REFUSAL = {
  denied: ["pdpp_fixture_denied_a", "pdpp_fixture_denied_b"],
  granted: "pdpp_fixture_granted",
  recordId: "field-refusal-1",
} as const;

/** The blob fixtures' records, and the window that leaves the late one out. */
export const BLOB_RECORDS = {
  late: "blob-late",
  main: "blob-main",
  outside: "blob-outside",
  window: { field: "at", from: "2026-01-01T00:00:00Z", to: "2026-03-01T00:00:00Z" },
} as const;
const PENDING = { blob_id: "pending", mime_type: "text/plain", size_bytes: 1, sha256: "0".repeat(64) };

/** The record of `LEGACY_STREAMS.referenceTargets` the referring records point at. It is held by the first instance only. */
export const REFERENCE_TARGET = "f2";
/** Its stored instant, and the two bounds that straddle it by one second: the lookup grants end just after and just before it. */
export const REFERENCE_TARGET_DATA = { id: REFERENCE_TARGET, label: "Reference target", event_at: "2026-04-03T19:00:00-05:00" } as const;
export const REFERENCE_UNTIL = { includes: "2026-04-04T00:00:01Z", excludes: "2026-04-04T00:00:00Z" } as const;
export const REFERRING_ID = "referrer-1";
/**
 * A second visible row of the referring stream, held by the first instance only. A client list reads in descending key
 * order by default (Core 2612), so this larger key takes a one-row first page and leaves the referring row on the second.
 */
export const REFERRING_FILLER_ID = "referrer-2";

const HIGH = "2026-06-02T00:00:00Z";
const TIED = "2026-06-01T00:00:00Z";

/** The ordered stream's rows: `[instance, id, data]`. Neither the null, the absent value nor the invalid one is a valid instant. */
type Role = "first" | "second";
type OrderRow = readonly [Role, string, Readonly<Record<string, unknown>>];

export const ORDER_ROWS: readonly OrderRow[] = [
  ["first", "a-high", { current: HIGH, previous: TIED }],
  ["first", "b-tie", { current: TIED, previous: HIGH }],
  ["first", "d-tie", { current: TIED, previous: HIGH }],
  ["second", "c-tie", { current: TIED, previous: HIGH }],
  ["first", "e-null", { current: null }],
  ["first", "f-absent", {}],
  ["first", "g-invalid", { current: "2026-02-30T00:00:00Z" }],
];

/** The key-only stream's keys: one held by both instances, one beside it in each, and the two keys that order differently by code point and by code unit. */
export const KEY_ROWS = [
  ["first", "key-z"],
  ["second", "key-a"],
  ...(["first", "second"] as const).flatMap((instance) => [
    [instance, "key-shared"] as const,
    [instance, CODE_POINT_KEYS.bmp] as const,
    [instance, CODE_POINT_KEYS.supplementary] as const,
  ]),
] as const;

/** What `seedResourceCast({ extra })` is given for the fixtures in `legacy-fixtures.ts`. */
export function legacySeedExtra(referenceSourceId = DEFAULT_SOURCE): SeedExtra {
  const target = { source_id: referenceSourceId, stream: LEGACY_STREAMS.referenceTargets, record_id: REFERENCE_TARGET };
  return {
    streams: [
      { name: LEGACY_STREAMS.ownerOrder, fields: ["id", "current", "previous"], cursorField: "current", requiredFields: ["id"] },
      {
        name: LEGACY_STREAMS.compoundKey,
        fields: ["owner_id", "item_id"],
        primaryKey: ["owner_id", "item_id"],
        requiredFields: ["owner_id", "item_id"],
      },
      { name: LEGACY_STREAMS.ownerKeyOrder, fields: ["id", "label"], requiredFields: ["id"] },
      { name: LEGACY_STREAMS.referrers, fields: ["id", "label", "ref"], requiredFields: ["id"] },
      {
        name: LEGACY_STREAMS.referenceTargets,
        fields: ["id", "label", "event_at"],
        consentTime: { field: "event_at", type: "date-time" },
        requiredFields: ["id"],
      },
      { name: LEGACY_STREAMS.instants, fields: ["id", "event_at"], cursorField: "event_at", requiredFields: ["id"] },
      { name: LEGACY_STREAMS.fieldRefusal, fields: ["id", FIELD_REFUSAL.granted, ...FIELD_REFUSAL.denied], requiredFields: ["id"] },
      {
        name: LEGACY_STREAMS.blobs,
        fields: ["id", "at", "blob_ref", "hidden_ref"],
        cursorField: "at",
        consentTime: { field: "at", type: "date-time" },
        requiredFields: ["id"],
      },
      { name: LEGACY_STREAMS.blobsOutside, fields: ["id", "blob_ref"], requiredFields: ["id"] },
      {
        name: LEGACY_STREAMS.disposable,
        // Two writable string fields beside the cursor, and a view of one of them: what the owner sync eligibility rule changes
        // inside and outside a projection (RS-7).
        fields: ["id", "label", "note", "at"],
        cursorField: "at",
        consentTime: { field: "at", type: "date-time" },
        requiredFields: ["id"],
      },
      {
        name: LEGACY_STREAMS.disposableOther,
        fields: ["id", "label", "note", "at"],
        cursorField: "at",
        consentTime: { field: "at", type: "date-time" },
        requiredFields: ["id"],
      },
    ],
    blobs: [
      { stream: LEGACY_STREAMS.blobs, instance: "first", id: BLOB_RECORDS.main, field: "blob_ref", contentType: "text/plain", text: "legacy blob: granted\n" },
      { stream: LEGACY_STREAMS.blobs, instance: "first", id: BLOB_RECORDS.main, field: "hidden_ref", contentType: "text/plain", text: "legacy blob: left out of the projection\n" },
      { stream: LEGACY_STREAMS.blobs, instance: "first", id: BLOB_RECORDS.late, field: "blob_ref", contentType: "text/plain", text: "legacy blob: outside the window\n" },
      { stream: LEGACY_STREAMS.blobsOutside, instance: "first", id: BLOB_RECORDS.outside, field: "blob_ref", contentType: "text/plain", text: "legacy blob: outside the grant\n" },
    ],
    rows: [
      { stream: LEGACY_STREAMS.compoundKey, instance: "first" as const, id: COMPOUND_KEY_ID, data: { ...COMPOUND_KEY_RECORD } },
      ...DISPOSABLE_IDS.map((id, at) => ({
        stream: LEGACY_STREAMS.disposable,
        instance: "first" as const,
        id,
        data: { id, label: `Disposable ${at + 1}`, note: `Note ${at + 1}`, at: `2026-04-0${at + 1}T00:00:00Z` },
      })),
      ...DISPOSABLE_OTHER_IDS.map((id, at) => ({
        stream: LEGACY_STREAMS.disposableOther,
        instance: "first" as const,
        id,
        data: { id, label: `Other ${at + 1}`, note: `Other note ${at + 1}`, at: `2026-05-0${at + 1}T00:00:00Z` },
      })),
      ...ORDER_ROWS.map(([instance, id, data]) => ({ stream: LEGACY_STREAMS.ownerOrder, instance, id, data: { id, ...data } })),
      ...KEY_ROWS.map(([instance, id]) => ({ stream: LEGACY_STREAMS.ownerKeyOrder, instance, id, data: { id, label: id } })),
      {
        stream: LEGACY_STREAMS.fieldRefusal,
        instance: "first" as const,
        id: FIELD_REFUSAL.recordId,
        data: { id: FIELD_REFUSAL.recordId, [FIELD_REFUSAL.granted]: "granted-value", [FIELD_REFUSAL.denied[0]]: "denied-value-a", [FIELD_REFUSAL.denied[1]]: "denied-value-b" },
      },
      {
        stream: LEGACY_STREAMS.blobs,
        instance: "first" as const,
        id: BLOB_RECORDS.main,
        data: { id: BLOB_RECORDS.main, at: "2026-02-01T00:00:00Z", blob_ref: PENDING, hidden_ref: PENDING },
      },
      {
        stream: LEGACY_STREAMS.blobs,
        instance: "first" as const,
        id: BLOB_RECORDS.late,
        data: { id: BLOB_RECORDS.late, at: "2026-09-01T00:00:00Z", blob_ref: PENDING },
      },
      { stream: LEGACY_STREAMS.blobsOutside, instance: "first" as const, id: BLOB_RECORDS.outside, data: { id: BLOB_RECORDS.outside, blob_ref: PENDING } },
      { stream: LEGACY_STREAMS.referenceTargets, instance: "first" as const, id: REFERENCE_TARGET, data: { ...REFERENCE_TARGET_DATA } },
      { stream: LEGACY_STREAMS.referrers, instance: "first" as const, id: REFERRING_FILLER_ID, data: { id: REFERRING_FILLER_ID, label: "Filler record" } },
      // The same record is held by both instances; only the first holds what it points at.
      ...(["first", "second"] as const).map((instance) => ({
        stream: LEGACY_STREAMS.referrers,
        instance,
        id: REFERRING_ID,
        data: { id: REFERRING_ID, label: "Referring record", ref: target },
      })),
    ],
  };
}

/** The owner list order the rows above must come back in, by the handles the product gave the two instances. */
export function expectedOwnerOrders(instances: { readonly first: string; readonly second: string }, multiInstance: boolean) {
  const held = ORDER_ROWS.filter(([role]) => multiInstance || role === "first");
  const instantOf = ([, , data]: OrderRow) => (data.current === HIGH || data.current === TIED ? data.current : undefined);
  const valid = held.filter((row) => instantOf(row) !== undefined);
  const tail = held.filter((row) => instantOf(row) === undefined);
  const label = (row: OrderRow) => `${instances[row[0]]}/${row[1]}`;
  const byKey = (a: OrderRow, b: OrderRow) => compareCodePoints(instances[a[0]], instances[b[0]]) || compareCodePoints(a[1], b[1]);
  const when = (row: OrderRow) => instantOf(row) ?? "";
  const ascending = [...valid].sort((a, b) => compareCodePoints(when(a), when(b)) || byKey(a, b));
  const descending = [...valid].sort((a, b) => compareCodePoints(when(b), when(a)) || byKey(b, a));
  const tailAscending = [...tail].sort(byKey);
  const keys = KEY_ROWS.filter(([role]) => multiInstance || role === "first");
  return {
    ascending: [...ascending, ...tailAscending].map(label),
    descending: [...descending, ...[...tailAscending].reverse()].map(label),
    keyOnlyDescending: keys
      .map(([role, id]) => [instances[role], id] as const)
      .toSorted(([a, x], [b, y]) => compareCodePoints(b, a) || compareCodePoints(y, x))
      .map(([instance, id]) => `${instance}/${id}`),
    // The records the seed must have read back for these lists to be the whole story.
    ownerOrderIds: held.map((row) => `${row[0]}/${LEGACY_STREAMS.ownerOrder}/${row[1]}`),
    keyOrderIds: keys.map(([role, id]) => `${role}/${LEGACY_STREAMS.ownerKeyOrder}/${id}`),
  };
}
