// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import {
  type AuthorizationEntry,
  type AuthorizationEntryCapture,
  type AuthorizationEntryEvent,
  summarizeSyntheticAuthorizationEntries,
} from "../../src/harness/authorization-entry-evidence.ts";
import { inspectSyntheticAuthorizationEntry } from "../../src/harness/synthetic-authorization-entry-receipt.ts";

// Test-only. This joins caller-supplied fictional file contents, not a target
// request, credential, approval, deployment inventory, or product verdict.
const LIMIT = 16_384;
const ENTRY_LIMIT = 16;
const LABEL = /^[a-z][a-z0-9-]{0,47}$/u;
const FIXTURE = /^fixture-[a-z0-9][a-z0-9-]{0,47}$/u;
const ROUTE = /^\/fixture-[a-z0-9][a-z0-9-]{0,47}$/u;
const HEX = /^[a-f0-9]{64}$/u;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Visibility = "observed" | "not-observed" | "unknown";
type Blocker = "missing-file" | "invalid-file" | "wrong-lineage" | "unlisted-capture" | "missing-origin" |
  "missing-capture" | "ambiguous-capture" | "unjoined-event" | "unordered-observations" |
  "shared-observer" | "incomplete-observations";
interface Entry {
  readonly entryId: string;
  readonly binding: AuthorizationEntry["binding"];
  readonly route: string;
  readonly transactionAlias: string;
}
interface Event {
  readonly kind: AuthorizationEntryEvent["kind"];
  readonly order: number;
  readonly observer?: string;
  readonly diagnostic?: "observed" | "not-observed";
}
interface Capture extends Entry {
  readonly events: readonly Event[];
}
interface Row {
  readonly entryId: string;
  readonly status: "fixture-recorded" | "open";
  readonly chronology?: "fixture-matched" | "not-verified";
  readonly reason?: Blocker;
  readonly first?: { readonly validation: number; readonly authentication?: number; readonly resolution?: number };
  readonly visibility?: { readonly owner: Visibility; readonly client: Visibility };
}
interface Summary {
  readonly status: "fixture-matched" | "open";
  readonly productCoverage: "not-verified";
  readonly advertised: readonly string[];
  readonly observed: readonly string[];
  readonly entries: readonly Row[];
  readonly reason?: Blocker;
}
const ENTRY_FIELDS = ["entryId", "binding", "route", "transactionAlias"] as const;
const INV = "synthetic-served-entry-inventory/v1";
const CAP = "synthetic-served-entry-capture/v1";

function record(value: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  return required.every((key) => Object.hasOwn(fields, key)) &&
    Object.keys(fields).every((key) => required.includes(key) || optional.includes(key)) ? fields : undefined;
}

function parse(file: string): unknown {
  if (Buffer.byteLength(file, "utf8") > LIMIT) return undefined;
  try { return JSON.parse(file) as unknown; } catch { return undefined; }
}

function entry(value: unknown, captured = false): Entry | undefined {
  const row = record(value, captured ? [...ENTRY_FIELDS, "events"] : ENTRY_FIELDS);
  const id = row?.entryId;
  const binding = row?.binding;
  const route = row?.route;
  const transactionAlias = row?.transactionAlias;
  return typeof id === "string" && LABEL.test(id) &&
    (binding === "interactive" || binding === "pushed" || binding === "noninteractive") &&
    typeof route === "string" && ROUTE.test(route) && typeof transactionAlias === "string" && FIXTURE.test(transactionAlias)
    ? { entryId: id, binding, route, transactionAlias } : undefined;
}

function event(value: unknown): Event | undefined {
  const row = record(value, ["kind", "order"], ["observer", "diagnostic"]);
  const kind = row?.kind;
  const order = row?.order;
  const observer = row?.observer;
  const diagnostic = row?.diagnostic;
  if (
    !(kind === "public-validated" || kind === "owner-authenticated" || kind === "owner-resolved" ||
      kind === "owner-reviewed" || kind === "client-observed") ||
    typeof order !== "number" || !Number.isSafeInteger(order) || order <= 0 ||
    (observer !== undefined && (typeof observer !== "string" || !FIXTURE.test(observer))) ||
    (diagnostic !== undefined && diagnostic !== "observed" && diagnostic !== "not-observed")
  ) return undefined;
  return { kind, order, ...(observer !== undefined ? { observer } : {}),
    ...(diagnostic !== undefined ? { diagnostic } : {}) };
}

function inventory(file: string) {
  const value = record(parse(file), ["schema", "release", "observer", "advertised"]);
  const release = value?.release;
  const observer = value?.observer;
  const rows = value?.advertised;
  if (value?.schema !== INV || typeof release !== "string" || !FIXTURE.test(release) ||
    typeof observer !== "string" || !FIXTURE.test(observer) || !Array.isArray(rows) ||
    !rows.length || rows.length > ENTRY_LIMIT) return undefined;
  const parsed: Entry[] = [];
  for (const row of rows) {
    const e = entry(row);
    if (!e || parsed.some((p) => p.entryId === e.entryId || p.transactionAlias === e.transactionAlias)) return undefined;
    parsed.push(e);
  }
  return { release, observer, entries: parsed };
}

function captures(file: string) {
  const packet = record(parse(file), ["schema", "release", "inventorySha256", "observed"]);
  const release = packet?.release;
  const inventorySha256 = packet?.inventorySha256;
  const rows = packet?.observed;
  if (packet?.schema !== CAP || typeof release !== "string" || !FIXTURE.test(release) ||
    typeof inventorySha256 !== "string" || !HEX.test(inventorySha256) ||
    !Array.isArray(rows) || rows.length > ENTRY_LIMIT) return undefined;
  const parsed: Capture[] = [];
  for (const row of rows) {
    const e = entry(row, true);
    const events = record(row, [...ENTRY_FIELDS, "events"])?.events;
    if (!e || !Array.isArray(events) || events.length > 24) return undefined;
    const items: Event[] = [];
    for (const raw of events) {
      const parsedEvent = event(raw);
      if (!parsedEvent) return undefined;
      items.push(parsedEvent);
    }
    parsed.push({ ...e, events: items });
  }
  return { release, inventorySha256, rows: parsed };
}

function open(entryId: string, reason: Blocker): Row {
  return { entryId, status: "open", reason };
}

export function joinSyntheticServedEntryFiles(inventoryFile?: string, captureFile?: string): Summary {
  const stop = (reason: Blocker): Summary =>
    ({ status: "open", productCoverage: "not-verified", advertised: [], observed: [], entries: [], reason });
  if (inventoryFile === undefined || captureFile === undefined) return stop("missing-file");
  const advertised = inventory(inventoryFile);
  const recorded = captures(captureFile);
  if (!advertised || !recorded) return stop("invalid-file");
  if (recorded.release !== advertised.release || recorded.inventorySha256 !== hash(inventoryFile)) return stop("wrong-lineage");
  const earlierInventory = JSON.stringify({
    schema: "synthetic-authorization-entry-inventory/v1",
    entries: advertised.entries.map(({ entryId, transactionAlias }) => ({ entryPoint: entryId, transactionAlias })),
  });

  const rows: Row[] = advertised.entries.map((expected): Row => {
    const matching = recorded.rows.filter(({ entryId }) => entryId === expected.entryId);
    const actual = matching[0];
    if (!actual) return open(expected.entryId, "missing-capture");
    if (matching.length !== 1) return open(expected.entryId, "ambiguous-capture");
    if (actual.transactionAlias !== expected.transactionAlias) return open(expected.entryId, "wrong-lineage");
    if (actual.events.some(({ observer }) => observer === undefined)) return open(expected.entryId, "missing-origin");
    const events: AuthorizationEntryEvent[] = actual.events.map(({ kind, order, observer, diagnostic }) => ({
      kind, sequence: order, observer: observer ?? "", release: recorded.release,
      transaction: actual.transactionAlias, entry: actual.entryId,
      ...(diagnostic !== undefined ? { diagnostic } : {}),
    }));
    const observation: AuthorizationEntryCapture = {
      release: recorded.release, entry: actual.entryId, route: actual.route, binding: actual.binding,
      transaction: actual.transactionAlias, events,
    };
    const result = summarizeSyntheticAuthorizationEntries({
      kind: "synthetic", release: advertised.release, observer: advertised.observer,
      entries: [{ name: expected.entryId, route: expected.route, binding: expected.binding }],
    }, [observation]).entries[0];
    if (!result || result.status !== "recorded" || !result.diagnosticVisibility)
      return open(expected.entryId, result?.reason ?? "incomplete-observations");
    const validation = events.find(({ kind }) => kind === "public-validated")?.sequence;
    if (validation === undefined) return open(expected.entryId, "incomplete-observations");
    if (expected.binding === "noninteractive") return {
      entryId: expected.entryId, status: "fixture-recorded", chronology: "not-verified",
      first: { validation }, visibility: result.diagnosticVisibility,
    };

    const authentication = events.find(({ kind }) => kind === "owner-authenticated")?.sequence;
    const review = events.find(({ kind }) => kind === "owner-reviewed")?.sequence;
    const resolution = result.resolutionSequence;
    if (authentication === undefined || review === undefined || resolution === undefined)
      return open(expected.entryId, "incomplete-observations");

    const transactionAlias = actual.transactionAlias;
    const earlierChronology = JSON.stringify({
      schema: "synthetic-authorization-entry-chronology/v1",
      inventorySha256: hash(earlierInventory), entryPoint: actual.entryId, transactionAlias, complete: true,
      events: [
        { kind: "entry-observed", transactionAlias, order: validation },
        { kind: "owner-authenticated", transactionAlias, order: authentication },
        { kind: "owner-interaction-completed", transactionAlias, order: review },
      ],
    });
    if (inspectSyntheticAuthorizationEntry(actual.entryId, earlierInventory, earlierChronology).reason !== "fixture-matched")
      return open(expected.entryId, "wrong-lineage");
    return {
      entryId: expected.entryId, status: "fixture-recorded", chronology: "fixture-matched",
      first: { validation, authentication, resolution }, visibility: result.diagnosticVisibility,
    };
  });
  const observed = [...new Set(recorded.rows.map(({ entryId }) => entryId))];
  for (const id of observed) if (!advertised.entries.some(({ entryId }) => entryId === id)) rows.push(open(id, "unlisted-capture"));
  return {
    status: rows.every(({ status }) => status === "fixture-recorded") ? "fixture-matched" : "open",
    productCoverage: "not-verified", advertised: advertised.entries.map(({ entryId }) => entryId), observed, entries: rows,
  };
}
