// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ordinary record continuation, visibility and write-atomicity cases that a
// disposable fixture can decide through normal reads and the normal producer
// path: opaque token disclosure (4.4-1, 4.4-3), token equality after hidden
// changes (4.4-2), write atomicity (4.6-12), deletion after page one (8.12-17)
// and the local source of the required-field set (8.3-11).
//
// Each case drives only operations the fixtures already expose. None asks a
// target to fail, and none touches data outside the disposable instance.

import { isDeepStrictEqual } from "node:util";
import { redactCredentials, type SparseProjectionFixture } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import type {
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../harness/record-operator-fixture.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass, topologyGate } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { introspectByAnyRoute } from "./authorization-server.ts";
import type { ownerReads } from "./record-operator.ts";
import { deletion, matchesStored, openEmptyOperator, terminal, unavailableOperatorRead } from "./record-operator.ts";
import { object, rows } from "./record-wire.ts";

// ------------------------------------------------------------------ tokens ---

/** A value the suite itself wrote, searched for in every standard decoding of an issued token. */
export interface TokenMarker {
  readonly bytes?: Buffer;
  readonly kind: string;
  readonly text?: string;
}

const BASE64 = /^(?:[A-Za-z0-9_-]+|[A-Za-z0-9+/]+)={0,2}$/u;
const HEX = /^(?:[0-9a-f]{2})+$/iu;
const SEGMENT_BREAK = /[.:~|]/u;
const MAX_DECODE_DEPTH = 3;

function decodeOnce(text: string): Buffer[] {
  const decoded: Buffer[] = [];
  if (HEX.test(text)) {
    decoded.push(Buffer.from(text, "hex"));
  }
  if (BASE64.test(text)) {
    decoded.push(Buffer.from(text, text.includes("-") || text.includes("_") ? "base64url" : "base64"));
  }
  return decoded;
}

/**
 * Every byte string reachable from a token by standard transport decodings only:
 * percent-decoding, dotted/colon segments, base64, base64url and hex, nested up
 * to three levels. Encryption, hashing and private encodings are outside it.
 */
export function tokenViews(token: string, depth = MAX_DECODE_DEPTH): Buffer[] {
  const views: Buffer[] = [Buffer.from(token, "utf8")];
  const texts = new Set<string>([token, ...token.split(SEGMENT_BREAK)]);
  try {
    texts.add(decodeURIComponent(token));
  } catch {
    // A token that is not percent-encoded has no further view of this kind.
  }
  for (const text of texts) {
    if (!text) {
      continue;
    }
    views.push(Buffer.from(text, "utf8"));
    for (const decoded of decodeOnce(text)) {
      views.push(decoded);
      if (depth > 1) {
        views.push(...tokenViews(decoded.toString("latin1"), depth - 1));
      }
    }
  }
  return views;
}

function integerBytes(value: number): Buffer[] {
  const wide = BigInt(Math.trunc(value));
  const big = Buffer.alloc(8);
  big.writeBigUInt64BE(wide);
  const little = Buffer.alloc(8);
  little.writeBigUInt64LE(wide);
  return [big, little];
}

/** Textual and fixed-width binary forms of one seeded instant. */
export function timeMarkers(kind: string, instant: string): TokenMarker[] {
  const millis = Date.parse(instant);
  const seconds = Math.floor(millis / 1000);
  const small = Buffer.alloc(4);
  small.writeUInt32BE(seconds);
  const smallLittle = Buffer.alloc(4);
  smallLittle.writeUInt32LE(seconds);
  return [
    ...[instant, instant.slice(0, 10), instant.slice(0, 10).replaceAll("-", ""), String(seconds), String(millis)].map(
      (text) => ({ kind: `${kind} ${instant}`, text })
    ),
    ...[...integerBytes(seconds), ...integerBytes(millis), small, smallLittle].map((bytes) => ({
      kind: `${kind} ${instant} as an integer`,
      bytes,
    })),
  ];
}

/** The first marker that a token reveals through a standard decoding, or undefined. */
export function tokenDisclosure(token: string, markers: readonly TokenMarker[]): string | undefined {
  const views = tokenViews(token);
  const lowered = views.map((view) => view.toString("latin1").toLowerCase());
  return markers.find(({ bytes, text }) =>
    bytes
      ? views.some((view) => view.includes(bytes))
      : text !== undefined && lowered.some((view) => view.includes(text.toLowerCase()))
  )?.kind;
}

/** A marker at least this long cannot occur in a random token by chance (64^8 for base64, 16^8 for hex). */
const DISTINCTIVE_LENGTH = 8;
const PRINTABLE = /^[\x20-\x7e]+$/u;
const WORD_CHARACTER = /[a-z0-9]/u;

function delimitedIn(view: string, needle: string): boolean {
  for (let at = view.indexOf(needle); at >= 0; at = view.indexOf(needle, at + 1)) {
    const before = view[at - 1];
    const after = view[at + needle.length];
    if (!((before && WORD_CHARACTER.test(before)) || (after && WORD_CHARACTER.test(after)))) {
      return true;
    }
  }
  return false;
}

const TOKEN_ALPHABET = /^[a-z0-9_=+/-]+$/u;
/** Words a readable cursor commonly puts beside the position it encodes, as in `after-n1-…`. */
const POSITION_WORDS =
  /(?:^|[^a-z0-9])(?:after|before|cursor|from|key|last|next|offset|page|pos|position|seq|since|start)(?:$|[^a-z0-9])/u;

/** A token-alphabet delimiter and a decimal position, as in `n1_17` or `n1-2`. Binary decodings are never this shape. */
const POSITION_AFTER = /^[_=+/-][0-9]+$/u;
const POSITION_BEFORE = /^[0-9]+[_=+/-]$/u;

/** Whether the view is exactly the short value and a decimal position, either order, joined by one delimiter. */
function pairsWithPosition(view: string, needle: string): boolean {
  return (
    (view.startsWith(needle) && POSITION_AFTER.test(view.slice(needle.length))) ||
    (view.endsWith(needle) && POSITION_BEFORE.test(view.slice(0, -needle.length)))
  );
}

/**
 * Match a short witness on its own, as one half of a value and decimal-position pair (`n1_17`, `n1-2`), or in readable
 * structure (`{"id":"n1"}`, `after:n1`, `after-n1-…`). Do not match incidental occurrences inside opaque token text.
 */
function carriesWord(view: string, needle: string): boolean {
  if (view === needle || pairsWithPosition(view, needle)) {
    return true;
  }
  if (!(PRINTABLE.test(view) && delimitedIn(view, needle))) {
    return false;
  }
  return !TOKEN_ALPHABET.test(view) || POSITION_WORDS.test(view);
}

/**
 * The readable texts of a token: the token, its percent-decoding, and each standard decoding of it or of one of its
 * dotted/colon segments that is wholly printable, nested like tokenViews. A fragment of a binary decoding is never
 * one: random bytes split on `|` or `:` yield short printable pieces that hold a short word by chance.
 */
function readableTexts(token: string, depth = MAX_DECODE_DEPTH): string[] {
  const texts = [token];
  const sources = new Set<string>([token, ...token.split(SEGMENT_BREAK)]);
  try {
    sources.add(decodeURIComponent(token));
  } catch {
    // A token that is not percent-encoded has no further view of this kind.
  }
  texts.push(...sources);
  if (depth > 1) {
    for (const source of sources) {
      for (const decoded of source ? decodeOnce(source) : []) {
        const text = decoded.toString("latin1");
        if (PRINTABLE.test(text)) {
          texts.push(...readableTexts(text, depth - 1));
        }
      }
    }
  }
  return texts.map((text) => text.toLowerCase());
}

/**
 * The values a token carries through a standard decoding. A value of DISTINCTIVE_LENGTH or more counts in any view. A
 * short value (a two-character record id) counts only as a whole word in readable form, so an incidental substring
 * of an opaque token does not count while a cursor that encodes the id and a decimal position still does.
 */
export function carriedValues(token: string, values: readonly string[]): readonly string[] {
  const views = tokenViews(token).map((view) => view.toString("latin1").toLowerCase());
  const texts = readableTexts(token);
  return values.filter((value) => {
    const needle = value.toLowerCase();
    if (!needle) {
      return false;
    }
    return needle.length >= DISTINCTIVE_LENGTH
      ? views.some((view) => view.includes(needle))
      : texts.some((text) => carriesWord(text, needle));
  });
}

/** Member names a token encoding commonly gives a readable position. */
export const POSITION_NAMES = ["offset", "position", "page", "seq", "sequence", "index", "skip"] as const;
const READABLE_POSITION = new RegExp(
  `(?:^|[?&{,])\\s*"?(?:${POSITION_NAMES.join("|")})"?\\s*[=:]\\s*\\d+(?:$|[&},\\s])`,
  "iu"
);

/** Check for a numeric position member (offset, position, page, seq, index, skip) in a common token encoding. */
export function readableTokenPosition(token: string): boolean {
  return tokenViews(token).some((view) => READABLE_POSITION.test(view.toString("utf8")));
}

const WITNESSES = [
  {
    key: "ctok-alpha-7f3a91",
    label: "label-q9x2m7-alpha",
    name: "name-v4k8d2-alpha",
    eventAt: "2029-11-23T04:05:06Z",
    emittedAt: "2031-07-19T08:09:10Z",
  },
  {
    key: "ctok-bravo-2c8e54",
    label: "label-h6p3t1-bravo",
    name: "name-z7n5w9-bravo",
    eventAt: "2028-03-14T15:09:26Z",
    emittedAt: "2032-02-27T11:12:13Z",
  },
  {
    key: "ctok-charlie-b15d60",
    label: "label-r2m8c4-charlie",
    name: "name-j3x6y5-charlie",
    eventAt: "2027-08-02T21:30:45Z",
    emittedAt: "2033-10-05T06:07:08Z",
  },
] as const;
const LATE_WITNESS = {
  key: "ctok-delta-e90a37",
  label: "label-u8b1f6-delta",
  name: "name-k5s2q7-delta",
  eventAt: "2026-05-30T01:02:03Z",
  emittedAt: "2034-12-24T17:18:19Z",
} as const;

type Witness = (typeof WITNESSES)[number] | typeof LATE_WITNESS;

function witnessWrite(stream: string, witness: Witness): FixtureRecordWrite {
  return {
    stream,
    key: witness.key,
    emitted_at: witness.emittedAt,
    data: {
      id: witness.key,
      label: witness.label,
      event_at: witness.eventAt,
      metadata: { name: witness.name, count: 1 },
    },
  };
}

function witnessMarkers(witnesses: readonly Witness[]): TokenMarker[] {
  return witnesses.flatMap((witness) => [
    { kind: `record key ${witness.key}`, text: witness.key },
    { kind: `field value ${witness.label}`, text: witness.label },
    { kind: `field value ${witness.name}`, text: witness.name },
    ...timeMarkers("event_at", witness.eventAt),
    ...timeMarkers("emitted_at", witness.emittedAt),
  ]);
}

function ownerList(context: CaseContext, fixture: RecordOperatorFixture, query: Record<string, string>) {
  return requestCore(context.adapter.baseUrl, context.path(`/streams/${encodeURIComponent(fixture.stream)}/records`), {
    token: fixture.ownerToken,
    query: { ...fixture.ownerQuery, ...query },
  });
}

async function seedWitnesses(context: CaseContext) {
  const arranged = await openEmptyOperator(context, "mutable_state");
  if (!arranged) {
    return;
  }
  for (const witness of WITNESSES) {
    // biome-ignore lint/performance/noAwaitInLoops: each insert is committed before the next owner read.
    const outcome = await arrange(`insert ${witness.key}`, () =>
      arranged.fixture.write(witnessWrite(arranged.fixture.stream, witness))
    );
    if (outcome !== "accepted") {
      return;
    }
  }
  return arranged;
}

function revealedBy(
  tokens: readonly (readonly [string, string | undefined])[],
  markers: readonly TokenMarker[]
): string | undefined {
  const [label, disclosure] =
    tokens
      .map(([name, token]) => [name, token === undefined ? undefined : tokenDisclosure(token, markers)] as const)
      .find(([, found]) => found) ?? [];
  return disclosure ? `${label} revealed ${disclosure} through a standard decoding.` : undefined;
}

const TOKEN_LIMIT =
  "Only values this fixture wrote and the standard transport decodings are searched; an encrypted or otherwise private encoding that carries a position is a review item, not a result of this case.";

/**
 * Every token a session issued is judged as soon as it is seen. A step that cannot be observed
 * later leaves the case Not verified only while no issued token has already revealed a seeded
 * value; a readable token that was observed is a failure whatever happens next.
 */
function undecidedUnlessRevealed(
  issued: readonly (readonly [string, string | undefined])[],
  markers: readonly TokenMarker[],
  evidence: readonly Evidence[]
) {
  return (detail: string) => {
    const leak = revealedBy(issued, markers);
    return leak ? fail(leak, evidence) : inconclusive(detail);
  };
}

/** A token a reply carries, whatever else is wrong with the reply: a visible token is judged on its own. */
function issuedToken(response: PdppResponse, member: "next_changes_since" | "next_cursor"): string | undefined {
  const token = object(response.json)?.[member];
  return typeof token === "string" && token.length > 0 ? token : undefined;
}

async function checkSyncTokens(context: CaseContext) {
  const arranged = await seedWitnesses(context);
  if (!arranged) {
    return notRun(
      reason.fixture(
        "mutable-owner-witness-records",
        "Requires a fresh mutable recordOperatorFixture that accepts three witness records."
      )
    );
  }
  const { fixture } = arranged;
  const full = await ownerList(context, fixture, { changes_since: "beginning", limit: "100" });
  const initial = terminal(full);
  const evidence: Evidence[] = [full.evidence];
  const issued: (readonly [string, string | undefined])[] = [];
  const undecided = undecidedUnlessRevealed(issued, witnessMarkers([...WITNESSES, LATE_WITNESS]), evidence);
  // A token the reply discloses is searched whether or not the reply is a well-formed terminal page.
  issued.push(["The token after the initial session", issuedToken(full, "next_changes_since")]);
  if (initial?.records.length !== WITNESSES.length) {
    return undecided("The owner sync did not return the three seeded witnesses in one terminal session.");
  }
  const quiet = await ownerList(context, fixture, { changes_since: initial.checkpoint, limit: "100" });
  const empty = terminal(quiet);
  evidence.push(quiet.evidence);
  issued.push(["The token after a session that returned nothing", issuedToken(quiet, "next_changes_since")]);
  if (empty?.records.length !== 0) {
    return undecided("The unchanged control session did not return an empty terminal page.");
  }
  if (
    (await arrange("insert the late witness", () => fixture.write(witnessWrite(fixture.stream, LATE_WITNESS)))) !==
    "accepted"
  ) {
    return undecided("The fixture did not accept the late witness record.");
  }
  const changed = await ownerList(context, fixture, { changes_since: empty.checkpoint, limit: "100" });
  const delta = terminal(changed);
  evidence.push(changed.evidence);
  issued.push(["The token after a session that returned a change", issuedToken(changed, "next_changes_since")]);
  if (delta?.records.length !== 1) {
    return undecided("The change session did not return exactly the late witness.");
  }
  const leak = revealedBy(issued, witnessMarkers([...WITNESSES, LATE_WITNESS]));
  return leak ? fail(leak, evidence) : pass(evidence);
}

async function checkPageCursors(context: CaseContext) {
  const arranged = await seedWitnesses(context);
  if (!arranged) {
    return notRun(
      reason.fixture(
        "mutable-owner-witness-records",
        "Requires a fresh mutable recordOperatorFixture that accepts three witness records."
      )
    );
  }
  const { fixture } = arranged;
  const evidence: Evidence[] = [];
  const tokens: (readonly [string, string | undefined])[] = [];
  const markers = witnessMarkers(WITNESSES);
  const undecided = undecidedUnlessRevealed(tokens, markers, evidence);
  for (const [label, query] of [
    ["The page cursor of an ordinary list", { limit: "1" }],
    ["The page cursor of a changes_since session", { changes_since: "beginning", limit: "1" }],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: the second page needs the first page's cursor.
    const first = await ownerList(context, fixture, query);
    const cursor = issuedToken(first, "next_cursor");
    evidence.push(first.evidence);
    tokens.push([`${label} (first page)`, cursor]);
    // The cursor is judged only on a decoded page that served the record it follows: an empty or
    // undecodable page establishes no position for the cursor to reveal.
    if (
      first.status !== 200 ||
      object(first.json)?.has_more !== true ||
      cursor === undefined ||
      !rows(first.json)?.length
    ) {
      return undecided(`${label} did not continue after one of three records.`);
    }
    const second = await ownerList(context, fixture, { ...query, cursor });
    const later = issuedToken(second, "next_cursor");
    evidence.push(second.evidence);
    tokens.push([`${label} (second page)`, later]);
    if (second.status !== 200 || later === undefined || !rows(second.json)?.length) {
      return undecided(`${label} did not continue after two of three records.`);
    }
  }
  const leak = revealedBy(tokens, markers);
  return leak ? fail(leak, evidence) : pass(evidence);
}

// ------------------------------------------------------- token equality ---

function sameRows(response: PdppResponse, id: string, instance: string) {
  return (rows(response.json) ?? []).filter((row) => row.id === id && row.instance_id === instance);
}

async function checkHiddenChange(context: CaseContext, fixture: SparseProjectionFixture) {
  const { adapter, path } = context;
  const { grant, stream, record, requestedField, requiredFields, omittedField, sync } = fixture;
  if (!sync) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "Requires an independent write and stored-value readback on the disposable sparse fixture."
      )
    );
  }
  const expected = Object.fromEntries(
    Object.entries(record.data).filter(([name]) => name === requestedField || requiredFields.includes(name))
  );
  const endpoint = path(`/streams/${encodeURIComponent(stream)}/records`);
  const read = (changesSince: string) =>
    requestCore(adapter.baseUrl, endpoint, {
      token: grant.accessToken,
      query: { fields: requestedField, limit: "100", changes_since: changesSince },
    });
  const opening = await read("beginning");
  const baseline = terminal(opening);
  const evidence: Evidence[] = [opening.evidence];
  const seeded = sameRows(opening, record.id, record.instanceId);
  if (!(baseline && seeded.length === 1 && isDeepStrictEqual(seeded[0]?.data, expected))) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        "The initial sparse sync did not return the seeded projection and a terminal checkpoint."
      )
    );
  }
  const first = await read(baseline.checkpoint);
  const second = await read(baseline.checkpoint);
  evidence.push(first.evidence, second.evidence);
  const quiet = [terminal(first), terminal(second)];
  if (!(quiet[0] && quiet[1]) || quiet.some((page) => page?.records.length)) {
    return inconclusive("The unchanged control sessions did not return empty terminal pages.");
  }
  const repeatsEqual = quiet[0].checkpoint === quiet[1].checkpoint;
  const hidden = await arrange("write only the field outside the grant", () => sync.write(sync.hiddenField));
  if (
    !(hidden && isDeepStrictEqual(hidden.before, record.data[sync.hiddenField])) ||
    isDeepStrictEqual(hidden.before, hidden.after)
  ) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The adapter did not verify a stored change to the field outside the grant."
      )
    );
  }
  const afterHidden = await read(baseline.checkpoint);
  evidence.push(afterHidden.evidence);
  const hiddenOnly = terminal(afterHidden);
  if (!hiddenOnly) {
    return judgeUnavailableContinuation(afterHidden, evidence);
  }
  if (sameRows(afterHidden, record.id, record.instanceId).length > 0) {
    return fail("A change solely to the field outside the grant made the record eligible.", evidence);
  }
  const relation = (token: string) => (token === quiet[1]?.checkpoint) === repeatsEqual;
  if (!(relation(hiddenOnly.checkpoint) && (hiddenOnly.checkpoint === quiet[0].checkpoint) === repeatsEqual)) {
    return fail(
      repeatsEqual
        ? "Repeated unchanged sessions issued equal tokens, but a hidden-only change issued a different one."
        : "Repeated unchanged sessions issued distinct tokens, but a hidden-only change repeated one.",
      evidence
    );
  }
  const visible = await arrange("write a granted field", () => sync.write(omittedField));
  if (
    !(visible && isDeepStrictEqual(visible.before, record.data[omittedField])) ||
    isDeepStrictEqual(visible.before, visible.after)
  ) {
    return notRun(
      reason.fixture("disposable-sparse-projection", "The adapter did not verify the visible control change.")
    );
  }
  const control = await read(hiddenOnly.checkpoint);
  evidence.push(control.evidence);
  return terminal(control) && sameRows(control, record.id, record.instanceId).length === 1
    ? pass(evidence)
    : inconclusive("The visible control change was not delivered, so the token comparison above is unattributed.");
}

// ----------------------------------------------------------- 4.6-12 writes ---

type OperatorReads = ReturnType<typeof ownerReads>;

/** Submit schema-invalid updates and an invalid insert, returning the first violated expectation. */
async function refuseInvalidWrites(
  fixture: RecordOperatorFixture,
  read: OperatorReads,
  original: FixtureRecordWrite,
  checkpoint: string,
  evidence: Evidence[]
): Promise<CaseVerdict | undefined> {
  const key = original.key as string;
  const { label: _label, ...withoutLabel } = original.data;
  const metadata = original.data.metadata as Record<string, unknown>;
  const invalid: [string, FixtureRecordWrite][] = [
    ["a required string member removed", { ...original, data: withoutLabel }],
    ["a required string member given a number", { ...original, data: { ...original.data, label: 7 } }],
    [
      "an object member given a boolean",
      { ...original, data: { ...original.data, metadata: { ...metadata, count: true } } },
    ],
  ];
  let unresolved = false;
  for (const [what, write] of invalid) {
    // biome-ignore lint/performance/noAwaitInLoops: each refusal is followed by its own durable readback.
    const outcome = await arrange("submit the schema-invalid fixture update", () =>
      fixture.write({ ...write, emitted_at: "2034-01-01T00:00:00Z" })
    );
    const after = await read.detail(key);
    const delta = await read.sync(checkpoint);
    evidence.push(after.evidence, delta.evidence);
    const changed = terminal(delta)?.records;
    if (outcome === "accepted") {
      return fail(`The producer accepted an update with ${what}.`, evidence);
    }
    if (
      !(unavailableOperatorRead(after) || matchesStored(after, fixture, original)) ||
      (changed !== undefined && changed.length !== 0)
    ) {
      return fail(`An update with ${what} changed the visible record or produced a sync event.`, evidence);
    }
    unresolved ||= outcome !== "rejected" || unavailableOperatorRead(after) || changed === undefined;
  }
  const ghost = witnessWrite(fixture.stream, WITNESSES[1]);
  const { label: _ghostLabel, ...ghostData } = ghost.data;
  const refusedInsert = await arrange("submit the schema-invalid fixture insert", () =>
    fixture.write({ ...ghost, data: ghostData })
  );
  const absent = await read.detail(ghost.key as string);
  const afterInsert = await read.sync(checkpoint);
  evidence.push(absent.evidence, afterInsert.evidence);
  const delta = terminal(afterInsert)?.records;
  if (refusedInsert === "accepted" || absent.status === 200 || (delta !== undefined && delta.length !== 0)) {
    return fail("A schema-invalid insert was accepted, readable, or produced a sync event.", evidence);
  }
  return unresolved || refusedInsert !== "rejected" || absent.status !== 404 || delta === undefined
    ? inconclusive(
        "Decided producer refusals and readable detail and sync controls after each invalid instruction.",
        evidence
      )
    : undefined;
}

async function checkAtomicWrite(context: CaseContext) {
  // Core 412 binds only a server that applies partial-update instructions, which a profile MAY define.
  const absent = context.adapter.applicability?.absentCapabilities?.["partial-update"]?.source.trim();
  if (absent) {
    return notApplicable("Core line 412: the server takes whole records only; it has no partial-update instruction to apply.", {
      condition: { coreLine: 412, condition: "Applying an instruction" },
      evidence: [{ source: "absentCapabilities.partial-update", observation: redactCredentials(absent) }],
    });
  }
  const arranged = await openEmptyOperator(context, "mutable_state");
  if (!arranged) {
    return notRun(
      reason.control("seed", "Requires a fresh mutable recordOperatorFixture through the normal producer path.")
    );
  }
  const { fixture, read } = arranged;
  const original = witnessWrite(fixture.stream, WITNESSES[0]);
  if ((await arrange("insert the original record", () => fixture.write(original))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The mutable fixture did not accept its initial valid record."
      )
    );
  }
  const opening = await read.sync("beginning");
  const baseline = terminal(opening);
  const before = await read.detail(original.key as string);
  const evidence: Evidence[] = [opening.evidence, before.evidence];
  if (!(baseline && matchesStored(before, fixture, original))) {
    return inconclusive("The original record was not readable under its key before the invalid updates.");
  }
  const { history } = fixture;
  const priorHistory = history ? await arrange("read durable counts", () => history(original.key as string)) : null;
  const verdict = await refuseInvalidWrites(fixture, read, original, baseline.checkpoint, evidence);
  if (verdict?.outcome === "fail") {
    return verdict;
  }
  if (priorHistory && history) {
    const current = await arrange("read durable counts after the refusals", () => history(original.key as string));
    if (!current) {
      return notRun(
        reason.fixture(
          "independent-durable-counts",
          "The fixture could not read its durable counts after the refused writes."
        )
      );
    }
    if (!isDeepStrictEqual(current, priorHistory)) {
      return fail("Refused writes created a durable version or change event.", evidence);
    }
  }
  if (verdict) {
    return verdict;
  }
  const replacement = {
    ...original,
    emitted_at: "2034-02-02T00:00:00Z",
    data: { ...original.data, label: "label-updated" },
  };
  if ((await arrange("submit the valid fixture replacement", () => fixture.write(replacement))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The fixture did not accept a schema-valid replacement, which demonstrates the producer works."
      ),
      evidence
    );
  }
  const updated = await read.detail(original.key as string);
  evidence.push(updated.evidence);
  if (unavailableOperatorRead(updated)) {
    return inconclusive("A decided owner read after the schema-valid replacement.", evidence);
  }
  return matchesStored(updated, fixture, replacement)
    ? pass(evidence)
    : fail("The accepted replacement was not visible as one complete record under the same key.", evidence);
}

// ------------------------------------------------------ 8.12-17 deletion ---

function continuationUnavailable(response: PdppResponse): string | undefined {
  if (isCursorExpired(response)) {
    return "The server reported 410 cursor_expired, which Core allows (lines 321, 2599), so no continuation was observed.";
  }
  return isNonDecision(response.status) ? `HTTP ${response.status} did not decide the resumed sync.` : undefined;
}

function judgeUnavailableContinuation(response: PdppResponse, evidence: readonly Evidence[]) {
  const missing = continuationUnavailable(response);
  return missing
    ? inconclusive(missing, evidence)
    : fail("The sparse checkpoint did not resume to a terminal page after a hidden-only change.", evidence);
}

/** Later rows, a deciding failure, or the reason a continuation was not observed. */
type Followed =
  | { readonly rows: Record<string, unknown>[] }
  | { readonly failure: string }
  | { readonly expired: true }
  | { readonly unavailable: string };

/** Follow page cursors until a terminal page, a violation, or an unobservable continuation. */
async function followToTerminal(
  context: CaseContext,
  fixture: RecordOperatorFixture,
  query: Record<string, string>,
  firstCursor: string,
  limit: number,
  evidence: Evidence[]
): Promise<Followed> {
  const collected: Record<string, unknown>[] = [];
  let cursor: string | undefined = firstCursor;
  for (let pageNumber = 0; cursor !== undefined && pageNumber < limit; pageNumber += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page cursor comes from the previous response.
    const response = await ownerList(context, fixture, { ...query, cursor });
    evidence.push(response.evidence);
    const data = rows(response.json);
    const envelope = object(response.json);
    // Core 315, 321 and 2599: a server that cannot keep the session's state fails it with 410 cursor_expired, and
    // the client starts again from `beginning`. That is a path to follow, not a verdict.
    if (isCursorExpired(response)) {
      return { expired: true };
    }
    const unavailable = continuationUnavailable(response);
    if (unavailable) {
      return { unavailable };
    }
    if (response.status !== 200 || !data) {
      return { failure: "A continuation after a mid-session deletion was refused or malformed." };
    }
    collected.push(...data);
    if (envelope?.has_more === true) {
      // A page that says more follow must say where: a missing cursor is not the end of the session.
      if (typeof envelope.next_cursor !== "string" || envelope.next_cursor === "") {
        return { failure: "A continuation page said more records follow and carried no next_cursor." };
      }
      cursor = envelope.next_cursor;
    } else if (envelope?.has_more === false) {
      if (typeof envelope.next_changes_since !== "string") {
        return { failure: "The terminal page did not carry next_changes_since." };
      }
      cursor = undefined;
    } else {
      return { failure: "A continuation page carried no boolean has_more." };
    }
  }
  return cursor === undefined
    ? { rows: collected }
    : { failure: "The session did not terminate within the number of seeded records." };
}

async function checkDeletionAfterPageOne(context: CaseContext, semantics: FixtureSemantics) {
  const arranged = await openEmptyOperator(context, semantics);
  if (!arranged) {
    return notRun(reason.control("seed", `Requires a fresh ${semantics} recordOperatorFixture.`));
  }
  const { fixture, read } = arranged;
  const writes = WITNESSES.map((witness) => witnessWrite(fixture.stream, witness));
  for (const write of writes) {
    // biome-ignore lint/performance/noAwaitInLoops: each insert is committed before the next.
    if ((await arrange(`insert ${String(write.key)}`, () => fixture.write(write))) !== "accepted") {
      return notRun(
        reason.productAnswered("recordOperatorFixture.write", "The fixture did not accept its three witness records.")
      );
    }
  }
  const query = { limit: "1", order: "desc" };
  const first = await ownerList(context, fixture, { ...query, changes_since: "beginning" });
  const body = object(first.json);
  const evidence: Evidence[] = [first.evidence];
  const page = rows(first.json);
  if (first.status !== 200 || body?.has_more !== true || typeof body.next_cursor !== "string" || page?.length !== 1) {
    return inconclusive("The first changes_since page did not continue after one of three records.");
  }
  const served = String(page[0]?.id);
  if (!writes.some((write) => write.key === served) || page[0]?.deleted === true) {
    return fail(
      "The first changes_since page served a record that is not one of the three seeded witnesses, or a deletion marker, so the session did not begin from the seeded records.",
      evidence
    );
  }
  const [victim, survivor] = writes.map((write) => String(write.key)).filter((key) => key !== served);
  const victimWrite = writes.find((write) => write.key === victim);
  if (!(victim && survivor && victimWrite)) {
    return inconclusive("The first page did not return one of the three seeded witnesses.");
  }
  if (
    (await arrange("delete a record not yet served", () => fixture.write(deletion(victimWrite, victim)))) !== "accepted"
  ) {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The fixture did not commit the owner deletion after page one."
      )
    );
  }
  const gone = await read.detail(victim);
  evidence.push(gone.evidence);
  // The later pages are judged whatever the direct read said: a record served after its deletion decides the case.
  const sessionQuery = { ...query, changes_since: "beginning" };
  let followed = await followToTerminal(context, fixture, sessionQuery, body.next_cursor, writes.length, evidence);
  let later: Record<string, unknown>[];
  let fresh: Record<string, unknown>[] | undefined;
  if ("expired" in followed) {
    // Core 321: the client starts again from `beginning`. The fresh session is judged in place of the old one.
    const restart = await ownerList(context, fixture, { ...sessionQuery, limit: String(writes.length) });
    evidence.push(restart.evidence);
    const restartBody = object(restart.json);
    const restartRows = rows(restart.json);
    if (restart.status !== 200 || !restartRows || restartBody?.has_more === undefined) {
      return inconclusive(
        `The server answered 410 cursor_expired, and a fresh beginning session then gave HTTP ${restart.status} instead of its records.`,
        evidence
      );
    }
    if (restartBody.has_more === true &&
      (typeof restartBody.next_cursor !== "string" || restartBody.next_cursor === "")) {
      return fail("The fresh beginning session said more pages existed but returned no usable cursor.", evidence);
    }
    if (restartBody.has_more === false && typeof restartBody.next_changes_since !== "string") {
      return fail("The terminal page of the fresh beginning session did not carry next_changes_since.", evidence);
    }
    followed =
      restartBody.has_more === true && typeof restartBody.next_cursor === "string"
        ? await followToTerminal(
            context,
            fixture,
            { ...sessionQuery, limit: String(writes.length) },
            restartBody.next_cursor,
            writes.length,
            evidence
          )
        : { rows: [] };
    if ("expired" in followed || "unavailable" in followed) {
      return inconclusive("The fresh beginning session could not be followed to its end.", evidence);
    }
    if ("failure" in followed) {
      return fail(followed.failure, evidence);
    }
    fresh = [...restartRows, ...followed.rows];
    later = fresh;
  } else if ("unavailable" in followed) {
    return inconclusive(followed.unavailable, evidence);
  } else if ("failure" in followed) {
    return fail(followed.failure, evidence);
  } else {
    later = followed.rows;
  }
  if (later.some((row) => row.id === victim)) {
    return fail(
      fresh
        ? "A record deleted after page one was served by a fresh beginning session started after cursor_expired."
        : "A record deleted after page one was served on a later page of the same session.",
      evidence
    );
  }
  // A restarted session serves the first record again itself, so its ids stand alone.
  const ids = fresh ? later.map((row) => String(row.id)) : [served, ...later.map((row) => String(row.id))];
  if (gone.status !== 404) {
    return inconclusive("The deleted record was still directly readable, so the deletion was not committed.");
  }
  const byName = (left: string, right: string) => left.localeCompare(right);
  return isDeepStrictEqual(ids.toSorted(byName), [served, survivor].toSorted(byName)) &&
    later.every((row) => row.deleted !== true)
    ? pass(evidence)
    : fail("The session did not serve exactly the first record and the surviving record once each.", evidence);
}

// ------------------------------------------------------------- 8.3-11 ---

interface StreamGrantLike {
  readonly name?: unknown;
  readonly required_fields?: unknown;
}

function requiredFieldsOf(streams: unknown, name: string): readonly string[] | undefined {
  const entry = Array.isArray(streams)
    ? (streams as (StreamGrantLike | null)[]).find((candidate) => candidate?.name === name)
    : undefined;
  return Array.isArray(entry?.required_fields) && entry.required_fields.every((field) => typeof field === "string")
    ? (entry.required_fields as string[])
    : undefined;
}

async function localRequiredFields(context: CaseContext, fixture: SparseProjectionFixture) {
  const raw = object(fixture.grant.rawGrant)?.streams;
  const fromGrant = requiredFieldsOf(raw, fixture.stream);
  if (fromGrant) {
    return fromGrant;
  }
  const introspected = await arrange("local grant context (prerequisite)", () =>
    introspectByAnyRoute(context.adapter, fixture.grant.accessToken)
  );
  const details = object(introspected?.json)?.authorization_details;
  const detail = Array.isArray(details)
    ? details.map(object).find((entry) => object(entry?.grant)?.grant_id === fixture.grant.grantId)
    : undefined;
  return requiredFieldsOf(object(detail?.grant)?.streams, fixture.stream);
}

async function checkLocalRequiredFields(context: CaseContext) {
  const gate = topologyGate(context.adapter, "co-located-deployment");
  if (gate) {
    return gate;
  }
  const fixture = await context.adapter.sparseProjectionFixture?.();
  if (!fixture) {
    return notRun(reason.control("sparseProjectionFixture", "Requires sparseProjectionFixture."));
  }
  const required = await localRequiredFields(context, fixture);
  if (!required?.length) {
    return notRun(
      reason.fixture(
        "colocated-required-fields",
        "The co-located deployment did not expose a nonempty required_fields set for the issued grant."
      )
    );
  }
  const { record, requestedField, omittedField, stream, grant } = fixture;
  if (
    required.includes(requestedField) ||
    required.includes(omittedField) ||
    requestedField === omittedField ||
    !required.some((field) => Object.hasOwn(record.data, field))
  ) {
    return notRun(
      reason.fixture(
        "colocated-required-fields",
        "The grant's local required set did not separate required, requested and withheld stored data."
      )
    );
  }
  const endpoint = context.path(`/streams/${encodeURIComponent(stream)}/records`);
  const evidence: Evidence[] = [];
  for (const requested of [requestedField, omittedField]) {
    const expected = Object.fromEntries(
      Object.entries(record.data).filter(([name]) => name === requested || required.includes(name))
    );
    // biome-ignore lint/performance/noAwaitInLoops: the two sparse reads are independent controls compared in order.
    const list = await requestCore(context.adapter.baseUrl, endpoint, {
      token: grant.accessToken,
      query: { fields: requested },
    });
    evidence.push(list.evidence);
    if (isNonDecision(list.status)) {
      return inconclusive("The sparse read did not return a settled response.", evidence);
    }
    const matching = sameRows(list, record.id, record.instanceId);
    if (list.status !== 200 || matching.length !== 1 || !isDeepStrictEqual(matching[0]?.data, expected)) {
      return fail(
        "A sparse read did not return exactly the requested field and the required_fields set the local grant context holds.",
        evidence
      );
    }
  }
  return pass(evidence);
}

export const RECORD_CONTINUATION_CASES: readonly ConformanceCase[] = [
  {
    caseId: "4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value",
    clauseId: "4.4-1",
    observation: { kind: "adapter-observed" },
    assertion: `No next_changes_since token reveals a seeded key, field value or instant through a standard decoding. ${TOKEN_LIMIT}`,
    run: checkSyncTokens,
  },
  {
    caseId: "RS-21/page-cursors-reveal-no-seeded-key-time-or-value",
    requirementId: "RS-21",
    observation: { kind: "adapter-observed" },
    assertion: `No page cursor of an ordinary list or a changes_since session reveals a seeded key, field value or instant through a standard decoding. ${TOKEN_LIMIT}`,
    run: checkPageCursors,
  },
  {
    caseId: "4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation",
    clauseId: "4.4-2",
    observation: { kind: "adapter-observed" },
    assertion:
      "A change only to a field outside the grant leaves the equality relation between a resumed session's token and its unchanged controls as it was.",
    async run(context) {
      const fixture = await context.adapter.sparseProjectionFixture?.();
      return fixture
        ? await checkHiddenChange(context, fixture)
        : notRun(reason.control("sparseProjectionFixture", "Requires sparseProjectionFixture."));
    },
  },
  {
    caseId: "4.6-12/schema-invalid-instruction-leaves-no-partial-record",
    clauseId: "4.6-12",
    observation: { kind: "adapter-observed" },
    assertion:
      "Schema-invalid mutable updates and inserts are refused with the prior record, sync and history unchanged, while a valid replacement becomes visible whole.",
    run: checkAtomicWrite,
  },
  ...(["append_only", "mutable_state"] as const).map((semantics) => ({
    caseId: `8.12-17/${semantics}-record-deleted-after-page-one-is-not-served-later`,
    clauseId: "8.12-17",
    observation: { kind: "adapter-observed" as const },
    assertion: `A ${semantics} record deleted after page one of a paginated changes_since session is absent from later pages, and the surviving record is served once.`,
    run: (context: CaseContext) => checkDeletionAfterPageOne(context, semantics),
  })),
  {
    caseId: "8.3-11/co-located-sparse-read-follows-the-local-required-field-set",
    clauseId: "8.3-11",
    assertion:
      "On a co-located deployment, sparse reads return exactly the requested field plus the required_fields set that the local grant context holds.",
    run: checkLocalRequiredFields,
  },
];
