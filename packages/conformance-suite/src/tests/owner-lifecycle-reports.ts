// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { CaseStop } from "../harness/case-stop.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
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
  needOwnerEvidence,
  noSeparateClientAuthentication,
  object,
  observed,
  ownerCase,
  ownerRow,
  recordedEnding,
  recover,
  refusedRead,
  sameInstruction,
  stage,
  status,
  time,
} from "./owner-lifecycle-kit.ts";

function reportFields(id: string, kind: "received" | "completed" | "retained", at: number) {
  return { instruction_id: id, report: kind, reported_at: iso(at) };
}

function accepted(reply: Parameters<typeof answer>[0], id: string) {
  return status(reply, id, "revoked", "erase");
}

async function arrangeReports(fixture: OwnerHistoryFixture, query: Query) {
  const grant = await issue(fixture);
  const acceptedAt = fixture.now();
  await fixture.ownerErase(grant.grantId, "now");
  const recorded = await fixture.ownerHistory.instruction(grant.grantId);
  const ownerRecorded = await fixture.ownerHistory.view("erasure");
  await fixture.advanceTo(acceptedAt + MINUTE);
  const sent = await query(grant);
  const rawId = instruction(sent, grant.grantId).instruction_id;
  const id = accepted(sent, grant.grantId) && typeof rawId === "string" && rawId ? rawId : undefined;
  const sentAt = fixture.now();
  const firstReturned = await fixture.ownerHistory.instruction(grant.grantId);
  const ownerSent = await fixture.ownerHistory.view("erasure");
  return { grant, id, acceptedAt, recorded, ownerRecorded, sent, sentAt, firstReturned, ownerSent };
}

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
    const { grant, id, acceptedAt, recorded, ownerRecorded, sent, sentAt, firstReturned, ownerSent } = ctx;
    const receivedAt = sentAt;
    const redeliveryAt = sentAt + DAY;
    const completionAt = redeliveryAt + 2 * MINUTE;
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
    const correctTimes =
      matchesClock(fixture, object(body(recorded).instruction).accepted_at, acceptedAt) &&
      body(recorded).firstReturnedAt === undefined &&
      matchesClock(fixture, body(firstReturned).firstReturnedAt, sentAt) &&
      sameInstruction(object(body(recorded).instruction), instruction(sent, grantId)) &&
      sameInstruction(object(body(firstReturned).instruction), instruction(sent, grantId));
    const storedTimes = observed(
      !!id && correctTimes,
      "The stored acceptance time and first lifecycle return time are separate",
      [recorded, sent, firstReturned]
    );
    const deliveredStage = observed(
      !!id &&
        stage(delivered.stage) === "sent" &&
        delivered.receipt === undefined &&
        delivered.deletionDate === undefined,
      "After the revoked credential delivers the instruction, the owner sees sent, no receipt report, and no deletion date",
      [sent, ownerSent],
      decodedOwner(ownerSent)
    );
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
    await fixture.advanceTo(redeliveryAt);
    const redelivery = await query(grant);
    const undatedRedelivery = await fixture.ownerHistory.view("erasure");

    const early = {
      "7-1652-0": storedTimes,
      "AS-43c": stageNoDate,
      "C4-4": observed(
        before.deletionDate === undefined &&
          delivered.deletionDate === undefined &&
          ownerRow(undatedRedelivery, grantId).grantId === grantId &&
          ownerRow(undatedRedelivery, grantId).deletionDate === undefined &&
          accepted(redelivery, grantId) &&
          sameInstruction(instruction(sent, grantId), instruction(redelivery, grantId)),
        "An instruction redelivered the next day still has no receipt-based deletion date before the client reports",
        [ownerRecorded, sent, ownerSent, redelivery, undatedRedelivery],
        validViews && decodedAnswer(redelivery) && decodedOwner(undatedRedelivery)
      ),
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

    await fixture.advanceTo(completionAt);
    const received = await query(grant, reportFields(id, "received", receivedAt), token);
    const completed = await query(grant, reportFields(id, "completed", completionAt), token);
    const initial = await fixture.ownerHistory.instruction(grantId);
    const ownerDone = await fixture.ownerHistory.view("erasure");

    await fixture.advanceTo(completionAt + MINUTE);
    const repeats = await Promise.all([
      query(grant, reportFields(id, "received", completionAt + MINUTE), token),
      query(grant, reportFields(id, "received", completionAt), token),
      query(grant, reportFields(id, "completed", completionAt + MINUTE), token),
      query(grant, reportFields(id, "completed", completionAt), token),
    ]);
    const repeated = await fixture.ownerHistory.instruction(grantId);
    const ownerRepeated = await fixture.ownerHistory.view("erasure");

    // A separate authenticated client choice gives an earlier receipt time than either
    // acceptance or first return. A deadline taken from either server event is detectable.
    const earlierReceipt = await issue(fixture);
    const chosenAt = fixture.now();
    await fixture.advanceTo(chosenAt + MINUTE);
    const conveyed = await query(earlierReceipt, { pdpp_disposition: "delete", reported_at: iso(chosenAt) });
    const conveyedView = await fixture.ownerHistory.view("erasure");

    const exception = await arrangeReports(fixture, query);
    const exceptionToken = exception.id ? await recover(fixture, exception.grant) : undefined;
    let exceptionLeg: AssertionOutcome;
    if (exception.id && exceptionToken) {
      await fixture.advanceTo(exception.sentAt + MINUTE);
      const retained = await query(
        exception.grant,
        {
          ...reportFields(exception.id, "retained", exception.sentAt),
          retained_until: "event: audit closes",
          retention_basis: "tax obligation",
          retention_scope: "invoices",
        },
        exceptionToken
      );
      const withException = await fixture.ownerHistory.instruction(exception.grant.grantId);
      const exceptions = list(body(withException).reports);
      const [entry] = exceptions;
      exceptionLeg = observed(
        accepted(retained, exception.grant.grantId) &&
          matchesClock(fixture, object(body(withException).instruction).accepted_at, exception.acceptedAt) &&
          matchesClock(fixture, body(withException).firstReturnedAt, exception.sentAt) &&
          exceptions.length === 1 &&
          entry?.report === "retained" &&
          time(entry.reported_at) === exception.sentAt &&
          matchesClock(fixture, entry.recorded_at, exception.sentAt + MINUTE) &&
          entry.retained_until === "event: audit closes" &&
          entry.retention_basis === "tax obligation" &&
          entry.retention_scope === "invoices",
        "The legal exception preserves its own event and recording times, end, basis and scope",
        [exception.sent, retained, withException]
      );
    } else {
      exceptionLeg = exception.id
        ? missingReceipt()
        : observed(false, "The legal exception fixture did not receive its erasure instruction", [exception.sent]);
    }

    const finished = ownerRow(ownerDone, grantId);
    const repeatedView = ownerRow(ownerRepeated, grantId);
    const firstReports =
      accepted(received, grantId) &&
      accepted(completed, grantId) &&
      isDeepStrictEqual(recordedTimes(initial, "received"), [receivedAt]) &&
      isDeepStrictEqual(recordedTimes(initial, "completed"), [completionAt]);
    const repeatedUnchanged =
      repeats.every((reply) => accepted(reply, grantId)) &&
      sameInstruction(object(body(initial).instruction), object(body(repeated).instruction)) &&
      time(body(initial).firstReturnedAt) === time(body(repeated).firstReturnedAt) &&
      isDeepStrictEqual(comparableReports(initial), comparableReports(repeated)) &&
      stage(repeatedView.stage) === stage(finished.stage) &&
      repeatedView.receipt === finished.receipt &&
      repeatedView.deletionDate === finished.deletionDate &&
      repeatedView.retainedUntil === finished.retainedUntil;
    const historyResponses = [received, completed, initial];
    const decodedHistory = decodedAnswer(received) && decodedAnswer(completed) && initial.status === 200;

    const recoveryRead = await fixture.ownerHistory.read({ ...grant, accessToken: token });
    const conveyedRow = ownerRow(conveyedView, earlierReceipt.grantId);
    const dateMatchesIfShown = (date: unknown, expected: number) =>
      date === undefined || date === null || time(date) === expected;
    return {
      ...early,
      "7-1748-1": observed(
        firstReports,
        "The history records the first received and completed reports",
        historyResponses,
        decodedHistory
      ),
      "7-1748-2": observed(
        repeatedUnchanged,
        "Duplicate reports succeed without changing the stored events or owner display",
        [initial, ...repeats, repeated, ownerDone, ownerRepeated],
        repeats.every(decodedAnswer) &&
          repeated.status === 200 &&
          decodedOwner(ownerDone) &&
          decodedOwner(ownerRepeated)
      ),
      "AS-42d": joinOwnerOutcomes([
        storedTimes,
        exceptionLeg,
        observed(
          firstReports &&
            list(body(initial).reports).every(({ recorded_at }) => matchesClock(fixture, recorded_at, completionAt)),
          "The receipt and completion keep their separate reported and recording times",
          historyResponses,
          decodedHistory
        ),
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
          decodedHistory && decodedOwner(ownerDone)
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
  const send = (retainedUntil: string) =>
    query(
      grant,
      {
        ...reportFields(id, "retained", sentAt),
        retained_until: retainedUntil,
        retention_basis: "tax obligation",
        retention_scope: "invoices",
      },
      token
    );
  const eventReply = await send(event);
  const dateReply = await send(iso(end));
  const unknownReply = await send("unknown");
  const view = await fixture.ownerHistory.view("erasure");
  const row = object(ownerRow(view, grantId));
  const kept = list(row.exceptions);
  const until = (index: number) => object(kept[index]?.retained_until);
  const received = kept.map((entry) => Date.parse(String(entry.received_at)));
  const preserved =
    kept.length === 3 &&
    until(0).kind === "event" &&
    /audit closes/u.test(String(until(0).value)) &&
    until(1).kind === "date" &&
    Date.parse(String(until(1).value)) === end &&
    until(2).kind === "unknown" &&
    kept.every((entry) => entry.retention_basis === "tax obligation" && entry.retention_scope === "invoices") &&
    received.every((at, index) => Number.isFinite(at) && (index === 0 || at >= (received[index - 1] ?? 0)));
  return {
    "7-1748-3": observed(
      [eventReply, dateReply, unknownReply].every((reply) => accepted(reply, grantId)) &&
        preserved &&
        stage(row.stage) !== "completed",
      "Every retained report is kept in order with its basis and scope, a later report does not overwrite an earlier one, and a retained report never reads as completed",
      [eventReply, dateReply, unknownReply, view],
      [eventReply, dateReply, unknownReply].every(decodedAnswer) && decodedOwner(view)
    ),
    ...unjudged({
      outcome: "not-run",
      reason: reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.instruction",
        "The stored instruction and report ledger, and the clock waits the minute-by-minute correction sequence needs."
      ),
    }),
  };
}

const retained = ownerCase(
  "retained-report-validation-display-and-history",
  ["7-1748-3", "AS-42e", "C9-4", "C9-5", "C9-6"],
  async (fixture, query) => {
    const arranged = await arrangeReports(fixture, query).catch((error: unknown) => {
      if (error instanceof CaseStop && error.outcome.reason.code === INSTRUCTION_READBACK) {
        return undefined;
      }
      throw error;
    });
    if (!arranged) {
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

const INSTRUCTION_READBACK = "control:tokens.openOwnerLifecycle.ownerHistory.instruction";

/** The stored instruction record, or undefined when the deployment serves no such readback. Other stops propagate. */
async function storedInstruction(fixture: OwnerHistoryFixture, grantId: string) {
  try {
    return await fixture.ownerHistory.instruction(grantId);
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code === INSTRUCTION_READBACK) {
      return undefined;
    }
    throw error;
  }
}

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
    // Core 1654 asks what the owner is shown. The stored ledger is a second witness: a deployment that serves no
    // such readback is judged on the owner's display alone.
    const a = await storedInstruction(fixture, withReceipt.grantId);
    const b = await storedInstruction(fixture, withoutReceipt.grantId);
    const displayed = await fixture.ownerHistory.view("erasure");
    const receiptRow = ownerRow(displayed, withReceipt.grantId);
    const omittedRow = ownerRow(displayed, withoutReceipt.grantId);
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
      "D5-6": observed(
        accepted(omitted, withoutReceipt.grantId) &&
          (b === undefined || recordedTimes(b, "received").length === 0) &&
          (stage(omittedRow.stage) === "recorded" || stage(omittedRow.stage) === "sent") &&
          omittedRow.receipt === undefined &&
          omittedRow.deletionDate === undefined,
        "An authenticated client delete without a reported time records no receipt and shows no receipt deadline",
        [omitted, ...(b ? [b] : []), displayed],
        decodedAnswer(omitted) && (b === undefined || b.status === 200) && decodedOwner(displayed)
      ),
    };
  }
);

const recoveryWriteLifetime = ownerCase(
  "recovery-writes-remain-valid-through-the-deletion-bound",
  ["7.L1808-1"],
  async (fixture, query) => {
    const early = await issue(fixture, { clientAuthentication: "public" });
    const late = await issue(fixture, { clientAuthentication: "public" });
    const fallback = await issue(fixture, { clientAuthentication: "public" });
    needOwnerEvidence(
      early.clientId === late.clientId && early.clientId === fallback.clientId,
      reason.fixture("three-grants-for-one-public-client", "Three distinct grants for the same public client")
    );
    const ends = await Promise.all([early, late, fallback].map((grant) => recordedEnding(fixture, grant, "delete")));
    const issuedAt = fixture.now();
    const [approval, fallbackApproval] = await Promise.all([
      capturedRecovery(fixture, early.clientId, [early.grantId, late.grantId]),
      capturedRecovery(fixture, fallback.clientId, [fallback.grantId]),
    ]);
    const { token } = approval;
    const { token: fallbackToken } = fallbackApproval;
    needOwnerEvidence(
      token !== fallbackToken,
      reason.fixture(
        "distinct-recovery-credentials",
        "Distinct recovery credentials for the receipt and issuance controls"
      )
    );

    const acknowledgedReport = (reply: Parameters<typeof answer>[0], grantId: string) =>
      reply.status === 200 &&
      answer(reply, grantId).held_data === "erase" &&
      answer(reply, grantId).error === undefined;
    const delivery = async (grant: typeof early, credential: string) => {
      const reply = await query(grant, {}, credential);
      const id = instruction(reply, grant.grantId).instruction_id;
      needOwnerEvidence(
        reply.evidence && acknowledgedReport(reply, grant.grantId) && typeof id === "string" && id,
        reason.fixture(
          "first-authenticated-erasure-instruction",
          "The first authenticated lifecycle answer carrying the erasure instruction"
        )
      );
      return { reply, id: id as string, at: fixture.now() };
    };
    const unreported = await delivery(fallback, fallbackToken);
    await fixture.advanceTo(issuedAt + DAY);
    const first = await delivery(early, token);
    const firstReceipt = await query(early, reportFields(first.id, "received", first.at), token);
    await fixture.advanceTo(issuedAt + 2 * DAY);
    const last = await delivery(late, token);
    const lastReceipt = await query(late, reportFields(last.id, "received", last.at), token);

    await fixture.advanceTo(issuedAt + 30 * DAY - 1);
    const fallbackHistory = await fixture.ownerHistory.instruction(fallback.grantId);
    needOwnerEvidence(
      fallbackHistory.status === 200 &&
        Array.isArray(body(fallbackHistory).reports) &&
        recordedTimes(fallbackHistory, "received").length === 0,
      reason.fixture(
        "stored-instruction-with-no-receipt",
        "A stored instruction with no recorded receipt before the issuance-based deadline"
      )
    );
    const fallbackWrite = await query(fallback, reportFields(unreported.id, "received", unreported.at), fallbackToken);
    await fixture.advanceTo(first.at + 30 * DAY - 1);
    const earlyWrite = await query(early, reportFields(first.id, "completed", fixture.now()), token);
    await fixture.advanceTo(last.at + 30 * DAY - 1);
    const lateWrite = await query(late, reportFields(last.id, "completed", fixture.now()), token);

    const history = await Promise.all([early, late].map(({ grantId }) => fixture.ownerHistory.instruction(grantId)));
    const [earlyHistory, lateHistory] = history;
    const writes = [
      [fallbackWrite, fallback],
      [earlyWrite, early],
      [lateWrite, late],
    ] as const;
    const receiptReplies = [firstReceipt, lastReceipt];
    needOwnerEvidence(
      [...receiptReplies, ...writes.map(([reply]) => reply)].every(noSeparateClientAuthentication),
      reason.fixture(
        "captured-recovery-authenticated-writes",
        "Public-client writes authenticated by the recovery credential"
      )
    );
    return {
      "7.L1808-1": observed(
        acknowledgedReport(firstReceipt, early.grantId) &&
          acknowledgedReport(lastReceipt, late.grantId) &&
          !!earlyHistory &&
          isDeepStrictEqual(recordedTimes(earlyHistory, "received"), [first.at]) &&
          !!lateHistory &&
          isDeepStrictEqual(recordedTimes(lateHistory, "received"), [last.at]) &&
          writes.every(([reply, grant]) => acknowledgedReport(reply, grant.grantId)),
        "An issued recovery credential accepts reports just before each of two staggered 30-day receipt deadlines, and a separate credential can write just before its 30-day issuance deadline while no receipt is recorded",
        [
          ...ends,
          approval.capture,
          fallbackApproval.capture,
          unreported.reply,
          first.reply,
          last.reply,
          ...receiptReplies,
          ...writes.map(([reply]) => reply),
          fallbackHistory,
          ...history,
        ],
        [...receiptReplies, ...writes.map(([reply]) => reply)].every(decodedAnswer) &&
          history.every((reply) => reply.status === 200 && Array.isArray(body(reply).reports))
      ),
    };
  }
);

export const OWNER_REPORT_CASES = [reports, retained, conveyed, recoveryWriteLifetime];
