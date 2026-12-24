// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { ClientFixtureBlob, ClientFixtureRecord } from "../client-resources.ts";
import type { ClientFixtureSource } from "../client-selection.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceCast, ResourceStreamFixture } from "../families/resources.ts";

export const INTERNAL_SUBJECT_ID = "subject-of-the-owner";
export const SOURCE_ID = DEFAULT_SOURCE;

const BLOB_BYTES = Buffer.from("PDPP resource blob\n");
const blobRef = (blobId: string, contentType: string) => ({
  blob_id: blobId,
  mime_type: contentType,
  size_bytes: BLOB_BYTES.length,
  sha256: createHash("sha256").update(BLOB_BYTES).digest("hex"),
});

/** The identities the stand-in seeds. Another set is the same store under other names. */
export interface ResourceNames {
  readonly instances: ResourceCast["instances"];
  readonly records: ResourceCast["records"];
  readonly streams: ResourceCast["streams"] & { readonly days: string; readonly moments: string };
  readonly titles: ResourceCast["titles"];
}

export const DEFAULT_NAMES: ResourceNames = {
  instances: { first: "inst-a", second: "inst-b", absent: "inst-zzz" },
  records: {
    shared: "n1",
    blobbed: "n2",
    deletable: "n3",
    nullTime: "n4",
    invalidTime: "n5",
    secondOnly: "n6",
    added: "n7",
    absent: "nope",
  },
  streams: { primary: "notes", related: "folders", unrelated: "tags", moments: "moments", days: "days" },
  titles: { sharedFirst: "Alpha", sharedSecond: "Alpha Quebec" },
};

/** Two keys that differ only where code point order and UTF-16 code unit order disagree. */
export const CODE_POINT_KEYS = { bmp: "cp-\uFF5E", supplementary: "cp-\u{10000}" } as const;

/** What a stream's declaration publishes beyond its schema: query power, views and relations (Core, Source declaration). */
export interface DeclaredCapabilities {
  readonly query: Readonly<Record<string, unknown>>;
  readonly relationships: readonly Readonly<Record<string, unknown>>[];
  readonly views: readonly Readonly<Record<string, unknown>>[];
}

export interface ResourceData {
  readonly blob: ClientFixtureBlob;
  readonly cast: ResourceCast;
  /** By stream name. Every stream the suite declares has an entry; the containers are empty where it declares nothing. */
  readonly declared: Readonly<Record<string, DeclaredCapabilities>>;
  /** The id of the view the primary stream's declaration publishes: its fields are the id and the title. */
  readonly ownerView: string;
  /** A second name for the owner view: the same explicit field set under another id. */
  readonly equivalentView: string;
  /** The parent, relations and related records of the owner-expansion cases, as the cases read them (`OwnerQueryFixture.expansion`). */
  readonly expansion: {
    readonly stream: string;
    readonly parent: string;
    readonly many: string;
    readonly one: string;
    readonly structuralOnly: string;
    readonly undeclared: string;
    readonly sameInstance: readonly string[];
    readonly otherInstance: string;
    readonly outsideScope: readonly string[];
  };
  initialRecords: () => ClientFixtureRecord[];
  readonly sources: readonly ClientFixtureSource[];
  readonly streamFixtures: readonly ResourceStreamFixture[];
}

/** The stand-in's declaration, records, blob and the cast the cases read, under the given names. */
export function resourceData(
  names: ResourceNames = DEFAULT_NAMES,
  sourceId = SOURCE_ID,
  referenceSourceId = sourceId,
): ResourceData {
  const ref = (stream: string, id: string) => ({ source_id: referenceSourceId, stream, record_id: id });
  const { instances, records, streams, titles } = names;
  const both = [instances.first, instances.second];
  const blob = {
    sourceId,
    instanceId: instances.first,
    id: "blob-a",
    contentType: "text/plain",
    bytes: BLOB_BYTES,
  } satisfies ClientFixtureBlob;
  const key = (instance: string, id: string) => `${instance}/${id}`;
  const streamFixtures: readonly ResourceStreamFixture[] = [
    {
      name: streams.primary,
      fields: ["id", "title", "body", "created_at", "blob_ref", "folder"],
      requiredFields: ["id"],
      instanceIds: both,
      consentTime: { field: "created_at", type: "date-time" },
      references: { folder: streams.related },
    },
    // `note_id` is the foreign key of the primary stream's declared has-many relation to this stream: a field of this
    // (the related) stream that holds the id of the primary stream's record (Core, Relationships).
    // `single_note_id` is the foreign key of the has-one relation, set on one record per parent.
    { name: streams.related, fields: ["id", "name", "note_id", "single_note_id"], requiredFields: ["id"], instanceIds: both },
    { name: streams.unrelated, fields: ["id", "label"], requiredFields: ["id"], instanceIds: [instances.first] },
    {
      name: streams.moments,
      fields: ["id", "at"],
      requiredFields: ["id"],
      instanceIds: [instances.first],
      consentTime: { field: "at", type: "date-time" },
    },
    {
      name: streams.days,
      fields: ["id", "day"],
      requiredFields: ["id"],
      instanceIds: [instances.first],
      consentTime: { field: "day", type: "date" },
    },
  ];
  const sources: readonly ClientFixtureSource[] = [
    {
      id: sourceId,
      kind: "connector",
      version: "1",
      streams: streamFixtures.map(({ references: _references, ...stream }) =>
        stream.name === streams.primary
          ? { ...stream, cursorField: "created_at", defaultViewFields: ["id", "title"], resourceRefFields: ["folder"] }
          : stream
      ),
    },
  ];
  const note = (
    instance: string,
    id: string,
    title: string,
    createdAt: unknown,
    extra: Record<string, unknown> = {}
  ): ClientFixtureRecord => ({
    sourceId,
    stream: streams.primary,
    instance_id: instance,
    id,
    data: { id, title, body: `body of ${title}`, created_at: createdAt, ...extra },
  });
  const simple = (
    stream: string,
    instance: string,
    id: string,
    label: string | null,
    field: string
  ): ClientFixtureRecord => ({
    sourceId,
    stream,
    instance_id: instance,
    id,
    data: { id, [field]: label },
  });
  const folder = (instance: string, id: string, name: string, noteId: string, single = false): ClientFixtureRecord => ({
    sourceId,
    stream: streams.related,
    instance_id: instance,
    id,
    data: { id, name, note_id: noteId, ...(single && { single_note_id: noteId }) },
  });
  const ownerView = "title";
  const equivalentView = "title-alias";
  const none: DeclaredCapabilities = { query: {}, relationships: [], views: [] };
  // A stream with a consent-time field declares range filters over it, so a typed range (date or date-time) has a
  // declaration to be tested against. The primary stream's own declaration follows.
  const declared: Record<string, DeclaredCapabilities> = Object.fromEntries(
    streamFixtures.map(({ name, consentTime }) => [
      name,
      consentTime ? { ...none, query: { range_filters: { [consentTime.field]: ["gte", "gt", "lte", "lt"] } } } : none,
    ])
  );
  declared[streams.primary] = {
    // The primary stream's own list can be asked for by a range over its cursor field, and its folder can be expanded.
    query: {
      range_filters: { created_at: ["gte", "gt", "lte", "lt"] },
      expand: [{ name: "folders" }, { name: "pinned" }],
    },
    relationships: [
      { name: "folders", stream: streams.related, foreign_key: "note_id", cardinality: "has_many" },
      { name: "pinned", stream: streams.related, foreign_key: "single_note_id", cardinality: "has_one" },
      // Listed as a relation but not offered for expansion: a request to expand it is refused.
      { name: "archive", stream: streams.related, foreign_key: "note_id", cardinality: "has_many" },
    ],
    views: [
      { id: ownerView, label: "Titles", fields: ["id", "title"] },
      { id: equivalentView, label: "Titles, by another name", fields: ["id", "title"] },
    ],
  };
  const initialRecords = (): ClientFixtureRecord[] => [
    note(instances.first, records.shared, titles.sharedFirst, "2026-01-10T00:00:00Z", {
      folder: ref(streams.related, "f1"),
    }),
    note(instances.first, records.blobbed, "Bravo", "2026-02-10T00:00:00Z", {
      blob_ref: blobRef(blob.id, blob.contentType),
      folder: ref(streams.related, "f2"),
    }),
    note(instances.first, records.deletable, "Charlie", "2026-03-10T00:00:00Z"),
    note(instances.first, records.nullTime, "Delta", null),
    note(instances.first, records.invalidTime, "Echo", "not a date"),
    note(instances.second, records.shared, titles.sharedSecond, "2026-01-15T00:00:00Z"),
    note(instances.second, records.secondOnly, "Foxtrot", "2026-02-15T00:00:00Z"),
    folder(instances.first, "f1", "Inbox", records.shared),
    folder(instances.first, "f2", "Work", records.blobbed, true),
    // The owner-expansion witnesses: the second folder of the same parent, and one in the other instance that names the
    // same parent (which that instance does not hold), so an expansion that crosses instances shows it.
    folder(instances.first, "f6", "Work too", records.blobbed),
    folder(instances.second, "f7", "Work in b", records.blobbed),
    simple(streams.related, instances.second, "f1", "Inbox in b", "name"),
    // The same two keys in both instances, which differ only at one position: U+FF5E is a BMP character and U+10000 a
    // supplementary one, so they order one way by Unicode code point and the other by UTF-16 code unit (Core 2245).
    ...both.flatMap((instance) => [
      simple(streams.related, instance, CODE_POINT_KEYS.bmp, "BMP key", "name"),
      simple(streams.related, instance, CODE_POINT_KEYS.supplementary, "Supplementary key", "name"),
    ]),
    simple(streams.unrelated, instances.first, "t1", "urgent", "label"),
    simple(streams.moments, instances.first, "m1", "2016-12-31T23:59:60Z", "at"),
    simple(streams.moments, instances.first, "m2", "2016-12-30T23:59:60Z", "at"),
    simple(streams.moments, instances.first, "m3", "2026-05-05T10:00:00+02:00", "at"),
    simple(streams.moments, instances.first, "m4", "2026-05-05T07:30:00Z", "at"),
    simple(streams.days, instances.first, "d1", "2026-03-01", "day"),
    simple(streams.days, instances.first, "d2", "2026-03-02", "day"),
    simple(streams.days, instances.first, "d3", "2026-03-03", "day"),
    simple(streams.days, instances.first, "d4", "2026-03-01T00:00:00Z", "day"),
    simple(streams.days, instances.first, "d5", null, "day"),
  ];
  const cast: ResourceCast = {
    instances,
    records,
    streams: { primary: streams.primary, related: streams.related, unrelated: streams.unrelated },
    titles,
    orders: {
      key: [
        key(instances.second, records.secondOnly),
        key(instances.second, records.shared),
        key(instances.first, records.invalidTime),
        key(instances.first, records.nullTime),
        key(instances.first, records.deletable),
        key(instances.first, records.blobbed),
        key(instances.first, records.shared),
      ],
      time: [
        key(instances.first, records.deletable),
        key(instances.second, records.secondOnly),
        key(instances.first, records.blobbed),
        key(instances.second, records.shared),
        key(instances.first, records.shared),
        key(instances.first, records.invalidTime),
        key(instances.first, records.nullTime),
      ],
    },
    time: {
      probes: [
        {
          label: "calendar dates, upper bound exclusive",
          stream: streams.days,
          field: "day",
          range: { since: "2026-03-01", until: "2026-03-03" },
          expected: ["d1", "d2"],
        },
        {
          label: "an instant that carries a leap second",
          stream: streams.moments,
          field: "at",
          range: { since: "2016-12-31T00:00:00Z", until: "2017-01-01T00:00:00Z" },
          expected: ["m1"],
        },
        {
          label: "an instant compared by its UTC value, not its written offset",
          stream: streams.moments,
          field: "at",
          range: { since: "2026-05-05T08:00:00Z", until: "2026-05-05T09:00:00Z" },
          expected: ["m3"],
        },
      ],
      constrained: [
        {
          stream: streams.moments,
          field: "at",
          range: { since: "2016-12-31T00:00:00Z", until: "2027-01-01T00:00:00Z" },
          valid: "m1",
          invalid: [{ id: "m2", why: "an invalid leap second" }],
        },
        {
          stream: streams.days,
          field: "day",
          range: { since: "2026-01-01", until: "2027-01-01" },
          valid: "d1",
          invalid: [
            { id: "d4", why: "a date-time in a date field" },
            { id: "d5", why: "a null value" },
          ],
          synced: ["d1", "d2", "d3"],
        },
      ],
    },
  };
  // What the owner-expansion cases read: the first-instance-only parent, its relations, and the related records around it.
  const expansion = {
    stream: streams.primary,
    parent: records.blobbed,
    many: "folders",
    one: "pinned",
    structuralOnly: "archive",
    undeclared: "pdpp_conformance_undeclared_relation",
    sameInstance: ["f2", "f6"],
    otherInstance: "f7",
    outsideScope: [],
  } as const;
  return { blob, cast, declared, equivalentView, expansion, initialRecords, ownerView, sources, streamFixtures };
}
