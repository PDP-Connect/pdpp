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
  /** Empty at seed time: a fixture writes the instants a case names. */
  instants: "legacy_instants",
} as const;

/** The record of the cast's related stream the referring records point at. It is held by the first instance only. */
export const REFERENCE_TARGET = "f2";
export const REFERRING_ID = "referrer-1";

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
export function legacySeedExtra(): SeedExtra {
  const target = { source_id: DEFAULT_SOURCE, stream: DEFAULT_NAMES.streams.related, record_id: REFERENCE_TARGET };
  return {
    streams: [
      { name: LEGACY_STREAMS.ownerOrder, fields: ["id", "current", "previous"], cursorField: "current", requiredFields: ["id"] },
      { name: LEGACY_STREAMS.ownerKeyOrder, fields: ["id", "label"], requiredFields: ["id"] },
      { name: LEGACY_STREAMS.referrers, fields: ["id", "label", "ref"], requiredFields: ["id"] },
      { name: LEGACY_STREAMS.instants, fields: ["id", "event_at"], cursorField: "event_at", requiredFields: ["id"] },
    ],
    rows: [
      ...ORDER_ROWS.map(([instance, id, data]) => ({ stream: LEGACY_STREAMS.ownerOrder, instance, id, data: { id, ...data } })),
      ...KEY_ROWS.map(([instance, id]) => ({ stream: LEGACY_STREAMS.ownerKeyOrder, instance, id, data: { id, label: id } })),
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
