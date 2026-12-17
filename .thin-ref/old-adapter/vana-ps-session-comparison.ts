// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The observer for the same-scope session comparison (Core 294, 4.4-2): token equality or ordering must not signal a change
// that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.
//
// For each actor (a client grant over the primary stream, and the connection-scoped owner), on the disposable server only:
//   - sample continuation tokens twice while nothing has changed (baseline, then a second unchanged batch);
//   - make a hidden change through the family's own write path: a field the actor's scope does not carry, and a record of
//     the other instance, which the actor's scope leaves out;
//   - sample a third batch after the change.
// Each pair of batches goes to a separate program (scripts/compare-token-batches.mjs) that says whether token equality or
// ordering separated them. The receipt keeps only those two booleans, row counts and a fingerprint of the scope; a token
// never leaves this module. "Populated" sessions return the visible rows; "empty" sessions resume from a checkpoint taken
// before the change and return nothing.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { ResourcesFamily } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type Receipts = NonNullable<NonNullable<ResourcesFamily["reviewReceipts"]>["sessionComparison"]>;
type Receipt = NonNullable<Receipts["client-grant"]>;
type Pair = Receipt["populated"];

const SAMPLES = 16;
const COMPARER = fileURLToPath(new URL("../scripts/compare-token-batches.mjs", import.meta.url));
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

export interface SessionComparisonContext {
  readonly base: string;
  readonly http: Fetch;
  readonly stream: string;
  /** The family's own write path (kind patch), and an owner bearer with no field or instance restriction for the independent read. */
  readonly write: (change: { kind: "patch"; stream: string; instanceId: string; id: string; data: Json }) => Promise<void>;
  readonly fullOwnerToken: string;
  /** What each actor reads with: a client bearer for the primary stream and the first connection, and an owner bearer for that connection. */
  readonly actors: Readonly<Record<"client-grant" | "owner-session", { readonly token: string; readonly fields?: string }>>;
  readonly firstInstance: string;
  readonly secondInstance: string;
  /** The first instance's handle as the full owner sees it, and a record that both instances hold, and one only the second holds. */
  readonly sharedId: string;
  readonly secondOnlyId: string;
}

type Source = "sync-beginning" | "sync-page" | "list-page" | "sync-resume";

interface Reading {
  readonly rows: readonly Json[];
  readonly token: string | undefined;
}

async function read(c: SessionComparisonContext, actor: keyof SessionComparisonContext["actors"], query: Record<string, string>, kind: "next_cursor" | "next_changes_since"): Promise<Reading | undefined> {
  const { token, fields } = c.actors[actor];
  const url = new URL(`${c.base}/v1/streams/${encodeURIComponent(c.stream)}/records`);
  for (const [key, value] of Object.entries({ ...query, ...(fields ? { fields } : {}) })) url.searchParams.set(key, value);
  const response = await c.http(url, { headers: { authorization: `Bearer ${token}` } });
  if (response.status !== 200) return undefined;
  const body = object(await response.json().catch(() => undefined));
  const data = Array.isArray(body.data) ? (body.data as Json[]) : undefined;
  if (data === undefined) return undefined;
  const issued = body[kind];
  return { rows: data, token: typeof issued === "string" && issued.length > 0 ? issued : undefined };
}

/** The projection the actor sees, without any token. */
const projection = (rows: readonly Json[]) =>
  JSON.stringify(rows.map((row) => [row.instance_id, row.id, object(row.data).id, object(row.data).title]).sort());

async function batch(c: SessionComparisonContext, actor: keyof SessionComparisonContext["actors"], source: Source, resumeFrom: string): Promise<string[] | undefined> {
  const query: Record<string, Record<string, string>> = {
    "sync-beginning": { changes_since: "beginning", limit: "100" },
    "sync-page": { changes_since: "beginning", limit: "1" },
    "list-page": { limit: "1" },
    "sync-resume": { changes_since: resumeFrom, limit: "100" },
  };
  const kind = source === "sync-beginning" || source === "sync-resume" ? "next_changes_since" : "next_cursor";
  const tokens: string[] = [];
  for (let index = 0; index < SAMPLES; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: samples are taken one after another against an unchanging store
    const reading = await read(c, actor, query[source] ?? {}, kind);
    if (reading?.token === undefined) return undefined;
    if (source === "sync-resume" && reading.rows.length !== 0) return undefined;
    tokens.push(reading.token);
  }
  return tokens;
}

/** Run the separate comparer; undefined when it cannot answer. */
function compare(original: readonly string[], changed: readonly string[]): { equalitySignalled: boolean; orderingSignalled: boolean } | undefined {
  const run = spawnSync(process.execPath, [COMPARER], { input: JSON.stringify({ original, changed }), encoding: "utf8", timeout: 15_000 });
  if (run.status !== 0) return undefined;
  try {
    const answer = object(JSON.parse(run.stdout));
    return typeof answer.equalitySignalled === "boolean" && typeof answer.orderingSignalled === "boolean"
      ? { equalitySignalled: answer.equalitySignalled, orderingSignalled: answer.orderingSignalled }
      : undefined;
  } catch {
    return undefined;
  }
}

async function actorReceipt(c: SessionComparisonContext, actor: keyof SessionComparisonContext["actors"]): Promise<Receipt | undefined> {
  const opening = await read(c, actor, { changes_since: "beginning", limit: "100" }, "next_changes_since");
  if (opening?.token === undefined || opening.rows.length === 0) return undefined;
  const checkpoint = opening.token;
  const projectionBefore = projection(opening.rows);
  const populatedSources: Source[] = ["sync-beginning", "sync-page", "list-page"];
  const sources: Source[] = [...populatedSources, "sync-resume"];

  const take = async (): Promise<Record<Source, string[]> | undefined> => {
    const out: Partial<Record<Source, string[]>> = {};
    for (const source of sources) {
      // biome-ignore lint/performance/noAwaitInLoops: one source at a time keeps the store quiet
      const tokens = await batch(c, actor, source, checkpoint);
      if (tokens === undefined) return undefined;
      out[source] = tokens;
    }
    return out as Record<Source, string[]>;
  };
  const baseline = await take();
  const unchanged = baseline && (await take());
  if (!(baseline && unchanged)) return undefined;

  // The hidden change: a field outside the actor's fields, and a record the actor's scope leaves out.
  const body = `hidden-${Date.now()}`;
  await c.write({ kind: "patch", stream: c.stream, instanceId: c.firstInstance, id: c.sharedId, data: { body } });
  await c.write({ kind: "patch", stream: c.stream, instanceId: c.secondInstance, id: c.secondOnlyId, data: { body } });
  const changed = await take();
  if (!changed) return undefined;

  // Independent readings: the full owner sees the hidden field changed; the actor's own projection did not.
  const detail = await c.http(
    `${c.base}/v1/streams/${encodeURIComponent(c.stream)}/records/${encodeURIComponent(c.sharedId)}?${new URLSearchParams({ instance_id: c.firstInstance })}`,
    { headers: { authorization: `Bearer ${c.fullOwnerToken}` } }
  );
  const firstWritten = detail.status === 200 && object(object(await detail.json().catch(() => undefined)).data).body === body;
  // The other instance's write is read back the same way, so a write that silently did nothing cannot count as a hidden change.
  const other = await c.http(
    `${c.base}/v1/streams/${encodeURIComponent(c.stream)}/records/${encodeURIComponent(c.secondOnlyId)}?${new URLSearchParams({ instance_id: c.secondInstance })}`,
    { headers: { authorization: `Bearer ${c.fullOwnerToken}` } }
  );
  const secondWritten = other.status === 200 && object(object(await other.json().catch(() => undefined)).data).body === body;
  const hiddenChangeOutsideScope = firstWritten && secondWritten;
  const closing = await read(c, actor, { changes_since: "beginning", limit: "100" }, "next_changes_since");
  const sameVisibleProjection = closing !== undefined && projection(closing.rows) === projectionBefore;
  const empty = await read(c, actor, { changes_since: checkpoint, limit: "100" }, "next_changes_since");
  if (!(closing && empty && empty.rows.length === 0)) return undefined;

  const scopeFingerprint = sha(JSON.stringify(["session-comparison", actor, c.stream, c.firstInstance, c.actors[actor].fields ?? "grant-fields"]));
  const leg = (against: Record<Source, string[]>, kinds: readonly Source[], visibleRows: number) => {
    let equalitySignalled = false;
    let orderingSignalled = false;
    for (const source of kinds) {
      const result = compare(baseline[source], against[source]);
      if (!result) return undefined;
      equalitySignalled ||= result.equalitySignalled;
      orderingSignalled ||= result.orderingSignalled;
    }
    return { scopeFingerprint, visibleRows, equalitySignalled, orderingSignalled };
  };
  const pair = (kinds: readonly Source[], visibleRows: number): Pair | undefined => {
    const quiet = leg(unchanged, kinds, visibleRows);
    const hidden = leg(changed, kinds, visibleRows);
    return quiet && hidden ? { unchanged: quiet, hiddenChange: hidden, hiddenChangeOutsideScope, sameVisibleProjection } : undefined;
  };
  const populated = pair(populatedSources, opening.rows.length);
  const resumed = pair(["sync-resume"], 0);
  return populated && resumed
    ? { provenance: "independent-authorized-capture", actor, effectiveScopeFingerprint: scopeFingerprint, populated, empty: resumed }
    : undefined;
}

/** A receipt per actor whose every step completed. Nothing is returned for an actor that failed. */
export async function captureSessionComparison(c: SessionComparisonContext): Promise<Receipts | undefined> {
  const out: { -readonly [K in keyof Receipts]: Receipts[K] } = {};
  for (const actor of ["client-grant", "owner-session"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: the actors share one store and one hidden-write sequence
    const receipt = await actorReceipt(c, actor).catch(() => undefined);
    if (receipt) out[actor] = receipt;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}
