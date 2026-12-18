// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The order of a product's own lookups while it refuses an ordinary request (Core 4.7-15, 8.12-11, 8.13-3), observed by the
// suite from a trace the product keeps of its lookups and serves to its operator. The kit declares the route that reads
// one request's trace (`lookupTrace`, adapter contract section 6.2) and the product runs with its trace on; the suite sends
// the ordinary refusal and a control that does look up, reads each request's id from the `X-Pdpp-Request-Id` header of the
// answer, and reads the trace back with the operator's credential. Nothing here sends a trace credential with the ordinary
// request, and no trace is inferred from the wire answer. A leg whose trace cannot be read whole is left out, so the rule
// keeps its not-run reason.

import { createHash } from "node:crypto";
import type { FieldReadEvent } from "../adapter.ts";
import type { FieldLookupCapture } from "../field-lookup-trace.ts";
import type { LookupCategory, LookupOrderCapture, LookupOrderLeg } from "../first-resource-lookup.ts";
import { request } from "../http.ts";
import { ProductAnswer } from "../product-answer.ts";
import type { ObserverContext } from "./context.ts";
import { object } from "./context.ts";

export const REQUEST_ID_HEADER = "x-pdpp-request-id";

/** The product's trace of one request, as its operator route answers it; undefined when the route has no such request. */
export type TraceReader = (requestId: string) => Promise<unknown>;

export interface ServerLookupTrace {
  readonly read: TraceReader;
  /** Names the build under test, so every leg of a receipt is bound to one build. */
  readonly build: string;
}

/** Kinds that mean the server consulted stored data or declarations; token and grant checks come first by design. */
const STORAGE_KINDS: Readonly<Record<"metadata" | "record", ReadonlySet<string>>> = {
  metadata: new Set(["stream", "record", "replica", "blob"]),
  record: new Set(["record", "replica", "blob"]),
};

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

interface TraceRead {
  readonly events: readonly Record<string, unknown>[];
  readonly decisionSequence: number;
  readonly firstLookupSequence: number | null;
  readonly complete: boolean;
}

/** One request's trace; null unless it is closed, ordered, answers for this request and has one decision. */
export function readTrace(read: unknown, requestId: string | null, phase: "metadata" | "record"): TraceRead | null {
  if (!requestId || typeof read !== "object" || read === null) return null;
  const { events, requestId: answered } = read as { events?: unknown; requestId?: unknown };
  if (!Array.isArray(events) || answered !== requestId) return null;
  let decisionSequence: number | null = null;
  let first: number | null = null;
  let complete = false;
  for (const [index, raw] of events.entries()) {
    const event = object(raw);
    if (event.sequence !== index) return null;
    if ("decided" in event) {
      if (decisionSequence !== null) return null;
      decisionSequence = index;
    } else if ("complete" in event) {
      complete = event.complete === true && index === events.length - 1;
    } else if (typeof event.field === "string") {
      // A named step of the field decision; it is not a storage lookup.
    } else if (typeof event.kind === "string") {
      if (first === null && STORAGE_KINDS[phase].has(event.kind)) first = index;
    } else return null;
  }
  return decisionSequence === null ? null : { events: events.map(object), decisionSequence, firstLookupSequence: first, complete };
}

interface Exchange {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | null;
}

interface Plan {
  readonly category: LookupCategory;
  readonly actor: "client" | "owner";
  readonly phase: "metadata" | "record";
  readonly token: string;
  readonly path: string;
  readonly refusal: Record<string, string>;
  readonly control: Record<string, string>;
  readonly query?: Readonly<Record<string, string>>;
  readonly eligibleInstanceCount?: number;
}

interface FanInAnswer {
  readonly status: number;
  readonly code: string;
}

export interface ServerLookupReceipts {
  readonly firstLookupOrder?: LookupOrderCapture;
  readonly fieldLookupOrder?: FieldLookupCapture;
}

/** The suite's field-read events from a server trace: the named steps as recorded, and a record or replica read as record data. */
function fieldEvents(read: TraceRead): FieldReadEvent[] {
  const out: FieldReadEvent[] = [];
  for (const event of read.events) {
    if (typeof event.field === "string") out.push(event.field as FieldReadEvent);
    else if (event.kind === "record" || event.kind === "replica") out.push("record-data");
  }
  return out;
}

const DENIED_FIELD = "ungranted_field_probe";

export async function observeServerLookupTrace(ctx: ObserverContext, trace: ServerLookupTrace): Promise<ServerLookupReceipts> {
  if (!ctx.grant || !ctx.ownerToken) return {};
  const { instances, records, streams } = ctx.fixture.cast;
  const stream = streams.primary;
  const send = async (token: string, path: string, query: Record<string, string>): Promise<Exchange> => {
    const reply = await request(ctx.queryBase, `${ctx.queryBase}${path}`, { token, query });
    const code = object(object(reply.json).error).code;
    return { status: reply.status, code: typeof code === "string" ? code : undefined, requestId: reply.headers.get(REQUEST_ID_HEADER) };
  };
  const traceOf = async (exchange: Exchange | null, phase: "metadata" | "record") =>
    exchange?.requestId ? readTrace(await trace.read(exchange.requestId).catch(() => undefined), exchange.requestId, phase) : null;

  const selection = (ids: readonly string[]) => ({ name: stream, fields: ["id", "title"], instanceIds: ids });
  const single = await ctx.grant([selection([instances.first])]);
  let fanIn: FanInAnswer | undefined;
  let fanInUnavailable: string | undefined;
  const both = await ctx.grant([selection([instances.first, instances.second])]).catch((error: unknown) => {
    // The product's refusal of a two-instance client selection is kept, typed, for the client selector leg (8.13-3).
    if (error instanceof ProductAnswer && error.errorCode !== undefined && error.status !== undefined) {
      fanIn = { status: error.status, code: error.errorCode };
    } else {
      fanInUnavailable = error instanceof Error ? error.message : String(error);
    }
    return undefined;
  });
  const clientInstance = single.handles?.[instances.first] ?? instances.first;
  const list = `/streams/${encodeURIComponent(stream)}/records`;
  const detail = `${list}/${encodeURIComponent(records.shared)}`;
  const inst = { instance_id: clientInstance };
  const scope = ctx.ownerReadScope ?? {};
  const client = (category: LookupCategory, path: string, phase: "metadata" | "record", refusal: Record<string, string>, control: Record<string, string>): Plan =>
    ({ category, actor: "client", phase, token: single.token, path, refusal, control });
  const plans: Plan[] = [
    client("list-expand", list, "metadata", { "expand[]": "no_such_relation" }, {}),
    client("list-expand-limit", list, "metadata", { "expand_limit[no_such_relation]": "1" }, {}),
    client("detail-expand", detail, "metadata", { ...inst, "expand[]": "no_such_relation" }, inst),
    client("detail-expand-limit", detail, "metadata", { ...inst, "expand_limit[no_such_relation]": "1" }, inst),
    client("list-filter", list, "metadata", { "filter[title]": "x" }, {}),
    client("sync-filter", list, "metadata", { changes_since: "beginning", "filter[title]": "x" }, { changes_since: "beginning" }),
    client("detail-filter", detail, "metadata", { ...inst, "filter[id][gte]": "x" }, inst),
    { category: "owner-detail-missing-instance", actor: "owner", phase: "record", token: ctx.ownerToken, path: detail, refusal: { ...scope }, control: { ...scope, instance_id: instances.first }, eligibleInstanceCount: 2 },
  ];
  if (both) {
    plans.push({ category: "client-detail-missing-instance", actor: "client", phase: "record", token: both.token, path: detail, refusal: {}, control: inst, eligibleInstanceCount: 2 });
  }

  const buildAlias = sha(`build:${trace.build}`);
  const fixtureAlias = `fixture:${stream}`;
  const legs: LookupOrderLeg[] = [];
  for (const plan of plans) {
    const scopeAlias = sha(`${stream}:${plan.actor}:${plan.category}`);
    const refusal = await send(plan.token, plan.path, plan.refusal).catch(() => null);
    const refusalTrace = await traceOf(refusal, plan.phase).catch(() => null);
    const control = await send(plan.token, plan.path, plan.control).catch(() => null);
    const controlTrace = await traceOf(control, plan.phase).catch(() => null);
    if (!(refusal?.requestId && refusalTrace && control?.requestId && controlTrace)) {
      ctx.note?.(`lookup trace (${plan.category}): ${refusal?.requestId ? "no complete trace" : "no request id"} on the refusal or control`);
      continue;
    }
    legs.push({
      category: plan.category,
      scopeAlias,
      refusal: {
        requestAlias: sha(`refusal:${refusal.requestId}`),
        actor: plan.actor,
        status: refusal.status,
        code: refusal.code ?? "",
        ...(plan.eligibleInstanceCount === undefined ? {} : { eligibleInstanceCount: plan.eligibleInstanceCount }),
      },
      trace: {
        requestAlias: sha(`refusal:${refusal.requestId}`),
        buildAlias,
        scopeAlias,
        phase: plan.phase,
        completeThroughDecision: refusalTrace.complete,
        refusalSequence: refusalTrace.decisionSequence,
        firstLookupSequence: refusalTrace.firstLookupSequence,
      },
      control: {
        requestAlias: sha(`control:${control.requestId}`),
        buildAlias,
        fixtureAlias,
        scopeAlias,
        phase: plan.phase,
        status: control.status,
        observedLookup: controlTrace.firstLookupSequence !== null && controlTrace.firstLookupSequence < controlTrace.decisionSequence,
      },
    });
  }
  const clientFanInRefusal =
    both === undefined && fanIn !== undefined && fanIn.status >= 400 && fanIn.status < 500
      ? { buildAlias, requestAlias: sha(`client-fan-in-refusal:${fanIn.code}`), status: fanIn.status, code: fanIn.code }
      : undefined;
  const firstLookupOrder: LookupOrderCapture | undefined =
    legs.length === 0
      ? undefined
      : { provenance: "independent-authorized-capture", buildAlias, fixtureAlias, legs, ...(clientFanInRefusal && { clientFanInRefusal }), ...(fanInUnavailable && !clientFanInRefusal && { clientFanInUnavailable: fanInUnavailable }) };

  // Core 4.7-15: a field denial is decided from the grant before any declaration or record is read; a granted control reads both.
  // The list route takes no instance_id from a client (its grant names the instance); sending one is a 400 on both requests.
  const denied = await send(single.token, list, { fields: DENIED_FIELD }).catch(() => null);
  const granted = await send(single.token, list, { fields: "id" }).catch(() => null);
  const deniedTrace = await traceOf(denied, "metadata").catch(() => null);
  const grantedTrace = await traceOf(granted, "metadata").catch(() => null);
  let fieldLookupOrder: FieldLookupCapture | undefined;
  if (denied?.requestId && deniedTrace && granted?.requestId && grantedTrace) {
    const scopeAlias = sha(`${stream}:field-denial`);
    const context = { buildAlias, fixtureAlias, scopeAlias };
    const refusalAlias = sha(`field-refusal:${denied.requestId}`);
    fieldLookupOrder = {
      provenance: "independent-authorized-capture",
      ...context,
      refusal: { requestAlias: refusalAlias, status: denied.status, code: denied.code ?? "" },
      trace: { ...context, requestAlias: refusalAlias, completeThroughDecision: deniedTrace.complete, events: fieldEvents(deniedTrace) },
      control: { ...context, requestAlias: sha(`field-control:${granted.requestId}`), status: granted.status, events: fieldEvents(grantedTrace) },
    };
  }
  return { ...(firstLookupOrder && { firstLookupOrder }), ...(fieldLookupOrder && { fieldLookupOrder }) };
}
