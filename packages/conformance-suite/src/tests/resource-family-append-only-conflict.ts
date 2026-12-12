// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
import { isNonDecision } from "../harness/http.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { EVIDENCE_BODY_LIMIT, WIRE_BODY_LIMIT } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { defineCase, Observation } from "./resource-family-kit.ts";

/**
 * The stream's `append_only` semantics comes from the fixture source's declaration, which the adapter installs before
 * the server starts; no product exchange carries it, so no capture can show the server accepted it.
 */
const SEMANTICS_LIMIT =
  "Limit: the fixture stream's append_only semantics rests on the adapter's fixture declaration, installed before the server started; no captured product exchange shows the server accepted it.";

function decide(ok: boolean, source: string, observation: string, reply: Evidence): AssertionOutcome {
  const captured = new Observation(source, true);
  captured.cite(`Captured HTTP ${reply.response.status} on the ${source.toLowerCase()} surface.`);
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
const NEGATIONS = new Set(["no", "not", "non", "none", "without", "false", "never"]);

/** Text that names a conflict and does not negate it, such as `append_only_conflict`; `no_conflict` does not. */
function affirmsConflict(text: string): boolean {
  const words = text.toLowerCase().split(WORD_BREAK);
  return words.some((word) => word.startsWith("conflict")) && !words.some((word) => NEGATIONS.has(word));
}

/**
 * Whether a JSON value reports a conflict: a string value that names one, or a member that names one set to `true`.
 * An entry naming another record (its `key`) or another position in the write (its `index`) is skipped.
 */
function reportsConflict(value: unknown, fixture: ConflictFixture): boolean {
  if (typeof value === "string") {
    return affirmsConflict(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => reportsConflict(item, fixture));
  }
  if (!isObject(value)) {
    return false;
  }
  const { key, index } = value;
  if ((typeof key === "string" && key !== fixture.key) || (typeof index === "number" && index !== 0)) {
    return false;
  }
  return Object.entries(value).some(
    ([name, member]) => (member === true && affirmsConflict(name)) || reportsConflict(member, fixture)
  );
}

/** Whether any value in the tree equals `target` as JSON. */
function holds(value: unknown, target: unknown): boolean {
  if (jsonEqual(value, target)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => holds(item, target));
  }
  return isObject(value) && Object.values(value).some((member) => holds(member, target));
}

/**
 * The views of the fixture record in a decoded body: for every object holding the key as a value, the object that
 * presents it, which is the body itself or the nearest array entry above it, with everything beneath.
 */
function recordViews(body: unknown, key: string): JsonObject[] {
  const views = new Set<JsonObject>();
  const walk = (value: unknown, view: JsonObject | undefined) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, isObject(item) ? item : undefined);
      }
      return;
    }
    if (!isObject(value)) {
      return;
    }
    const presenting = view ?? value;
    // An entry whose own `key` is another record's presents that record, whatever its data repeats.
    if (typeof presenting.key === "string" && presenting.key !== key) {
      return;
    }
    if (Object.values(value).includes(key)) {
      views.add(presenting);
    }
    for (const member of Object.values(value)) {
      walk(member, presenting);
    }
  };
  walk(body, undefined);
  return [...views];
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

/**
 * The two writes form Core 274's duplicate with differing data: the same producer route naming the fixture stream, one
 * `upsert` record each with the fixture's instance and key, the first accepted without a conflict, and data unequal.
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
    first.response.status >= 200 &&
    first.response.status < 300 &&
    firstBody !== UNDECODABLE &&
    !reportsConflict(firstBody, fixture) &&
    !isNonDecision(producer.response.status)
  );
}

/**
 * 4.2-2a from the producer's answer to the differing write: HTTP 409, a response header naming the conflict, or a
 * decoded body reporting it for this record. A body that cannot be decoded and names nothing elsewhere decides nothing.
 */
function producerReport(producer: Evidence, fixture: ConflictFixture): boolean | undefined {
  if (producer.response.status === 409) {
    return true;
  }
  const headers = { ...producer.response.headers, ...producer.wire?.response.headers };
  if (Object.values(headers).some((value) => affirmsConflict(value))) {
    return true;
  }
  const body = decoded(producer);
  return body === UNDECODABLE ? undefined : reportsConflict(body, fixture);
}

interface Decoded {
  readonly read: Evidence;
  readonly views: readonly JsonObject[] | typeof UNDECODABLE | "refused";
}

function decodeRead(read: Evidence, fixture: ConflictFixture): Decoded {
  if (read.response.status !== 200) {
    return { read, views: isNonDecision(read.response.status) ? UNDECODABLE : "refused" };
  }
  const body = decoded(read);
  return { read, views: body === UNDECODABLE ? UNDECODABLE : recordViews(body, fixture.key) };
}

const viewsOf = (reads: readonly Decoded[]) => reads.flatMap(({ views }) => (Array.isArray(views) ? views : []));

/**
 * 4.2-2b decoded from the owner's own reads of the producer's server: the same GETs just before and just after the
 * differing write. The record views before must show the stored record and no conflict. The conflict is visible when a
 * view of this record after the write reports it, or shows the differing data while the record still holds the first:
 * a view whose own `data` is the differing data is a changed record, not a shown conflict.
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
  const beforeReads = before.map((read) => decodeRead(read, fixture));
  const afterReads = after.map((read) => decodeRead(read, fixture));
  const stored = (view: JsonObject) => jsonEqual(view.data, fixture.first);
  const beforeViews = viewsOf(beforeReads);
  if (
    !beforeViews.some(stored) ||
    beforeViews.some((view) => reportsConflict(view, fixture) || holds(view, fixture.differing))
  ) {
    return baseline;
  }
  const afterViews = viewsOf(afterReads);
  const stillStored = afterViews.some(stored);
  const showing = afterReads.find(
    ({ views }) =>
      Array.isArray(views) &&
      views.some(
        (view) =>
          reportsConflict(view, fixture) ||
          (stillStored && holds(view, fixture.differing) && !jsonEqual(view.data, fixture.differing))
      )
  );
  const [firstAfter] = after;
  if (
    showing === undefined &&
    (!stillStored || [...beforeReads, ...afterReads].some(({ views }) => views === UNDECODABLE) || !firstAfter)
  ) {
    return notRun("owner-reads-decodable", "Every owner read decodable, and the stored record shown after the write.");
  }
  return decide(
    showing !== undefined,
    "Append-only owner conflict surface",
    `Owner reads after the conflicting write (${after.length}) show this record's conflict: ${showing !== undefined}; the same reads before it showed the record and no conflict.`,
    showing?.read ?? (firstAfter as Evidence)
  );
}

export const APPEND_ONLY_CONFLICT_CASE = {
  ...defineCase("append-only-conflict-producer-and-owner", ["4.2-2a", "4.2-2b"], async (family) => {
    const captured = await family.observeAppendOnlyConflict?.();
    if (!captured) {
      const inventory = family.profileWriteInterfaces;
      if (inventory?.names.length === 0 && inventory.source.trim()) {
        const { trigger } = requirementRecord("4.2-2a");
        if (trigger.kind !== "core-condition") {
          throw new Error("4.2-2a must have a Core condition for the receiving interface.");
        }
        const absent: AssertionOutcome = {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [
            { source: inventory.source, observation: "No profile-defined ingest or write interface is offered." },
          ],
        };
        return { byRecord: { "4.2-2a": absent, "4.2-2b": absent } };
      }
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
    const reported = tied ? producerReport(producer, fixture) : undefined;
    const producerOutcome =
      tied && reported !== undefined
        ? decide(
            reported,
            "Append-only producer write",
            `The producer's answer to the same-key write with different data reports the conflict: ${reported}.`,
            producer
          )
        : notRun(
            "captured-profile-write-response-differing",
            "Captured first and same-key differing writes on one producer route, and a decodable answer to the second."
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
