// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ordinary continuation semantics: what a page cursor and a `changes_since` token are bound to (Section 8
// "List records", clauses 8.12-12, 8.12-14, 8.12-15, 8.12-23 and 8.16-8), for client and owner callers.
//
// Each comparison uses a newly issued token and changes exactly one part of its context. Every changed
// context has its own paired controls, so a refusal can be told apart from a fixture that simply cannot read:
//
//   - the unchanged context continues the token (the token works at all);
//   - the changed context reads without any token (the new context is valid);
//   - when that read yields its own token, the changed context continues it.
//
// A changed context that fails either control, or that the target cannot construct (a missing hook, a stream
// too short to page, a second grant that was not issued), is recorded as NOT observed. A case whose observed
// contexts all pass but whose list is shorter than the full set reports `skip` and names the missing
// contexts; it never passes on the contexts it happened to reach.
//
// Read only fixture streams with a complete disposable record inventory. Check returned rows against that
// inventory before keeping evidence. The foreign owner's independent inventory may be empty.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { SeededStream, TargetAdapter } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { CoreContractUnavailable, errorBody, requestCore } from "../harness/http.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, pass, skip } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { object, rows } from "./record-wire.ts";

type Query = Readonly<Record<string, string | undefined>>;
type Row = Record<string, unknown>;

/** A token holder reading one stream's record list with one set of query parameters. */
interface Caller {
  /** Whether a returned row belongs to this caller's disposable fixture. */
  readonly allowed: (row: Row) => boolean;
  readonly path: string;
  readonly query: Query;
  readonly token: string;
}

/** One changed part of the context, expressed as what differs from the origin. */
interface Variant {
  readonly allowed?: (row: Row) => boolean;
  readonly label: string;
  readonly path?: string;
  readonly query?: Query;
  readonly requiresOwnCursor?: true;
  readonly token?: string;
}

/** What the walk learned. `observed` and `missing` together name every context the case set out to change. */
interface Walk {
  readonly evidence: Evidence[];
  readonly failures: string[];
  readonly missing: string[];
  readonly observed: string[];
}

const newWalk = (): Walk => ({ evidence: [], failures: [], missing: [], observed: [] });

class ForeignRows extends Error {}

function merged(origin: Caller, variant: Variant): Caller {
  return {
    allowed: variant.allowed ?? origin.allowed,
    path: variant.path ?? origin.path,
    query: { ...origin.query, ...variant.query },
    token: variant.token ?? origin.token,
  };
}

async function read(adapter: TargetAdapter, caller: Caller, extra: Query, walk: Walk): Promise<PdppResponse> {
  const response = await requestCore(adapter.baseUrl, caller.path, {
    token: caller.token,
    query: { ...caller.query, ...extra },
  });
  // Judge the response before it can become evidence, so that a row the adapter did not declare is never archived.
  if (rows(response.json)?.some((row) => !caller.allowed(row))) {
    throw new ForeignRows();
  }
  walk.evidence.push(response.evidence);
  return response;
}

function nextCursor(response: PdppResponse): string | undefined {
  const body = object(response.json);
  return response.status === 200 &&
    body?.has_more === true &&
    typeof body.next_cursor === "string" &&
    body.next_cursor.length > 0 &&
    rows(response.json)?.length === 1
    ? body.next_cursor
    : undefined;
}

function terminalToken(response: PdppResponse): string | undefined {
  const body = object(response.json);
  const token = body?.next_changes_since;
  return response.status === 200 &&
    body?.has_more === false &&
    typeof token === "string" &&
    token.length > 0 &&
    rows(response.json)
    ? token
    : undefined;
}

/** Whether the refusal matches the Section 8 error table. */
function refusalFault(response: PdppResponse, label: string, token: "page cursor" | "changes_since token") {
  const error = errorBody(response);
  if (response.status === 400 && error?.code === "invalid_cursor" && error.type === "invalid_request_error") {
    return;
  }
  const received = [response.status, error?.code, error?.type].filter(Boolean).join(" ");
  return `A ${token} used with ${label} returned ${received}. Section 8 requires 400 invalid_cursor with type invalid_request_error. The control reads for both contexts succeeded.`;
}

/** Page cursors: each changed context is tested with a newly issued cursor. */
async function walkPageCursors(adapter: TargetAdapter, origin: Caller, variants: readonly Variant[], walk: Walk) {
  const lacking = (reason: string) => walk.missing.push(...variants.map((variant) => `${variant.label} (${reason})`));
  const first = await read(adapter, origin, { limit: "1" }, walk);
  const cursor = nextCursor(first);
  const firstRow = rows(first.json)?.[0];
  if (!(cursor && firstRow)) {
    lacking("the origin read produced no page cursor");
    return;
  }
  // Page size is outside the bound context. Following with a different size still advances the list.
  const same = await read(adapter, origin, { cursor, limit: "2" }, walk);
  const sameRows = rows(same.json);
  if (same.status !== 200 || !sameRows?.length || sameRows.some((row) => identity(row) === identity(firstRow))) {
    walk.failures.push(
      `Following next_cursor under the unchanged context returned HTTP ${same.status} without the next fixture record.`
    );
    return;
  }
  for (const variant of variants) {
    const caller = merged(origin, variant);
    // biome-ignore lint/performance/noAwaitInLoops: each context is read after the previous one so evidence stays ordered.
    const fresh = await read(adapter, caller, { limit: "1" }, walk);
    const freshRows = rows(fresh.json);
    const own = nextCursor(fresh);
    const terminalAllowed = !variant.requiresOwnCursor && object(fresh.json)?.has_more === false;
    if (fresh.status !== 200 || !freshRows || !(own || terminalAllowed)) {
      walk.missing.push(`${variant.label} (the changed context did not open a usable page: ${fresh.status})`);
      continue;
    }
    if (own) {
      // The cursor carries the session selected on page one.
      const resumed = await read(adapter, caller, { cursor: own, changes_since: undefined, limit: "1" }, walk);
      const resumedRows = rows(resumed.json);
      if (
        resumed.status !== 200 ||
        resumedRows?.length !== 1 ||
        resumedRows.some((row) => freshRows.some((freshRow) => identity(freshRow) === identity(row)))
      ) {
        walk.missing.push(`${variant.label} (following its own cursor did not return the next fixture record)`);
        continue;
      }
    }
    const issued = nextCursor(await read(adapter, origin, { limit: "1" }, walk));
    if (!issued) {
      walk.missing.push(`${variant.label} (the origin stopped issuing page cursors)`);
      continue;
    }
    const replay = await read(adapter, caller, { cursor: issued, limit: "1" }, walk);
    const fault = refusalFault(replay, variant.label, "page cursor");
    if (fault) {
      walk.failures.push(fault);
      continue;
    }
    walk.observed.push(variant.label);
  }
}

/** `changes_since` tokens: each changed context is tested with a newly issued checkpoint. */
async function walkSyncTokens(adapter: TargetAdapter, origin: Caller, variants: readonly Variant[], walk: Walk) {
  const lacking = (reason: string) => walk.missing.push(...variants.map((variant) => `${variant.label} (${reason})`));
  const opened = await read(adapter, origin, { changes_since: "beginning", limit: "100" }, walk);
  const checkpoint = terminalToken(opened);
  if (!(checkpoint && rows(opened.json)?.length)) {
    lacking("the origin session did not populate a copy and return a terminal checkpoint");
    return;
  }
  const same = await read(adapter, origin, { changes_since: checkpoint, limit: "100" }, walk);
  if (!terminalToken(same)) {
    walk.failures.push(
      `A changes_since checkpoint was refused (${same.status}) when resumed with the unchanged context that produced it.`
    );
    return;
  }
  for (const variant of variants) {
    const caller = merged(origin, variant);
    // biome-ignore lint/performance/noAwaitInLoops: each context is read after the previous one so evidence stays ordered.
    const fresh = await read(adapter, caller, { changes_since: "beginning", limit: "100" }, walk);
    const own = terminalToken(fresh);
    if (!own) {
      walk.missing.push(`${variant.label} (the changed context did not return a terminal checkpoint: ${fresh.status})`);
      continue;
    }
    const resumed = await read(adapter, caller, { changes_since: own, limit: "100" }, walk);
    if (!terminalToken(resumed)) {
      walk.missing.push(`${variant.label} (the changed context did not resume its own checkpoint: ${resumed.status})`);
      continue;
    }
    const issued = terminalToken(await read(adapter, origin, { changes_since: "beginning", limit: "100" }, walk));
    if (!issued) {
      walk.missing.push(`${variant.label} (the origin stopped issuing terminal checkpoints)`);
      continue;
    }
    const replay = await read(adapter, caller, { changes_since: issued, limit: "100" }, walk);
    const fault = refusalFault(replay, variant.label, "changes_since token");
    if (fault) {
      walk.failures.push(fault);
      continue;
    }
    walk.observed.push(variant.label);
  }
}

type Family = "page" | "sync";

async function walkFamily(
  adapter: TargetAdapter,
  family: Family,
  origin: Caller,
  variants: readonly Variant[],
  walk: Walk
) {
  if (variants.length > 0) {
    await (family === "page" ? walkPageCursors : walkSyncTokens)(adapter, origin, variants, walk);
  }
}

/**
 * The verdict: any refusal that was not given fails; otherwise the case passes only when every named context was
 * observed. A shorter list is `skip`, with what was observed and what was not.
 */
function verdict(walk: Walk, notConstructed: readonly string[], subject: string): CaseVerdict {
  const missing = [...walk.missing, ...notConstructed];
  if (walk.failures.length > 0) {
    const detail = [...walk.failures, ...(missing.length ? [`Not observed: ${missing.join("; ")}.`] : [])];
    return fail(detail.join(" "), walk.evidence);
  }
  if (missing.length === 0 && walk.observed.length > 0) {
    return pass(walk.evidence);
  }
  return {
    outcome: "skip",
    detail: `${subject}: observed ${walk.observed.length > 0 ? walk.observed.join("; ") : "no changed context"}. Not observed: ${missing.join("; ") || "every context"}.`,
    evidence: walk.evidence,
  };
}

/** Stop on an undeclared fixture row or unconfirmed contract before retaining that response. */
async function judged(subject: string, run: (walk: Walk) => Promise<readonly string[]>): Promise<CaseVerdict> {
  const walk = newWalk();
  try {
    return verdict(walk, await run(walk), subject);
  } catch (error) {
    if (error instanceof ForeignRows) {
      return skip(`${subject}: a read returned a record outside the caller's disposable fixture inventory.`);
    }
    if (error instanceof CoreContractUnavailable) {
      return skip(error.message);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------- clients ---

function recordsPath(context: CaseContext, stream: string): string {
  return context.path(`/streams/${encodeURIComponent(stream)}/records`);
}

/** Origins and variants for client grants. The second origin changes only the stream. */
async function clientContexts(context: CaseContext, family: Family) {
  const { adapter, streams } = context;
  const fits = (stream: SeededStream) =>
    family === "page" ? stream.recordCount >= 2 : stream.recordCount > 0 && stream.recordCount <= 100;
  const primary = streams.find((stream) => fits(stream) && disposableStream(stream) && stream.fields.length > 1);
  if (!primary) {
    return {
      skip:
        family === "page"
          ? "Requires a disposable stream with at least two records and two selectable fields."
          : "Requires a disposable stream with up to 100 records and two selectable fields.",
    } as const;
  }
  const [firstField, secondField] = primary.fields;
  const shape = { streams: [{ name: primary.name, fields: [...primary.fields] }] };
  const notConstructed: string[] = [];
  const original = await adapter.issueGrant(shape);
  if (!original) {
    return { skip: "The target could not issue a grant over the stream." } as const;
  }
  const other = await adapter.issueGrant(shape);
  // Any other readable stream will do: the stream is the only part of the context that changes.
  const secondStream = streams.find(
    (stream) =>
      stream.name !== primary.name && disposableStream(stream) && (family === "page" || stream.recordCount <= 100)
  );
  const both = secondStream
    ? await adapter.issueGrant({
        streams: [primary, secondStream].map((stream) => ({ name: stream.name, fields: [...stream.fields] })),
      })
    : null;
  const origin: Caller = {
    allowed: declaredRows(primary),
    path: recordsPath(context, primary.name),
    query: { fields: firstField, order: "desc" },
    token: original.accessToken,
  };
  const variants: Variant[] = [
    { label: `the fields selection ${secondField} in place of ${firstField}`, query: { fields: secondField } },
    { label: "no fields selection in place of one", query: { fields: undefined } },
    { label: "the opposite order", query: { order: "asc" } },
  ];
  if (family === "page") {
    variants.push({ label: "an added changes_since=beginning", query: { changes_since: "beginning" } });
  }
  if (other && other.grantId !== original.grantId && other.accessToken !== original.accessToken) {
    variants.unshift({ label: "another independently issued grant", token: other.accessToken });
  } else {
    notConstructed.push("another independently issued grant over the same stream and fields");
  }
  const crossStream =
    both && secondStream
      ? {
          origin: {
            allowed: declaredRows(primary),
            path: recordsPath(context, primary.name),
            query: { order: "desc" },
            token: both.accessToken,
          } satisfies Caller,
          variants: [
            {
              allowed: declaredRows(secondStream),
              label: "another stream under the same grant",
              path: recordsPath(context, secondStream.name),
            },
          ],
        }
      : undefined;
  if (!crossStream) {
    notConstructed.push("another stream under the same grant (no second stream, or no grant covering both)");
  }
  return { crossStream, notConstructed, origin, variants } as const;
}

async function clientContextVerdict(context: CaseContext, family: Family): Promise<CaseVerdict> {
  const subject = family === "page" ? "Client page cursor" : "Client changes_since token";
  const plan = await clientContexts(context, family);
  if ("skip" in plan) {
    return skip(plan.skip);
  }
  return await judged(subject, async (walk) => {
    await walkFamily(context.adapter, family, plan.origin, plan.variants, walk);
    if (plan.crossStream) {
      await walkFamily(context.adapter, family, plan.crossStream.origin, plan.crossStream.variants, walk);
    }
    return plan.notConstructed;
  });
}

/** RS-21 for client tokens: the grant, `fields`, `order` and stream a `changes_since` token is bound to. */
export const clientSyncCheckpointContext = (context: CaseContext) => clientContextVerdict(context, "sync");

// -------------------------------------------------------------------------------------------- owners ---

const identity = (row: Row) => `${String(row.id)}\u0000${String(row.instance_id)}`;

/** A stream whose every record the adapter declared disposable, so no owner read can return anything else. */
function disposableStream(stream: SeededStream): boolean {
  return stream.recordCount > 0 && stream.disposableOwnerRecords?.length === stream.recordCount;
}

function declaredRows(stream: SeededStream): (row: Row) => boolean {
  const declared = new Set(
    (stream.disposableOwnerRecords ?? []).map((record) => `${record.id}\u0000${record.instanceId}`)
  );
  return (row) => row.stream === stream.name && declared.has(identity(row));
}

/** Pick a declared string field and a value that includes some and excludes other fixture identities. */
function narrowingFilter(fields: readonly string[], visible: readonly Row[], minimum: number) {
  const distinct = new Set(visible.map(identity));
  for (const field of fields) {
    if (!field || field.includes("[") || field.includes("]") || field.includes(".")) {
      continue;
    }
    const byValue = new Map<string, Set<string>>();
    for (const row of visible) {
      const value = object(row.data)?.[field];
      if (row.deleted === true || typeof value !== "string" || value.length === 0) {
        continue;
      }
      const matches = byValue.get(value) ?? new Set<string>();
      matches.add(identity(row));
      byValue.set(value, matches);
    }
    const choice = [...byValue].find(([, matches]) => matches.size >= minimum && matches.size < distinct.size);
    if (choice) {
      const [value, expected] = choice;
      return { expected, field, value };
    }
  }
  return null;
}

/** Establish that an exact filter is legal and changes the visible result for this operation. */
async function ownerExactFilter(
  adapter: TargetAdapter,
  family: Family,
  origin: Caller,
  stream: SeededStream,
  walk: Walk
): Promise<Variant | string> {
  const label = "the owner exact filter";
  if (
    stream.recordCount > 100 ||
    Object.keys(origin.query).some((key) => key.startsWith("filter[")) ||
    origin.query.cursor !== undefined ||
    origin.query.changes_since !== undefined
  ) {
    return `${label} (requires a bounded, unfiltered opening context)`;
  }
  const opening = { changes_since: family === "sync" ? "beginning" : undefined, limit: "100" };
  const broad = await read(adapter, origin, opening, walk);
  const visible = rows(broad.json);
  if (broad.status !== 200 || object(broad.json)?.has_more !== false || !visible) {
    return `${label} (the unfiltered opening read did not return a complete result)`;
  }
  const choice = narrowingFilter(stream.fields, visible, family === "page" ? 2 : 1);
  if (!choice) {
    return `${label} (no visible string value selects a proper subset with enough records for this continuation)`;
  }
  const { expected, field, value } = choice;
  const variant: Variant = {
    label: `${label} on ${field}`,
    query: { [`filter[${field}]`]: value },
    ...(family === "page" && { requiresOwnCursor: true }),
  };
  const filtered = await read(adapter, merged(origin, variant), opening, walk);
  const actual = rows(filtered.json)?.map(identity);
  if (
    filtered.status !== 200 ||
    object(filtered.json)?.has_more !== false ||
    actual?.length !== expected.size ||
    !isDeepStrictEqual(new Set(actual), expected)
  ) {
    return `${variant.label} (the independent opening read did not return the expected narrower result, HTTP ${filtered.status})`;
  }
  return variant;
}

/**
 * A view the stream's own retained declaration publishes to owner reads that resolves to a strict, non-empty
 * subset of its fields. The adapter's record is the oracle: the metadata endpoint is never asked what to use.
 */
function strictOwnerView(
  stream: SeededStream
): { readonly fields: readonly string[]; readonly id: string } | undefined {
  for (const entry of stream.expectedOwnerMetadata?.views ?? []) {
    const { fields, id } = (entry ?? {}) as { fields?: unknown; id?: unknown };
    if (
      typeof id === "string" &&
      Array.isArray(fields) &&
      fields.length > 0 &&
      fields.length < stream.fields.length &&
      fields.every((field) => typeof field === "string" && stream.fields.includes(field))
    ) {
      return { fields: fields as string[], id };
    }
  }
  return undefined;
}

async function ownerContexts(context: CaseContext, family: Family) {
  const { adapter, streams } = context;
  if (!adapter.capabilities.ownerTokens) {
    return { skip: "The target declares no owner tokens." } as const;
  }
  const token = await adapter.ownerToken();
  const fits = (stream: SeededStream) =>
    family === "page" ? stream.recordCount >= 2 : stream.recordCount > 0 && stream.recordCount <= 100;
  const primary = streams.find((stream) => fits(stream) && disposableStream(stream) && stream.fields.length > 1);
  if (!(token && primary)) {
    return {
      skip: "Requires an owner token and a stream whose every record is declared in disposableOwnerRecords, with two selectable fields and enough records to page.",
    } as const;
  }
  const readParams = adapter.ownerReadParams ?? {};
  const origin: Caller = {
    allowed: declaredRows(primary),
    path: recordsPath(context, primary.name),
    query: { ...readParams, order: "desc" },
    token,
  };
  const notConstructed: string[] = [];
  const variants: Variant[] = [
    { label: `the owner fields selection ${primary.fields[0]}`, query: { fields: primary.fields[0] } },
    { label: "the opposite order", query: { order: "asc" } },
  ];
  if (family === "page") {
    variants.push({ label: "an added changes_since=beginning", query: { changes_since: "beginning" } });
  }

  const secondStream = streams.find(
    (stream) =>
      stream.name !== primary.name && disposableStream(stream) && (family === "page" || stream.recordCount <= 100)
  );
  if (secondStream) {
    variants.push({
      allowed: declaredRows(secondStream),
      label: "another stream under the same owner scope",
      path: recordsPath(context, secondStream.name),
    });
  } else {
    notConstructed.push("another stream under the same owner scope (no second fully disposable stream)");
  }

  const view = strictOwnerView(primary);
  if (view) {
    variants.push({ label: `the owner view ${view.id}`, query: { view: view.id } });
  } else {
    notConstructed.push("an owner view (the adapter's retained declaration publishes no strict view of the stream)");
  }

  const foreignToken = await adapter.foreignSubjectOwnerToken?.();
  const foreignIds = foreignToken ? await adapter.foreignSubjectRecordIds?.(primary.name) : undefined;
  if (foreignToken && foreignToken !== token && foreignIds) {
    const known = new Set(foreignIds);
    variants.push({
      allowed: (row) => row.stream === primary.name && typeof row.id === "string" && known.has(row.id),
      label: "another owner subject",
      token: foreignToken,
    });
  } else {
    notConstructed.push(
      "another owner subject (no foreignSubjectOwnerToken, or no foreignSubjectRecordIds naming that subject's own records)"
    );
  }
  return { notConstructed, origin, primary, variants } as const;
}

async function ownerContextVerdict(context: CaseContext, family: Family): Promise<CaseVerdict> {
  const subject = family === "page" ? "Owner page cursor" : "Owner changes_since token";
  const plan = await ownerContexts(context, family);
  if ("skip" in plan) {
    return skip(plan.skip);
  }
  return await judged(subject, async (walk) => {
    const filter = await ownerExactFilter(context.adapter, family, plan.origin, plan.primary, walk);
    if (typeof filter === "string") {
      await walkFamily(context.adapter, family, plan.origin, plan.variants, walk);
      return [...plan.notConstructed, filter];
    }
    await walkFamily(context.adapter, family, plan.origin, [...plan.variants, filter], walk);
    return plan.notConstructed;
  });
}

// ------------------------------------------------------------------------ owner sync eligibility ---

interface Projection {
  /** A writable field the session's effective projection includes. */
  readonly inside: string;
  readonly label: string;
  /** A writable field it excludes. */
  readonly outside: string;
  readonly query: Query;
}

async function checkOwnerProjection(
  adapter: TargetAdapter,
  broad: Caller,
  stream: SeededStream,
  projection: Projection,
  write: NonNullable<TargetAdapter["writeRecordField"]>,
  walk: Walk
): Promise<string | undefined> {
  const caller: Caller = {
    ...broad,
    query: { ...broad.query, ...projection.query },
  };
  const opened = await read(adapter, caller, { changes_since: "beginning", limit: "100" }, walk);
  const checkpoint = terminalToken(opened);
  const subject = rows(opened.json)?.find(
    (row) => row.deleted !== true && Object.hasOwn(object(row.data) ?? {}, projection.inside)
  );
  if (!(checkpoint && subject)) {
    return `${projection.label}: the opening session did not return a terminal checkpoint and a live record with the selected field`;
  }
  if (Object.hasOwn(object(subject.data) ?? {}, projection.outside)) {
    return `${projection.label}: the opening record included the field that must be absent for the control`;
  }
  const belongs = (row: Row) => identity(row) === identity(subject);
  const unchanged = await read(adapter, caller, { changes_since: checkpoint, limit: "100" }, walk);
  let next = terminalToken(unchanged);
  if (!next) {
    return `${projection.label}: an unchanged owner session did not resume to a terminal page`;
  }
  if (rows(unchanged.json)?.some(belongs)) {
    walk.failures.push(`${projection.label}: an owner session with no change redelivered a record.`);
    return undefined;
  }
  for (const [field, eligible, expectation] of [
    [projection.outside, false, "no entry for the record"],
    [projection.inside, true, "one live entry with the new value"],
  ] as const) {
    const marker = `pdpp-conformance-${randomUUID()}`;
    const value = stream.expectedOwnerMetadata?.schemaFieldTypes?.[field] === "array" ? [marker] : marker;
    // biome-ignore lint/performance/noAwaitInLoops: the next read observes this committed write.
    const wrote = await arrange("write one field of the disposable record", () =>
      write(stream.name, String(subject.id), field, value)
    );
    if (!wrote) {
      return `${projection.label}: the target could not write field ${field}`;
    }
    const visible = await read(adapter, broad, { limit: "100" }, walk);
    const currentData = object(rows(visible.json)?.find(belongs)?.data);
    if (!isDeepStrictEqual(currentData?.[field], value)) {
      return `${projection.label}: an ordinary owner read did not observe the written value of ${field}`;
    }
    const delta = await read(adapter, caller, { changes_since: next, limit: "100" }, walk);
    next = terminalToken(delta);
    const changed = rows(delta.json)?.filter(belongs) ?? [];
    const expected = eligible ? [value] : [];
    const received = changed.map((row) => (row.deleted === true ? undefined : object(row.data)?.[field]));
    if (!(next && isDeepStrictEqual(received, expected))) {
      walk.failures.push(
        `${projection.label}: after changing ${field}, the resumed session did not return a terminal page with ${expectation}.`
      );
      return undefined;
    }
  }
  walk.observed.push(projection.label);
  return undefined;
}

async function ownerSyncEligibility(context: CaseContext): Promise<CaseVerdict> {
  const { adapter, streams } = context;
  const write = adapter.writeRecordField?.bind(adapter);
  const token = adapter.capabilities.ownerTokens ? await adapter.ownerToken() : null;
  if (!(token && write)) {
    return skip(
      "Requires owner tokens and the writeRecordField hook, so a change can be confined to one field of a disposable owner record."
    );
  }
  const stream = streams.find(
    (entry) =>
      entry.semantics === "mutable_state" &&
      disposableStream(entry) &&
      new Set(entry.disposableOwnerRecords?.map(({ id }) => id)).size === entry.recordCount &&
      entry.expectedOwnerMetadata?.schemaRequired
  );
  if (!stream) {
    return skip(
      "Requires a mutable_state stream whose every record is declared disposable and whose required fields the adapter states."
    );
  }
  const broad: Caller = {
    allowed: declaredRows(stream),
    path: recordsPath(context, stream.name),
    query: adapter.ownerReadParams ?? {},
    token,
  };
  const required = stream.expectedOwnerMetadata?.schemaRequired ?? [];
  const metadata = stream.expectedOwnerMetadata;
  const writable = stream.fields.filter((field) => {
    const type = metadata?.schemaFieldTypes?.[field];
    return (
      !stream.primaryKey.includes(field) &&
      field !== stream.cursorField &&
      field !== stream.consentTimeField &&
      (type === "string" || (type === "array" && metadata?.schemaFieldItemTypes?.[field] === "string"))
    );
  });
  const elsewhere = writable.find((field) => !required.includes(field));
  const requested = writable.find((field) => field !== elsewhere);
  const projections: Projection[] = [];
  const notConstructed: string[] = [];
  if (requested && elsewhere) {
    projections.push({
      inside: requested,
      label: `the owner fields selection ${requested}`,
      outside: elsewhere,
      query: { fields: requested },
    });
  } else {
    notConstructed.push(
      "an owner fields selection (requires a writable selected field and a different writable optional field)"
    );
  }
  const view = strictOwnerView(stream);
  const inView = view?.fields.find((field) => writable.includes(field));
  const outOfView = writable.find((field) => !(view?.fields.includes(field) || required.includes(field)));
  if (view && inView && outOfView) {
    projections.push({
      inside: inView,
      label: `the owner view ${view.id}`,
      outside: outOfView,
      query: { view: view.id },
    });
  } else {
    notConstructed.push(
      "an owner view (no strict published view with a writable field inside it and another outside it)"
    );
  }
  return await judged("Owner changes_since eligibility", async (walk) => {
    for (const projection of projections) {
      // biome-ignore lint/performance/noAwaitInLoops: each projection changes and reads the same disposable record.
      const reason = await checkOwnerProjection(adapter, broad, stream, projection, write, walk);
      if (reason) {
        notConstructed.push(reason);
      }
    }
    return notConstructed;
  });
}

export const RECORD_CONTEXT_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
    requirementId: "RS-21",
    assertion:
      "A client page cursor continues under its own context and is refused with invalid_cursor under another grant, stream, fields, order or opening sync input, each with a valid read of the changed context.",
    run: (context) => clientContextVerdict(context, "page"),
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    requirementId: "RS-21",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner page cursor continues under its own context and is refused with invalid_cursor under another subject, stream, fields, view, order, opening sync input or supported exact filter, each with a valid read of the changed context.",
    run: (context) => ownerContextVerdict(context, "page"),
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    requirementId: "RS-21",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner changes_since token over disposable records resumes under its own context and is refused with invalid_cursor under another subject, stream, fields selection, view, order or supported exact filter, each with a valid read of the changed context.",
    run: (context) => ownerContextVerdict(context, "sync"),
  },
  {
    caseId: "RS-7/owner-sync-eligibility-follows-session-fields-and-view",
    requirementId: "RS-7",
    appliesWhen: (adapter, streams) =>
      adapter.capabilities.ownerTokens && streams.some((stream) => stream.semantics === "mutable_state"),
    assertion:
      "An owner changes_since session returns a changed record only when the change falls inside its effective fields or resolved view, and not when it falls elsewhere on the record.",
    run: ownerSyncEligibility,
  },
];
