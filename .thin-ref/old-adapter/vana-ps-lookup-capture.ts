// The order of a Personal Server's own lookups while it refuses an ordinary request (Core 8.12-11, 8.13-3, 8.L2234a,
// RS-9a-lookup-order). The target runs with PDPP_LOOKUP_TRACE=1; this module sends the ordinary refusal and a control
// that does look up, reads each request's id from the response header, and reads the trace back with the operator
// credential. Nothing here sends a trace credential with the ordinary request, and no trace is inferred from the wire answer.

import { createHash } from "node:crypto";
import type { ResourcesFamily } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
export type LookupOrderCapture = NonNullable<NonNullable<ResourcesFamily["reviewReceipts"]>["firstLookupOrder"]>;
type Leg = LookupOrderCapture["legs"][number];
type Category = Leg["category"];

/** Kinds that mean the server consulted stored data or declarations; token and grant checks come first by design. */
const STORAGE_KINDS: Readonly<Record<"metadata" | "record", ReadonlySet<string>>> = {
  metadata: new Set(["stream", "record", "replica", "blob"]),
  record: new Set(["record", "replica", "blob"]),
};

export interface LookupCaptureContext {
  readonly base: string;
  readonly http: Fetch;
  readonly operatorToken: string;
  readonly ownerToken: string;
  /** A client bearer for the primary stream's first instance. */
  readonly clientToken: string;
  /** A client bearer that names both instances, or undefined when the product refuses that grant. */
  readonly twoInstanceClientToken?: string;
  readonly stream: string;
  readonly recordId: string;
  readonly sharedRecordId: string;
  /** The first instance handle as the client sees it. */
  readonly clientInstance: string;
  readonly ownerInstance: string;
  readonly buildCommit: string;
  readonly fixtureAlias: string;
  readonly clientFanInAnswer?: ClientFanInAnswer;
}

export interface Exchange {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | null;
  readonly body: Record<string, unknown>;
}

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export async function send(context: Pick<LookupCaptureContext, "base" | "http">, token: string, path: string, query: Record<string, string>): Promise<Exchange> {
  const url = new URL(`${context.base}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await context.http(url, { headers: { authorization: `Bearer ${token}` } });
  const parsed: unknown = await response.json().catch(() => ({}));
  const body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const error = typeof body.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : {};
  return {
    status: response.status,
    code: typeof error.code === "string" ? error.code : undefined,
    requestId: response.headers.get("x-pdpp-request-id"),
    body,
  };
}

interface TraceRead {
  readonly events: readonly Record<string, unknown>[];
  readonly decisionSequence: number;
  readonly firstLookupSequence: number | null;
  readonly complete: boolean;
}

/** Read one request's trace as the operator; null unless the transcript is closed, ordered and has one decision. */
export async function readTrace(
  context: Pick<LookupCaptureContext, "base" | "http" | "operatorToken">,
  requestId: string | null,
  phase: "metadata" | "record"
): Promise<TraceRead | null> {
  if (!requestId) return null;
  const response = await context.http(`${context.base}/pdpp/operator/lookup-trace/${encodeURIComponent(requestId)}`, {
    headers: { authorization: `Bearer ${context.operatorToken}` },
  });
  if (response.status !== 200) return null;
  const read: unknown = await response.json().catch(() => null);
  const events = (read as { events?: unknown } | null)?.events;
  if (!Array.isArray(events) || (read as { requestId?: unknown }).requestId !== requestId) return null;
  let decisionSequence: number | null = null;
  let first: number | null = null;
  let complete = false;
  for (const [index, raw] of events.entries()) {
    const event = raw as Record<string, unknown>;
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
  return decisionSequence === null ? null : { events: events as Record<string, unknown>[], decisionSequence, firstLookupSequence: first, complete };
}

export interface Plan {
  readonly category: Category;
  readonly actor: "client" | "owner";
  readonly phase: "metadata" | "record";
  readonly token: string;
  readonly path: string;
  readonly refusal: Record<string, string>;
  readonly control: Record<string, string>;
  readonly eligibleInstanceCount?: number;
}

export function plans(c: LookupCaptureContext): Plan[] {
  const list = `/v1/streams/${c.stream}/records`;
  const detail = `${list}/${encodeURIComponent(c.recordId)}`;
  const inst = { instance_id: c.clientInstance };
  const out: Plan[] = [
    { category: "list-expand", actor: "client", phase: "metadata", token: c.clientToken, path: list, refusal: { "expand[]": "no_such_relation" }, control: {} },
    { category: "list-expand-limit", actor: "client", phase: "metadata", token: c.clientToken, path: list, refusal: { "expand_limit[no_such_relation]": "1" }, control: {} },
    { category: "detail-expand", actor: "client", phase: "metadata", token: c.clientToken, path: detail, refusal: { ...inst, "expand[]": "no_such_relation" }, control: inst },
    { category: "detail-expand-limit", actor: "client", phase: "metadata", token: c.clientToken, path: detail, refusal: { ...inst, "expand_limit[no_such_relation]": "1" }, control: inst },
    { category: "list-filter", actor: "client", phase: "metadata", token: c.clientToken, path: list, refusal: { "filter[title]": "x" }, control: {} },
    { category: "sync-filter", actor: "client", phase: "metadata", token: c.clientToken, path: list, refusal: { changes_since: "beginning", "filter[title]": "x" }, control: { changes_since: "beginning" } },
    { category: "detail-filter", actor: "client", phase: "metadata", token: c.clientToken, path: detail, refusal: { ...inst, "filter[id][gte]": "x" }, control: inst },
    { category: "owner-detail-missing-instance", actor: "owner", phase: "record", token: c.ownerToken, path: `${list}/${encodeURIComponent(c.sharedRecordId)}`, refusal: {}, control: { instance_id: c.ownerInstance }, eligibleInstanceCount: 2 },
  ];
  if (c.twoInstanceClientToken) {
    out.push({ category: "client-detail-missing-instance", actor: "client", phase: "record", token: c.twoInstanceClientToken, path: `${list}/${encodeURIComponent(c.sharedRecordId)}`, refusal: {}, control: { instance_id: c.clientInstance }, eligibleInstanceCount: 2 });
  }
  return out;
}

/** One leg per category the server's trace and the fixture let us observe; a leg that cannot be read is left out. */
export async function captureFirstLookupOrder(c: LookupCaptureContext): Promise<LookupOrderCapture | undefined> {
  const buildAlias = sha(`build:${c.buildCommit}`);
  const legs: Leg[] = [];
  for (const plan of plans(c)) {
    const scopeAlias = sha(`${c.stream}:${plan.actor}:${plan.category}`);
    const refusal = await send(c, plan.token, plan.path, plan.refusal).catch(() => null);
    const trace = refusal ? await readTrace(c, refusal.requestId, plan.phase).catch(() => null) : null;
    const control = await send(c, plan.token, plan.path, plan.control).catch(() => null);
    const controlTrace = control ? await readTrace(c, control.requestId, plan.phase).catch(() => null) : null;
    if (!refusal?.requestId || !trace || !control?.requestId || !controlTrace) continue;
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
        completeThroughDecision: trace.complete,
        refusalSequence: trace.decisionSequence,
        firstLookupSequence: trace.firstLookupSequence,
      },
      control: {
        requestAlias: sha(`control:${control.requestId}`),
        buildAlias,
        fixtureAlias: c.fixtureAlias,
        scopeAlias,
        phase: plan.phase,
        status: control.status,
        observedLookup: controlTrace.firstLookupSequence !== null && controlTrace.firstLookupSequence < controlTrace.decisionSequence,
      },
    });
  }
  if (legs.length === 0) return undefined;
  const clientFanInRefusal = clientFanInRefusalReceipt(buildAlias, c.twoInstanceClientToken !== undefined, c.clientFanInAnswer);
  return { provenance: "independent-authorized-capture", buildAlias, fixtureAlias: c.fixtureAlias, legs,
    ...(clientFanInRefusal === undefined ? {} : { clientFanInRefusal }) };
}

/** A passive input from the original grant's typed ProductAnswer observer, not a guessed transport failure. */
export interface ClientFanInAnswer {
  readonly provenance: "typed-product-answer";
  readonly status: number;
  readonly code: string;
}

export function clientFanInRefusalReceipt(
  buildAlias: string,
  hasTwoInstanceGrant: boolean,
  answer: ClientFanInAnswer | undefined,
) {
  if (hasTwoInstanceGrant || answer?.provenance !== "typed-product-answer" ||
      !/^[a-f0-9]{64}$/u.test(buildAlias) || !Number.isInteger(answer.status) || answer.status < 400 || answer.status >= 500 ||
      typeof answer.code !== "string" || !/^[a-z][a-z0-9_]{0,63}$/u.test(answer.code)) return undefined;
  return { buildAlias, requestAlias: sha("client-fan-in-refusal:" + answer.code), status: answer.status, code: answer.code };
}

export type FieldLookupCapture = NonNullable<NonNullable<ResourcesFamily["reviewReceipts"]>["fieldLookupOrder"]>;
type FieldEvent = FieldLookupCapture["trace"]["events"][number];

/** The suite's field-read events from a server trace: the named steps as recorded, and a record or replica read as record data. */
function fieldEvents(read: TraceRead): FieldEvent[] {
  const out: FieldEvent[] = [];
  for (const event of read.events) {
    if (typeof event.field === "string") out.push(event.field as FieldEvent);
    else if (event.kind === "record" || event.kind === "replica") out.push("record-data");
  }
  return out;
}

export interface FieldCaptureContext extends Pick<LookupCaptureContext, "base" | "http" | "operatorToken" | "stream" | "clientToken" | "buildCommit" | "fixtureAlias"> {
  /** A field the grant behind clientToken does not cover. */
  readonly deniedField: string;
  /** A field it does cover. */
  readonly grantedField: string;
}

/** Core 4.7-15: a field denial is decided from the grant before any declaration or record is read; a granted control reads both. */
export async function captureFieldLookupOrder(c: FieldCaptureContext): Promise<FieldLookupCapture | undefined> {
  const list = `/v1/streams/${c.stream}/records`;
  // The list route takes no instance_id from a client (its grant names the instance); sending one is a 400 on both requests.
  const refusal = await send(c, c.clientToken, list, { fields: c.deniedField }).catch(() => null);
  const control = await send(c, c.clientToken, list, { fields: c.grantedField }).catch(() => null);
  const refusalTrace = refusal ? await readTrace(c, refusal.requestId, "metadata").catch(() => null) : null;
  const controlTrace = control ? await readTrace(c, control.requestId, "metadata").catch(() => null) : null;
  if (!refusal?.requestId || !refusalTrace || !control?.requestId || !controlTrace) return undefined;
  const buildAlias = sha(`build:${c.buildCommit}`);
  const scopeAlias = sha(`${c.stream}:field-denial`);
  const context = { buildAlias, fixtureAlias: c.fixtureAlias, scopeAlias };
  const refusalAlias = sha(`field-refusal:${refusal.requestId}`);
  return {
    provenance: "independent-authorized-capture",
    ...context,
    refusal: { requestAlias: refusalAlias, status: refusal.status, code: refusal.code ?? "" },
    trace: { ...context, requestAlias: refusalAlias, completeThroughDecision: refusalTrace.complete, events: fieldEvents(refusalTrace) },
    control: { ...context, requestAlias: sha(`field-control:${control.requestId}`), status: control.status, events: fieldEvents(controlTrace) },
  };
}
