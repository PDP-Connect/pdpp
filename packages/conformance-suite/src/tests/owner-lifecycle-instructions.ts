// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import {
  answer,
  available,
  body,
  decodedAnswer,
  instruction,
  issue,
  MINUTE,
  need,
  object,
  observed,
  ownerCase,
  refusedRead,
  status,
  successfulRead,
  time,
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
    need(
      expires.expiresAt === expiry && clientEnds.expiresAt === expiry,
      "Two issued grants with the fixture's controlled expiry"
    );
    need(successfulRead(await fixture.ownerHistory.read(expires)), "An active grant before its erasure election");

    const election = await fixture.ownerErase(expires.grantId, "at-end");
    const otherElection = await fixture.ownerErase(clientEnds.grantId, "at-end");
    const pre = await query(expires);
    const stillReadable = await fixture.ownerHistory.read(expires);
    const beforeOther = await query(clientEnds);
    const newBefore = await fixture.ownerHistory.instruction(startsNew.grantId);

    await fixture.advanceTo(acceptedAt + MINUTE);
    const ending = await query(clientEnds, { pdpp_disposition: "delete" });
    const newEnding = await query(startsNew, { pdpp_disposition: "delete" });
    const earlyStorage = await fixture.ownerHistory.instruction(clientEnds.grantId);
    const newStorage = await fixture.ownerHistory.instruction(startsNew.grantId);
    const whenClientEnded = fixture.now();
    await fixture.advanceTo(expiry);
    const expired = await query(expires);
    const nowRefused = await fixture.ownerHistory.read(expires);

    const recorded = (reply: typeof earlyStorage, wire: Readonly<Record<string, unknown>>) =>
      reply.status === 200 && isDeepStrictEqual(object(body(reply).instruction), wire);
    const hasClocks = (wire: Readonly<Record<string, unknown>>, accepted: number, effective: number) =>
      typeof wire.instruction_id === "string" &&
      time(wire.accepted_at) === accepted &&
      time(wire.effective_at) === effective &&
      time(wire.stop_use_by) === effective + 48 * 60 * MINUTE;
    const atExpiry = instruction(expired, expires.grantId);
    const early = instruction(ending, clientEnds.grantId);
    const created = instruction(newEnding, startsNew.grantId);
    return {
      "AS-42c": observed(
        election.acknowledged &&
          status(pre, expires.grantId, "active", "permitted") &&
          successfulRead(stillReadable) &&
          status(expired, expires.grantId, "expired", "erase") &&
          refusedRead(nowRefused) &&
          hasClocks(atExpiry, acceptedAt, expiry) &&
          atExpiry.instruction_id === election.instruction?.id,
        "An advance erasure leaves ordinary access live and takes effect at the observed grant expiry",
        [pre, stillReadable, expired, nowRefused],
        decodedAnswer(pre) && decodedAnswer(expired) && available(stillReadable) && available(nowRefused)
      ),
      "7-1746-2": observed(
        otherElection.acknowledged &&
          status(beforeOther, clientEnds.grantId, "active", "permitted") &&
          status(ending, clientEnds.grantId, "revoked", "erase") &&
          time(answer(ending, clientEnds.grantId).ended_at) === whenClientEnded &&
          hasClocks(early, acceptedAt, whenClientEnded) &&
          early.instruction_id === otherElection.instruction?.id &&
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

const durability = ownerCase(
  "owner-erasure-acknowledgement-follows-durable-record",
  ["AS-42a"],
  async (fixture, query) => {
    const failNext = need(
      fixture.ownerHistory.failNextInstructionWrite,
      "A disposable failure at the instruction persistence boundary"
    );
    const reopen = need(
      fixture.ownerHistory.reopenInstructions,
      "Reopen terminal instructions after discarding volatile state"
    );
    const surface = need(
      fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
      "A normal owner delete surface"
    );
    const failed = await issue(fixture);
    const committed = await issue(fixture);
    need(
      successfulRead(await fixture.ownerHistory.read(failed)),
      "A live grant under the deliberately failed instruction write"
    );
    await failNext();
    const rejected = await surface.submit({ grantId: failed.grantId }, { [failed.grantId]: "delete" });
    const failedHistory = await fixture.ownerHistory.instruction(failed.grantId);
    const acknowledged = await surface.submit({ grantId: committed.grantId }, { [committed.grantId]: "delete" });
    const initial = await query(committed);
    await reopen();
    const after = await query(committed);
    const read = await fixture.ownerHistory.read(committed);
    const stored = await fixture.ownerHistory.instruction(committed.grantId);
    const delivered = instruction(initial, committed.grantId);
    const failureObserved = rejected.status >= 400 && body(rejected).complete !== true;
    return {
      "AS-42a": observed(
        failureObserved &&
          body(failedHistory).instruction === undefined &&
          acknowledged.status === 200 &&
          status(initial, committed.grantId, "revoked", "erase") &&
          status(after, committed.grantId, "revoked", "erase") &&
          typeof delivered.instruction_id === "string" &&
          Number.isFinite(time(delivered.accepted_at)) &&
          isDeepStrictEqual(delivered, object(body(stored).instruction)) &&
          isDeepStrictEqual(instruction(after, committed.grantId), delivered) &&
          refusedRead(read),
        "A failed persistence write is unacknowledged and a separately acknowledged instruction survives a reload with its terminal effect",
        [rejected, failedHistory, acknowledged, initial, after, stored, read],
        (available(rejected) ||
          (rejected.status === 503 &&
            (body(rejected).complete === false || body(rejected).error === "temporarily_unavailable"))) &&
          available(acknowledged) &&
          decodedAnswer(initial) &&
          decodedAnswer(after) &&
          stored.status === 200 &&
          available(read)
      ),
    };
  }
);

export const OWNER_INSTRUCTION_CASES = [advancement, durability];
