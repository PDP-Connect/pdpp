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
  "ingest-accepts-conflicting-write-silently",
  "ingest-reports-conflict-with-a-success-status",
  "ingest-conflict-body-names-no-conflict",
  "ingest-hides-conflict-from-owner",
  /** Not a twin of a rule: the owner's baseline already lists the conflict, so the check must stop, not pass. */
  "ingest-owner-view-dirty-at-baseline",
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
  const store = new Map<string, string>();
  const conflicts = new Set<string>();
  if (faults.has("ingest-owner-view-dirty-at-baseline")) {
    conflicts.add("sample");
  }
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  return (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "GET" && req.url === REFERENCE_INGEST_FORM.ownerPath) {
      const visible = faults.has("ingest-hides-conflict-from-owner") ? [] : [...conflicts];
      return send(res, 200, { conflicts: visible.map((key) => ({ key })) });
    }
    if (req.method !== "POST" || req.url !== REFERENCE_INGEST_FORM.writePath) {
      return send(res, 404, { error: "not-found" });
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += String(chunk);
    });
    req.on("end", () => {
      const { key, data } = JSON.parse(raw) as { key: string; data: string };
      const kept = store.get(key);
      if (kept === undefined) {
        store.set(key, data);
        return send(res, 200, { status: "stored" });
      }
      if (kept === data) {
        return send(res, 200, { status: "duplicate" });
      }
      conflicts.add(key);
      // The duty (Core 4.2-2a): report the conflict to the producer. Each fault flips one thing the producer reads.
      if (faults.has("ingest-accepts-conflicting-write-silently")) {
        return send(res, 200, { status: "duplicate" });
      }
      if (faults.has("ingest-reports-conflict-with-a-success-status")) {
        return send(res, 200, { error: "conflict", key });
      }
      if (faults.has("ingest-conflict-body-names-no-conflict")) {
        return send(res, REFERENCE_INGEST_FORM.conflictStatus, { status: "rejected" });
      }
      return send(res, REFERENCE_INGEST_FORM.conflictStatus, { error: REFERENCE_INGEST_FORM.conflictCode, key });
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
      return { formatVersion: 1, subject: { id: "reference-runtime", version: "1" }, streams: STREAMS, records };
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
