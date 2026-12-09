// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { frozenWindowMatches, hasFrozenSingleInstance } from "../harness/grant-readback.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type {
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../harness/record-operator-fixture.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import { object, rows } from "./record-wire.ts";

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
  const token = fixture.ownerToken;
  return {
    detail: (id: string) =>
      requestCore(context.adapter.baseUrl, `${endpoint}/${encodeURIComponent(id)}`, {
        token,
        query: { ...fixture.ownerQuery, instance_id: fixture.instanceId },
      }),
    sync: (changesSince: string) =>
      requestCore(context.adapter.baseUrl, endpoint, {
        token,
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

export async function openEmptyOperator(context: CaseContext, semantics: FixtureSemantics) {
  const fixture = await context.adapter.recordOperatorFixture?.(semantics);
  if (!fixture) {
    return;
  }
  const read = ownerReads(context, fixture);
  const observed = await read.sync("beginning");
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
  const { history } = fixture;
  const priorHistory = history ? await arrange("capture independent version counts", () => history("original")) : null;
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
  evidence.push(after.evidence, delta.evidence);
  const closed = terminal(delta);
  const retained = matchesStored(after, fixture, original);
  const storedEvidence = [before.evidence, after.evidence];
  const storedDecision = retained
    ? pass(storedEvidence)
    : fail("The duplicate changed stored data or emitted_at.", storedEvidence);
  const stored = isNonDecision(after.status)
    ? inconclusive("A decided readback of the original record after the duplicate.", storedEvidence)
    : storedDecision;
  const historyVerdict = await duplicateHistoryVerdict(history, priorHistory, opened, delta);
  const byRecord = { "4.2-1a": stored, "4.2-1b": historyVerdict };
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
  const verdict = priorHistory ? historyVerdict : pass(evidence);
  return { ...verdict, evidence, byRecord };
}

type HistoryReader = NonNullable<RecordOperatorFixture["history"]>;

async function duplicateHistoryVerdict(
  history: HistoryReader | undefined,
  prior: Awaited<ReturnType<HistoryReader>>,
  opened: PdppResponse,
  delta: PdppResponse
): Promise<CaseVerdict> {
  const evidence = [opened.evidence, delta.evidence];
  if (terminal(delta)?.records.length) {
    return fail("The duplicate produced a sync event.", evidence);
  }
  const missing = notRun(
    reason.fixture(
      "independent-version-and-history-counts",
      "The fixture did not read independent durable version and history counts."
    )
  );
  if (!(history && prior)) {
    return missing;
  }
  let current: Awaited<ReturnType<HistoryReader>>;
  try {
    current = await arrange("read durable counts after the duplicate", () => history("original"));
  } catch {
    return missing;
  }
  if (!current) {
    return missing;
  }
  return isDeepStrictEqual(current, prior)
    ? pass(evidence)
    : fail("The duplicate created a durable version or change event.", evidence);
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
    return fail("The accepted control record could not be read back under its original identity.", evidence);
  }
  const invalid = [
    { ...original, key: "", data: { ...original.data, id: "" } },
    { ...original, key: 42, data: { ...original.data, id: 42 } },
    { ...original, key: "different", data: { ...original.data } },
  ];
  for (const record of invalid) {
    // biome-ignore lint/performance/noAwaitInLoops: each rejected input is followed by its own durable readback.
    const status = await fixture.write(record);
    const after = await read.detail("original");
    const all = await read.sync("beginning");
    evidence.push(after.evidence, all.evidence);
    const current = terminal(all);
    if (
      status !== "rejected" ||
      !matchesStored(after, fixture, original) ||
      current?.records.length !== 1 ||
      current.records[0]?.id !== "original" ||
      current.records[0].deleted === true
    ) {
      return fail("A non-string, empty, or mismatched key was accepted or changed the stored record set.", evidence);
    }
  }
  return pass(evidence);
}

export function deletion(input: FixtureRecordWrite, id: string): FixtureRecordWrite {
  return { ...input, op: "delete", emitted_at: RETRY_EMISSION, data: { id } };
}

async function checkVisibility(context: CaseContext, semantics: FixtureSemantics) {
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
  const evidence = [opening.evidence];
  if (baseline?.records.length !== 1 || baseline.records[0]?.id !== original.key) {
    return fail("The original record was missing at the first horizon.", evidence);
  }
  const badDelete = await fixture.write(deletion(original, "wrong-key"));
  const missingDeleteKey = await fixture.write({ ...deletion(original, "z-original"), data: {} });
  const readBack = await read.detail("z-original");
  evidence.push(readBack.evidence);
  if (badDelete !== "rejected" || missingDeleteKey !== "rejected" || !matchesStored(readBack, fixture, original)) {
    return fail("A delete with missing or nonmatching key data was accepted or changed the original record.", evidence);
  }
  for (const write of [transient, deletion(transient, "m-transient"), deletion(original, "z-original"), late]) {
    // biome-ignore lint/performance/noAwaitInLoops: insertion and owner deletions must occur in their specified order.
    if ((await fixture.write(write)) !== "accepted") {
      return fail("The normal insert or matching key-only delete of an owned fixture record was refused.", evidence);
    }
  }
  const response = await read.sync(baseline.checkpoint);
  evidence.push(response.evidence);
  const delta = terminal(response);
  const [removed, arrived] = delta?.records ?? [];
  if (
    !(removed && arrived) ||
    delta?.records.length !== 2 ||
    removed.id !== original.key ||
    removed.instance_id !== fixture.instanceId ||
    removed.deleted !== true ||
    removed.removal !== "deleted" ||
    arrived?.id !== late.key ||
    arrived.instance_id !== fixture.instanceId ||
    !isDeepStrictEqual(arrived.data, late.data)
  ) {
    return fail(
      "The delta did not contain the ordered original tombstone and late insert, with the transient key absent.",
      evidence
    );
  }
  return pass(evidence);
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
      const records = terminal(delta)?.records;
      const changed = records?.[0];
      return matchesStored(detail, fixture, update) &&
        records?.length === 1 &&
        changed !== undefined &&
        changed.id === update.key &&
        changed.instance_id === fixture.instanceId &&
        isDeepStrictEqual(changed.data, update.data)
        ? pass(evidence)
        : fail(
            "The replacement changed identity, retained the omitted field, or did not return the complete delta.",
            evidence
          );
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
    caseId: "4.4-7/unavailable-history-refuses-the-original-checkpoint",
    clauseId: "4.4-7",
    observation: { kind: "adapter-observed" },
    assertion: "Losing the state needed for a previously usable horizon returns 410 cursor_expired.",
    async run(context) {
      const arranged = await openEmptyOperator(context, "mutable_state");
      const removeHistory = arranged?.fixture.removeHistory;
      if (!(arranged && removeHistory)) {
        return notRun(
          reason.control("clock", "Requires an independent control that removes the original horizon's stored history.")
        );
      }
      const {
        fixture,
        read: { sync },
      } = arranged;
      const write = sample(fixture.stream, "original");
      if ((await arrange("insert the history fixture control", () => fixture.write(write))) !== "accepted") {
        return notRun(
          reason.productAnswered("recordOperatorFixture.write", "The fixture could not seed the original horizon.")
        );
      }
      const initial = await sync("beginning");
      const baseline = terminal(initial);
      if (!baseline?.records.some((row) => row.id === write.key)) {
        return fail("The owner could not establish the original visible horizon.", [initial.evidence]);
      }
      if ((await fixture.write(deletion(write, "original"))) !== "accepted") {
        return notRun(
          reason.productAnswered(
            "recordOperatorFixture.write",
            "The fixture did not commit the original record's deletion."
          )
        );
      }
      const before = await sync(baseline.checkpoint);
      const retained = terminal(before);
      const evidence = [initial.evidence, before.evidence];
      if (!retained?.records.some((row) => row.id === write.key && row.deleted === true)) {
        return fail("Before history removal the original horizon did not yield the known removal.", evidence);
      }
      if (!(await arrange("remove only the original history", () => removeHistory(baseline.checkpoint)))) {
        return notRun(
          reason.fixture(
            "disposable-history-control",
            "The fixture could not establish loss of the history needed to determine visibility."
          )
        );
      }
      const refused = await sync(baseline.checkpoint);
      const fresh = await sync(retained.checkpoint);
      evidence.push(refused.evidence, fresh.evidence);
      return refused.status === 410 && errorBody(refused)?.code === "cursor_expired" && terminal(fresh)
        ? pass(evidence)
        : fail(
            "The original checkpoint did not return cursor_expired, or a fresh checkpoint stopped working.",
            evidence
          );
    },
  },
];
