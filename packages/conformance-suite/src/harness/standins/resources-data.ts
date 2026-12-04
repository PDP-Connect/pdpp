// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { ClientFixtureBlob, ClientFixtureRecord } from "../client-resources.ts";
import type { ClientFixtureSource } from "../client-selection.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceStreamFixture } from "../families/resources.ts";

export const SOURCE_ID = DEFAULT_SOURCE;
export const INSTANCES = ["inst-a", "inst-b"] as const;

const BLOB_BYTES = Buffer.from("PDPP resource blob\n");
export const BLOB = {
  sourceId: SOURCE_ID,
  instanceId: "inst-a",
  id: "blob-a",
  contentType: "text/plain",
  bytes: BLOB_BYTES,
} satisfies ClientFixtureBlob;

const blobRef = {
  blob_id: BLOB.id,
  mime_type: BLOB.contentType,
  size_bytes: BLOB_BYTES.length,
  sha256: createHash("sha256").update(BLOB_BYTES).digest("hex"),
};
const ref = (stream: string, id: string) => ({ source_id: SOURCE_ID, stream, record_id: id });

/** A declaration of three streams. `notes` has two instances, a consent time and a cursor field. */
export const SOURCES: readonly ClientFixtureSource[] = [
  {
    id: SOURCE_ID,
    kind: "connector",
    version: "1",
    streams: [
      {
        name: "notes",
        fields: ["id", "title", "body", "created_at", "blob_ref", "folder"],
        requiredFields: ["id"],
        instanceIds: [...INSTANCES],
        consentTime: { field: "created_at", type: "date-time" },
        cursorField: "created_at",
        defaultViewFields: ["id", "title"],
        resourceRefFields: ["folder"],
      },
      { name: "folders", fields: ["id", "name"], requiredFields: ["id"], instanceIds: [...INSTANCES] },
      { name: "tags", fields: ["id", "label"], requiredFields: ["id"], instanceIds: ["inst-a"] },
      {
        name: "moments",
        fields: ["id", "at"],
        requiredFields: ["id"],
        instanceIds: ["inst-a"],
        consentTime: { field: "at", type: "date-time" },
      },
      {
        name: "days",
        fields: ["id", "day"],
        requiredFields: ["id"],
        instanceIds: ["inst-a"],
        consentTime: { field: "day", type: "date" },
      },
    ],
  },
];

export const STREAM_FIXTURES: readonly ResourceStreamFixture[] = [
  {
    name: "notes",
    fields: ["id", "title", "body", "created_at", "blob_ref", "folder"],
    requiredFields: ["id"],
    instanceIds: [...INSTANCES],
    consentTime: { field: "created_at", type: "date-time" },
    references: { folder: "folders" },
  },
  { name: "folders", fields: ["id", "name"], requiredFields: ["id"], instanceIds: [...INSTANCES] },
  { name: "tags", fields: ["id", "label"], requiredFields: ["id"], instanceIds: ["inst-a"] },
  {
    name: "moments",
    fields: ["id", "at"],
    requiredFields: ["id"],
    instanceIds: ["inst-a"],
    consentTime: { field: "at", type: "date-time" },
  },
  {
    name: "days",
    fields: ["id", "day"],
    requiredFields: ["id"],
    instanceIds: ["inst-a"],
    consentTime: { field: "day", type: "date" },
  },
];

const note = (
  instance: string,
  id: string,
  title: string,
  createdAt: unknown,
  extra: Record<string, unknown> = {}
): ClientFixtureRecord => ({
  sourceId: SOURCE_ID,
  stream: "notes",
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
  sourceId: SOURCE_ID,
  stream,
  instance_id: instance,
  id,
  data: { id, [field]: label },
});

export function initialRecords(): ClientFixtureRecord[] {
  return [
    note("inst-a", "n1", "Alpha", "2026-01-10T00:00:00Z", { folder: ref("folders", "f1") }),
    note("inst-a", "n2", "Bravo", "2026-02-10T00:00:00Z", { blob_ref: blobRef, folder: ref("folders", "f2") }),
    note("inst-a", "n3", "Charlie", "2026-03-10T00:00:00Z"),
    note("inst-a", "n4", "Delta", null),
    note("inst-a", "n5", "Echo", "not a date"),
    note("inst-b", "n1", "Alpha in b", "2026-01-15T00:00:00Z"),
    note("inst-b", "n6", "Foxtrot", "2026-02-15T00:00:00Z"),
    simple("folders", "inst-a", "f1", "Inbox", "name"),
    simple("folders", "inst-a", "f2", "Work", "name"),
    simple("folders", "inst-b", "f1", "Inbox in b", "name"),
    simple("tags", "inst-a", "t1", "urgent", "label"),
    simple("moments", "inst-a", "m1", "2016-12-31T23:59:60Z", "at"),
    simple("moments", "inst-a", "m2", "2016-12-30T23:59:60Z", "at"),
    simple("moments", "inst-a", "m3", "2026-05-05T10:00:00+02:00", "at"),
    simple("moments", "inst-a", "m4", "2026-05-05T07:30:00Z", "at"),
    simple("days", "inst-a", "d1", "2026-03-01", "day"),
    simple("days", "inst-a", "d2", "2026-03-02", "day"),
    simple("days", "inst-a", "d3", "2026-03-03", "day"),
    simple("days", "inst-a", "d4", "2026-03-01T00:00:00Z", "day"),
    simple("days", "inst-a", "d5", null, "day"),
  ];
}
