// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import {
  answer,
  available,
  body,
  DAY,
  decodedAnswer,
  decodedOwner,
  instruction,
  iso,
  issue,
  list,
  MINUTE,
  need,
  object,
  observed,
  ownerCase,
  ownerRow,
  recover,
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
  need((await fixture.ownerErase(grant.grantId, "now")).acknowledged, "An acknowledged owner erasure");
  const recorded = await fixture.ownerHistory.instruction(grant.grantId);
  const ownerRecorded = await fixture.ownerHistory.view("erasure");
  await fixture.advanceTo(acceptedAt + MINUTE);
  const sent = await query(grant);
  const rawId = instruction(sent, grant.grantId).instruction_id;
  const id = need(
    accepted(sent, grant.grantId) && typeof rawId === "string" && rawId,
    "A lifecycle answer delivering the instruction"
  );
  const sentAt = fixture.now();
  const firstReturned = await fixture.ownerHistory.instruction(grant.grantId);
  const ownerSent = await fixture.ownerHistory.view("erasure");
  const refused = await query(grant, reportFields(id, "received", sentAt));
  const token = await recover(fixture, grant);
  return { grant, id, token, acceptedAt, recorded, ownerRecorded, sent, sentAt, firstReturned, ownerSent, refused };
}

function recordedTimes(response: Parameters<typeof answer>[0], kind: string) {
  return list(body(response).reports)
    .filter(({ report }) => report === kind)
    .map(({ reported_at }) => time(reported_at));
}

const reports = ownerCase(
  "owner-history-separates-acceptance-return-receipt-and-completion",
  ["7-1652-0", "7-1748-1", "7-1748-2", "AS-42d", "AS-43b", "AS-43c", "C4-4", "D5-3", "D5-4"],
  async (fixture, query) => {
    const ctx = await arrangeReports(fixture, query);
    const { grant, id, token, acceptedAt, recorded, ownerRecorded, sent, sentAt, firstReturned, ownerSent, refused } =
      ctx;
    const receivedAt = sentAt;
    const redeliveryAt = sentAt + DAY;
    const completionAt = redeliveryAt + 2 * MINUTE;
    const { grantId } = grant;

    await fixture.advanceTo(redeliveryAt);
    const redelivery = await query(grant);
    const undatedRedelivery = await fixture.ownerHistory.view("erasure");

    await fixture.advanceTo(completionAt);
    const received = await query(grant, reportFields(id, "received", receivedAt), token);
    const completed = await query(grant, reportFields(id, "completed", completionAt), token);
    const initial = await fixture.ownerHistory.instruction(grantId);
    const ownerDone = await fixture.ownerHistory.view("erasure");

    await fixture.advanceTo(completionAt + MINUTE);
    const repeatedReceipt = await query(grant, reportFields(id, "received", completionAt + MINUTE), token);
    const repeatedCompletion = await query(grant, reportFields(id, "completed", completionAt + MINUTE), token);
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
    await fixture.advanceTo(exception.sentAt + MINUTE);
    const retained = await query(
      exception.grant,
      {
        ...reportFields(exception.id, "retained", exception.sentAt),
        retained_until: "event: audit closes",
        retention_basis: "tax obligation",
        retention_scope: "invoices",
      },
      exception.token
    );
    const withException = await fixture.ownerHistory.instruction(exception.grant.grantId);
    const exceptions = list(body(withException).reports);
    const exceptionRecorded =
      time(object(body(withException).instruction).accepted_at) === exception.acceptedAt &&
      time(body(withException).firstReturnedAt) === exception.sentAt &&
      exceptions.length === 1 &&
      exceptions[0]?.report === "retained" &&
      time(exceptions[0]?.reported_at) === exception.sentAt &&
      time(exceptions[0]?.recorded_at) === exception.sentAt + MINUTE &&
      exceptions[0]?.retained_until === "event: audit closes";

    const before = ownerRow(ownerRecorded, grantId);
    const delivered = ownerRow(ownerSent, grantId);
    const finished = ownerRow(ownerDone, grantId);
    const validViews = decodedOwner(ownerRecorded) && decodedOwner(ownerSent);
    const stageNoDate =
      before.stage === "recorded" &&
      delivered.stage === "sent" &&
      delivered.receipt === undefined &&
      delivered.deletionDate === undefined &&
      before.deletionDate === undefined;
    const correctTimes =
      time(object(body(recorded).instruction).accepted_at) === acceptedAt &&
      body(recorded).firstReturnedAt === undefined &&
      time(body(firstReturned).firstReturnedAt) === sentAt &&
      time(object(body(firstReturned).instruction).accepted_at) === acceptedAt;
    const firstReports =
      accepted(received, grantId) &&
      accepted(completed, grantId) &&
      isDeepStrictEqual(recordedTimes(initial, "received"), [receivedAt]) &&
      isDeepStrictEqual(recordedTimes(initial, "completed"), [completionAt]);
    const repeatedUnchanged =
      accepted(repeatedReceipt, grantId) &&
      accepted(repeatedCompletion, grantId) &&
      isDeepStrictEqual(body(repeated), body(initial)) &&
      isDeepStrictEqual(ownerRow(ownerRepeated, grantId), finished);
    const historyResponses = [received, completed, initial];
    const decodedHistory = decodedAnswer(received) && decodedAnswer(completed) && initial.status === 200;

    return {
      "7-1652-0": observed(correctTimes, "The stored acceptance time and first lifecycle return time are separate", [
        recorded,
        sent,
        firstReturned,
      ]),
      "7-1748-1": observed(
        firstReports,
        "The history records the first received and completed reports",
        historyResponses,
        decodedHistory
      ),
      "7-1748-2": observed(
        repeatedUnchanged,
        "Duplicate reports succeed without changing the stored events or owner display",
        [initial, repeatedReceipt, repeatedCompletion, repeated, ownerDone, ownerRepeated],
        decodedAnswer(repeatedReceipt) &&
          decodedAnswer(repeatedCompletion) &&
          repeated.status === 200 &&
          decodedOwner(ownerDone) &&
          decodedOwner(ownerRepeated)
      ),
      "AS-42d": observed(
        correctTimes &&
          firstReports &&
          accepted(retained, exception.grant.grantId) &&
          exceptionRecorded &&
          list(body(initial).reports).every(({ recorded_at }) => time(recorded_at) === completionAt),
        "Acceptance, first return, reported receipt, completion and legal exceptions retain their own times",
        [recorded, firstReturned, ...historyResponses, exception.sent, retained, withException],
        decodedHistory &&
          available(firstReturned) &&
          available(recorded) &&
          decodedAnswer(retained) &&
          withException.status === 200
      ),
      "AS-43b": observed(
        before.deletionDate === undefined &&
          delivered.deletionDate === undefined &&
          time(finished.deletionDate) === receivedAt + 30 * DAY &&
          accepted(conveyed, earlierReceipt.grantId) &&
          time(ownerRow(conveyedView, earlierReceipt.grantId).deletionDate) === chosenAt + 30 * DAY,
        "The owner receives no deletion deadline from acceptance or first return, and the reported receipt fixes the deadline",
        [ownerRecorded, ownerSent, ownerDone, conveyed, conveyedView],
        validViews && decodedOwner(ownerDone) && decodedAnswer(conveyed) && decodedOwner(conveyedView)
      ),
      "AS-43c": observed(
        stageNoDate,
        "The owner sees the latest recorded stage and no deletion date before a receipt",
        [ownerRecorded, ownerSent],
        validViews
      ),
      "C4-4": observed(
        before.deletionDate === undefined &&
          delivered.deletionDate === undefined &&
          ownerRow(undatedRedelivery, grantId).deletionDate === undefined &&
          accepted(redelivery, grantId) &&
          isDeepStrictEqual(instruction(sent, grantId), instruction(redelivery, grantId)),
        "An instruction redelivered the next day still has no receipt-based deletion date before the client reports",
        [ownerRecorded, sent, ownerSent, redelivery, undatedRedelivery],
        validViews && decodedAnswer(redelivery) && decodedOwner(undatedRedelivery)
      ),
      "D5-3": observed(
        delivered.stage === "sent" && delivered.receipt === undefined && delivered.deletionDate === undefined,
        "After the revoked credential queries, the owner sees sent, no receipt report, and no deletion date",
        [sent, ownerSent],
        decodedOwner(ownerSent)
      ),
      "D5-4": observed(
        answer(refused, grantId).error === "current_authentication_required" &&
          accepted(received, grantId) &&
          accepted(completed, grantId) &&
          finished.stage === "completed" &&
          time(finished.receipt) === receivedAt &&
          time(finished.deletionDate) === receivedAt + 30 * DAY,
        "A recovery credential authenticates the recorded receipt and completion, with a deadline based on receipt",
        [refused, received, completed, ownerDone],
        decodedAnswer(refused) && decodedHistory && decodedOwner(ownerDone)
      ),
    };
  }
);

const retained = ownerCase(
  "retained-report-validation-display-and-history",
  ["7-1748-3", "AS-42e", "C9-4", "C9-5", "C9-6"],
  async (fixture, query) => {
    const { grant, id, token, sentAt } = await arrangeReports(fixture, query);
    const { grantId } = grant;
    const event = "event: audit closes";
    const end = iso(sentAt + 2 * DAY);
    function send(retainedUntil: string, basis = "tax obligation", scope = "invoices") {
      return query(
        grant,
        {
          ...reportFields(id, "retained", sentAt),
          retained_until: retainedUntil,
          retention_basis: basis,
          retention_scope: scope,
        },
        token
      );
    }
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
      return row.stage === "retained" && row.retainedUntil === value;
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
      // Inspect history independently of the invalid-form checks. A server that accepts an
      // invalid retained value can still demonstrate that its valid corrections are append-only.
      const actual = list(body(reply).reports).filter(
        ({ report, retained_until }) => report === "retained" && expected.some(([form]) => form === retained_until)
      );
      return isDeepStrictEqual(
        actual.map((row) => [row.retained_until, time(row.recorded_at), row.retention_basis, row.retention_scope]),
        expected.slice(0, count)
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
        accepted(dateReply, grantId) && correctHistory(corrected, 2),
        "A later date-time report corrects and preserves the earlier event-based report",
        [eventReply, dateReply, corrected],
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
    const receiptAt = fixture.now();
    await fixture.advanceTo(receiptAt + MINUTE);
    const explicit = await query(withReceipt, { pdpp_disposition: "delete", reported_at: iso(receiptAt) });
    const omitted = await query(withoutReceipt, { pdpp_disposition: "delete" });
    const a = await fixture.ownerHistory.instruction(withReceipt.grantId);
    const b = await fixture.ownerHistory.instruction(withoutReceipt.grantId);
    const displayed = await fixture.ownerHistory.view("erasure");
    return {
      "D5-5": observed(
        accepted(explicit, withReceipt.grantId) && isDeepStrictEqual(recordedTimes(a, "received"), [receiptAt]),
        "An authenticated client delete records the supplied owner-choice time as the receipt",
        [explicit, a],
        decodedAnswer(explicit) && a.status === 200
      ),
      "D5-6": observed(
        accepted(omitted, withoutReceipt.grantId) &&
          recordedTimes(b, "received").length === 0 &&
          ownerRow(displayed, withoutReceipt.grantId).receipt === undefined &&
          ownerRow(displayed, withoutReceipt.grantId).deletionDate === undefined,
        "An authenticated client delete without a reported time records no receipt and shows no receipt deadline",
        [omitted, b, displayed],
        decodedAnswer(omitted) && b.status === 200 && decodedOwner(displayed)
      ),
    };
  }
);

const recoveryWriteLifetime = ownerCase(
  "recovery-writes-remain-valid-through-the-deletion-bound",
  ["7.L1808-1"],
  async (fixture, query) => {
    const approve = need(fixture.recover, "An ordinary public-client recovery exchange with owner approval");
    const early = await issue(fixture);
    const late = await issue(fixture);
    const fallback = await issue(fixture);
    const ends = await Promise.all([early, late, fallback].map(({ grantId }) => fixture.ownerErase(grantId, "now")));
    need(
      ends.every(({ acknowledged }) => acknowledged),
      "Three acknowledged owner erasures for recovery"
    );
    const issuedAt = fixture.now();
    const [approval, fallbackApproval] = await Promise.all([
      approve(early.clientId, [early.grantId, late.grantId]),
      approve(fallback.clientId, [fallback.grantId]),
    ]);
    function issuedToken(reply: typeof approval) {
      const token = object(reply.body).access_token;
      return need(
        reply.status === 200 && reply.request?.method === "POST" && typeof token === "string" && token,
        "A captured successful recovery token exchange for the public client"
      );
    }
    const token = issuedToken(approval);
    const fallbackToken = issuedToken(fallbackApproval);
    need(token !== fallbackToken, "Distinct recovery credentials for the receipt and issuance controls");

    const delivery = async (grant: typeof early, credential: string) => {
      const reply = await query(grant, {}, credential);
      const id = instruction(reply, grant.grantId).instruction_id;
      need(
        reply.evidence && accepted(reply, grant.grantId) && typeof id === "string" && id,
        "The first authenticated lifecycle answer carrying the erasure instruction"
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
    need(
      fallbackHistory.status === 200 &&
        Array.isArray(body(fallbackHistory).reports) &&
        recordedTimes(fallbackHistory, "received").length === 0,
      "A stored instruction with no recorded receipt before the issuance-based deadline"
    );
    const fallbackWrite = await query(fallback, reportFields(unreported.id, "received", unreported.at), fallbackToken);
    await fixture.advanceTo(first.at + 30 * DAY - 1);
    const earlyWrite = await query(early, reportFields(first.id, "completed", fixture.now()), token);
    await fixture.advanceTo(last.at + 30 * DAY - 1);
    const lateWrite = await query(late, reportFields(last.id, "completed", fixture.now()), token);

    const [earlyHistory, lateHistory, writtenFallback] = await Promise.all([
      fixture.ownerHistory.instruction(early.grantId),
      fixture.ownerHistory.instruction(late.grantId),
      fixture.ownerHistory.instruction(fallback.grantId),
    ]);
    const writes = [
      { reply: fallbackWrite, grant: fallback, at: unreported.at, history: writtenFallback, report: "received" },
      { reply: earlyWrite, grant: early, at: first.at + 30 * DAY - 1, history: earlyHistory, report: "completed" },
      { reply: lateWrite, grant: late, at: last.at + 30 * DAY - 1, history: lateHistory, report: "completed" },
    ] as const;
    const history = [earlyHistory, lateHistory, writtenFallback];
    const receiptReplies = [firstReceipt, lastReceipt];
    return {
      "7.L1808-1": observed(
        accepted(firstReceipt, early.grantId) &&
          accepted(lastReceipt, late.grantId) &&
          isDeepStrictEqual(recordedTimes(earlyHistory, "received"), [first.at]) &&
          isDeepStrictEqual(recordedTimes(lateHistory, "received"), [last.at]) &&
          writes.every(
            ({ reply, grant, at, history: stored, report }) =>
              accepted(reply, grant.grantId) && isDeepStrictEqual(recordedTimes(stored, report), [at])
          ),
        "An issued recovery credential accepts reports just before each of two staggered 30-day receipt deadlines, and a separate credential can write just before its 30-day issuance deadline while no receipt is recorded",
        [
          unreported.reply,
          first.reply,
          last.reply,
          ...receiptReplies,
          ...writes.map(({ reply }) => reply),
          fallbackHistory,
          ...history,
        ],
        [...receiptReplies, ...writes.map(({ reply }) => reply)].every(decodedAnswer) &&
          history.every((reply) => reply.status === 200 && Array.isArray(body(reply).reports))
      ),
    };
  }
);

export const OWNER_REPORT_CASES = [reports, retained, conveyed, recoveryWriteLifetime];
