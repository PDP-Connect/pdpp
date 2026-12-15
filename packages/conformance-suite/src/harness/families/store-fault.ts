// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A storage fault the suite chooses, the suite's own request through it, and the operator events file. Three parts:
//
//   1. Control. The suite starts the product with the configuration `storeFault` set to a named fault it chose, and with
//      `operatorEvents`, the path of an events file it created. The kit learns nothing about the case that wants this.
//   2. Observation. The suite sends the ordinary request on its own HTTP client, with a `traceparent` it made, and reads
//      the answer itself: the request must fail closed (an error envelope, no data).
//   3. Operator report. After a clean stop of the product the suite reads the events file and looks for an event for the
//      trace id it sent. The product's reply never decides this part, and an events file read before a clean stop could
//      be incomplete, so none is read.
//
// Without a build that can start with `storeFault` the case is not run; with no events file the report rows are not run
// and the wire verdict stands.

import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needed, stop } from "../case-stop.ts";
import { type PdppResponse, request } from "../http.ts";
import { reason } from "../../report/verdict.ts";

/**
 * The faults the suite may arm. A fault is a name the suite chose; the product maps it to its own store. The name is one of
 * the contract's `storeFault` values (docs/adapter-contract.md section 4.1, schema/adapter-io-3.schema.json); a read of
 * the record store that fails inside the product is `internal-fault`.
 */
export const STORE_FAULTS = ["internal-fault"] as const;
export type StoreFault = (typeof STORE_FAULTS)[number];

/** The configuration a start carries (the contract's `configurations`; the launcher's env file carries it). */
export interface StoreFaultConfiguration {
  /** The path of the events file the suite created; the product appends one JSON line per operator event. */
  readonly operatorEvents: string;
  readonly storeFault?: StoreFault;
}

export interface StartedProduct {
  /** The Core base the suite's request goes to. */
  readonly queryBase: string;
  /** Stop the product (SIGTERM, process group gone). `clean` is false when it did not end by itself. */
  readonly stop: () => Promise<{ readonly clean: boolean }>;
}

export type StoreFaultStart = (configuration: StoreFaultConfiguration) => Promise<StartedProduct>;

export interface OperatorEvent {
  readonly kind: string;
  readonly request_id: string;
  readonly time: string;
}

const MAX_EVENTS_BYTES = 1024 * 1024;
/** The only event kind a storage fault is reported as. */
export const STORAGE_FAULT_EVENT = "storage-fault";

/** Whether a reply is a closed failure: a server error with the error envelope and no data, tied to its request id. */
export function failsClosed(reply: PdppResponse): { readonly ok: boolean; readonly why: string } {
  const body = typeof reply.json === "object" && reply.json !== null && !Array.isArray(reply.json) ? (reply.json as Record<string, unknown>) : undefined;
  const error = typeof body?.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : undefined;
  if (reply.status < 500 || reply.status > 599) return { ok: false, why: `the request answered HTTP ${reply.status}, not a server error` };
  if (!body || body.data !== undefined) return { ok: false, why: "the answer carries data or is not an error object" };
  if (!error || typeof error.type !== "string" || typeof error.message !== "string") return { ok: false, why: "the answer is not the Core error envelope" };
  const header = reply.headers.get("request-id");
  if (!header || error.request_id !== header) return { ok: false, why: "the error's request_id is not the Request-Id header" };
  return { ok: true, why: "the request answered a server error with the error envelope and no data" };
}

const mask = (text: string, secrets: readonly string[]) => secrets.filter(Boolean).reduce((sofar, secret) => sofar.split(secret).join("***"), text);

/** The events a product wrote, or null when it wrote no file. Never read before the product has stopped cleanly. */
export function readOperatorEvents(file: string, secrets: readonly string[]): readonly OperatorEvent[] | null {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return null;
  }
  if (size > MAX_EVENTS_BYTES) throw stop.control("operator-events", "An operator events file of at most 1 MiB; the product's is longer, so the suite reads none of it");
  const events: OperatorEvent[] = [];
  for (const line of mask(readFileSync(file, "utf8"), secrets).split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (typeof row.kind === "string" && row.kind.length <= 64 && typeof row.request_id === "string" && typeof row.time === "string" && !Number.isNaN(Date.parse(row.time))) {
        events.push({ kind: row.kind, request_id: row.request_id, time: row.time });
      }
    } catch {
      // A line that is not an event of the schema is no event.
    }
  }
  return events;
}

export interface StoreFaultResult {
  readonly failedClosed: { readonly ok: boolean; readonly why: string };
  /** `no-events-file`: the product wrote none, so the report rows are not run. */
  readonly reported: "reported" | "not-reported" | "no-events-file";
  readonly reply: PdppResponse;
}

/** Arm the fault at start, send the ordinary request, stop the product cleanly, and read what it told its operator. */
export async function runStoreFault(options: {
  readonly path: string;
  readonly secrets: readonly string[];
  readonly start: StoreFaultStart | undefined;
  readonly token: string;
}): Promise<StoreFaultResult> {
  const start = needed(options.start, reason.control("configuration.storeFault", "A build that can start with the configuration storeFault: configuration storeFault not built"));
  const dir = mkdtempSync(join(tmpdir(), "store-fault-"));
  const operatorEvents = join(dir, "operator-events.jsonl");
  try {
    const product = await start({ operatorEvents, storeFault: "internal-fault" });
    const traceId = randomBytes(16).toString("hex");
    let reply: PdppResponse;
    let stopped: { readonly clean: boolean } | undefined;
    try {
      reply = await request(product.queryBase, options.path, {
        headers: { traceparent: `00-${traceId}-${randomBytes(8).toString("hex")}-01` },
        token: options.token,
      });
    } finally {
      stopped = await product.stop();
    }
    if (!stopped?.clean) throw stop.control("operator-events", "A product that stops cleanly (process group gone) before its events file is read; this one did not stop cleanly");
    const events = readOperatorEvents(operatorEvents, [options.token, ...options.secrets]);
    return {
      failedClosed: failsClosed(reply),
      reply,
      reported: events === null ? "no-events-file" : events.some((event) => event.request_id === traceId && event.kind === STORAGE_FAULT_EVENT) ? "reported" : "not-reported",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
