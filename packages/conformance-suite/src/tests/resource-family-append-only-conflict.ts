// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
import { routeShape } from "../harness/families/resources.ts";
import { isNonDecision } from "../harness/http.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { EVIDENCE_BODY_LIMIT, WIRE_BODY_LIMIT } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { defineCase, Observation } from "./resource-family-kit.ts";

/**
 * The stream's `append_only` semantics comes from the fixture source's declaration, which the adapter installs before
 * the server starts; no product exchange carries it, so no capture can show the server accepted it.
 */
const SEMANTICS_LIMIT =
  "Limit: the fixture stream's append_only semantics rests on the adapter's fixture declaration, installed before the server started; no captured product exchange shows the server accepted it.";

/** One line of citation: the role a captured exchange plays, its route shape and status, and what it showed. */
function cite(role: string, exchange: Evidence, shown = ""): string {
  const path = URL.parse(exchange.request.url)?.pathname ?? "";
  return `${role}: ${exchange.request.method} ${routeShape(path)} → HTTP ${exchange.response.status}${shown && `; ${shown}`}.`;
}

function decide(ok: boolean, source: string, observation: string, citations: readonly string[]): AssertionOutcome {
  const captured = new Observation(source, true);
  for (const citation of citations) {
    captured.cite(citation);
  }
  captured.cite(SEMANTICS_LIMIT);
  captured.expect(ok, observation, observation);
  return captured.outcome();
}

const notRun = (id: string, needed: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture(id, needed),
});

type Captured = NonNullable<Awaited<ReturnType<NonNullable<ResourcesFamily["observeAppendOnlyConflict"]>>>>;
type ConflictFixture = NonNullable<Captured["fixture"]>;
type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Core 274 equality: `data` compares as JSON values, so member order does not matter. */
function canonical(value: unknown): string {
  const sorted = (item: unknown): unknown => {
    if (Array.isArray(item)) {
      return item.map(sorted);
    }
    return isObject(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort((left, right) => (left < right ? -1 : Number(left > right)))
            .map((name) => [name, sorted(item[name])])
        )
      : item;
  };
  return JSON.stringify(sorted(value));
}
const jsonEqual = (left: unknown, right: unknown) => canonical(left) === canonical(right);

const UNDECODABLE = Symbol("undecodable");

/** The whole body the recorder kept, parsed; a body the recorder cut or that is not JSON cannot be decoded. */
function decoded(reply: Evidence): unknown {
  const { wire } = reply;
  const body = wire?.response.body ?? reply.response.body;
  if (wire?.response.bodyTruncated || body.length >= (wire ? WIRE_BODY_LIMIT : EVIDENCE_BODY_LIMIT)) {
    return UNDECODABLE;
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return UNDECODABLE;
  }
}

const WORD_BREAK = /[^a-z0-9]+/u;
const CAMEL_BREAK = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;
/** A code-like string, such as `append_only_conflict`: no spaces, so its words are a name, not prose. */
const CODE_LIKE = /^[A-Za-z0-9_.:/-]{1,128}$/u;
const NEGATIONS = new Set(["no", "not", "non", "none", "without", "never"]);
const NEGATING_SUFFIXES = new Set(["free", "none"]);
const FALSY_TEXT = new Set(["", "false", "0", "no", "none"]);

type Naming = "none" | "affirmed" | "negated";

/**
 * Whether a name or code names a conflict: `append_only_conflict` and `conflict_count` affirm one; a negation word right
 * before the conflict word (`no_conflict`) or a suffix such as `conflict_free` negates it. A negation elsewhere in the
 * name (`append_only_conflict_no_overwrite`) does not.
 */
function naming(text: string): Naming {
  const words = text.replace(CAMEL_BREAK, "$<lower>_$<upper>").toLowerCase().split(WORD_BREAK);
  const at = words.flatMap((word, index) => (word.startsWith("conflict") ? [index] : []));
  if (at.length === 0) {
    return "none";
  }
  const negated = (index: number) =>
    NEGATIONS.has(words[index - 1] ?? "") ||
    NEGATING_SUFFIXES.has(words[index + 1] ?? "") ||
    (words[index] ?? "").endsWith("free");
  return at.every(negated) ? "negated" : "affirmed";
}

/**
 * Whether a JSON object names another record: its `key` or `record_key` is another key, or, with neither naming this
 * record, its `id` is another string or its `index` is not 0. An object keyed to this record may carry its own `id`.
 */
function namesOther(value: JsonObject, key: string): boolean {
  if (value.key === key || value.record_key === key) {
    return false;
  }
  const ids = [value.key, value.record_key, value.id].filter((id): id is string => typeof id === "string");
  const { index } = value;
  const otherIndex = (typeof index === "number" || typeof index === "string") && String(index) !== "0";
  return ids.some((id) => id !== key) || (ids.length === 0 && otherIndex);
}

const namesThis = (value: JsonObject, key: string) =>
  [value.key, value.record_key, value.id].includes(key) ||
  ((typeof value.index === "number" || typeof value.index === "string") && String(value.index) === "0");

/** What a JSON tree says about this record's conflict, by member path: affirmed, denied, or worded too loosely to tell. */
interface Reading {
  readonly affirm: string[];
  readonly deny: string[];
  readonly ambiguous: string[];
}
const emptyReading = (): Reading => ({ affirm: [], deny: [], ambiguous: [] });

type Setting = "set" | "unset" | "unclear";

/**
 * Whether a conflict-named member's value says a conflict exists for this record. Text counts when it is a flag word,
 * this record's key, or a conflict code; any other text may name another record, so it is unclear. A list counts by
 * its entries, and a list or object naming only other records says no.
 */
function setting(value: unknown, key: string): Setting {
  if (value === true) {
    return "set";
  }
  if (value === false || value === null || value === undefined) {
    return "unset";
  }
  if (typeof value === "number") {
    return value > 0 ? "set" : "unset";
  }
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (FALSY_TEXT.has(text)) {
      return "unset";
    }
    return text === "true" || text === "yes" || value === key || naming(value) === "affirmed" ? "set" : "unclear";
  }
  if (Array.isArray(value)) {
    const entries = value.map((item): Setting => (item === null ? "unclear" : setting(item, key)));
    return (["set", "unclear"] as const).find((found) => entries.includes(found)) ?? "unset";
  }
  if (isObject(value)) {
    return Object.keys(value).length > 0 && !namesOther(value, key) ? "set" : "unset";
  }
  return "unclear";
}

/** What a member or header named for a conflict says, by whether its value is set. */
function namedKind(named: Exclude<Naming, "none">, set: Setting | true): keyof Reading {
  if (set === "unclear") {
    return "ambiguous";
  }
  const on = set === true || set === "set";
  if (named === "affirmed") {
    return on ? "affirm" : "deny";
  }
  return on ? "deny" : "ambiguous";
}

/** What a string says: a code-like one counts by its words; prose that mentions a conflict is ambiguous. */
function stringKind(text: string): keyof Reading | undefined {
  const named = naming(text);
  if (named === "none") {
    return;
  }
  return CODE_LIKE.test(text) ? namedKind(named, true) : "ambiguous";
}

/**
 * Read a JSON tree for this record's conflict. `bound` says whether the tree is about this record: an object naming
 * another record is skipped, and in a list of several entries one that names no record is not bound to this one. A
 * member named for a conflict counts by its value, and a string as `stringKind` says.
 */
function readConflict(value: unknown, key: string, bound = true, path = "", into = emptyReading()): Reading {
  const note = (kind: keyof Reading, at: string) => {
    if (bound || kind === "ambiguous") {
      into[kind].push(at || "(body)");
    } else if (kind === "affirm") {
      into.ambiguous.push(at);
    }
  };
  if (typeof value === "string") {
    const kind = stringKind(value);
    if (kind) {
      note(kind, path);
    }
    return into;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const entryBound = bound && (value.length === 1 || !isObject(item) || namesThis(item, key));
      readConflict(item, key, entryBound, `${path}[${index}]`, into);
    });
    return into;
  }
  if (!isObject(value) || namesOther(value, key)) {
    return into;
  }
  for (const [name, member] of Object.entries(value)) {
    const at = path ? `${path}.${name}` : name;
    const named = naming(name);
    if (named === "none") {
      readConflict(member, key, bound, at, into);
    } else {
      note(namedKind(named, setting(member, key)), at);
    }
  }
  return into;
}

/** The response headers, read the same way: a header named for a conflict counts by its value. */
function readHeaders(reply: Evidence, key: string): Reading {
  const into = emptyReading();
  const headers = { ...reply.response.headers, ...reply.wire?.response.headers };
  for (const [name, value] of Object.entries(headers)) {
    const named = naming(name);
    if (named !== "none") {
      into[namedKind(named, setting(value, key))].push(`header ${name}`);
    } else if (naming(value) !== "none") {
      into.ambiguous.push(`header ${name}`);
    }
  }
  return into;
}

/** Whether any value in the tree equals `target` as JSON, outside objects that name another record. */
function holds(value: unknown, target: unknown, key: string): boolean {
  if (jsonEqual(value, target)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => holds(item, target, key));
  }
  return (
    isObject(value) && !namesOther(value, key) && Object.values(value).some((member) => holds(member, target, key))
  );
}

/**
 * The outermost objects in a decoded owner read that present this record: the body of a read whose last path segment is
 * the key, an object whose own `key`, `record_key` or `id` is the key, and the value of a member named by the key.
 */
function recordViews(body: unknown, url: string, key: string): JsonObject[] {
  const views = new Set<JsonObject>();
  const last = URL.parse(url)?.pathname.split("/").at(-1);
  if (isObject(body) && last !== undefined && decodeURIComponent(last) === key) {
    views.add(body);
  }
  // Only the outermost presentation counts: the record's own data often repeats its key as `id`.
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isObject(value) || views.has(value)) {
      return;
    }
    if ([value.key, value.record_key, value.id].includes(key)) {
      views.add(value);
      return;
    }
    // Another record's presentation, whatever its data repeats.
    if (namesOther(value, key)) {
      return;
    }
    for (const [name, member] of Object.entries(value)) {
      if (name === key && isObject(member)) {
        views.add(member);
      } else {
        walk(member);
      }
    }
  };
  walk(body);
  return [...views];
}

/** The record's own data in a view: its `data` or `value` member, or the view itself. */
const ownData = (view: JsonObject): unknown[] => [view.data, view.value, view];

/** Conflict words a read carries outside every view of this record, as names and code-like or prose strings. */
function looseConflictWords(body: unknown, views: readonly JsonObject[]): Set<string> {
  const words = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (naming(value) !== "none") {
        words.add(value);
      }
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (isObject(value) && !views.includes(value)) {
      for (const [name, member] of Object.entries(value)) {
        if (naming(name) !== "none") {
          words.add(name);
        }
        walk(member);
      }
    }
  };
  walk(body);
  return words;
}

/** The one record the body as sent names, else undefined. */
function sentRecord(write: Evidence | undefined): JsonObject | undefined {
  if (write?.request.method !== "POST" || !write.wire?.request.body) {
    return;
  }
  let sent: unknown;
  try {
    sent = JSON.parse(write.wire.request.body);
  } catch {
    return;
  }
  const records: unknown[] = Array.isArray(sent) ? sent : [sent];
  const [record] = records;
  return records.length === 1 && isObject(record) ? record : undefined;
}

/** The envelope without its `data` and `emitted_at`: what must stay the same for the second write to be a duplicate. */
function identity(record: JsonObject): string {
  const { data: _data, emitted_at: _emittedAt, ...rest } = record;
  return canonical(rest);
}

const succeeded = (reply: Evidence) => reply.response.status >= 200 && reply.response.status < 300;

/**
 * The two writes form Core 274's duplicate with differing data: the same producer route naming the fixture stream, one
 * `upsert` record each with the fixture's instance and key, the first accepted (2xx, any body) without a conflict, and
 * data unequal.
 */
function tiedWrites(captured: Captured, fixture: ConflictFixture): boolean {
  const { first, producer } = captured.exchanges ?? {};
  const original = sentRecord(first);
  const conflicting = sentRecord(producer);
  if (!(first && producer && original && conflicting) || jsonEqual(fixture.first, fixture.differing)) {
    return false;
  }
  const url = new URL(producer.request.url);
  const firstBody = decoded(first);
  const upsert = (record: JsonObject) => record.op === undefined || record.op === "upsert";
  return (
    first.request.url === producer.request.url &&
    url.pathname.split("/").some((segment) => decodeURIComponent(segment) === fixture.stream) &&
    [original, conflicting].every(
      (record) => upsert(record) && record.instance === fixture.instanceId && record.key === fixture.key
    ) &&
    identity(original) === identity(conflicting) &&
    jsonEqual(original.data, fixture.first) &&
    jsonEqual(conflicting.data, fixture.differing) &&
    succeeded(first) &&
    readHeaders(first, fixture.key).affirm.length === 0 &&
    (firstBody === UNDECODABLE || readConflict(firstBody, fixture.key).affirm.length === 0) &&
    !isNonDecision(producer.response.status)
  );
}

/**
 * 4.2-2a from the producer's answer to the differing write. HTTP 409 reports it. Otherwise a header named for a conflict,
 * or a member or code in this record's part of the body, affirms or denies it; prose that only mentions a conflict, or
 * a report for an unidentified entry, decides nothing. A 2xx answer that says nothing about a conflict fails.
 */
function producerReport(producer: Evidence, key: string): { readonly reported?: boolean; readonly shown: string } {
  if (producer.response.status === 409) {
    return { reported: true, shown: "status 409 reports the conflict" };
  }
  const headers = readHeaders(producer, key);
  const body = decoded(producer);
  const reading =
    body === UNDECODABLE
      ? headers
      : (({ affirm, deny, ambiguous }: Reading) => ({
          affirm: [...headers.affirm, ...affirm],
          deny: [...headers.deny, ...deny],
          ambiguous: [...headers.ambiguous, ...ambiguous],
        }))(readConflict(body, key));
  const listed = (paths: readonly string[]) => paths.join(", ");
  if (reading.affirm.length > 0 && reading.deny.length === 0) {
    return { reported: true, shown: `this record's conflict reported at ${listed(reading.affirm)}` };
  }
  if (body === UNDECODABLE || reading.affirm.length > 0 || reading.ambiguous.length > 0) {
    return { shown: "the answer could not be read as a report for this record" };
  }
  if (reading.deny.length > 0) {
    return { reported: false, shown: `the conflict denied at ${listed(reading.deny)}` };
  }
  return succeeded(producer)
    ? { reported: false, shown: "a success answer with no conflict report" }
    : { shown: "a refusal that does not name a conflict" };
}

interface OwnerRead {
  readonly read: Evidence;
  /** The views of this record, or undefined when the read is not a decodable 200. */
  readonly views?: readonly JsonObject[];
  /** A conflict header on this record's own route that reports it. */
  readonly headerShows?: string;
  readonly loose: Set<string>;
}

function decodeRead(read: Evidence, key: string): OwnerRead {
  const body = read.response.status === 200 ? decoded(read) : UNDECODABLE;
  if (body === UNDECODABLE) {
    return { read, loose: new Set() };
  }
  const views = recordViews(body, read.request.url, key);
  const loose = looseConflictWords(body, views);
  // A header binds to this record only on the record's own route; elsewhere it is wording the suite cannot tie to it.
  const last = URL.parse(read.request.url)?.pathname.split("/").at(-1);
  const recordRoute = last !== undefined && decodeURIComponent(last) === key;
  const headers = readHeaders(read, key);
  const named = [...headers.affirm, ...headers.deny, ...headers.ambiguous];
  if (recordRoute && headers.affirm.length > 0 && headers.deny.length === 0) {
    return { read, views, loose, headerShows: `this record's conflict reported at ${headers.affirm.join(", ")}` };
  }
  for (const name of recordRoute ? headers.ambiguous : named) {
    loose.add(name);
  }
  return { read, views, loose };
}

/**
 * 4.2-2b decoded from the owner's own reads of the producer's server: the same GETs just before and just after the
 * differing write. A read shows the conflict when a view of this record reports it, or holds the first data and also the
 * differing data; the same read before must have shown neither. Nothing shown fails only when every read decoded, a view
 * after still holds the first data, and no read gained conflict wording that this suite cannot tie to the record.
 */
function ownerVisibility(captured: Captured, fixture: ConflictFixture): AssertionOutcome {
  const { producer, ownerReadsBefore: before = [], ownerReadsAfter: after = [] } = captured.exchanges ?? {};
  const baseline = notRun(
    "clean-owner-baseline-independent-post",
    "A clean owner baseline and an independent post-write capture attributable to the fixture conflict."
  );
  if (
    producer === undefined ||
    before.length === 0 ||
    before.length !== after.length ||
    before.some((read, index) => read === after[index] || read.request.url !== after[index]?.request.url) ||
    [...before, ...after].some(
      (read) =>
        read.request.method !== "GET" || new URL(read.request.url).origin !== new URL(producer.request.url).origin
    )
  ) {
    return baseline;
  }
  const { key } = fixture;
  const stored = (view: JsonObject) => ownData(view).some((data) => jsonEqual(data, fixture.first));
  const replaced = (view: JsonObject) => ownData(view).some((data) => jsonEqual(data, fixture.differing));
  const shows = (view: JsonObject) => {
    const reading = readConflict(view, key);
    if (reading.affirm.length > 0 && reading.deny.length === 0) {
      return `this record's conflict reported at ${reading.affirm.join(", ")}`;
    }
    const { data: _data, value: _value, ...rest } = view;
    return stored(view) && holds(rest, fixture.differing, key) ? "the record shown with the rejected data" : undefined;
  };
  const pairs = before.map((read, index) => ({
    before: decodeRead(read, key),
    after: decodeRead(after[index] as Evidence, key),
  }));
  const beforeViews = pairs.flatMap(({ before: read }) => read.views ?? []);
  const afterViews = pairs.flatMap(({ after: read }) => read.views ?? []);
  if (!beforeViews.some(stored) || beforeViews.some((view) => shows(view) !== undefined || replaced(view))) {
    return baseline;
  }
  if (afterViews.some(replaced)) {
    // A record whose own data became the differing data is a changed record (4.2-1), not a shown conflict.
    return baseline;
  }
  const baselineCites = pairs.flatMap(({ before: read }) =>
    read.views?.some(stored) ? [cite("Owner read before the write", read.read, "this record shown, no conflict")] : []
  );
  const producerCite = cite("Same-key differing write", producer);
  for (const pair of pairs) {
    const shown =
      pair.before.views &&
      !pair.before.headerShows &&
      (pair.after.headerShows ?? pair.after.views?.map(shows).find((text) => text !== undefined));
    if (shown) {
      return decide(
        true,
        "Append-only owner conflict surface",
        "An owner read after the conflicting write shows this record's conflict; the same read before it did not.",
        [
          producerCite,
          cite("Owner read before the write", pair.before.read),
          cite("Owner read after the write", pair.after.read, shown),
          ...baselineCites,
        ]
      );
    }
  }
  const undecided = pairs.some(
    ({ before: was, after: now }) =>
      was.views === undefined ||
      now.views === undefined ||
      [...now.loose].some((word) => !was.loose.has(word)) ||
      (now.views ?? []).some(
        (view) => readConflict(view, key).ambiguous.length > 0 || holds(view, fixture.differing, key)
      )
  );
  if (undecided || !afterViews.some(stored)) {
    return notRun(
      "owner-reads-decodable",
      "Every owner read a decodable 200, the stored record shown after the write, and no conflict wording the suite cannot tie to this record."
    );
  }
  return decide(
    false,
    "Append-only owner conflict surface",
    `None of the ${after.length} owner reads after the conflicting write shows this record's conflict; each shows the record or nothing new, as before it.`,
    [
      producerCite,
      ...pairs.map(({ after: read }) => cite("Owner read after the write", read.read, "no conflict for this record")),
      ...baselineCites,
    ]
  );
}

export const APPEND_ONLY_CONFLICT_CASE = {
  ...defineCase("append-only-conflict-producer-and-owner", ["4.2-2a", "4.2-2b"], async (family) => {
    const captured = await family.observeAppendOnlyConflict?.();
    // A product without a profile write interface is Not run here, not Not applicable: the suite has no measured
    // refusal of one, and an adapter's word that none is offered is not a measurement.
    if (!captured) {
      return {
        byRecord: {
          "4.2-2a": notRun(
            "append-only-fixture-captured-profile",
            "Append-only fixture with a captured profile write decision."
          ),
          "4.2-2b": notRun(
            "append-only-fixture-independent-owner",
            "Append-only fixture with independent owner before/after captures."
          ),
        },
      };
    }
    const { fixture } = captured;
    const producer = captured.exchanges?.producer;
    // 4.2-2a observes only the producer's report. Duplicate invariance (stored record, emitted_at, no version or change
    // event) is 4.2-1a and 4.2-1b, judged by their own cases; nothing here claims it.
    const tied = fixture !== undefined && producer !== undefined && tiedWrites(captured, fixture);
    const report = tied ? producerReport(producer, fixture.key) : undefined;
    const producerOutcome =
      tied && report?.reported !== undefined
        ? decide(
            report.reported,
            "Append-only producer write",
            `The producer's answer to the same-key write with different data reports the conflict: ${report.reported}.`,
            [
              cite("First write, accepted", captured.exchanges?.first as Evidence),
              cite("Same-key differing write", producer, report.shown),
            ]
          )
        : notRun(
            "captured-profile-write-response-differing",
            "Captured first and same-key differing writes on one producer route, and an answer to the second that reports or plainly omits this record's conflict."
          );
    const owner = tied
      ? ownerVisibility(captured, fixture)
      : notRun(
          "clean-owner-baseline-independent-post",
          "A clean owner baseline and an independent post-write capture attributable to the fixture conflict."
        );
    return { byRecord: { "4.2-2a": producerOutcome, "4.2-2b": owner } };
  }),
  verdict: "per-record",
} as const;
