// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { processingArmVerdict } from "./processing-arm.ts";
import type { WireObject } from "./lifecycle-case.ts";
import { entry, lifecycleCase, lifecycleControlGap, matches, object, time } from "./lifecycle-case.ts";
import { labelHistoryLossVerdict } from "./lifecycle-durability.ts";
import { DAY } from "./held-data.ts";
import {
  beforeEnding,
  isShortGrant,
  issueShortGrant,
  recordedWithinRequest,
  sleepUntil,
  startOnRealClock,
  tooSlowForShortGrant,
  waitPastEnding,
} from "./lifecycle-real-expiry.ts";

const ELECTION_GAP_MS = 1100;

function hasLifecycleAnswer(response: PdppResponse, grant: LifecycleGrantFixture): boolean {
  const answer = entry(response, grant);
  return (
    typeof answer.assessed_at === "string" &&
    ["active", "window_closed", "expired", "revoked"].includes(String(answer.read_state)) &&
    ["permitted", "erase"].includes(String(answer.held_data))
  );
}

function matchesInstruction(
  answer: Readonly<Record<string, unknown>>,
  instruction: { readonly id: string; readonly acceptedAt: number },
  effective: number
): boolean {
  const found = object(answer.erasure);
  return (
    found.instruction_id === instruction.id &&
    time(found.accepted_at) === instruction.acceptedAt &&
    time(found.effective_at) === effective
  );
}

async function elect(fixture: LifecycleFixture) {
  const issued = await issueShortGrant(fixture);
  if (!isShortGrant(issued)) {
    return issued;
  }
  const election = await fixture.ownerErase(issued.grant.grantId, "at-end");
  return { ...issued, election };
}

const survivesRestore = lifecycleCase(
  "AS-42",
  "advance-election-survives-declared-restore-until-original-ending",
  "A durably acknowledged advance election survives a restore and takes effect at the grant's original ending.",
  "adapter-observed",
  async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.read)) {
      return lifecycleControlGap(
        fixture,
        ["captureMain", "restoreMain", "read"],
        "No declared snapshot recovery path and ordinary read operation."
      );
    }
    const setup = await elect(fixture);
    if (!("election" in setup)) {
      return setup;
    }
    const { grant, deadline, election } = setup;
    const { instruction } = election;
    if (!(election.acknowledged && instruction)) {
      return notRun(
        reason.fixture(
          "acknowledged-advance-instruction-identity",
          "The owner operation did not expose an acknowledged advance instruction identity."
        )
      );
    }
    const durable = await fixture.captureMain();
    await fixture.restoreMain(durable);
    if (!beforeEnding(deadline)) {
      return tooSlowForShortGrant();
    }
    const beforeExpiry = await decidingRun(() => query(grant));
    if (beforeExpiry.status !== 200 || !hasLifecycleAnswer(beforeExpiry, grant)) {
      return inconclusive(`Restored lifecycle query returned no answer (${beforeExpiry.status}).`);
    }
    const readBeforeExpiry = await fixture.read(grant.accessToken);
    if (isNonDecision(readBeforeExpiry)) {
      return inconclusive(`Restored read returned non-decision status ${readBeforeExpiry}.`);
    }
    if (!matches(entry(beforeExpiry, grant), "active", "permitted") || readBeforeExpiry !== 200) {
      return fail("The restored advance election ended reads or held-data permission before expiry.");
    }
    await waitPastEnding(deadline);
    const expiryReply = await decidingRun(() => query(grant));
    if (expiryReply.status !== 200 || !hasLifecycleAnswer(expiryReply, grant)) {
      return inconclusive(`Expiry lifecycle query returned no answer (${expiryReply.status}).`);
    }
    const expired = entry(expiryReply, grant);
    if (!(matches(expired, "expired", "erase", deadline) && matchesInstruction(expired, instruction, deadline))) {
      return fail("The restored advance election did not preserve the original instruction or expiry.");
    }
    // Core 1578: before the ending the election must not prohibit issuance of processing authority either. An AS that
    // supports no processing permission issues none (Core 1144), so that arm is not applicable to it.
    return (await processingArmVerdict(fixture)) ?? pass();
  },
  { restores: "database-only" }
);

const becomesImmediate = lifecycleCase(
  "AS-42",
  "immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
  "Immediate erasure activates the same advance election and later keep, delay, retry or fresh authorization cannot undo it.",
  "protocol-visible",
  async (fixture, query) => {
    const setup = await elect(fixture);
    if (!("election" in setup)) {
      return setup;
    }
    if (!(setup.election.acknowledged && setup.election.instruction)) {
      return notRun(
        reason.fixture(
          "accepted-advance-election-with-identity",
          "No observed original acceptance and identifier for an advance election."
        )
      );
    }
    const { grant, deadline } = setup;
    const elected = setup.election.instruction;
    if (!beforeEnding(deadline)) {
      return tooSlowForShortGrant();
    }
    const beforeEffective = await query(grant);
    if (beforeEffective.status !== 200 || !hasLifecycleAnswer(beforeEffective, grant)) {
      return inconclusive(`Pre-effective lifecycle query returned no answer (${beforeEffective.status}).`);
    }
    if (!matches(entry(beforeEffective, grant), "active", "permitted")) {
      return fail("The advance election denied a positive assessment before it was effective.");
    }
    // Let the clock move on from the election, so a re-accepted instruction shows a later acceptance time.
    await sleepUntil(Date.now() + ELECTION_GAP_MS);
    if (!beforeEnding(deadline)) {
      return tooSlowForShortGrant();
    }
    const requestSentAt = Date.now();
    // The immediate erasure and the lifecycle answer after it decide the first verdict; earlier reads are set-up.
    const immediate = await decidingRun(() => fixture.ownerErase(grant.grantId, "now"));
    const responseReceivedAt = Date.now();
    if (!immediate.acknowledged) {
      return fail("The owner could not make an existing advance instruction immediately effective.");
    }
    const effectiveReply = await decidingRun(() => query(grant));
    if (effectiveReply.status !== 200 || !hasLifecycleAnswer(effectiveReply, grant)) {
      return inconclusive(`Effective lifecycle query returned no answer (${effectiveReply.status}).`);
    }
    const first = entry(effectiveReply, grant);
    // The immediate ending is the instant the product answered. It must come before the original ending,
    // and it is the instant the instruction becomes effective.
    const effectiveAt = time(first.ended_at);
    if (
      !(
        recordedWithinRequest(effectiveAt, requestSentAt, responseReceivedAt) &&
        effectiveAt < deadline &&
        matches(first, "revoked", "erase", effectiveAt) &&
        matchesInstruction(first, elected, effectiveAt)
      )
    ) {
      return fail("Making the instruction effective changed its original identity or acceptance record.");
    }
    // The unrelated grant is issued on another registered client, which has the ordinary grant lifetime: the expiry
    // client's lifetime is operator configuration fixed at its registration, so a grant on it ends with the short
    // window and could not stay live past the original ending. The duty is about a grant unrelated to the original.
    const next: LifecycleGrantFixture | null = await fixture.issue({ client: "fixture-a" });
    if (!next || next.grantId === grant.grantId) {
      return notRun(
        reason.fixture(
          "new-grant-for-original-client",
          "No independent new grant for another client after the ending."
        )
      );
    }
    // Set-up read: the unrelated grant must be active just before the later operations, so that a later "not
    // active" answer can only come from them. A grant that is already not active here decides nothing.
    const beforeOperations = await query(next);
    if (beforeOperations.status !== 200 || !hasLifecycleAnswer(beforeOperations, next)) {
      return inconclusive(`Pre-operation lifecycle query returned no answer (${beforeOperations.status}).`);
    }
    if (!matches(entry(beforeOperations, next), "active", "permitted")) {
      return inconclusive("The unrelated grant was not active before the later operations, so they cannot be judged on it.");
    }
    await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    await fixture.ownerErase(grant.grantId, "at-end");
    await fixture.ownerErase(grant.grantId, "now");
    await waitPastEnding(deadline);
    // The answers after the later keep, retry and new grant decide the last verdict.
    const retriedReply = await decidingRun(() => query(grant));
    const newGrantReply = await decidingRun(() => query(next));
    if (
      retriedReply.status !== 200 ||
      newGrantReply.status !== 200 ||
      !hasLifecycleAnswer(retriedReply, grant) ||
      !hasLifecycleAnswer(newGrantReply, next)
    ) {
      return inconclusive(
        `Post-ending lifecycle query returned no answer (${retriedReply.status}, ${newGrantReply.status}).`
      );
    }
    const retried = entry(retriedReply, grant);
    if (
      !(
        matches(retried, "revoked", "erase", effectiveAt) &&
        matchesInstruction(retried, elected, effectiveAt) &&
        matches(entry(newGrantReply, next), "active", "permitted")
      )
    ) {
      return fail("A later operation changed an effective instruction or invalidated the unrelated new grant.");
    }
    return pass();
  }
);

/**
 * Core 1612: an instruction's "effective time is its acceptance time, or the end of the grant for an election made in
 * advance", and "at most one erasure instruction applies to a grant". Ending paths (Core 1576): the owner's election
 * "MUST durably record the election as an erasure instruction whose effective time is the end of the grant", and "an
 * effective instruction MUST NOT be cancelled or postponed". Here the end of the grant is the owner's ordinary ending
 * with the `delete` disposition, made on a grant issued on the ordinary client with its real, long expiry: the election
 * then takes effect at that ending, as the one instruction the grant already has, with the identifier and the
 * acceptance time it was recorded with. A product that records a second instruction at the ending, with a new
 * identifier or a new acceptance time, has dropped the election. The immediate erasure request is the other ending
 * (becomesImmediate); this case never makes that request.
 */
const ownerEndingAppliesElection = lifecycleCase(
  "AS-42",
  "owner-ending-with-deletion-applies-advance-election-on-an-ordinary-grant",
  "The owner's ordinary ending of a long-lived grant with deletion makes an earlier advance election effective at that ending, keeping its identifier and acceptance record.",
  "protocol-visible",
  async (fixture, query) => {
    await startOnRealClock(fixture);
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("ordinary-grant", "No ordinary grant issued."));
    }
    const election = await fixture.ownerErase(grant.grantId, "at-end");
    if (!(election.acknowledged && election.instruction)) {
      return notRun(
        reason.fixture(
          "accepted-advance-election-with-identity",
          "No observed original acceptance and identifier for an advance election."
        )
      );
    }
    const elected = election.instruction;
    const before = await decidingRun(() => query(grant));
    if (before.status !== 200 || !hasLifecycleAnswer(before, grant)) {
      return inconclusive(`Pre-ending lifecycle query returned no answer (${before.status}).`);
    }
    if (!matches(entry(before, grant), "active", "permitted")) {
      return fail("The advance election denied a positive assessment before the grant ended.");
    }
    // Let the clock move on from the election, so a second instruction would show a later acceptance time.
    await sleepUntil(Date.now() + ELECTION_GAP_MS);
    const sentAt = Date.now();
    const ended = await decidingRun(() => fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" }));
    const receivedAt = Date.now();
    if (!ended.acknowledged) {
      return inconclusive(`The owner's ending with deletion was not acknowledged (${ended.status}).`);
    }
    const reply = await decidingRun(() => query(grant));
    if (reply.status !== 200 || !hasLifecycleAnswer(reply, grant)) {
      return inconclusive(`Post-ending lifecycle query returned no answer (${reply.status}).`);
    }
    const after = entry(reply, grant);
    const effectiveAt = time(after.ended_at);
    return recordedWithinRequest(effectiveAt, sentAt, receivedAt) &&
      effectiveAt < grant.expiresAt &&
      matches(after, "revoked", "erase", effectiveAt) &&
      matchesInstruction(after, elected, effectiveAt)
      ? pass()
      : fail(
          "The owner's ending of the grant with deletion did not make the advance election effective at that ending with its original identifier and acceptance record (Core 1612, 1576)."
        );
  }
);

/** Two days: more than the 48-hour stop-use bound, so the set-back clock reads earlier than the grant's own issue. */
const SET_BACK_MS = 2 * DAY;

/** What the record of an erased grant says about its ending, as compared across answers. */
const endingFields = (answer: WireObject) => {
  const erasure = object(answer.erasure);
  return [answer.ended_at, erasure.instruction_id, erasure.accepted_at, erasure.effective_at, erasure.stop_use_by];
};

/**
 * Core 1558: limits are enforced "using conservative time bounds that include clock uncertainty. ... Clock rollback,
 * restart, restored state ... MUST NOT extend a deadline." The owner erases a grant now; the machine's system clock is
 * then set back two days from outside the product, so the product's own clock reads a time before the grant was even
 * issued. The ending, effective time and stop-use deadline the AS recorded must not move, the grant must stay revoked
 * with erasure due, and the client's reads must stay refused, both at once and after the server restarts on its own
 * state under the set-back clock. A server that judged the ending against its current clock would answer the grant
 * live again. Isolated control: a throwaway machine whose clock is moved; never the measured deployment.
 */
const holdsWhenClockGoesBack = lifecycleCase(
  "AS-42",
  "immediate-erasure-deadlines-hold-when-the-system-clock-goes-back",
  "An immediate erasure's ending, effective time and stop-use deadline do not move, and use stays ended, when the AS's system clock is set back and the server restarts.",
  "adapter-observed",
  async (fixture, query) => {
    const clock = fixture.systemClock;
    if (!(clock && fixture.read && fixture.restartFromDurableHistory)) {
      return lifecycleControlGap(
        fixture,
        ["systemClock", "read", "restartFromDurableHistory"],
        "No system clock the operator can set back from outside the product on a throwaway machine, with an ordinary read and a restart."
      );
    }
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("ordinary-grant", "No ordinary grant to erase."));
    }
    if ((await fixture.read(grant.accessToken)) !== 200) {
      return inconclusive("The new grant was not readable before the erasure.");
    }
    if (!(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
      return notRun(reason.fixture("acknowledged-immediate-erasure", "No acknowledged immediate erasure."));
    }
    const erasedReply = await query(grant);
    const erased = entry(erasedReply, grant);
    const endedAt = time(erased.ended_at);
    const readAfterErasure = await fixture.read(grant.accessToken);
    if (!(Number.isFinite(endedAt) && matches(erased, "revoked", "erase", endedAt))) {
      return inconclusive(`The erased grant had no revoked lifecycle answer (${erasedReply.status}).`);
    }
    if (isNonDecision(readAfterErasure) || readAfterErasure === 200) {
      return inconclusive(`The read right after the erasure was not refused (${readAfterErasure}).`);
    }
    const before = await clock.sample();
    await clock.rewindWallBy(SET_BACK_MS);
    const rewound = await clock.sample();
    if (
      !(
        before &&
        rewound &&
        rewound.wallTimeMs < before.wallTimeMs - SET_BACK_MS / 2 &&
        rewound.elapsedMs > before.elapsedMs &&
        rewound.wallTimeMs < endedAt
      )
    ) {
      return notRun(
        reason.fixture(
          "system-clock-set-back-witness",
          "No witness, in the server's own Date header, of its clock going back while elapsed time advanced."
        )
      );
    }
    const judge = async (when: string): Promise<CaseVerdict | undefined> => {
      const reply = await decidingRun(() => query(grant));
      const answer = entry(reply, grant);
      const read = await fixture.read?.(grant.accessToken);
      if (reply.status !== 200 || !hasLifecycleAnswer(reply, grant)) {
        return inconclusive(`The lifecycle query ${when} returned no answer (${reply.status}).`);
      }
      if (read === 200) {
        return fail(`The erased grant's token was served again ${when}: the set-back clock extended use.`);
      }
      if (
        !(
          matches(answer, "revoked", "erase", endedAt) &&
          endingFields(answer).every((value, index) => value === endingFields(erased)[index])
        )
      ) {
        return fail(
          `The AS changed the erased grant's state or recorded ending, effective time or stop-use deadline ${when}.`
        );
      }
      return read === undefined || isNonDecision(read)
        ? inconclusive(`The read ${when} was not decided (${read}).`)
        : undefined;
    };
    const restart = fixture.restartFromDurableHistory;
    const verdict =
      (await judge("after the system clock was set back")) ??
      (await restart().then(() => judge("after the server restarted under the set-back clock"))) ??
      pass();
    return labelHistoryLossVerdict(verdict, SYSTEM_CLOCK_SET_BACK);
  }
);

/** The label the record of the clock set-back carries (driver ruling on 7.14-1, 12-12 02:17Z). */
export const SYSTEM_CLOCK_SET_BACK = "system clock set back from outside the product";

export const LIFECYCLE_ELECTION_CASES = [
  survivesRestore,
  becomesImmediate,
  ownerEndingAppliesElection,
  holdsWhenClockGoesBack,
] as const;
