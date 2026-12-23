// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { isStop, stopEvidence } from "../harness/case-stop.ts";
import { frozenWindowMatches, hasFrozenSingleInstance } from "../harness/grant-readback.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import type {
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../harness/record-operator-fixture.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import { object, rows } from "./record-wire.ts";
/** An unchanged readback alone cannot prove the absence of a stored version or history event. */
export function duplicatePreservationVerdict(stored: CaseVerdict, history: CaseVerdict): CaseVerdict {
  if (stored.outcome === "fail") return stored;
  if (history.outcome === "fail") return history;
  return stored.outcome === "pass" ? history : stored;
}


const FIRST_EMISSION = "2026-01-03T00:00:00Z";
const RETRY_EMISSION = "2026-01-04T00:00:00Z";

export function sample(stream: string, id: string, eventAt = "2026-01-02T00:00:00Z"): FixtureRecordWrite {
  return {
    stream,
    key: id,
    emitted_at: FIRST_EMISSION,
    data: { id, label: "original", event_at: eventAt, metadata: { name: "original", count: 1 } },
  };
}

export function ownerReads(context: CaseContext, fixture: RecordOperatorFixture) {
  const endpoint = context.path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
  return {
    detail: (id: string) =>
      requestCore(context.adapter.baseUrl, `${endpoint}/${encodeURIComponent(id)}`, {
        token: fixture.ownerToken,
        query: { ...fixture.ownerQuery, instance_id: fixture.instanceId },
      }),
    sync: (changesSince: string) =>
      requestCore(context.adapter.baseUrl, endpoint, {
        token: fixture.ownerToken,
        query: { ...fixture.ownerQuery, changes_since: changesSince, limit: "100", order: "desc" },
      }),
  };
}

export function terminal(response: PdppResponse) {
  const envelope = object(response.json);
  const records = rows(response.json);
  const checkpoint = envelope?.next_changes_since;
  return response.status === 200 &&
    envelope?.has_more === false &&
    records &&
    typeof checkpoint === "string" &&
    checkpoint.length > 0
    ? { records, checkpoint }
    : undefined;
}

const NEVER_WRITTEN = "never-written";

export async function openEmptyOperator(context: CaseContext, semantics: FixtureSemantics) {
  const fixture = await context.adapter.recordOperatorFixture?.(semantics);
  if (!fixture) {
    return;
  }
  const read = ownerReads(context, fixture);
  let observed = await read.sync("beginning");
  if (!terminal(observed)) {
    // A product may answer for a connection only after its first write. Deleting a key nothing ever wrote is a write
    // that stores no record; the instance still has to read back as empty.
    await fixture.write({ stream: fixture.stream, key: NEVER_WRITTEN, op: "delete", emitted_at: RETRY_EMISSION, data: { id: NEVER_WRITTEN } });
    observed = await read.sync("beginning");
  }
  return terminal(observed)?.records.length === 0 ? { fixture, read } : undefined;
}

export function matchesStored(
  response: PdppResponse,
  fixture: RecordOperatorFixture,
  input: FixtureRecordWrite
): boolean {
  const record = object(response.json);
  return (
    response.status === 200 &&
    record?.object === "record" &&
    record.id === input.key &&
    record.instance_id === fixture.instanceId &&
    record.stream === fixture.stream &&
    typeof record.emitted_at === "string" &&
    Date.parse(record.emitted_at) === Date.parse(input.emitted_at) &&
    isDeepStrictEqual(record.data, input.data)
  );
}

async function checkDuplicate(context: CaseContext, variant: "retry" | "conflict") {
  const arranged = await openEmptyOperator(context, "append_only");
  if (!arranged) {
    return notRun(
      reason.control(
        "seed",
        "Requires an independently observed empty append-only instance using the normal producer path."
      )
    );
  }
  const { fixture, read } = arranged;
  const original = sample(fixture.stream, "original");
  if ((await arrange("insert the original append-only record", () => fixture.write(original))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The append-only fixture did not accept its initial valid record."
      )
    );
  }
  const opened = await read.sync("beginning");
  const before = await read.detail("original");
  const baseline = terminal(opened);
  const evidence = [opened.evidence, before.evidence];
  if (
    !(baseline && matchesStored(before, fixture, original) && baseline.records.some((row) => row.id === original.key))
  ) {
    return fail("An accepted insert was missing from the owner detail or initial sync.", evidence);
  }
  const duplicate = {
    ...original,
    emitted_at: RETRY_EMISSION,
    data: {
      metadata: { count: 1, name: "original" },
      event_at: original.data.event_at,
      label: variant === "retry" ? "original" : "different",
      id: "original",
    },
  };
  const result = await fixture.write(duplicate);
  const after = await read.detail("original");
  const delta = await read.sync(baseline.checkpoint);
  const reopened = await read.sync("beginning");
  evidence.push(after.evidence, delta.evidence, reopened.evidence);
  const closed = terminal(delta);
  const retained = matchesStored(after, fixture, original);
  const storedEvidence = [before.evidence, after.evidence];
  const storedDecision = retained
    ? pass(storedEvidence)
    : fail("The duplicate changed stored data or emitted_at.", storedEvidence);
  const stored = isNonDecision(after.status)
    ? inconclusive("A decided readback of the original record after the duplicate.", storedEvidence)
    : storedDecision;
  const historyVerdict = duplicateHistoryVerdict(opened, delta, reopened, original.key);
  const byRecord = { "4.2-1a": duplicatePreservationVerdict(stored, historyVerdict), "4.2-1b": historyVerdict };
  const expected = variant === "retry" ? ["accepted", "duplicate"] : ["conflict"];
  if (!expected.includes(result)) {
    return { ...fail(`The producer observed ${result} for the ${variant} submission.`, evidence), byRecord };
  }
  if (!(retained && closed) || closed.records.length !== 0) {
    return {
      ...fail("The duplicate changed stored data or emitted_at, or produced a sync event.", evidence),
      byRecord,
    };
  }
  return { ...pass(evidence), evidence, byRecord };
}

/**
 * Whether the duplicate left a change-history event or a version. Core 292 makes `changes_since` the protocol surface of
 * the change history ("an implementation detail ... The change history is not exposed as a separate stream"), and Core 274
 * names what a duplicate leaves there: "A duplicate produces no `changes_since` result; the existing record still appears
 * in a session that starts from `beginning`." Both are the product's own answers: a delta from the pre-duplicate checkpoint
 * that carries a record is an event and fails; an empty completed delta, with a fresh session from `beginning` that still
 * serves the one existing record, is the observable of no new version or event. Whether that record kept its data and
 * `emitted_at` is the other duty of the sentence and is judged by the owner readback. The fixture's durable counts never
 * decide (they are the adapter's claim, not an answer).
 */
function duplicateHistoryVerdict(
  opened: PdppResponse,
  delta: PdppResponse,
  reopened: PdppResponse,
  key: unknown
): CaseVerdict {
  const evidence = [opened.evidence, delta.evidence, reopened.evidence];
  const closed = terminal(delta);
  if (closed?.records.length) {
    return fail("The duplicate produced a sync event.", evidence);
  }
  const session = terminal(reopened);
  if (!(closed && session)) {
    return inconclusive(
      "A completed changes_since session after the duplicate and a completed session from beginning.",
      evidence
    );
  }
  const [only] = session.records;
  return session.records.length === 1 && only !== undefined && only.id === key && only.deleted !== true
    ? pass(evidence)
    : fail("A session from beginning after the duplicate did not serve the one existing record.", evidence);
}

/** An interrupted read, lost fixture authority or allowed retention expiry cannot prove a producer mutation. */
export function unavailableOperatorRead(response: PdppResponse): boolean {
  return (
    isNonDecision(response.status) ||
    response.status >= 500 ||
    response.status === 401 ||
    response.status === 403 ||
    isCursorExpired(response)
  );
}

async function checkKeys(context: CaseContext) {
  const arranged = await openEmptyOperator(context, "mutable_state");
  if (!arranged) {
    return notRun(
      reason.control(
        "seed",
        "Requires an independently observed empty mutable instance using the normal producer path."
      )
    );
  }
  const { fixture, read } = arranged;
  const original = sample(fixture.stream, "original");
  if ((await arrange("insert the mutable control record", () => fixture.write(original))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The mutable fixture could not insert a valid control record."
      )
    );
  }
  const baseline = await read.detail("original");
  const evidence = [baseline.evidence];
  if (!matchesStored(baseline, fixture, original)) {
    return inconclusive("A readable exact control record under its original owner identity.", evidence);
  }
  const invalid = [
    { ...original, key: "", data: { ...original.data, id: "" } },
    { ...original, key: 42, data: { ...original.data, id: 42 } },
    { ...original, key: "different", data: { ...original.data } },
  ];
  let incomplete = false;
  for (const record of invalid) {
    // biome-ignore lint/performance/noAwaitInLoops: each rejected input is followed by its own durable readback.
    const status = await arrange("submit the synthetic invalid key", () => fixture.write(record));
    const after = await read.detail("original");
    const all = await read.sync("beginning");
    evidence.push(after.evidence, all.evidence);
    const current = terminal(all);
    if (
      status === "accepted" ||
      !(unavailableOperatorRead(after) || matchesStored(after, fixture, original)) ||
      (current !== undefined &&
        (current.records.length !== 1 || current.records[0]?.id !== "original" || current.records[0].deleted === true))
    ) {
      return fail("A non-string, empty, or mismatched key was accepted or changed the stored record set.", evidence);
    }
    incomplete ||= status !== "rejected" || unavailableOperatorRead(after) || current === undefined;
  }
  return incomplete
    ? inconclusive(
        "A decided producer refusal and readable owner detail and record set after each invalid key.",
        evidence
      )
    : pass(evidence);
}

export function deletion(input: FixtureRecordWrite, id: string): FixtureRecordWrite {
  return { ...input, op: "delete", emitted_at: RETRY_EMISSION, data: { id } };
}

interface VisibilityLegs {
  readonly deleteKeys?: CaseVerdict;
  readonly identities?: CaseVerdict;
  readonly omission?: CaseVerdict;
  readonly ordering?: CaseVerdict;
  readonly presence?: CaseVerdict;
  readonly retention?: CaseVerdict;
}

/** A failed producer, membership or ordering check never substitutes for a different clause. */
function visibilityResult(overall: CaseVerdict, observed: VisibilityLegs = {}): CaseVerdict {
  return {
    ...overall,
    byRecord: {
      "4.4-4": observed.presence ?? inconclusive("A resumed delta for the previously visible deleted record."),
      "4.4-5": observed.omission ?? inconclusive("A completed resumed delta after the transient record's removal."),
      "4.4-6": observed.retention ?? inconclusive("A usable original horizon with independently witnessed changes."),
      "4.6-1": observed.deleteKeys ?? inconclusive("Matched and mismatched producer deletion key controls."),
      "4.6-9": observed.identities ?? inconclusive("A returned live record with independently observed data and key."),
      "8.12-30": observed.ordering ?? inconclusive("Two known records present in a completed ordered delta."),
    },
  };
}

function hasFixtureIdentity(
  entry: Record<string, unknown> | undefined,
  raw: FixtureRecordWrite,
  fixture: RecordOperatorFixture
): boolean {
  return (
    entry?.object === "record" &&
    entry.id === raw.key &&
    entry.instance_id === fixture.instanceId &&
    entry.stream === fixture.stream
  );
}

function observedKeyOrder(removed: number, arrived: number, exchanges: readonly Evidence[]): CaseVerdict {
  if (removed < 0 || arrived < 0) {
    return inconclusive(
      "Both the expected tombstone and live record to compare their descending key order.",
      exchanges
    );
  }
  return removed < arrived
    ? pass(exchanges)
    : fail("The two witnessed records were not in the requested descending key order.", exchanges);
}

function observedLiveIdentity(
  live: Record<string, unknown> | undefined,
  late: FixtureRecordWrite,
  exchanges: readonly Evidence[]
): CaseVerdict {
  if (!live) {
    return inconclusive(
      "The late record identified by its witnessed canonical key for comparison with data.",
      exchanges
    );
  }
  return object(live.data)?.id === late.key
    ? pass(exchanges)
    : fail("The live record's data key did not match its envelope id.", exchanges);
}

function judgeVisibilityDelta(
  delta: NonNullable<ReturnType<typeof terminal>>,
  fixture: RecordOperatorFixture,
  original: FixtureRecordWrite,
  transient: FixtureRecordWrite,
  late: FixtureRecordWrite,
  deleteKeys: CaseVerdict,
  exchanges: readonly Evidence[]
): CaseVerdict {
  const { records } = delta;
  const removed = records.findIndex((entry) => entry.deleted === true && hasFixtureIdentity(entry, original, fixture));
  const arrived = records.findIndex((entry) => entry.deleted !== true && hasFixtureIdentity(entry, late, fixture));
  const extra = records.some((entry) => entry.deleted === true && !hasFixtureIdentity(entry, original, fixture));
  const presence =
    removed >= 0
      ? pass(exchanges)
      : fail("The previously visible deleted record did not produce a tombstone.", exchanges);
  const omission = extra
    ? fail("The response contained a tombstone for a record not visible at the original horizon.", exchanges)
    : pass(exchanges);
  const ordering = observedKeyOrder(removed, arrived, exchanges);
  const live = records[arrived];
  const identities = observedLiveIdentity(live, late, exchanges);
  const retention =
    removed >= 0 && !extra && live
      ? {
          ...pass(exchanges),
          observation: {
            kind: "adapter-observed" as const,
            provenanceNote: `The first horizon held ${String(original.key)} and no other record. Before resuming from it, ${String(transient.key)} was added and deleted, ${String(original.key)} was deleted, and ${String(late.key)} was inserted. The resumed delta held a tombstone for ${String(original.key)} (visible at the first horizon), the live ${String(late.key)}, and no tombstone for ${String(transient.key)}, which was never visible at the first horizon: the horizon's visibility state decided the delta.`,
          },
        }
      : inconclusive(
          "The response did not establish that the original visibility state was retained; a wrong delta alone cannot distinguish lost state from a projection defect.",
          exchanges
        );
  const full =
    records.length === 2 &&
    records[removed]?.removal === "deleted" &&
    live &&
    isDeepStrictEqual(live.data, late.data) &&
    !extra &&
    ordering.outcome === "pass"
      ? pass(exchanges)
      : fail(
          "The delta did not contain the ordered original tombstone and late insert, with the transient key absent.",
          exchanges
        );
  return visibilityResult(full, { deleteKeys, identities, omission, ordering, presence, retention });
}

async function checkVisibility(context: CaseContext, semantics: FixtureSemantics): Promise<CaseVerdict> {
  const arranged = await openEmptyOperator(context, semantics);
  if (!arranged) {
    return notRun(reason.control("seed", `Requires a fresh ${semantics} recordOperatorFixture.`));
  }
  const { fixture, read } = arranged;
  const original = sample(fixture.stream, "z-original");
  const transient = sample(fixture.stream, "m-transient");
  const late = sample(fixture.stream, "a-late", "2026-01-01T00:00:00Z");
  if ((await arrange("insert the original control record", () => fixture.write(original))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "Could not insert the control record before the first horizon."
      )
    );
  }
  const opening = await read.sync("beginning");
  const baseline = terminal(opening);
  const exchanges = [opening.evidence];
  if (cannotDecideFromWire(opening.status)) {
    return visibilityResult(inconclusive("A working opening owner horizon.", exchanges));
  }
  const prior = baseline?.records[0];
  if (
    baseline?.records.length !== 1 ||
    !hasFixtureIdentity(prior, original, fixture) ||
    prior?.deleted === true ||
    !isDeepStrictEqual(prior?.data, original.data)
  ) {
    return visibilityResult(fail("The original live record was missing at the first horizon.", exchanges));
  }
  const badDelete = await fixture.write(deletion(original, "wrong-key"));
  const missingDeleteKey = await fixture.write({ ...deletion(original, "z-original"), data: {} });
  const readBack = await read.detail("z-original");
  exchanges.push(readBack.evidence);
  if (badDelete !== "rejected" || missingDeleteKey !== "rejected") {
    const rejected = fail("A delete with missing or nonmatching key data was not rejected.", exchanges);
    return visibilityResult(rejected, { deleteKeys: rejected });
  }
  if (cannotDecideFromWire(readBack.status)) {
    return visibilityResult(inconclusive("Readback of the record after the rejected producer requests.", exchanges));
  }
  if (!matchesStored(readBack, fixture, original)) {
    return visibilityResult(fail("The original record changed after invalid producer requests.", exchanges));
  }
  if ((await fixture.write(transient)) !== "accepted") {
    return visibilityResult(fail("The producer refused the transient insert control.", exchanges));
  }
  for (const write of [deletion(transient, "m-transient"), deletion(original, "z-original")]) {
    // biome-ignore lint/performance/noAwaitInLoops: history of the disposable deletes is exercised in order.
    if ((await fixture.write(write)) !== "accepted") {
      const accepted = fail("A matching key-only delete of an owned fixture record was refused.", exchanges);
      return visibilityResult(accepted, { deleteKeys: accepted });
    }
  }
  const deleteKeys = pass([...exchanges]);
  if ((await fixture.write(late)) !== "accepted") {
    return visibilityResult(fail("The producer refused the late insert control.", exchanges), { deleteKeys });
  }
  let response: PdppResponse;
  try {
    response = await read.sync(baseline.checkpoint);
  } catch (error) {
    if (isStop(error)) {
      return visibilityResult(inconclusive(error.message, stopEvidence(error)), { deleteKeys });
    }
    throw error;
  }
  exchanges.push(response.evidence);
  if (cannotDecideFromWire(response.status) || isCursorExpired(response)) {
    return visibilityResult(inconclusive("The resumed checkpoint did not produce a visibility decision.", exchanges), {
      deleteKeys,
    });
  }
  const delta = terminal(response);
  if (!delta) {
    return visibilityResult(fail("The resumed owner delta did not produce a complete terminal page.", exchanges), {
      deleteKeys,
    });
  }
  return judgeVisibilityDelta(delta, fixture, original, transient, late, deleteKeys, exchanges);
}

async function checkTimeWindowExit(context: CaseContext) {
  const fixture = await context.adapter.recordOperatorFixture?.("mutable_state");
  if (!fixture?.issueTimeBoundGrant) {
    return notRun(
      reason.control("seed", "Requires a fresh mutable producer fixture with an ordinary time-bounded client grant.")
    );
  }
  const { stream, issueTimeBoundGrant } = fixture;
  const leaving = sample(stream, "leaving");
  const outside = sample(stream, "outside", "2025-12-31T00:00:00Z");
  const timeConstraint = { field: "event_at", from: "2026-01-01T00:00:00Z" };
  const grant = await arrange("issue the fixture's time-bounded client grant", () =>
    issueTimeBoundGrant({
      accessMode: "continuous",
      streams: [{ name: stream, fields: ["id", "label", "event_at"] }],
      timeConstraint,
    })
  );
  const streams = object(grant?.rawGrant)?.streams;
  const scope = Array.isArray(streams) && streams.length === 1 ? object(streams[0]) : undefined;
  if (
    !(grant?.grantId && grant.accessToken && fixture.instanceId && fixture.ownerToken) ||
    grant.accessToken === fixture.ownerToken ||
    !scope ||
    !Array.isArray(scope.fields) ||
    !scope.fields.includes(timeConstraint.field) ||
    scope.resources !== undefined ||
    !hasFrozenSingleInstance(grant, stream, grant.clientInstanceId) ||
    !frozenWindowMatches(grant.rawGrant, grant.grantId, stream, "date-time", timeConstraint)
  ) {
    return notRun(
      reason.fixture(
        "frozen-time-window-grant",
        "The issued grant did not confirm the independent client instance binding and frozen consent-time constraint."
      )
    );
  }

  const { detail: ownerDetail } = ownerReads(context, fixture);
  const endpoint = context.path(`/streams/${encodeURIComponent(stream)}/records`);
  const sync = (checkpoint: string) =>
    requestCore(context.adapter.baseUrl, endpoint, {
      token: grant.accessToken,
      query: { changes_since: checkpoint, limit: "100" },
    });
  const clientDetail = () =>
    requestCore(context.adapter.baseUrl, `${endpoint}/${encodeURIComponent(String(leaving.key))}`, {
      token: grant.accessToken,
      query: { instance_id: grant.clientInstanceId },
    });
  const evidence: Evidence[] = [];
  const witness = async (record: FixtureRecordWrite) => {
    if ((await arrange("write the disposable mutable record", () => fixture.write(record))) !== "accepted") {
      return false;
    }
    const readback = await arrange("read the written version as the fixture owner", () =>
      ownerDetail(String(record.key))
    );
    evidence.push(readback.evidence);
    const row = object(readback.json);
    return (
      row?.deleted !== true &&
      row?.removal === undefined &&
      row?.deleted_at === undefined &&
      matchesStored(readback, fixture, record)
    );
  };
  if (!((await witness(leaving)) && (await witness(outside)))) {
    return notRun(
      reason.fixture("owner-witnessed-time-edits", "The owner did not observe both seeded live record versions."),
      evidence
    );
  }
  const initial = await arrange("capture the opening client sync", () => sync("beginning"));
  evidence.push(initial.evidence);
  const baseline = terminal(initial);
  if (!baseline) {
    return inconclusive("The opening client sync did not capture a complete horizon.", evidence);
  }
  const identity = { object: "record", id: leaving.key, instance_id: grant.clientInstanceId, stream };
  const isLiveClientRecord = (row: Record<string, unknown> | undefined) =>
    row &&
    Object.entries(identity).every(([key, value]) => row[key] === value) &&
    row.deleted !== true &&
    object(row.data);
  if (baseline.records.length !== 1 || !isLiveClientRecord(baseline.records[0])) {
    return fail("The opening client sync did not contain only the known in-window record.", evidence);
  }
  const hasSeededTime = (row: Record<string, unknown> | undefined) =>
    compareConsentTimes(object(row?.data)?.event_at, leaving.data.event_at, "date-time") === 0;
  if (!hasSeededTime(baseline.records[0])) {
    return inconclusive("The opening sync did not establish the owner-witnessed consent time.", evidence);
  }
  const served = await arrange("read the in-window record as the client", clientDetail);
  evidence.push(served.evidence);
  const initialDetail = object(served.json);
  if (served.status !== 200 || !isLiveClientRecord(initialDetail) || !hasSeededTime(initialDetail)) {
    return inconclusive("The normal client detail did not establish the live in-window record.", evidence);
  }

  const move = (record: FixtureRecordWrite) => ({
    ...record,
    emitted_at: RETRY_EMISSION,
    data: { ...record.data, event_at: "2025-12-30T00:00:00Z" },
  });
  const moved = move(leaving);
  if (!((await witness(moved)) && (await witness(move(outside))))) {
    return notRun(
      reason.fixture(
        "owner-witnessed-time-edits",
        "The owner did not observe both updated records still live at their new consent times."
      ),
      evidence
    );
  }
  const excluded = await clientDetail();
  evidence.push(excluded.evidence);
  const returned = object(excluded.json);
  // An older client version does not show how the server handles the edited value.
  if (
    excluded.status === 200 &&
    isLiveClientRecord(returned) &&
    compareConsentTimes(object(returned?.data)?.event_at, moved.data.event_at, "date-time") === 0
  ) {
    return fail("The client detail served the edited record at its outside-window consent time.", evidence);
  }
  const exclusion = errorBody(excluded);
  if (
    excluded.status !== 404 ||
    exclusion?.code !== "not_found" ||
    exclusion.type !== "not_found_error" ||
    returned?.data !== undefined
  ) {
    return inconclusive("The client detail did not establish that the edited record left the window.", evidence);
  }

  const resumed = await sync(baseline.checkpoint);
  evidence.push(resumed.evidence);
  return checkWindowExitDelta(resumed, { ...identity, deleted: true }, evidence);
}

function checkWindowExitDelta(
  response: PdppResponse,
  tombstone: Record<string, unknown>,
  evidence: readonly Evidence[]
) {
  const refusal = errorBody(response);
  if (response.status === 400 && typeof refusal?.code === "string" && typeof refusal.type === "string") {
    return fail("The client sync rejected its own checkpoint under the same grant and query.", evidence);
  }
  if (response.status === 400) {
    return inconclusive("The resumed 400 did not include a decoded protocol refusal.", evidence);
  }
  if (response.status === 410) {
    return refusal?.code === "cursor_expired" && refusal.type === "gone_error"
      ? inconclusive("The client checkpoint expired before the resumed horizon could be observed.", evidence)
      : fail("The client sync returned 410 without the required cursor_expired error.", evidence);
  }
  if (response.status !== 200) {
    return inconclusive("The resumed client sync did not capture a complete horizon.", evidence);
  }
  const delta = terminal(response);
  if (!delta) {
    const page = object(response.json);
    const partial = rows(response.json);
    if (
      page?.has_more !== true ||
      typeof page.next_cursor !== "string" ||
      !page.next_cursor ||
      page.next_changes_since !== undefined ||
      !partial ||
      (partial.length !== 0 && !isDeepStrictEqual(partial, [tombstone]))
    ) {
      return fail("The resumed client sync returned a malformed page or an unexpected record.", evidence);
    }
    return inconclusive("The resumed client sync was paginated and the complete horizon was not observed.", evidence);
  }
  return isDeepStrictEqual(delta.records, [tombstone])
    ? pass(evidence)
    : fail(
        "The delta must contain exactly the known record's client tombstone and omit the always-outside record.",
        evidence
      );
}

/**
 * The state a previously usable horizon needs is lost by restoring a whole-store copy taken before the horizon's records
 * were written (Core 315, 321, 2599). The restored store never held that horizon, so the checkpoint names history it
 * does not have.
 */
/**
 * An owner sync checkpoint, presented after the operator's whole-store restore removed the history it names, is refused
 * as 410 cursor_expired, while the same checkpoint resumed before the restore (Core 315, 321, 2599).
 *
 * The 410 is produced by controlled history loss (isolated control). A server that keeps its history does not expire
 * a checkpoint by age, and no ordinary route makes the horizon unavailable on the reference store: deleting the
 * connection answers instance_unavailable before any checkpoint check, and only an owner source reset erases history.
 */
export async function checkUnavailableHistory(context: CaseContext) {
  const arranged = await openEmptyOperator(context, "mutable_state");
  if (!arranged) {
    return notRun(
      reason.control(
        "seed",
        "Requires an independently observed empty mutable-state instance using the normal producer path."
      )
    );
  }
  const { fixture, read } = arranged;
  const { wholeStore } = fixture;
  if (!wholeStore) {
    return notRun(
      reason.control(
        "restart",
        "Losing history needs a whole-store backup taken before the checkpoint and restored afterwards; the deployment offers no such control. Partial history loss is not allowed under the restore ruling."
      )
    );
  }
  const backup = await arrange("copy the whole store", () => wholeStore.capture());
  const original = sample(fixture.stream, "original");
  if ((await arrange("insert the original record", () => fixture.write(original))) !== "accepted") {
    return notRun(
      reason.productAnswered("recordOperatorFixture.write", "The fixture did not accept its initial valid record.")
    );
  }
  const opened = await read.sync("beginning");
  const baseline = terminal(opened);
  const evidence = [opened.evidence];
  if (!baseline?.records.some((row) => row.id === original.key)) {
    return inconclusive("A complete opening session that includes the record written after the copy.", evidence);
  }
  const usable = await read.sync(baseline.checkpoint);
  evidence.push(usable.evidence);
  if (!terminal(usable)) {
    return inconclusive("A completed session from the checkpoint while its history was still held.", evidence);
  }
  await arrange("restore the whole store copy", () => wholeStore.restore(backup));
  const lost = await read.sync(baseline.checkpoint);
  evidence.push(lost.evidence);
  if (isCursorExpired(lost)) {
    return pass(evidence);
  }
  if (isNonDecision(lost.status)) {
    return inconclusive(`HTTP ${lost.status} did not decide the checkpoint presented after the restore.`, evidence);
  }
  return fail(
    "The checkpoint was accepted after the store lost the history it named, instead of returning 410 cursor_expired.",
    evidence
  );
}

/** One sync session kind: its next-page read (limit 1, cursor bound to the first page) and its whole-delta read. */
interface OverwriteSession {
  /** The instance handle this session's token sees; a client token sees its own handle, not the owner's. */
  readonly instanceId: string;
  readonly label: "owner" | "client";
  readonly page: (cursor?: string) => Promise<PdppResponse>;
  readonly sync: (changesSince: string) => Promise<PdppResponse>;
}

function overwriteSession(
  context: CaseContext,
  stream: string,
  label: OverwriteSession["label"],
  instanceId: string,
  token: string,
  query: Readonly<Record<string, string>>
): OverwriteSession {
  const endpoint = context.path(`/streams/${encodeURIComponent(stream)}/records`);
  const read = (extra: Readonly<Record<string, string>>) =>
    requestCore(context.adapter.baseUrl, endpoint, { token, query: { ...query, ...extra } });
  return {
    instanceId,
    label,
    page: (cursor) => read({ changes_since: "beginning", limit: "1", ...(cursor !== undefined && { cursor }) }),
    sync: (changesSince) => read({ changes_since: changesSince, limit: "100" }),
  };
}

const OVERWRITE_KEYS = ["horizon-a", "horizon-b"] as const;
const labelOf = (row: Record<string, unknown> | undefined) => object(row?.data)?.label;

/**
 * One session over two records: page 1 serves one, the other is overwritten through the producer path, then page 2 is
 * read with page 1's cursor. 410 cursor_expired, or the unserved record as it was at the horizon, conforms; the record
 * as overwritten, or another refusal, does not. An old body passes only once a new session shows the overwrite, so a
 * lagging list view is not read as a held horizon.
 */
async function overwriteArm(
  fixture: RecordOperatorFixture,
  ownerDetail: (id: string) => Promise<PdppResponse>,
  session: OverwriteSession
): Promise<CaseVerdict> {
  const [first, second] = OVERWRITE_KEYS.map((key) => sample(fixture.stream, key));
  if (!(first && second)) {
    return inconclusive("Two seed records.");
  }
  const firstWrite = await arrange("insert horizon-a", () => fixture.write(first));
  const secondWrite = await arrange("insert horizon-b", () => fixture.write(second));
  if (firstWrite !== "accepted" || secondWrite !== "accepted") {
    return notRun(
      reason.productAnswered("recordOperatorFixture.write", "The fixture did not accept its initial valid records.")
    );
  }
  const opening = await session.sync("beginning");
  const before = terminal(opening);
  const pageOne = await session.page();
  const evidence = [opening.evidence, pageOne.evidence];
  const envelope = object(pageOne.json);
  const served = rows(pageOne.json) ?? [];
  const cursor = envelope?.next_cursor;
  const heldKey = OVERWRITE_KEYS.find((key) => !served.some((row) => row.id === key));
  const held = heldKey === first.key ? first : second;
  if (
    before?.records.length !== 2 ||
    pageOne.status !== 200 ||
    envelope?.has_more !== true ||
    typeof cursor !== "string" ||
    cursor.length === 0 ||
    served.length !== 1 ||
    heldKey === undefined
  ) {
    return inconclusive(
      `A ${session.label} session holding both records, then a first page of one of them with has_more and a next_cursor.`,
      evidence
    );
  }
  const changed: FixtureRecordWrite = {
    ...held,
    emitted_at: RETRY_EMISSION,
    data: { ...held.data, label: "overwritten", metadata: { name: "overwritten", count: 2 } },
  };
  if ((await arrange(`overwrite ${heldKey}`, () => fixture.write(changed))) !== "accepted") {
    return notRun(
      reason.productAnswered(
        "recordOperatorFixture.write",
        "The fixture did not accept the overwrite of a stored record."
      )
    );
  }
  const current = await ownerDetail(heldKey);
  evidence.push(current.evidence);
  if (!matchesStored(current, fixture, changed)) {
    return inconclusive(`A detail read showing the overwrite of ${heldKey} was stored.`, evidence);
  }
  const conforming = async (choice: string): Promise<CaseVerdict> => {
    const resumed = await session.sync(before.checkpoint);
    evidence.push(resumed.evidence);
    const resume = isCursorExpired(resumed) ? "410 cursor_expired" : `HTTP ${resumed.status}`;
    return {
      ...pass(evidence),
      observation: {
        kind: "adapter-observed",
        provenanceNote: `${session.label} session, page 2 after the overwrite: ${choice}; resume from the checkpoint taken before the overwrite: ${resume}.`,
      },
    };
  };
  const pageTwo = await session.page(cursor);
  evidence.push(pageTwo.evidence);
  if (isCursorExpired(pageTwo)) {
    // Core 315 asks the server to keep the state for every horizon that has not expired, and to end the session with 410 only
    // when it cannot determine that state. Core 321 sets no minimum retention, so a 410 does not break the rule; but a 410 a
    // moment after the first page shows nothing that was retained, so this case cannot say the horizon was kept. The visibility
    // cases decide that, and the unexpired-horizon and controlled-history-loss case decides the 410 branch.
    return inconclusive(
      `A ${session.label} page 2 served at the first page's horizon: the server ended the session with 410 cursor_expired, which conforms but shows no retained state.`,
      evidence
    );
  }
  if (isNonDecision(pageTwo.status)) {
    return inconclusive(
      `HTTP ${pageTwo.status} did not decide the ${session.label} page after the overwrite.`,
      evidence
    );
  }
  if (pageTwo.status !== 200) {
    return fail(
      `The ${session.label} page after an overwrite of a record that existed at the horizon got HTTP ${pageTwo.status}, not the page at that horizon or 410 cursor_expired.`,
      evidence
    );
  }
  const isHeld = (row: Record<string, unknown>) =>
    row.object === "record" &&
    row.id === heldKey &&
    row.instance_id === session.instanceId &&
    row.stream === fixture.stream;
  const entry = rows(pageTwo.json)?.find(isHeld);
  if (labelOf(entry) === "overwritten") {
    return fail(
      `The ${session.label} page 2 served the record as overwritten after the first page's horizon.`,
      evidence
    );
  }
  if (labelOf(entry) !== "original") {
    return fail(
      `The ${session.label} page 2 did not serve ${heldKey} as it was at the first page's horizon, and did not return 410 cursor_expired.`,
      evidence
    );
  }
  const fresh = await session.sync("beginning");
  evidence.push(fresh.evidence);
  const now = terminal(fresh)?.records.find(isHeld);
  return labelOf(now) === "overwritten"
    ? conforming("the record as it was at the first page's horizon")
    : inconclusive(
        `A new ${session.label} session showing the overwrite, so the old body on page 2 is the first page's horizon.`,
        evidence
      );
}

/** A fail decides; otherwise an undecided arm keeps the record undecided; two passes pass with both notes. */
function bothSessions(owner: CaseVerdict, client: CaseVerdict): CaseVerdict {
  for (const verdict of [owner, client]) {
    if (verdict.outcome === "fail") {
      return verdict;
    }
  }
  if (owner.outcome !== "pass") {
    return owner;
  }
  if (client.outcome !== "pass") {
    return client;
  }
  const notes = [owner, client].map((verdict) => verdict.observation?.provenanceNote).filter(Boolean);
  return {
    ...pass([...(owner.evidence ?? []), ...(client.evidence ?? [])]),
    observation: { kind: "adapter-observed", provenanceNote: notes.join(" ") },
  };
}

/**
 * Core 315 and 321, read with Core 2247: a page cursor is bound to its first page's horizon, and Core 321 sets no
 * minimum retention, so ending the session with 410 conforms. Owner and client sessions are separate arms because a
 * server may hold their horizons by different means.
 */
export async function checkOverwriteAfterFirstPage(context: CaseContext): Promise<CaseVerdict> {
  const verdict = await overwriteAfterFirstPage(context);
  const { byRecord: _own, ...single } = verdict;
  return { ...verdict, byRecord: { "4.4-6": single as CaseVerdict } };
}

async function overwriteAfterFirstPage(context: CaseContext): Promise<CaseVerdict> {
  const seed = reason.control(
    "seed",
    "Requires an independently observed empty mutable-state instance using the normal producer path."
  );
  const ownerArranged = await openEmptyOperator(context, "mutable_state");
  if (!ownerArranged) {
    return notRun(seed);
  }
  const ownerFixture = ownerArranged.fixture;
  const owner = await overwriteArm(
    ownerFixture,
    ownerArranged.read.detail,
    overwriteSession(context, ownerFixture.stream, "owner", ownerFixture.instanceId, ownerFixture.ownerToken, {
      ...ownerFixture.ownerQuery,
      order: "desc",
    })
  );
  const clientArranged = await openEmptyOperator(context, "mutable_state");
  const issue = clientArranged?.fixture.issueTimeBoundGrant;
  if (!(clientArranged && issue)) {
    return bothSessions(
      owner,
      notRun(reason.control("seed", "Requires a fresh mutable producer fixture with an ordinary client grant."))
    );
  }
  const { fixture } = clientArranged;
  const grant = await arrange("issue the fixture's client grant", () =>
    issue({
      accessMode: "continuous",
      streams: [{ name: fixture.stream, fields: ["id", "label", "event_at"] }],
      timeConstraint: { field: "event_at", from: "2026-01-01T00:00:00Z" },
    })
  );
  if (!grant?.accessToken || grant.accessToken === fixture.ownerToken) {
    return bothSessions(
      owner,
      notRun(reason.fixture("client-grant", "The fixture did not issue a client token distinct from the owner token."))
    );
  }
  const client = await overwriteArm(
    fixture,
    clientArranged.read.detail,
    overwriteSession(context, fixture.stream, "client", grant.clientInstanceId, grant.accessToken, {})
  );
  return bothSessions(owner, client);
}

export const RECORD_OPERATOR_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-7/consent-time-update-outside-window-emits-tombstone",
    requirementId: "RS-7",
    observation: { kind: "adapter-observed" },
    assertion: "A mutable consent-time edit that moves a record out of the grant window emits one client tombstone.",
    run: checkTimeWindowExit,
  },
  {
    caseId: "RS-30/mutable-update-omits-removed-optional-field-and-keeps-key",
    requirementId: "RS-30",
    observation: { kind: "adapter-observed" },
    assertion:
      "A normal mutable replacement keeps its key and omits the removed optional value in detail and sync reads.",
    async run(context) {
      const arranged = await openEmptyOperator(context, "mutable_state");
      if (!arranged) {
        return notRun(reason.control("seed", "Requires a disposable mutable record through the normal producer path."));
      }
      const { fixture, read } = arranged;
      const original = sample(fixture.stream, "original");
      if ((await arrange("insert the mutable original", () => fixture.write(original))) !== "accepted") {
        return notRun(
          reason.productAnswered("recordOperatorFixture.write", "Could not arrange the original mutable record.")
        );
      }
      const first = await read.sync("beginning");
      const initial = terminal(first);
      const evidence = [first.evidence];
      if (!initial?.records.some((row) => row.id === original.key && isDeepStrictEqual(row.data, original.data))) {
        return fail("The sync baseline did not include the optional value under the original key.", evidence);
      }
      const { metadata: _removed, ...data } = original.data;
      const update = { ...original, data: { ...data, label: "updated" }, emitted_at: RETRY_EMISSION };
      if ((await fixture.write(update)) !== "accepted") {
        return fail(
          "The profile refused an ordinary full record replacement with an omitted optional field.",
          evidence
        );
      }
      const detail = await read.detail("original");
      const delta = await read.sync(initial.checkpoint);
      evidence.push(detail.evidence, delta.evidence);
      const detailRecord = detail.status === 200 ? object(detail.json) : undefined;
      const detailData = object(detailRecord?.data);
      const deltaRecords = terminal(delta)?.records;
      const observedRows = deltaRecords ?? (delta.status === 200 ? rows(delta.json) : undefined);
      const changed = observedRows?.filter((row) => hasFixtureIdentity(row, update, fixture));
      const detailError = errorBody(detail);
      if (
        (detailRecord && (!hasFixtureIdentity(detailRecord, update, fixture) || detailRecord.deleted === true)) ||
        (detail.status === 404 && detailError?.code === "not_found" && detailError.type === "not_found_error") ||
        (deltaRecords && !changed?.length) ||
        changed?.some((row) => row.deleted === true)
      ) {
        return fail("The accepted replacement was not observed under the original record key and instance.", evidence);
      }
      if (
        (detailData && Object.hasOwn(detailData, "metadata")) ||
        changed?.some((row) => Object.hasOwn(object(row.data) ?? {}, "metadata"))
      ) {
        return fail("The owner read returned the omitted optional field after the replacement.", evidence);
      }
      if (!detailData || !deltaRecords || !changed?.length || changed.some((row) => !object(row.data))) {
        return inconclusive(
          "A decided owner detail and complete sync horizon to verify the omitted optional field under the original key.",
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "4.2-1/append-only-retry-preserves-record-and-history",
    clauseId: "4.2-1",
    observation: { kind: "adapter-observed" },
    assertion: "A semantically equal append-only retry preserves the original record, emission time, and history.",
    run: (context) => checkDuplicate(context, "retry"),
  },
  {
    caseId: "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    clauseId: "4.2-2",
    observation: { kind: "adapter-observed" },
    assertion:
      "An append-only write with different data reports a conflict and retains the original record and history.",
    run: (context) => checkDuplicate(context, "conflict"),
  },
  {
    caseId: "4.6-6/invalid-producer-key-cannot-enter-storage",
    clauseId: "4.6-6",
    observation: { kind: "adapter-observed" },
    assertion:
      "The producer path rejects empty, numeric and mismatched record keys and preserves the previous record set.",
    run: checkKeys,
  },
  ...(["append_only", "mutable_state"] as const).map((semantics) => ({
    caseId: `RS-20/${semantics}-delta-compares-horizons-in-key-order`,
    requirementId: "RS-20",
    observation: { kind: "adapter-observed" as const },
    assertion: `A ${semantics} delta keeps a late insert and a previously visible tombstone in key order, and omits a transient key.`,
    run: (context: CaseContext) => checkVisibility(context, semantics),
  })),
  {
    caseId: "RS-20/overwrite-after-first-page-keeps-horizon-or-expires",
    requirementId: "RS-20",
    observation: { kind: "adapter-observed" },
    assertion:
      "For owner and client sessions, a record overwritten through the producer path after page 1 is served on page 2 as it was at the first page's horizon, or the session ends with 410 cursor_expired.",
    run: checkOverwriteAfterFirstPage,
  },
  {
    disruptive: true,
    caseId: "4.4-7/unavailable-history-refuses-the-original-checkpoint",
    clauseId: "4.4-7",
    observation: { kind: "adapter-observed" },
    assertion: "Losing the state needed for a previously usable horizon returns 410 cursor_expired.",
    run: checkUnavailableHistory,
  },
];
