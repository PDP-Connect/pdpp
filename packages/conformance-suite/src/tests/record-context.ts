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
// contexts all pass but whose list is shorter than the full set reports Not verified and names the missing
// contexts; it never passes on the contexts it happened to reach.
//
// Read only fixture streams with a complete disposable record inventory. Check returned rows against that
// inventory before keeping evidence. The foreign owner's independent inventory may be empty.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { IssuedGrant, SeededStream, TargetAdapter } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { isStop } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable as notApplicableVerdict, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { ownerFilterRefused, ownerFilterRefusedApplicability } from "./owner-filter-offer.ts";
import { sample } from "./record-operator.ts";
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
  readonly binding?: true;
  readonly label: string;
  readonly path?: string;
  readonly query?: Query;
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

/** A list payload or a protocol error is required to distinguish contradiction from unavailability. */
function continuationDecision(response: PdppResponse): boolean {
  if (isCursorExpired(response) || isNonDecision(response.status) || response.status >= 500) {
    return false;
  }
  const error = errorBody(response);
  return response.status >= 200 && response.status < 300
    ? rows(response.json) !== undefined
    : response.status >= 400 && typeof error?.code === "string" && typeof error.type === "string";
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

function recordReplay(walk: Walk, reply: PdppResponse, label: string, token: "page cursor" | "changes_since token") {
  if (!continuationDecision(reply)) {
    walk.missing.push(`${label} (the changed-context replay had no decoded protocol reply)`);
    return;
  }
  const fault = refusalFault(reply, label, token);
  if (fault) {
    walk.failures.push(fault);
  } else {
    walk.observed.push(label);
  }
}

/** An unchanged read is only a control when deciding one changed binding. */
function rejectControl(
  walk: Walk,
  lacking: (reason: string) => void,
  controlOnly: boolean,
  gap: string,
  failure: string
): void {
  if (controlOnly) {
    lacking(gap);
  } else {
    walk.failures.push(failure);
  }
}

/** Page cursors: each changed context is tested with a newly issued cursor. */
async function walkPageCursors(
  adapter: TargetAdapter,
  origin: Caller,
  variants: readonly Variant[],
  walk: Walk,
  controlOnly = false
) {
  const lacking = (why: string) => walk.missing.push(...variants.map((variant) => `${variant.label} (${why})`));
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
  if (!continuationDecision(same)) {
    lacking("unchanged page-cursor comparison had no decoded protocol reply");
    return;
  }
  if (same.status !== 200 || !sameRows?.length || sameRows.some((row) => identity(row) === identity(firstRow))) {
    rejectControl(
      walk,
      lacking,
      controlOnly,
      "the original cursor did not continue before the binding was changed",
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
    const terminalAllowed = object(fresh.json)?.has_more === false;
    if (fresh.status !== 200 || !freshRows || !(own || terminalAllowed)) {
      walk.missing.push(`${variant.label} (the changed context did not open a usable page: ${fresh.status})`);
      continue;
    }
    if (own) {
      // Core 2247: follow the cursor with the same context that produced it, including any changes_since.
      const resumed = await read(adapter, caller, { cursor: own, limit: "1" }, walk);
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
    recordReplay(walk, replay, variant.label, "page cursor");
  }
}

/** `changes_since` tokens: each changed context is tested with a newly issued checkpoint. */
async function walkSyncTokens(
  adapter: TargetAdapter,
  origin: Caller,
  variants: readonly Variant[],
  walk: Walk,
  controlOnly = false
) {
  const lacking = (why: string) => walk.missing.push(...variants.map((variant) => `${variant.label} (${why})`));
  const opened = await read(adapter, origin, { changes_since: "beginning", limit: "100" }, walk);
  const checkpoint = terminalToken(opened);
  if (!(checkpoint && rows(opened.json)?.length)) {
    lacking("the origin session did not populate a copy and return a terminal checkpoint");
    return;
  }
  const same = await read(adapter, origin, { changes_since: checkpoint, limit: "100" }, walk);
  if (!continuationDecision(same)) {
    lacking("unchanged changes_since comparison had no decoded protocol reply");
    return;
  }
  if (!terminalToken(same)) {
    rejectControl(
      walk,
      lacking,
      controlOnly,
      "the original checkpoint did not resume before the binding was changed",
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
    recordReplay(walk, replay, variant.label, "changes_since token");
  }
}

type Family = "page" | "sync";

async function walkFamily(
  adapter: TargetAdapter,
  family: Family,
  origin: Caller,
  variants: readonly Variant[],
  walk: Walk,
  controlOnly = false
) {
  if (variants.length > 0) {
    await (family === "page" ? walkPageCursors : walkSyncTokens)(adapter, origin, variants, walk, controlOnly);
  }
}

/**
 * The verdict: any refusal that was not given fails; otherwise the case passes only when every named context was
 * observed. A shorter list is Not verified, with what was observed and what was not.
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
  const observed = walk.observed.length > 0 ? walk.observed.join("; ") : "no changed context";
  if (walk.missing.length === 0 && notConstructed.length > 0) {
    // Every unobserved context lacks only a fixture the kit could supply: the product answered the same way each time, so
    // this is a named missing input, not a rerun.
    return notRun(
      reason.fixture(
        "disposable-context-inputs",
        `${subject} walk observed ${observed}. Requires a fixture for: ${notConstructed.join("; ")}.`
      ),
      walk.evidence
    );
  }
  return inconclusive(
    `${subject} walk observed ${observed}. Not observed: ${missing.join("; ") || "every context"}.`,
    walk.evidence
  );
}

/** Stop on an undeclared fixture row or unconfirmed contract before retaining that response. */
async function judged(subject: string, run: (walk: Walk) => Promise<readonly string[]>): Promise<CaseVerdict> {
  const walk = newWalk();
  try {
    return verdict(walk, await run(walk), subject);
  } catch (error) {
    if (error instanceof ForeignRows) {
      return verdict(
        walk,
        [
          "a disposable fixture inventory naming every row a later read returns (a later read was outside the caller's inventory)",
        ],
        subject
      );
    }
    if (isStop(error)) {
      return verdict(walk, [error.message], subject);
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
      need: reason.fixture(
        "disposable-context-stream",
        family === "page"
          ? "Requires a disposable stream with at least two records and two selectable fields."
          : "Requires a disposable stream with up to 100 records and two selectable fields."
      ),
    } as const;
  }
  const [firstField, secondField] = primary.fields;
  const shape = { streams: [{ name: primary.name, fields: [...primary.fields] }] };
  const notConstructed: string[] = [];
  const bindingNotConstructed: string[] = [];
  const original = await adapter.issueGrant(shape);
  if (!original) {
    return { need: reason.control("issueGrant", "The target could not issue a grant over the stream.") };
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
    allowed: clientRows(primary, original),
    path: recordsPath(context, primary.name),
    query: { fields: firstField, order: "desc" },
    token: original.accessToken,
  };
  const variants: Variant[] = [
    {
      binding: true,
      label: `the fields selection ${secondField} in place of ${firstField}`,
      query: { fields: secondField },
    },
    { binding: true, label: "no fields selection in place of one", query: { fields: undefined } },
    { label: "the opposite order", query: { order: "asc" } },
  ];
  if (family === "page") {
    variants.push({ label: "an added changes_since=beginning", query: { changes_since: "beginning" } });
  }
  if (other && other.grantId !== original.grantId && other.accessToken !== original.accessToken) {
    variants.unshift({
      allowed: clientRows(primary, other),
      binding: true,
      label: "another independently issued grant",
      token: other.accessToken,
    });
  } else {
    bindingNotConstructed.push("another independently issued grant over the same stream and fields");
  }
  const crossStream =
    both && secondStream
      ? {
          origin: {
            allowed: clientRows(primary, both),
            path: recordsPath(context, primary.name),
            query: { order: "desc" },
            token: both.accessToken,
          } satisfies Caller,
          variants: [
            {
              allowed: clientRows(secondStream, both),
              label: "another stream under the same grant",
              path: recordsPath(context, secondStream.name),
            },
          ],
        }
      : undefined;
  if (!crossStream) {
    notConstructed.push("another stream under the same grant (no second stream, or no grant covering both)");
  }
  return { bindingNotConstructed, crossStream, notConstructed, origin, variants } as const;
}

async function clientContextVerdict(context: CaseContext, family: Family): Promise<CaseVerdict> {
  const subject = family === "page" ? "Client page cursor" : "Client changes_since token";
  const plan = await clientContexts(context, family);
  if ("need" in plan) {
    return notRun(plan.need);
  }
  const bindings = await judged(subject, async (walk) => {
    await walkFamily(
      context.adapter,
      family,
      plan.origin,
      plan.variants.filter(({ binding }) => binding),
      walk,
      true
    );
    return plan.bindingNotConstructed;
  });
  const contextVariants = await judged(subject, async (walk) => {
    await walkFamily(
      context.adapter,
      family,
      plan.origin,
      plan.variants.filter(({ binding }) => !binding),
      walk
    );
    if (plan.crossStream) {
      await walkFamily(context.adapter, family, plan.crossStream.origin, plan.crossStream.variants, walk);
    }
    return plan.notConstructed;
  });
  const primary =
    [bindings, contextVariants].find(({ outcome }) => outcome === "fail") ??
    [bindings, contextVariants].find(isUndecidedOutcome) ??
    bindings;
  return {
    ...primary,
    evidence: [...(bindings.evidence ?? []), ...(contextVariants.evidence ?? [])],
    byRecord: { "4.7-23": bindings },
  };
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

/**
 * The rows a client grant may return from a disposable stream, under the identities the client sees. A client reads a
 * connection under its own handle, not the owner's connection id that `disposableOwnerRecords` carries, so the owner
 * identities cannot be compared directly. The grant's `beginningSyncInventory` (independent fixture state, client-visible
 * identities) names the handle and, for its own stream, every row. For another stream under the same grant the declared
 * ids are kept and only the grant's one handle replaces the owner's connection id. A row with an undeclared id, another
 * stream or another handle is still refused. Without an inventory the owner identities stand, as before.
 */
export function clientRows(stream: SeededStream, grant: IssuedGrant): (row: Row) => boolean {
  const inventory = grant.beginningSyncInventory;
  if (inventory?.stream === stream.name) {
    const visible = new Set(inventory.records.map((record) => `${record.id}\u0000${record.instanceId}`));
    return (row) => row.stream === stream.name && visible.has(identity(row));
  }
  const handles = new Set((inventory?.records ?? []).map((record) => record.instanceId));
  const [handle] = [...handles];
  if (handles.size !== 1 || handle === undefined) {
    return declaredRows(stream);
  }
  const ids = new Set((stream.disposableOwnerRecords ?? []).map((record) => record.id));
  return (row) =>
    row.stream === stream.name && row.instance_id === handle && typeof row.id === "string" && ids.has(row.id);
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
    return { need: reason.control("ownerToken", "The target declares no owner tokens.") };
  }
  const token = await adapter.ownerToken();
  const fits = (stream: SeededStream) =>
    family === "page" ? stream.recordCount >= 2 : stream.recordCount > 0 && stream.recordCount <= 100;
  const primary = streams.find((stream) => fits(stream) && disposableStream(stream) && stream.fields.length > 1);
  if (!(token && primary)) {
    return {
      need: token
        ? reason.fixture(
            "disposable-context-stream",
            "Requires a stream whose every record is declared in disposableOwnerRecords, with two selectable fields and enough records to page."
          )
        : reason.control("ownerToken", "Requires an owner token."),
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

  const notApplicable: string[] = [];
  const foreignToken = await adapter.foreignSubjectOwnerToken?.();
  const foreignIds = foreignToken ? await adapter.foreignSubjectRecordIds?.(primary.name) : undefined;
  if (foreignToken && foreignToken !== token && foreignIds) {
    const known = new Set(foreignIds);
    variants.push({
      allowed: (row) => row.stream === primary.name && typeof row.id === "string" && known.has(row.id),
      label: "another owner subject",
      token: foreignToken,
    });
  } else if (adapter.ownerSubjectExchange) {
    // Core 2247 binds the owner's subject. A product whose owner route mints one subject offers no cursor or token a
    // second subject could meet, so that leg does not apply; the recorded owner-credential exchange is the evidence.
    await decidingRun(adapter.ownerSubjectExchange);
    notApplicable.push(
      "the second-subject leg does not apply (single-owner-subject): the recorded owner-credential exchange takes only a source and returns one bearer, so the product mints one owner subject"
    );
  } else {
    notConstructed.push(
      "another owner subject (no foreignSubjectOwnerToken, or no foreignSubjectRecordIds naming that subject's own records), kit-lacks-second-owner"
    );
  }
  return { notApplicable, notConstructed, origin, variants } as const;
}

async function ownerContextVerdict(context: CaseContext, family: Family): Promise<CaseVerdict> {
  const subject = family === "page" ? "Owner page cursor" : "Owner changes_since token";
  const plan = await ownerContexts(context, family);
  if ("need" in plan) {
    return notRun(plan.need);
  }
  return await judged(subject, async (walk) => {
    await walkFamily(context.adapter, family, plan.origin, plan.variants, walk);
    walk.observed.push(...plan.notApplicable);
    return plan.notConstructed;
  });
}

// ------------------------------------------------------------------------ owner exact filters ---

const FILTER_FIELD = "label";
type FilterInventory = ReadonlyMap<string, string>;

function expectedFilterRow(row: Row, inventory: FilterInventory): boolean {
  return (
    row.deleted !== true &&
    inventory.has(identity(row)) &&
    object(row.data)?.[FILTER_FIELD] === inventory.get(identity(row))
  );
}

/** Verify each live row, including its seeded field value, exactly once before using the opening's token. */
async function exactFilterOpening(
  readPage: (query: Query) => Promise<PdppResponse>,
  first: PdppResponse,
  expected: FilterInventory,
  family: Family,
  limit: number
): Promise<{ checkpoint: string | undefined } | string> {
  const remaining = new Map(expected);
  let response = first;
  for (let page = 0; page <= expected.size; page += 1) {
    const data = rows(response.json);
    if (response.status !== 200 || !data || data.length > limit) {
      return `returned an unusable page (HTTP ${response.status})`;
    }
    for (const row of data) {
      if (!expectedFilterRow(row, remaining)) {
        return "returned a duplicate, unexpected record, or incorrect filter field value";
      }
      remaining.delete(identity(row));
    }
    const body = object(response.json);
    if (body?.has_more === false) {
      return exactFilterTerminal(response, family, remaining.size);
    }
    if (body?.has_more !== true || typeof body.next_cursor !== "string" || !body.next_cursor || !data.length) {
      return "did not provide a usable next page";
    }
    // biome-ignore lint/performance/noAwaitInLoops: each page needs the previous page's cursor.
    response = await readPage({ cursor: body.next_cursor, limit: String(limit) });
  }
  return "did not terminate after returning the fixture inventory";
}

function exactFilterTerminal(response: PdppResponse, family: Family, remaining: number) {
  if (remaining > 0) {
    return `ended before returning ${remaining} expected record(s)`;
  }
  const checkpoint = terminalToken(response);
  return family === "sync" && !checkpoint ? "ended without a sync checkpoint" : { checkpoint };
}

async function ownerExactFilterContext(context: CaseContext, family: Family): Promise<CaseVerdict> {
  const { adapter } = context;
  const fixture = await adapter.recordOperatorFixture?.("mutable_state");
  const query = fixture?.ownerQuery ?? {};
  if (!fixture || Object.keys(query).some((key) => key.startsWith("filter[")) || query.cursor || query.changes_since) {
    return notRun(
      reason.control("seed", "Requires a fresh mutable recordOperatorFixture with an unfiltered owner query.")
    );
  }
  const value = "filter-match";
  const inputs = ["filter-first", "filter-second", "filter-other"].map((id) => {
    const input = sample(fixture.stream, id);
    return { ...input, data: { ...input.data, label: id === "filter-other" ? "filter-nonmatch" : value } };
  });
  const all = new Map(inputs.map(({ key, data }) => [`${String(key)}\u0000${fixture.instanceId}`, String(data.label)]));
  const matches = new Map([...all].filter(([, label]) => label === value));
  const origin: Caller = {
    allowed: (row) =>
      row.stream === fixture.stream &&
      typeof row.id === "string" &&
      typeof row.instance_id === "string" &&
      all.has(identity(row)),
    path: recordsPath(context, fixture.stream),
    query,
    token: fixture.ownerToken,
  };
  const filtered: Caller = { ...origin, query: { ...query, [`filter[${FILTER_FIELD}]`]: value } };
  const walk = newWalk();
  const readFor = (caller: Caller) => (page: Query) => read(adapter, caller, page, walk);
  try {
    // Confirm the owner's query reaches only the new empty fixture before attaching record evidence.
    const empty = await requestCore(adapter.baseUrl, origin.path, {
      token: origin.token,
      query: { ...query, ...exactFilterStart(family, 100) },
    });
    if (empty.status !== 200 || object(empty.json)?.has_more !== false || rows(empty.json)?.length !== 0) {
      return notRun(
        reason.fixture(
          "disposable-owner-records",
          "The operator fixture did not establish an empty scoped owner opening."
        )
      );
    }
    for (const input of inputs) {
      // biome-ignore lint/performance/noAwaitInLoops: commit each fixture record before opening either control.
      if ((await arrange("insert a disposable owner record", () => fixture.write(input))) !== "accepted") {
        return notRun(
          reason.productAnswered(
            "recordOperatorFixture.write",
            "The operator fixture did not accept all three disposable owner records."
          )
        );
      }
    }
    for (const [caller, expected] of [
      [origin, all],
      [filtered, matches],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: establish the unfiltered control before the filtered control.
      const problem = await checkExactFilterControl(
        readFor(caller),
        family,
        expected,
        caller === filtered,
        walk.evidence
      );
      if (problem) {
        return problem;
      }
    }
    // A fresh token keeps a refusal of an already consumed token from satisfying the binding check.
    const issued = await issueExactFilterReplay(readFor(origin), family, all);
    if (!issued) {
      return inconclusive(
        "The unfiltered opening did not issue a fresh token with the expected records.",
        walk.evidence
      );
    }
    return await checkExactFilterReplay(readFor(filtered), family, issued, walk.evidence);
  } catch (error) {
    if (error instanceof ForeignRows) {
      return notRun(
        reason.fixture(
          "disposable-owner-records",
          "An owner filter control returned a record outside the scoped disposable inventory."
        ),
        walk.evidence
      );
    }
    if (isStop(error)) {
      return notRun(reason.fixture("disposable-owner-records", error.message), walk.evidence);
    }
    throw error;
  }
}

function exactFilterStart(family: Family, limit: number): Query {
  return { changes_since: family === "sync" ? "beginning" : undefined, limit: String(limit) };
}

/** The cases that decide Core 2413's cursor binding when the target offers no owner filter to bind. */
const EXACT_FILTER_SIBLINGS: Record<Family, string> = {
  page: "Core 2413 (cursor binding) is decided by the sibling cases legacy:RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order and legacy:RS-21/client-page-cursor-binds-grant-stream-fields-and-order; this case reports only that owner filters are not offered.",
  sync: "Core 2413 (cursor binding) is decided by the sibling cases legacy:RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order and legacy:RS-21/client-page-cursor-binds-grant-stream-fields-and-order; this case reports only that owner filters are not offered.",
};

async function checkExactFilterControl(
  readPage: (query: Query) => Promise<PdppResponse>,
  family: Family,
  expected: FilterInventory,
  filtered: boolean,
  evidence: readonly Evidence[]
): Promise<CaseVerdict | undefined> {
  const label = filtered ? "The exact-filter opening" : "The unfiltered opening";
  const first = await readPage(exactFilterStart(family, 100));
  if (filtered && ownerFilterRefused(first)) {
    // Core 2234 makes owner filters optional. Core 2413's cursor binding is decided by the sibling cases, not this one.
    return notApplicableVerdict(
      `The target refused an owner exact filter on "${FILTER_FIELD}" (HTTP ${first.status}) and served no records, so it does not offer owner filters (measured).`,
      ownerFilterRefusedApplicability(first, FILTER_FIELD, EXACT_FILTER_SIBLINGS[family]),
      evidence
    );
  }
  const opened = await exactFilterOpening(readPage, first, expected, family, 100);
  if (typeof opened === "string") {
    return notRun(reason.input("capability:live-passthrough", `${label} ${opened}.`), evidence);
  }
  if (family === "sync") {
    const resumed = await readPage({ changes_since: opened.checkpoint, limit: "100" });
    if (!terminalToken(resumed) || rows(resumed.json)?.length !== 0) {
      return inconclusive(`${label} did not resume to an empty terminal sync page (HTTP ${resumed.status}).`, evidence);
    }
    return undefined;
  }
  const paged = await readPage(exactFilterStart(family, 1));
  const result = await exactFilterOpening(readPage, paged, expected, family, 1);
  if (typeof result === "string") {
    return inconclusive(`${label} with pagination ${result}.`, evidence);
  }
  return undefined;
}

async function issueExactFilterReplay(
  readPage: (query: Query) => Promise<PdppResponse>,
  family: Family,
  expected: FilterInventory
): Promise<Query | undefined> {
  const first = await readPage(exactFilterStart(family, family === "page" ? 1 : 100));
  if (family === "page") {
    const cursor = nextCursor(first);
    const row = rows(first.json)?.[0];
    return cursor && row && expectedFilterRow(row, expected) ? { cursor, limit: "1" } : undefined;
  }
  const opened = await exactFilterOpening(readPage, first, expected, family, 100);
  return typeof opened === "string" ? undefined : { changes_since: opened.checkpoint, limit: "100" };
}

async function checkExactFilterReplay(
  readPage: (query: Query) => Promise<PdppResponse>,
  family: Family,
  issued: Query,
  evidence: readonly Evidence[]
): Promise<CaseVerdict> {
  try {
    const replay = await readPage(issued);
    const { status } = replay;
    if (status === 429 || status >= 500) {
      return inconclusive(`The owner exact filter replay was unavailable (HTTP ${status}).`, evidence);
    }
    if (isCursorExpired(replay)) {
      return inconclusive("The owner exact filter replay reported expiry (HTTP 410 cursor_expired).", evidence);
    }
    if (!continuationDecision(replay)) {
      return inconclusive("The owner exact filter replay had no decoded protocol reply.", evidence);
    }
    const fault = refusalFault(
      replay,
      "the owner exact filter",
      family === "page" ? "page cursor" : "changes_since token"
    );
    return fault ? fail(fault, evidence) : pass(evidence);
  } catch (error) {
    if (error instanceof ForeignRows) {
      return fail("The exact filter comparison returned a record outside the scoped disposable inventory.", evidence);
    }
    throw error;
  }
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

function ownerResumeGap(walk: Walk, reply: PdppResponse, label: string, expected: string): string | undefined {
  const missing = continuationDecision(reply)
    ? undefined
    : `${label}: the resumed owner session had no deciding reply (HTTP ${reply.status})`;
  if (missing === undefined) {
    walk.failures.push(`${label}: the resumed owner session did not return ${expected} (HTTP ${reply.status}).`);
  }
  return missing;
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
    return ownerResumeGap(walk, unchanged, projection.label, "an unchanged terminal page");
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
      return ownerResumeGap(
        walk,
        delta,
        `${projection.label} after changing ${field}`,
        `a terminal page with ${expectation}`
      );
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
    return notRun(
      reason.control(
        "writeRecordField",
        "Requires owner tokens and the writeRecordField hook, so a change can be confined to one field of a disposable owner record."
      )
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
    return notRun(
      reason.control(
        "seed",
        "Requires a mutable_state stream whose every record is declared disposable and whose required fields the adapter states."
      )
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
      const problem = await checkOwnerProjection(adapter, broad, stream, projection, write, walk);
      if (problem) {
        // What the target answered, not a missing kit input.
        walk.missing.push(problem);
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
      "An owner page cursor continues under its own context and is refused with invalid_cursor under another subject, stream, fields, view, order, opening sync input, each with a valid read of the changed context.",
    run: (context) => ownerContextVerdict(context, "page"),
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    requirementId: "RS-21",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner changes_since token over disposable records resumes under its own context and is refused with invalid_cursor under another subject, stream, fields selection, view or order, each with a valid read of the changed context.",
    run: (context) => ownerContextVerdict(context, "sync"),
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-exact-filter",
    requirementId: "RS-21",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner page cursor is refused with invalid_cursor when an accepted exact filter is added, after both contexts return their independently expected records across pages.",
    run: (context) => ownerExactFilterContext(context, "page"),
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-exact-filter",
    requirementId: "RS-21",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens && adapter.capabilities.incrementalSync,
    assertion:
      "An owner sync checkpoint is refused with invalid_cursor when an accepted exact filter is added, after both contexts return their independently expected records and resume their own checkpoints.",
    run: (context) => ownerExactFilterContext(context, "sync"),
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
