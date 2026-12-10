// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { redactCredentials } from "../harness/adapter.ts";
import { reason } from "../report/verdict.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  immediateClocks,
  instruction,
  issue,
  MINUTE,
  matchesClock,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  refusedRead,
  sameInstruction,
  stage,
  status,
  successfulRead,
} from "./owner-lifecycle-kit.ts";

const advancement = ownerCase(
  "advance-erasure-applies-at-expiry-or-explicit-ending",
  ["AS-42c", "7-1746-2", "7-1746-4"],
  async (fixture, query) => {
    const acceptedAt = fixture.now();
    const expiry = acceptedAt + 4 * MINUTE;
    const expires = await issue(fixture, { expiresAt: expiry });
    const clientEnds = await issue(fixture, { expiresAt: expiry });
    const startsNew = await issue(fixture, { expiresAt: expiry });
    needOwnerEvidence(
      expires.expiresAt === expiry && clientEnds.expiresAt === expiry && startsNew.expiresAt === expiry,
      reason.fixture("three-grants-with-controlled-expiry", "Three issued grants with the fixture's controlled expiry")
    );
    const baseline = await fixture.ownerHistory.read(expires);

    const election = await fixture.ownerErase(expires.grantId, "at-end");
    const otherElection = await fixture.ownerErase(clientEnds.grantId, "at-end");
    const pre = await query(expires);
    const stillReadable = await fixture.ownerHistory.read(expires);
    const beforeOther = await query(clientEnds);
    const newBefore = await fixture.ownerHistory.instruction(startsNew.grantId);

    await fixture.advanceTo(acceptedAt + MINUTE);
    const ending = await query(clientEnds, { pdpp_disposition: "delete" });
    const whenClientEnded = fixture.now();
    const newEnding = await query(startsNew, { pdpp_disposition: "delete" });
    const earlyStorage = await fixture.ownerHistory.instruction(clientEnds.grantId);
    const newStorage = await fixture.ownerHistory.instruction(startsNew.grantId);
    await fixture.advanceTo(expiry);
    const expired = await query(expires);
    const nowRefused = await fixture.ownerHistory.read(expires);

    const recorded = (reply: typeof earlyStorage, wire: Readonly<Record<string, unknown>>) =>
      reply.status === 200 && sameInstruction(object(body(reply).instruction), wire);
    const hasClocks = (wire: Readonly<Record<string, unknown>>, accepted: number, effective: number) =>
      typeof wire.instruction_id === "string" &&
      matchesClock(fixture, wire.accepted_at, accepted) &&
      matchesClock(fixture, wire.effective_at, effective) &&
      typeof wire.effective_at === "string" &&
      matchesClock(fixture, wire.stop_use_by, Date.parse(wire.effective_at) + 48 * 60 * MINUTE);
    const atExpiry = instruction(expired, expires.grantId);
    const early = instruction(ending, clientEnds.grantId);
    const created = instruction(newEnding, startsNew.grantId);
    return {
      "AS-42c": observed(
        successfulRead(baseline) &&
          status(pre, expires.grantId, "active", "permitted") &&
          successfulRead(stillReadable) &&
          status(expired, expires.grantId, "expired", "erase") &&
          refusedRead(nowRefused) &&
          hasClocks(atExpiry, acceptedAt, expiry) &&
          (!election.instruction || atExpiry.instruction_id === election.instruction.id),
        "An advance erasure leaves ordinary access live and takes effect at the observed grant expiry",
        [baseline, pre, stillReadable, expired, nowRefused],
        decodedAnswer(pre) && decodedAnswer(expired) && available(stillReadable) && available(nowRefused)
      ),
      "7-1746-2": observed(
        status(beforeOther, clientEnds.grantId, "active", "permitted") &&
          status(ending, clientEnds.grantId, "revoked", "erase") &&
          matchesClock(fixture, answer(ending, clientEnds.grantId).ended_at, whenClientEnded) &&
          hasClocks(early, acceptedAt, whenClientEnded) &&
          (!otherElection.instruction || early.instruction_id === otherElection.instruction.id) &&
          recorded(earlyStorage, early),
        "An authenticated delete makes the earlier election effective at the new ending and preserves its original acceptance",
        [beforeOther, ending, earlyStorage],
        decodedAnswer(beforeOther) && decodedAnswer(ending) && available(earlyStorage)
      ),
      "7-1746-4": observed(
        body(newBefore).instruction === undefined &&
          status(newEnding, startsNew.grantId, "revoked", "erase") &&
          hasClocks(created, whenClientEnded, whenClientEnded) &&
          recorded(newStorage, created),
        "A new authenticated erasure is accepted and effective at the recorded request time",
        [newBefore, newEnding, newStorage],
        decodedAnswer(newEnding) && available(newBefore) && available(newStorage)
      ),
    };
  }
);

/** The first control the instruction-failure case lacks, in the order it uses them. */
function missingInstructionControl(failNext: unknown, reopen: unknown): string {
  const history = "tokens.openOwnerLifecycle.ownerHistory";
  if (!failNext) {
    return `${history}.failNextInstructionWrite`;
  }
  return reopen ? `${history}.captures.instructionFailureDomains` : `${history}.reopenInstructions`;
}

const durability = ownerCase(
  "owner-erasure-acknowledgement-follows-durable-record",
  ["AS-42a"],
  async (fixture, query) => {
    const { failNextInstructionWrite: failNext, reopenInstructions: reopen } = fixture.ownerHistory;
    const domains = fixture.ownerHistory.captures?.instructionFailureDomains;
    if (!(failNext && reopen && domains?.length)) {
      return {
        "AS-42a": {
          outcome: "not-run",
          reason: reason.control(
            missingInstructionControl(failNext, reopen),
            "Adapter test controls for injecting an instruction persistence failure, reopening the durable history, and identifying the exercised failure domains."
          ),
        },
      };
    }
    const surface = needOwnerEvidence(
      fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
      reason.fixture("interactive-owner-delete-surface", "A normal owner delete surface")
    );
    const failed = await issue(fixture);
    const committed = await issue(fixture);
    const before = await fixture.ownerHistory.read(failed);
    await failNext();
    const rejected = await surface.submit({ grantId: failed.grantId }, { [failed.grantId]: "delete" });
    const failedHistory = await fixture.ownerHistory.instruction(failed.grantId);
    const failedAnswer = await query(failed);
    const failedRead = await fixture.ownerHistory.read(failed);
    const acknowledged = await surface.submit({ grantId: committed.grantId }, { [committed.grantId]: "delete" });
    const initial = await query(committed);
    await reopen();
    const after = await query(committed);
    const read = await fixture.ownerHistory.read(committed);
    const stored = await fixture.ownerHistory.instruction(committed.grantId);
    const delivered = instruction(initial, committed.grantId);
    const retrySentAt = fixture.now();
    const retry = await surface.submit({ grantId: failed.grantId }, { [failed.grantId]: "delete" });
    const retryWindow = { sentAt: retrySentAt, receivedAt: fixture.now() };
    const retryAnswer = await query(failed);
    const retryStored = await fixture.ownerHistory.instruction(failed.grantId);
    const retryInstruction = instruction(retryAnswer, failed.grantId);
    const failureBody = body(rejected);
    const failedRow = Array.isArray(failureBody.grants)
      ? failureBody.grants.map(object).find(({ grantId }) => grantId === failed.grantId)
      : undefined;
    const pending = failureBody.complete === false && stage(failedRow?.stage) === "pending";
    const failureObserved =
      failureBody.complete !== true &&
      stage(failedRow?.stage) !== "recorded" &&
      (pending || (rejected.status >= 400 && rejected.status < 500));
    const remainedLive = status(failedAnswer, failed.grantId, "active", "permitted") && successfulRead(failedRead);
    const pendingFailClosed =
      pending &&
      failedAnswer.status === 503 &&
      body(failedAnswer).error === "temporarily_unavailable" &&
      refusedRead(failedRead);
    const durabilityOutcome = observed(
      successfulRead(before) &&
        failureObserved &&
        (remainedLive || pendingFailClosed) &&
        failedHistory.status === 200 &&
        body(failedHistory).instruction === undefined &&
        acknowledged.status >= 200 &&
        acknowledged.status < 300 &&
        status(initial, committed.grantId, "revoked", "erase") &&
        status(after, committed.grantId, "revoked", "erase") &&
        sameInstruction(delivered, object(body(stored).instruction)) &&
        sameInstruction(instruction(after, committed.grantId), delivered) &&
        refusedRead(read) &&
        retry.status >= 200 &&
        retry.status < 300 &&
        status(retryAnswer, failed.grantId, "revoked", "erase") &&
        immediateClocks(fixture, retryInstruction, retryWindow) &&
        sameInstruction(retryInstruction, object(body(retryStored).instruction)),
      "A failed write is not acknowledged as durable, its grant can be retried after reopen, and an acknowledged instruction stays effective",
      [
        before,
        rejected,
        failedHistory,
        failedAnswer,
        failedRead,
        acknowledged,
        initial,
        after,
        stored,
        read,
        retry,
        retryAnswer,
        retryStored,
      ],
      stored.status === 200 && retryStored.status === 200
    );
    if (
      durabilityOutcome.outcome === "pass" ||
      durabilityOutcome.outcome === "fail" ||
      durabilityOutcome.outcome === "not-applicable"
    ) {
      return {
        "AS-42a": {
          ...durabilityOutcome,
          evidence: [
            ...durabilityOutcome.evidence,
            { source: "Adapter-declared storage failure domains", observation: redactCredentials(domains.join(", ")) },
          ],
        },
      };
    }
    return { "AS-42a": durabilityOutcome };
  }
);

export const OWNER_INSTRUCTION_CASES = [advancement, durability];
