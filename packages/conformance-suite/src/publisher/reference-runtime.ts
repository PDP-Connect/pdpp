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

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { REFERENCE_INGEST_FORM } from "./runtime-ingest.ts";

/** Each departure breaks one thing and leaves the rest of the runtime as the reference. */
export const RUNTIME_FAULTS = [
  "delete-omits-primary-key-field",
  "emits-compound-key-component-as-number",
  "emits-empty-key",
  "normalizes-key-to-nfd",
  "reverses-compound-key-order",
  "emits-record-on-undeclared-stream",
  "emits-unknown-op",
  "emits-undeclared-record-with-a-numeric-key",
  "declares-a-stream-twice",
  "ingest-accepts-conflicting-write-silently",
  "ingest-reports-conflict-with-a-success-status",
  "ingest-conflict-body-names-no-conflict",
  "ingest-conflict-body-omits-the-key",
  "ingest-overwrites-on-conflict",
  "ingest-hides-conflict-from-owner",
  /** Right only for the probe's old fixed key and values; a silent accept for every other key. */
  "ingest-special-cases-the-fixed-probe",
  /** The differing write is answered 404, yet the owner's view gains the key: that write was not decided. */
  "ingest-answers-404-and-lists-the-key",
  /** Not twins of a rule: the check cannot tell, so it must stop (incomplete), never pass. */
  "ingest-owner-view-lists-every-write",
  "ingest-answers-by-call-order",
  /** The read-back answers 404 with the data in its body: a stored value that was not served is no baseline. */
  "ingest-read-back-is-404-with-the-data",
  /** Not a fault: a conforming ingest that answers 201 to a stored write and 204 to a repeat. It must still pass both findings. */
  "ingest-accepts-with-201-and-204",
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
  /** The runtime's ingest interface, served on a loopback port. The caller closes it. */
  readonly ingest: () => Promise<RunningIngest>;
}

/** One append-only ingest: the first write of a key is kept, a differing write to it is a conflict. */
function ingestHandler(faults: ReadonlySet<RuntimeFault>) {
  const form = REFERENCE_INGEST_FORM;
  const store = new Map<string, string>();
  const conflicts = new Set<string>();
  const written = new Set<string>();
  let posts = 0;
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const readPrefix = form.readPath.replace("{key}", "");
  return (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "";
    if (req.method === "GET" && url === form.ownerPath) {
      const listing = faults.has("ingest-owner-view-lists-every-write") ? written : conflicts;
      const visible = faults.has("ingest-hides-conflict-from-owner") ? [] : [...listing];
      return send(res, 200, { [form.ownerListField]: visible.map((key) => ({ [form.ownerKeyField]: key })) });
    }
    if (req.method === "GET" && url.startsWith(readPrefix)) {
      const value = store.get(decodeURIComponent(url.slice(readPrefix.length)));
      if (value !== undefined && faults.has("ingest-read-back-is-404-with-the-data")) {
        return send(res, 404, { data: value });
      }
      return value === undefined ? send(res, 404, { error: "not-found" }) : send(res, 200, { data: value });
    }
    if (req.method !== "POST" || url !== form.writePath) {
      return send(res, 404, { error: "not-found" });
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += String(chunk);
    });
    req.on("end", () => {
      const { key, data } = JSON.parse(raw) as { key: string; data: string };
      posts += 1;
      written.add(key);
      if (faults.has("ingest-answers-by-call-order") && posts === 3) {
        return send(res, form.conflictStatus, { error: form.conflictCode, [form.conflictKeyField]: key });
      }
      const kept = store.get(key);
      if (kept === undefined) {
        store.set(key, data);
        return send(res, faults.has("ingest-accepts-with-201-and-204") ? 201 : 200, { status: "stored" });
      }
      if (kept === data) {
        if (faults.has("ingest-accepts-with-201-and-204")) {
          res.writeHead(204);
          return res.end();
        }
        return send(res, 200, { status: "duplicate" });
      }
      // The fixed probe an earlier version of the suite sent: key "sample", values "original" then "replacement".
      if (faults.has("ingest-special-cases-the-fixed-probe") && key !== "sample") {
        return send(res, 200, { status: "duplicate" });
      }
      conflicts.add(key);
      // The duty (Core 4.2-2a): report the conflict to the producer. Each fault flips one thing the producer reads.
      if (faults.has("ingest-accepts-conflicting-write-silently")) {
        return send(res, 200, { status: "duplicate" });
      }
      if (faults.has("ingest-answers-404-and-lists-the-key")) {
        return send(res, 404, { error: "not-found" });
      }
      if (faults.has("ingest-reports-conflict-with-a-success-status")) {
        return send(res, 200, { error: "conflict", key });
      }
      if (faults.has("ingest-conflict-body-names-no-conflict")) {
        return send(res, form.conflictStatus, { status: "rejected" });
      }
      if (faults.has("ingest-conflict-body-omits-the-key")) {
        return send(res, form.conflictStatus, { error: form.conflictCode });
      }
      if (faults.has("ingest-overwrites-on-conflict")) {
        store.set(key, data);
      }
      return send(res, form.conflictStatus, { error: form.conflictCode, [form.conflictKeyField]: key });
    });
  };
}

/** A running ingest on a loopback port the suite writes to and reads from; `close` stops it. */
export interface RunningIngest {
  readonly close: () => Promise<void>;
  readonly url: string;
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
      if (seeded.has("emits-record-on-undeclared-stream")) {
        records.push({ stream: "ghosts", key: "g-1", data: { id: "g-1" }, emitted_at: at(records.length) });
      }
      if (seeded.has("emits-unknown-op")) {
        records.push({ stream: "contacts", key: "old-2", op: "remove", data: { id: "old-2" }, emitted_at: at(records.length) });
      }
      if (seeded.has("emits-undeclared-record-with-a-numeric-key")) {
        records.push({ stream: "ghosts", key: 123 as never, data: {}, emitted_at: at(records.length) });
      }
      const streams: readonly unknown[] = seeded.has("declares-a-stream-twice")
        ? [...STREAMS, { name: "contacts", primary_key: ["name"] }]
        : STREAMS;
      return { formatVersion: 1, subject: { id: "reference-runtime", version: "1" }, streams, records };
    },
    ingest() {
      const server = createServer(ingestHandler(seeded));
      return new Promise<RunningIngest>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const { port } = server.address() as AddressInfo;
          resolve({
            url: `http://127.0.0.1:${port}`,
            close: () => new Promise<void>((done) => server.close(() => done())),
          });
        });
      });
    },
  };
}

const at = (index: number) => `2026-12-01T00:00:0${index}Z`;
