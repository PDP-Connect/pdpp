// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's reference collection runtime, and its broken twin. A collection runtime does two things Core states
// duties for: it emits RECORD envelopes for the streams it collects (Core 4.6), and it receives writes through a
// profile-defined ingest interface for an append-only stream (Core 4.2). This runtime does both from a small synthetic
// source, with no network and no product code. A twin is the same runtime with named departures switched on, one at a
// time, so a check that cannot fail shows up.
//
// What it says: a check the suite owns decides this runtime's output and ingest the way the rule reads. What it does
// not say: anything about a product. The source is invented and the runtime is the suite's.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { Evidence } from "../report/result.ts";

/** Each departure breaks one thing and leaves the rest of the runtime as the reference. */
export const RUNTIME_FAULTS = [
  "delete-omits-primary-key-field",
  "emits-compound-key-component-as-number",
  "emits-empty-key",
  "normalizes-key-to-nfd",
  "reverses-compound-key-order",
  "ingest-accepts-conflicting-write-silently",
  "ingest-hides-conflict-from-owner",
] as const;
export type RuntimeFault = (typeof RUNTIME_FAULTS)[number];

interface SourceRow {
  readonly stream: string;
  readonly values: Readonly<Record<string, string>>;
  readonly removed?: true;
}

/** The invented source: a contact with a non-ASCII name, a visit with a compound key, and a contact that was removed. */
const SOURCE: readonly SourceRow[] = [
  { stream: "contacts", values: { id: "Zoë", name: "Zoë Example" } },
  { stream: "visits", values: { person: "Zoë", day: "2026-12-01", note: "synthetic" } },
  { stream: "contacts", values: { id: "old-1" }, removed: true },
];

const STREAMS = [
  { name: "contacts", primary_key: ["id"] },
  { name: "visits", primary_key: ["person", "day"] },
] as const;

export interface ReferenceRuntime {
  /** The document the runtime's output is checked as: the stream declarations it ran under and the RECORD envelopes. */
  readonly output: () => Record<string, unknown>;
  /** The runtime's ingest interface, observed the way the resources family case reads it. */
  readonly family: () => ResourcesFamily;
}

const exchange = (method: string, status: number): Evidence => ({
  request: { method, url: "https://runtime.invalid/ingest", headers: {} },
  response: { status, headers: {}, body: "{}" },
});

/** One append-only ingest: the first write of a key is kept, a differing write to it is a conflict. */
function ingest(faults: ReadonlySet<RuntimeFault>) {
  const store = new Map<string, string>();
  const ownerConflicts = new Set<string>();
  return {
    write(key: string, data: string) {
      const kept = store.get(key);
      if (kept === undefined) {
        store.set(key, data);
        return { status: 200, reported: false };
      }
      if (kept === data) {
        return { status: 200, reported: false };
      }
      // The duty (Core 4.2-2a, 4.2-2b): report the conflict to the producer, and make it visible to the owner.
      if (!faults.has("ingest-hides-conflict-from-owner")) {
        ownerConflicts.add(key);
      }
      return faults.has("ingest-accepts-conflicting-write-silently")
        ? { status: 200, reported: false }
        : { status: 409, reported: true };
    },
    ownerSees: (key: string) => ownerConflicts.has(key),
  };
}

function keyOf(row: SourceRow, primaryKey: readonly string[], faults: ReadonlySet<RuntimeFault>): unknown {
  const parts: unknown[] = primaryKey.map((field) => row.values[field] ?? "");
  if (faults.has("emits-empty-key") && row.stream === "contacts" && !row.removed) {
    return "";
  }
  if (faults.has("normalizes-key-to-nfd") && row.stream === "contacts" && !row.removed) {
    return String(parts[0]).normalize("NFD");
  }
  if (faults.has("emits-compound-key-component-as-number") && parts.length > 1) {
    return [parts[0], Number(String(parts[1]).replaceAll("-", ""))];
  }
  if (faults.has("reverses-compound-key-order") && parts.length > 1) {
    return [...parts].reverse();
  }
  return parts.length === 1 ? parts[0] : parts;
}

export function referenceRuntime(faults: readonly RuntimeFault[] = []): ReferenceRuntime {
  const seeded = new Set(faults);
  return {
    output() {
      const records = SOURCE.map((row, index) => {
        const primaryKey = STREAMS.find(({ name }) => name === row.stream)?.primary_key ?? [];
        const key = keyOf(row, primaryKey, seeded);
        const data: Record<string, string> = { ...row.values };
        if (seeded.has("emits-empty-key") && row.stream === "contacts" && !row.removed) {
          data.id = "";
        }
        if (row.removed && seeded.has("delete-omits-primary-key-field")) {
          return { stream: row.stream, key, op: "delete", data: { name: "left out the key" }, emitted_at: at(index) };
        }
        return {
          stream: row.stream,
          key,
          ...(row.removed && { op: "delete" }),
          data,
          emitted_at: at(index),
        };
      });
      return { formatVersion: 1, subject: { id: "reference-runtime", version: "1" }, streams: STREAMS, records };
    },
    family() {
      return {
        observeAppendOnlyConflict() {
          const target = ingest(seeded);
          target.write("sample", "original");
          const ownerBefore = target.ownerSees("sample");
          const write = target.write("sample", "replacement");
          const ownerAfter = target.ownerSees("sample");
          return Promise.resolve({
            producerReportedConflict: write.reported,
            ownerBefore,
            ownerAfter,
            exchanges: {
              producer: exchange("POST", write.status),
              ownerBefore: exchange("GET", 200),
              ownerAfter: exchange("GET", 200),
            },
          });
        },
      } as ResourcesFamily;
    },
  };
}

const at = (index: number) => `2026-12-01T00:00:0${index}Z`;
