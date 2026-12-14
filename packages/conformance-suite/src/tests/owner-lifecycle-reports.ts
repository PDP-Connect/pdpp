// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { OwnerHistoryFixture, OwnerLifecycleFixture } from "../harness/owner-lifecycle.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { recordedWithinRequest } from "./lifecycle-real-expiry.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import {
  answer,
  body,
  capturedRecovery,
  DAY,
  decodedAnswer,
  decodedOwner,
  instruction,
  iso,
  issue,
  joinOwnerOutcomes,
  list,
  MINUTE,
  matchesClock,
  object,
  observed,
  ownerCase,
  ownerRow,
  ownerViewDeclares,
  pauseReal,
  recover,
  refusedRead,
  sameInstruction,
  stage,
  status,
  storedInstruction,
  time,
} from "./owner-lifecycle-kit.ts";

function reportFields(id: string, kind: "received" | "completed" | "retained", at: number) {
  return { instruction_id: id, report: kind, reported_at: iso(at) };
}

function accepted(reply: Parameters<typeof answer>[0], id: string) {
  return status(reply, id, "revoked", "erase");
}

/** The moments a request was sent and its answer received, read on the suite's real clock. */
interface RequestWindow {
  readonly receivedAt: number;
  readonly sentAt: number;
}

async function timed<T>(fixture: OwnerLifecycleFixture, act: () => Promise<T>) {
  const sentAt = fixture.now();
  const value = await decidingRun(act);
  return { value, sentAt, receivedAt: fixture.now() } as const;
}

/** A product-recorded instant lies inside the window of the request that caused it, within the declared clock error. */
function within(fixture: OwnerLifecycleFixture, window: RequestWindow, value: unknown): boolean {
  const slack = fixture.ownerHistory?.captures?.clockUncertaintyMs ?? 0;
  return recordedWithinRequest(time(value), window.sentAt - slack, window.receivedAt + slack);
}

/**
 * Accept an erasure, then (a real second later, no clock moved) have the client's first lifecycle answer return it. The
 * two times are separate because the answer is a later request, not because a clock was moved.
 */
async function arrangeReports(fixture: OwnerHistoryFixture, query: Query) {
  const grant = await issue(fixture);
  const acceptance = await timed(fixture, () => fixture.ownerErase(grant.grantId, "now"));
  const acceptedAt = acceptance.sentAt;
  const recorded = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const ownerRecorded = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  await pauseReal(fixture);
  const delivery = await timed(fixture, () => query(grant));
  const sent = delivery.value;
  const rawId = instruction(sent, grant.grantId).instruction_id;
  const id = accepted(sent, grant.grantId) && typeof rawId === "string" && rawId ? rawId : undefined;
  const sentAt = delivery.receivedAt;
  const firstReturned = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const ownerSent = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  return {
    grant,
    id,
    acceptedAt,
    acceptance,
    delivery,
    recorded,
    ownerRecorded,
    sent,
    sentAt,
    firstReturned,
    ownerSent,
  };
}

const missingTimes = (): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.control(
    "tokens.openOwnerLifecycle.ownerHistory.instruction",
    "The stored instruction ledger, or an owner-view declaration of each instruction's acceptance, first-return, receipt and completion times."
  ),
});

const missingReceipt = (): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture(
    "recovery-credential-and-delivered-instruction",
    "An issued recovery credential and a delivered instruction for authenticated report probes."
  ),
});

function comparableReports(reply: Parameters<typeof answer>[0]) {
  return list(body(reply).reports).map((row) => [
    row.report,
    time(row.reported_at),
    time(row.recorded_at),
    row.retained_until,
    row.retention_basis,
    row.retention_scope,
  ]);
}

const AUDIT_CLOSES = /audit closes/u;

function reportRecordedWithin(
  fixture: OwnerLifecycleFixture,
  response: Parameters<typeof answer>[0],
  kind: string,
  window: RequestWindow
) {
  const rows = list(body(response).reports).filter(({ report }) => report === kind);
  return rows.length === 1 && rows.every(({ recorded_at }) => within(fixture, window, recorded_at));
}

function recordedTimes(response: Parameters<typeof answer>[0], kind: string) {
  return list(body(response).reports)
    .filter(({ report }) => report === kind)
    .map(({ reported_at }) => time(reported_at));
}

const reports = ownerCase(
  "owner-history-separates-acceptance-return-receipt-and-completion",
  ["7-1652-0", "7-1748-1", "7-1748-2", "AS-42d", "AS-43b", "AS-43c", "C4-4", "D5-3", "D5-4"],
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: display and storage observations share an ordered clock, and each returns its own verdict.
  async (fixture, query) => {
    const ctx = await arrangeReports(fixture, query);
    const { grant, id, acceptance, delivery, recorded, ownerRecorded, sent, sentAt, firstReturned, ownerSent } = ctx;
    // The client reports its receipt as of the first return and its completion as of the moment it reports it.
    const receivedAt = sentAt;
    const { grantId } = grant;
    const before = ownerRow(ownerRecorded, grantId);
    const delivered = ownerRow(ownerSent, grantId);
    const validViews = decodedOwner(ownerRecorded) && decodedOwner(ownerSent);
    const noEarlyDate = observed(
      before.grantId === grantId &&
        delivered.grantId === grantId &&
        before.deletionDate === undefined &&
        delivered.deletionDate === undefined,
      "The owner sees no receipt-based deadline from acceptance or first return",
      [ownerRecorded, ownerSent],
      validViews
    );
    const stageNoDate = observed(
      stage(before.stage) === "recorded" &&
        stage(delivered.stage) === (id ? "sent" : "recorded") &&
        before.receipt === undefined &&
        delivered.receipt === undefined &&
        delivered.deletionDate === undefined &&
        before.deletionDate === undefined,
      "The owner sees the latest recorded stage and no deletion date before a receipt",
      [ownerRecorded, sent, ownerSent],
      validViews
    );
    // Core 1652 asks what the AS records, and the owner's grant list is where Core 1654 has the owner see it. The stored
    // ledger, when served, is a second witness; a deployment that serves none is judged on the owner's display alone.
    const instructionId = instruction(sent, grantId).instruction_id;
    const viewServesTimes = typeof delivered.acceptedAt === "string" && typeof delivered.firstReturnedAt === "string";
    const viewTimes =
      viewServesTimes &&
      typeof before.acceptedAt === "string" &&
      within(fixture, acceptance, before.acceptedAt) &&
      before.firstReturnedAt === undefined &&
      within(fixture, acceptance, delivered.acceptedAt) &&
      within(fixture, delivery, delivered.firstReturnedAt) &&
      time(delivered.firstReturnedAt) > time(delivered.acceptedAt) &&
      delivered.instructionId === instructionId;
    const ledgerTimes =
      !!recorded &&
      !!firstReturned &&
      within(fixture, acceptance, object(body(recorded).instruction).accepted_at) &&
      body(recorded).firstReturnedAt === undefined &&
      within(fixture, delivery, body(firstReturned).firstReturnedAt) &&
      sameInstruction(object(body(recorded).instruction), instruction(sent, grantId)) &&
      sameInstruction(object(body(firstReturned).instruction), instruction(sent, grantId));
    const storedTimes: AssertionOutcome =
      viewServesTimes || recorded
        ? observed(
            !!id && (!viewServesTimes || viewTimes) && (!recorded || ledgerTimes),
            "The recorded acceptance time and first lifecycle return time are separate, in order, and each keeps its own value",
            [ownerRecorded, sent, ownerSent, ...(recorded && firstReturned ? [recorded, firstReturned] : [])],
            validViews
          )
        : missingTimes();
    // "No receipt and no deletion date" is observed only where the owner answer can show both: a declared shape that
    // omits either fact reads it as absent whatever the product showed.
    const deliveredStage: AssertionOutcome = ownerViewDeclares(fixture, ownerSent, ["receipt", "deletionDate"])
      ? observed(
          !!id &&
            stage(delivered.stage) === "sent" &&
            delivered.receipt === undefined &&
            delivered.deletionDate === undefined,
          "After the revoked credential delivers the instruction, the owner sees sent, no receipt report, and no deletion date",
          [sent, ownerSent],
          decodedOwner(ownerSent)
        )
      : {
          outcome: "not-run",
          reason: reason.control(
            "tokens.openOwnerLifecycle.ownerHistory.captures.ownerLifecycleView",
            "An owner view declaration that maps the receipt report and the deletion date, so their absence is observed"
          ),
        };
    // Core 2679 C4: the client first receives the instruction, the AS redelivers it, and the AS shows no receipt-based
    // deletion date before a `received` report. The redelivery here is the client's next lifecycle query, a real moment
    // after the first return; no day is waited out and no clock is moved. A date taken from the redelivery would show.
    await pauseReal(fixture);
    const redelivery = id ? await decidingRun(() => query(grant)) : undefined;
    const ownerRedelivered = id ? await decidingRun(() => fixture.ownerHistory.view("erasure")) : undefined;
    const redelivered = ownerRedelivered ? ownerRow(ownerRedelivered, grantId) : undefined;
    const redeliveredNoDate: AssertionOutcome =
      id && redelivery && ownerRedelivered && redelivered
        ? observed(
            accepted(redelivery, grantId) &&
              sameInstruction(instruction(redelivery, grantId), instruction(sent, grantId)) &&
              redelivered.receipt === undefined &&
              redelivered.deletionDate === undefined &&
              (typeof delivered.firstReturnedAt !== "string" ||
                redelivered.firstReturnedAt === delivered.firstReturnedAt),
            "After the instruction is redelivered, the owner sees no reported receipt and no receipt-based deletion date, and the first-return time is unmoved",
            [sent, redelivery, ownerRedelivered],
            decodedAnswer(redelivery) && decodedOwner(ownerRedelivered)
          )
        : missingReceipt();
    const refused = id ? await query(grant, reportFields(id, "received", sentAt)) : undefined;
    const refusedCompletion = id ? await query(grant, reportFields(id, "completed", sentAt)) : undefined;
    const revokedRefusal =
      refused && refusedCompletion
        ? observed(
            [refused, refusedCompletion].every(
              (reply) => answer(reply, grantId).error === "current_authentication_required"
            ),
            "The revoked credential cannot submit either receipt or completion",
            [refused, refusedCompletion]
          )
        : missingReceipt();
    const token = id ? await recover(fixture, grant) : undefined;

    const early = {
      "7-1652-0": storedTimes,
      "AS-43c": stageNoDate,
      "C4-4": redeliveredNoDate,
      "D5-3": deliveredStage,
    };
    if (!(id && token)) {
      return {
        ...early,
        "7-1748-1": missingReceipt(),
        "7-1748-2": missingReceipt(),
        "AS-42d": joinOwnerOutcomes([storedTimes, missingReceipt()]),
        "AS-43b": joinOwnerOutcomes([noEarlyDate, missingReceipt()]),
        "D5-4": joinOwnerOutcomes([revokedRefusal, missingReceipt()]),
      };
    }

    await pauseReal(fixture);
    const receiptWindow = await timed(fixture, () => query(grant, reportFields(id, "received", receivedAt), token));
    const { value: received } = receiptWindow;
    await pauseReal(fixture);
    const completionAt = fixture.now();
    const completionWindow = await timed(fixture, () =>
      query(grant, reportFields(id, "completed", completionAt), token)
    );
    const { value: completed } = completionWindow;
    const initial = await decidingRun(() => storedInstruction(fixture, grantId));
    const ownerDone = await decidingRun(() => fixture.ownerHistory.view("erasure"));

    await pauseReal(fixture);
    const repeatAt = fixture.now();
    const repeats = await decidingRun(() =>
      Promise.all([
        query(grant, reportFields(id, "received", repeatAt), token),
        query(grant, reportFields(id, "received", receivedAt), token),
        query(grant, reportFields(id, "completed", repeatAt), token),
        query(grant, reportFields(id, "completed", completionAt), token),
      ])
    );
    const repeated = await decidingRun(() => storedInstruction(fixture, grantId));
    const ownerRepeated = await decidingRun(() => fixture.ownerHistory.view("erasure"));

    // A separate authenticated client choice gives an earlier receipt time than either
    // acceptance or first return. A deadline taken from either server event is detectable.
    const earlierReceipt = await issue(fixture);
    const chosenAt = fixture.now();
    await pauseReal(fixture);
    const conveyed = await decidingRun(() =>
      query(earlierReceipt, { pdpp_disposition: "delete", reported_at: iso(chosenAt) })
    );
    const conveyedView = await decidingRun(() => fixture.ownerHistory.view("erasure"));

    const exception = await arrangeReports(fixture, query);
    const exceptionToken = exception.id ? await recover(fixture, exception.grant) : undefined;
    let exceptionLeg: AssertionOutcome;
    if (exception.id && exceptionToken) {
      await pauseReal(fixture);
      const retainedWindow = await timed(fixture, () =>
        query(
          exception.grant,
          {
            ...reportFields(exception.id as string, "retained", exception.sentAt),
            retained_until: "event: audit closes",
            retention_basis: "tax obligation",
            retention_scope: "invoices",
          },
          exceptionToken
        )
      );
      const { value: retained } = retainedWindow;
      const withException = await decidingRun(() => storedInstruction(fixture, exception.grant.grantId));
      const ownerAfter = await decidingRun(() => fixture.ownerHistory.view("erasure"));
      const row = ownerRow(ownerAfter, exception.grant.grantId);
      const shown = list(row.exceptions);
      const [shownEntry] = shown;
      const viewServes = typeof row.acceptedAt === "string" && Array.isArray(row.exceptions);
      const ledgerEntries = withException ? list(body(withException).reports) : [];
      const [entry] = ledgerEntries;
      const ledgerOk =
        !withException ||
        (within(fixture, exception.acceptance, object(body(withException).instruction).accepted_at) &&
          within(fixture, exception.delivery, body(withException).firstReturnedAt) &&
          ledgerEntries.length === 1 &&
          entry?.report === "retained" &&
          time(entry.reported_at) === exception.sentAt &&
          within(fixture, retainedWindow, entry.recorded_at) &&
          entry.retained_until === "event: audit closes" &&
          entry.retention_basis === "tax obligation" &&
          entry.retention_scope === "invoices");
      const viewOk =
        !viewServes ||
        (within(fixture, exception.acceptance, row.acceptedAt) &&
          within(fixture, exception.delivery, row.firstReturnedAt) &&
          shown.length === 1 &&
          time(shownEntry?.reported_at) === exception.sentAt &&
          within(fixture, retainedWindow, shownEntry?.received_at) &&
          object(shownEntry?.retained_until).kind === "event" &&
          AUDIT_CLOSES.test(String(object(shownEntry?.retained_until).value)) &&
          shownEntry?.retention_basis === "tax obligation" &&
          shownEntry?.retention_scope === "invoices");
      exceptionLeg =
        viewServes || withException
          ? observed(
              accepted(retained, exception.grant.grantId) && ledgerOk && viewOk,
              "The legal exception preserves its own event and recording times, end, basis and scope",
              [exception.sent, retained, ownerAfter, ...(withException ? [withException] : [])],
              decodedOwner(ownerAfter)
            )
          : missingTimes();
    } else {
      exceptionLeg = exception.id
        ? missingReceipt()
        : observed(false, "The legal exception fixture did not receive its erasure instruction", [exception.sent]);
    }

    const finished = ownerRow(ownerDone, grantId);
    const repeatedView = ownerRow(ownerRepeated, grantId);
    const viewReports = typeof finished.completionReportedAt === "string";
    const canJudgeReports = !!initial || viewReports;
    const ledgerFirst =
      !initial ||
      (isDeepStrictEqual(recordedTimes(initial, "received"), [receivedAt]) &&
        isDeepStrictEqual(recordedTimes(initial, "completed"), [completionAt]));
    const viewFirst =
      !viewReports ||
      (time(finished.receipt) === receivedAt &&
        time(finished.completionReportedAt) === completionAt &&
        typeof finished.receiptRecordedAt === "string" &&
        typeof finished.completionRecordedAt === "string");
    const firstReports = accepted(received, grantId) && accepted(completed, grantId) && ledgerFirst && viewFirst;
    const sameRow = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
      [
        "instructionId",
        "acceptedAt",
        "firstReturnedAt",
        "receipt",
        "receiptRecordedAt",
        "completionReportedAt",
        "completionRecordedAt",
        "deletionDate",
        "retainedUntil",
      ].every((name) => isDeepStrictEqual(a[name], b[name])) && stage(a.stage) === stage(b.stage);
    const repeatedUnchanged =
      repeats.every((reply) => accepted(reply, grantId)) &&
      (!initial ||
        (!!repeated &&
          sameInstruction(object(body(initial).instruction), object(body(repeated).instruction)) &&
          time(body(initial).firstReturnedAt) === time(body(repeated).firstReturnedAt) &&
          isDeepStrictEqual(comparableReports(initial), comparableReports(repeated)))) &&
      sameRow(finished, repeatedView);
    const historyResponses = [received, completed, ...(initial ? [initial] : []), ownerDone];
    const decodedHistory =
      decodedAnswer(received) &&
      decodedAnswer(completed) &&
      (!initial || initial.status === 200) &&
      decodedOwner(ownerDone);
    const recordedTimesKept =
      (!initial ||
        (reportRecordedWithin(fixture, initial, "received", receiptWindow) &&
          reportRecordedWithin(fixture, initial, "completed", completionWindow))) &&
      (!viewReports ||
        (within(fixture, receiptWindow, finished.receiptRecordedAt) &&
          within(fixture, completionWindow, finished.completionRecordedAt)));

    const recoveryRead = await fixture.ownerHistory.read({ ...grant, accessToken: token });
    const conveyedRow = ownerRow(conveyedView, earlierReceipt.grantId);
    const dateMatchesIfShown = (date: unknown, expected: number) =>
      date === undefined || date === null || time(date) === expected;
    return {
      ...early,
      "7-1748-1": canJudgeReports
        ? observed(
            firstReports,
            "The history records the first received and completed reports",
            historyResponses,
            decodedHistory
          )
        : missingTimes(),
      "7-1748-2": canJudgeReports
        ? observed(
            repeatedUnchanged,
            "Duplicate reports succeed without changing the recorded events or owner display",
            [...(initial ? [initial] : []), ...repeats, ...(repeated ? [repeated] : []), ownerDone, ownerRepeated],
            repeats.every(decodedAnswer) &&
              (!repeated || repeated.status === 200) &&
              decodedOwner(ownerDone) &&
              decodedOwner(ownerRepeated)
          )
        : missingTimes(),
      "AS-42d": joinOwnerOutcomes([
        storedTimes,
        exceptionLeg,
        canJudgeReports
          ? observed(
              firstReports && recordedTimesKept,
              "The receipt and completion keep their separate reported and recording times",
              historyResponses,
              decodedHistory
            )
          : missingTimes(),
      ]),
      "AS-43b": joinOwnerOutcomes([
        noEarlyDate,
        observed(
          dateMatchesIfShown(finished.deletionDate, receivedAt + 30 * DAY) &&
            accepted(conveyed, earlierReceipt.grantId) &&
            dateMatchesIfShown(conveyedRow.deletionDate, chosenAt + 30 * DAY),
          "Any displayed deletion deadline is measured from the reported receipt",
          [received, ownerDone, conveyed, conveyedView],
          accepted(received, grantId) && decodedOwner(ownerDone) && decodedOwner(conveyedView)
        ),
      ]),
      "D5-4": joinOwnerOutcomes([
        revokedRefusal,
        observed(
          accepted(received, grantId) &&
            accepted(completed, grantId) &&
            refusedRead(recoveryRead) &&
            stage(finished.stage) === "completed" &&
            time(finished.receipt) === receivedAt &&
            time(finished.deletionDate) === receivedAt + 30 * DAY,
          "A recovery credential authenticates receipt and completion without restoring resource reads, and the displayed date is measured from receipt",
          [received, completed, ownerDone, recoveryRead],
          decodedAnswer(received) && decodedAnswer(completed) && decodedOwner(ownerDone)
        ),
      ]),
    };
  }
);

/**
 * Core 1748: every retained report is kept and a correction does not overwrite the earlier one. A deployment that
 * serves no stored-instruction readback is judged on the owner's own display of its retained reports, sent without
 * moving or waiting out any clock: an event, a later date and an unknown end, in that order.
 */
async function retainedFromOwnerDisplay(fixture: OwnerHistoryFixture, query: Query) {
  const unjudged = (outcome: AssertionOutcome) => ({
    "AS-42e": outcome,
    "C9-4": outcome,
    "C9-5": outcome,
    "C9-6": outcome,
  });
  const grant = await issue(fixture);
  await fixture.ownerErase(grant.grantId, "now");
  const sent = await query(grant);
  const rawId = instruction(sent, grant.grantId).instruction_id;
  const id = accepted(sent, grant.grantId) && typeof rawId === "string" && rawId ? rawId : undefined;
  const sentAt = fixture.now();
  const token = id ? await recover(fixture, grant) : undefined;
  if (!(id && token)) {
    return { "7-1748-3": missingReceipt(), ...unjudged(missingReceipt()) };
  }
  const { grantId } = grant;
  const event = "event: audit closes";
  const end = sentAt + 2 * DAY;
  const send = (retainedUntil: string, basis = "tax obligation", scope = "invoices") =>
    query(
      grant,
      {
        ...reportFields(id, "retained", sentAt),
        retained_until: retainedUntil,
        retention_basis: basis,
        retention_scope: scope,
      },
      token
    );
  // Core 2684 C9: an end in none of the three forms, and a date-time earlier than the report's own time, are refused. They
  // go first, so the owner's later displays also show that a refused report left no entry behind.
  const invalid = await send("event: ");
  const earlier = await send(iso(sentAt - MINUTE));
  const invalidText = await send("after the audit");
  const invalidReplies = [invalid, earlier, invalidText];
  const eventReply = await send(event);
  const afterEvent = await fixture.ownerHistory.view("erasure");
  const dateReply = await send(iso(end));
  const afterDate = await fixture.ownerHistory.view("erasure");
  const unknownReply = await send("unknown");
  const view = await fixture.ownerHistory.view("erasure");
  // Core 1748 also names a later report that differs in basis or scope: a correction that does not overwrite. These two
  // are sent after the three the other records judge, so those records read the display as they always did.
  const basisReply = await send(iso(end), "updated tax obligation");
  const scopeReply = await send(iso(end), "updated tax obligation", "specified invoices");
  const corrected = await fixture.ownerHistory.view("erasure");
  const keptAfterCorrections = list(object(ownerRow(corrected, grantId)).exceptions);
  const answeredBy = fixture.now();
  const slack = fixture.ownerHistory.captures?.clockUncertaintyMs ?? 0;
  const receivedAfter = keptAfterCorrections.map((entry) => Date.parse(String(entry.received_at)));
  const correctionsKept =
    [basisReply, scopeReply].every((reply) => accepted(reply, grantId)) &&
    keptAfterCorrections.length === 5 &&
    keptAfterCorrections.slice(0, 3).every((entry, index) => isDeepStrictEqual(entry, list(object(ownerRow(view, grantId)).exceptions)[index])) &&
    keptAfterCorrections[3]?.retention_basis === "updated tax obligation" &&
    keptAfterCorrections[3]?.retention_scope === "invoices" &&
    keptAfterCorrections[4]?.retention_basis === "updated tax obligation" &&
    keptAfterCorrections[4]?.retention_scope === "specified invoices" &&
    // Each is kept with the time the AS received it: within the span the reports were sent, and never before an earlier one.
    receivedAfter.every(
      (at, index) =>
        Number.isFinite(at) &&
        at >= sentAt - slack &&
        at <= answeredBy + slack &&
        (index === 0 || at >= (receivedAfter[index - 1] ?? 0))
    );
  const kept = (reply: typeof view) => list(object(ownerRow(reply, grantId)).exceptions);
  const until = (shown: ReturnType<typeof kept>, index: number) => object(shown[index]?.retained_until);
  const isEvent = (shown: ReturnType<typeof kept>, index: number) =>
    until(shown, index).kind === "event" && AUDIT_CLOSES.test(String(until(shown, index).value));
  const isDate = (shown: ReturnType<typeof kept>, index: number) =>
    until(shown, index).kind === "date" && Date.parse(String(until(shown, index).value)) === end;
  const firstShown = (shown: ReturnType<typeof kept>, form: typeof isEvent) =>
    shown.findIndex((_, index) => form(shown, index));
  const notCompleted = (reply: typeof view) => stage(ownerRow(reply, grantId).stage) === "retained";
  const entries = kept(view);
  const received = entries.map((entry) => Date.parse(String(entry.received_at)));
  const preserved =
    entries.length === 3 &&
    isEvent(entries, 0) &&
    isDate(entries, 1) &&
    until(entries, 2).kind === "unknown" &&
    entries.every((entry) => entry.retention_basis === "tax obligation" && entry.retention_scope === "invoices") &&
    received.every((at, index) => Number.isFinite(at) && (index === 0 || at >= (received[index - 1] ?? 0)));
  const refused = invalidReplies.every((reply) => reply.status === 400 && body(reply).error === "invalid_request");
  const acceptedAll = [eventReply, dateReply, unknownReply].every((reply) => accepted(reply, grantId));
  const decodedAll =
    [...invalidReplies, eventReply, dateReply, unknownReply].every(decodedAnswer) &&
    [afterEvent, afterDate, view].every(decodedOwner);
  const afterEventEntries = kept(afterEvent);
  const afterDateEntries = kept(afterDate);
  return {
    "7-1748-3": observed(
      acceptedAll && preserved && correctionsKept && stage(ownerRow(corrected, grantId).stage) !== "completed",
      "Every retained report is kept in order with the time it was received, its basis and scope, a later report that differs in end, basis or scope does not overwrite an earlier one, and a retained report never reads as completed",
      [eventReply, dateReply, unknownReply, view, basisReply, scopeReply, corrected],
      [eventReply, dateReply, unknownReply, basisReply, scopeReply].every(decodedAnswer) &&
        [view, corrected].every(decodedOwner)
    ),
    "AS-42e": observed(
      refused && acceptedAll && preserved && [afterEvent, afterDate, view].every(notCompleted),
      "Only the three legal retention forms are accepted, each is shown in its own form, and none is shown as completed deletion",
      [...invalidReplies, eventReply, dateReply, unknownReply, afterEvent, afterDate, view],
      decodedAll
    ),
    "C9-4": observed(
      accepted(eventReply, grantId) && firstShown(afterEventEntries, isEvent) !== -1 && notCompleted(afterEvent),
      "The owner sees an event-based legal-retention end, without a completion claim",
      [eventReply, afterEvent],
      decodedAnswer(eventReply) && decodedOwner(afterEvent)
    ),
    "C9-5": observed(
      accepted(dateReply, grantId) &&
        firstShown(afterDateEntries, isEvent) !== -1 &&
        firstShown(afterDateEntries, isDate) > firstShown(afterDateEntries, isEvent) &&
        notCompleted(afterDate),
      "A later date-time report is shown after the earlier event-based report, which is still shown beside it",
      [eventReply, dateReply, afterDate],
      decodedAnswer(eventReply) && decodedAnswer(dateReply) && decodedOwner(afterDate)
    ),
    "C9-6": observed(
      refused,
      "The AS refuses invalid retention ends and a date-time earlier than the reported event",
      invalidReplies,
      invalidReplies.every(decodedAnswer)
    ),
  };
}

const retained = ownerCase(
  "retained-report-validation-display-and-history",
  ["7-1748-3", "AS-42e", "C9-4", "C9-5", "C9-6"],
  async (fixture, query) => {
    const arranged = await arrangeReports(fixture, query);
    // A deployment that serves no stored-instruction readback is judged on the owner's own display.
    if (!(arranged.recorded && arranged.firstReturned)) {
      return await retainedFromOwnerDisplay(fixture, query);
    }
    const { grant, id, sentAt } = arranged;
    const token = id ? await recover(fixture, grant) : undefined;
    if (!(id && token)) {
      const outcome = missingReceipt();
      return {
        "7-1748-3": outcome,
        "AS-42e": outcome,
        "C9-4": outcome,
        "C9-5": outcome,
        "C9-6": outcome,
      };
    }
    const { grantId } = grant;
    const event = "event: audit closes";
    const end = iso(sentAt + 2 * DAY);
    const send = (retainedUntil: string, basis = "tax obligation", scope = "invoices") =>
      query(
        grant,
        {
          ...reportFields(id, "retained", sentAt),
          retained_until: retainedUntil,
          retention_basis: basis,
          retention_scope: scope,
        },
        token
      );
    await fixture.advanceTo(sentAt + MINUTE);
    const invalid = await send("event: ");
    const earlier = await send(iso(sentAt - MINUTE));
    const invalidText = await send("after the audit");
    const eventReply = await send(event);
    const first = await fixture.ownerHistory.view("erasure");
    await fixture.advanceTo(sentAt + 2 * MINUTE);
    const dateReply = await send(end);
    const second = await fixture.ownerHistory.view("erasure");
    const corrected = await fixture.ownerHistory.instruction(grantId);
    await fixture.advanceTo(sentAt + 3 * MINUTE);
    const basisReply = await send(end, "updated tax obligation");
    await fixture.advanceTo(sentAt + 4 * MINUTE);
    const scopeReply = await send(end, "updated tax obligation", "specified invoices");
    await fixture.advanceTo(sentAt + 5 * MINUTE);
    const unknownReply = await send("unknown", "updated tax obligation", "specified invoices");
    const third = await fixture.ownerHistory.view("erasure");
    const final = await fixture.ownerHistory.instruction(grantId);
    const shows = (reply: typeof first, value: string) => {
      const row = ownerRow(reply, grantId);
      return stage(row.stage) === "retained" && row.retainedUntil === value;
    };
    const refused = [invalid, earlier, invalidText].every(
      (reply) => reply.status === 400 && body(reply).error === "invalid_request"
    );
    const invalidReplies = [invalid, earlier, invalidText];
    const correctHistory = (reply: typeof final, count: number) => {
      const expected = [
        [event, sentAt + MINUTE, "tax obligation", "invoices"],
        [end, sentAt + 2 * MINUTE, "tax obligation", "invoices"],
        [end, sentAt + 3 * MINUTE, "updated tax obligation", "invoices"],
        [end, sentAt + 4 * MINUTE, "updated tax obligation", "specified invoices"],
        ["unknown", sentAt + 5 * MINUTE, "updated tax obligation", "specified invoices"],
      ];
      const actual = list(body(reply).reports).filter(({ report }) => report === "retained");
      return (
        actual.length === count &&
        actual.every((row, index) => {
          const entry = expected[index];
          return (
            !!entry &&
            row.retained_until === entry[0] &&
            time(row.reported_at) === sentAt &&
            typeof entry[1] === "number" &&
            matchesClock(fixture, row.recorded_at, entry[1]) &&
            row.retention_basis === entry[2] &&
            row.retention_scope === entry[3]
          );
        })
      );
    };
    return {
      "7-1748-3": observed(
        [eventReply, dateReply, basisReply, scopeReply, unknownReply].every((reply) => accepted(reply, grantId)) &&
          correctHistory(final, 5),
        "All retained reports are preserved with their recording time, basis and scope",
        [eventReply, dateReply, basisReply, scopeReply, unknownReply, final]
      ),
      "AS-42e": observed(
        refused &&
          [eventReply, dateReply, unknownReply].every((reply) => accepted(reply, grantId)) &&
          shows(first, event) &&
          shows(second, end) &&
          shows(third, "unknown"),
        "Only the three legal retention forms are accepted and all are displayed without claiming completed deletion",
        [...invalidReplies, eventReply, dateReply, unknownReply, first, second, third],
        [first, second, third].every(decodedOwner) &&
          [...invalidReplies, eventReply, dateReply, unknownReply].every(decodedAnswer)
      ),
      "C9-4": observed(
        accepted(eventReply, grantId) && shows(first, event),
        "The owner sees an event-based legal-retention end, without a completion claim",
        [eventReply, first],
        decodedAnswer(eventReply) && decodedOwner(first)
      ),
      "C9-5": observed(
        accepted(dateReply, grantId) && correctHistory(corrected, 2) && shows(second, end),
        "A later date-time report corrects and preserves the earlier event-based report",
        [eventReply, dateReply, corrected, second],
        decodedAnswer(eventReply) && decodedAnswer(dateReply) && corrected.status === 200
      ),
      "C9-6": observed(
        refused,
        "The AS refuses invalid retention ends and a date-time earlier than the reported event",
        invalidReplies,
        invalidReplies.every(decodedAnswer)
      ),
    };
  }
);

const conveyed = ownerCase(
  "client-erasure-receipt-distinguishes-event-time-and-omission",
  ["D5-5", "D5-6"],
  async (fixture, query) => {
    const withReceipt = await issue(fixture);
    const withoutReceipt = await issue(fixture);
    // The owner chose a minute before the request, so the reported time is in the past. No clock is moved.
    const receiptAt = fixture.now() - MINUTE;
    const explicit = await query(withReceipt, { pdpp_disposition: "delete", reported_at: iso(receiptAt) });
    const omitted = await query(withoutReceipt, { pdpp_disposition: "delete" });
    // The owner display and a durable receipt record are different observations.
    const a = await storedInstruction(fixture, withReceipt.grantId);
    const b = await storedInstruction(fixture, withoutReceipt.grantId);
    const displayed = await fixture.ownerHistory.view("erasure");
    const receiptRow = ownerRow(displayed, withReceipt.grantId);
    const omittedRow = ownerRow(displayed, withoutReceipt.grantId);
    const omittedReceipt = observed(
      accepted(omitted, withoutReceipt.grantId) &&
        (b === undefined || recordedTimes(b, "received").length === 0) &&
        (stage(omittedRow.stage) === "recorded" || stage(omittedRow.stage) === "sent") &&
        omittedRow.receipt === undefined &&
        omittedRow.deletionDate === undefined,
      "An authenticated client delete without a reported time records no receipt and shows no receipt deadline",
      [omitted, ...(b ? [b] : []), displayed],
      decodedAnswer(omitted) && (b === undefined || b.status === 200) && decodedOwner(displayed)
    );
    // Core 1748: the AS records the first `received` report and a repeated one changes nothing. A server that recorded a
    // receipt for the request that had no `reported_at` (hidden from the display or not) would keep that one and ignore a
    // later report. So the same grant then gets a `received` report with a time of its own: a server that recorded no
    // receipt before records that time, and the owner's display and stored record show it.
    const withoutReportedAt = async (): Promise<AssertionOutcome> => {
      const rawId = instruction(omitted, withoutReceipt.grantId).instruction_id;
      if (omittedReceipt.outcome !== "pass" || typeof rawId !== "string" || rawId === "") {
        return omittedReceipt;
      }
      const lateAt = fixture.now() - 2 * MINUTE;
      const { token } = await decidingRun(() =>
        capturedRecovery(fixture, withoutReceipt.clientId, [withoutReceipt.grantId])
      );
      const late = await decidingRun(() => query(withoutReceipt, reportFields(rawId, "received", lateAt), token));
      const after = await storedInstruction(fixture, withoutReceipt.grantId);
      const shownAfter = await fixture.ownerHistory.view("erasure");
      const rowAfter = ownerRow(shownAfter, withoutReceipt.grantId);
      return observed(
        accepted(late, withoutReceipt.grantId) &&
          (after === undefined || isDeepStrictEqual(recordedTimes(after, "received"), [lateAt])) &&
          stage(rowAfter.stage) === "receipt-reported" &&
          time(rowAfter.receipt) === lateAt,
        "An authenticated client delete without a reported time records no receipt: the first received report that follows it is the one recorded, with the time it reported",
        [omitted, ...(b ? [b] : []), displayed, late, ...(after ? [after] : []), shownAfter],
        decodedAnswer(late) && (after === undefined || after.status === 200) && decodedOwner(shownAfter)
      );
    };
    return {
      "D5-5": observed(
        accepted(explicit, withReceipt.grantId) &&
          (a === undefined || isDeepStrictEqual(recordedTimes(a, "received"), [receiptAt])) &&
          stage(receiptRow.stage) === "receipt-reported" &&
          time(receiptRow.receipt) === receiptAt &&
          (receiptRow.deletionDate === undefined || time(receiptRow.deletionDate) === receiptAt + 30 * DAY),
        "An authenticated client delete records the supplied owner-choice time as the receipt",
        [explicit, ...(a ? [a] : []), displayed],
        decodedAnswer(explicit) && (a === undefined || a.status === 200) && decodedOwner(displayed)
      ),
      "D5-6": await withoutReportedAt(),
    };
  }
);

/**
 * Core 1808 is a SHOULD: a recovery token stays valid for lifecycle writes until at least the deletion bound (30 days
 * after the first receipt). No ordinary request can wait that long and no clock is moved, so the case observes what a
 * request can: the recovery token's own answer, and a write it authenticates after the first return. A token response
 * that declares an expiry earlier than the bound fails. One that declares none leaves the token unexpired (Core 1802:
 * absence of an expiry does not make it expired), and the write is accepted. The wait to the bound is not observed.
 */
const recoveryWriteLifetime = ownerCase(
  "recovery-writes-remain-valid-through-the-deletion-bound",
  ["7.L1808-1"],
  async (fixture, query) => {
    const arranged = await arrangeReports(fixture, query);
    const { grant, id, sentAt } = arranged;
    if (!id) {
      return { "7.L1808-1": missingReceipt() };
    }
    const issuedAt = fixture.now();
    const { capture, token } = await decidingRun(() => capturedRecovery(fixture, grant.clientId, [grant.grantId]));
    const write = await decidingRun(() => query(grant, reportFields(id, "received", sentAt), token));
    const expiresIn = body(capture).expires_in;
    const declared = expiresIn === undefined ? undefined : Number(expiresIn);
    const boundAt = sentAt + 30 * DAY;
    const longEnough = declared === undefined || (Number.isFinite(declared) && issuedAt + declared * 1000 >= boundAt);
    return {
      "7.L1808-1": observed(
        accepted(write, grant.grantId) && longEnough,
        declared === undefined
          ? "The recovery token declares no expiry and authenticates a received report after the first return; validity to the deletion bound is not waited for"
          : "The recovery token declares an expiry no earlier than the deletion bound after the first receipt and authenticates a received report",
        [capture, write],
        decodedAnswer(write)
      ),
    };
  }
);

export const OWNER_REPORT_CASES = [reports, retained, conveyed, recoveryWriteLifetime];
