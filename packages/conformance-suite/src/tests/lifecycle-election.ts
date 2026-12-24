// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { waitForCaseWallClock } from "../harness/case-time-limit.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { processingArmVerdict } from "./processing-arm.ts";
import type { WireObject } from "./lifecycle-case.ts";
import { entry, leaveHistoryCurrent, lifecycleCase, lifecycleControlGap, matches, object, REVOCATION_PROPAGATION, time } from "./lifecycle-case.ts";
import { advanceErasureAbsent, fromAdvanceErasure, noAdvanceErasureFor } from "./lifecycle-absent-path.ts";
import { labelHistoryLossVerdict } from "./lifecycle-durability.ts";
import { DAY } from "./held-data.ts";
import {
  beforeEnding,
  isShortGrant,
  issueShortGrant,
  CLOCK_SLACK_MS,
  recordedWithinRequest,
  sleepUntil,
  startOnRealClock,
  tooSlowForShortGrant,
  waitPastEnding,
} from "./lifecycle-real-expiry.ts";

// Long enough that two times the product records differ, even in whole seconds. Those times are compared exactly with each
// other, so the clock allowance does not apply; it is also why each case checks that the ending is later than the choice:
// the request window, widened by that allowance, can still hold the time of the choice.
const ELECTION_GAP_MS = 1100;

const served = (status: number): boolean => status >= 200 && status < 300;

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
  fromAdvanceErasure(async (fixture, query) => {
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
    // The restore left history behind the anchor, so the product issues nothing until the owner re-establishes it.
    await leaveHistoryCurrent(fixture);
    return (await processingArmVerdict(fixture)) ?? pass();
  }),
  { restores: "database-only", optional: advanceErasureAbsent }
);

const becomesImmediate = lifecycleCase(
  "AS-42",
  "immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
  "Immediate erasure activates the same advance election and later keep, delay, retry or fresh authorization cannot undo it.",
  "protocol-visible",
  async (fixture, query, deployment) => {
    // Core 1578 makes the advance choice optional. Without it the case still judges the immediate erasure and that nothing
    // later undoes it; only the two rules about an earlier election on the same grant do not apply.
    const noElection = advanceErasureAbsent(deployment);
    const issued = await issueShortGrant(fixture);
    if (!isShortGrant(issued)) {
      return issued;
    }
    const election = noElection ? undefined : await fixture.ownerErase(issued.grant.grantId, "at-end");
    if (!(noElection || (election?.acknowledged && election.instruction))) {
      return notRun(
        reason.fixture(
          "accepted-advance-election-with-identity",
          "No observed original acceptance and identifier for an advance election."
        )
      );
    }
    const { grant, deadline } = issued;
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
      return fail(
        noElection
          ? "The owner's immediate erasure of an active grant was not acknowledged."
          : "The owner could not make an existing advance instruction immediately effective."
      );
    }
    const effectiveReply = await decidingRun(() => query(grant));
    if (effectiveReply.status !== 200 || !hasLifecycleAnswer(effectiveReply, grant)) {
      return inconclusive(`Effective lifecycle query returned no answer (${effectiveReply.status}).`);
    }
    const first = entry(effectiveReply, grant);
    // The immediate ending is the instant the product answered. It must come before the original ending,
    // and it is the instant the instruction becomes effective.
    const effectiveAt = time(first.ended_at);
    const recorded = object(first.erasure);
    // With no earlier election the immediate request itself is the accepted instruction (Core 1612).
    const elected = election?.instruction ?? { id: String(recorded.instruction_id ?? ""), acceptedAt: time(recorded.accepted_at) };
    if (
      !(
        recordedWithinRequest(effectiveAt, requestSentAt, responseReceivedAt) &&
        elected.id !== "" &&
        (noElection
          ? recordedWithinRequest(elected.acceptedAt, requestSentAt, responseReceivedAt)
          : effectiveAt > elected.acceptedAt) &&
        effectiveAt < deadline &&
        matches(first, "revoked", "erase", effectiveAt) &&
        // Core 3058: an erasure asked for now is effective when it is accepted; an election made earlier, when the grant ends.
        matchesInstruction(first, elected, noElection ? elected.acceptedAt : effectiveAt)
      )
    ) {
      return fail(
        noElection
          ? "The immediate erasure did not end the grant with an instruction accepted and effective at the request."
          : "Making the instruction effective changed its original identity or acceptance record."
      );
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
    if (!noElection) {
      await fixture.ownerErase(grant.grantId, "at-end");
    }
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
        matchesInstruction(retried, elected, noElection ? elected.acceptedAt : effectiveAt) &&
        matches(entry(newGrantReply, next), "active", "permitted")
      )
    ) {
      return fail("A later operation changed an effective instruction or invalidated the unrelated new grant.");
    }
    if (noElection) {
      const sameGrant = noAdvanceErasureFor(noElection, {
        coreLine: 1578,
        condition: "An immediate erasure request for the same grant",
      });
      return { ...pass(), byRecord: { "7.15-15": sameGrant, "7.15-16": sameGrant } };
    }
    return pass();
  }
);

/**
 * The owner's ordinary ending of a long-lived grant with deletion, after an advance election, and what Core makes observable
 * once it happens. Each effect below is judged on its own and none is read from another:
 *   - the lifecycle answer: Core 1612 "An instruction that takes effect while its grant is active also revokes the grant", and
 *     "Its effective time is its acceptance time, or the end of the grant for an election made in advance". So the grant reads
 *     revoked with erasure due, ended before the grant's own expiry (Core 1731), `effective_at` is `ended_at`, and `stop_use_by` is
 *     the effective time plus the stop-use bound (Core 1729, asserted by `matches`). Those are pinned by the text and fail. Where
 *     `ended_at` falls against the request is not pinned (Core 1727 "When the grant expired or was revoked"); the case allows
 *     CLOCK_SLACK_MS either side of the request and is Inconclusive beyond it;
 *   - the client's read: Core 2789 "Revocation ends future reads", and Core 2785 "No later than 60 seconds after revocation, a
 *     request that uses the revoked grant fails. When the token is bound to no other active grant, the request fails with HTTP 401
 *     and Bearer error `invalid_token`." A read still served after that bound fails; a read answered by anything but a decoded
 *     401 (a 404, a 5xx, an undecoded body) is Inconclusive, never a pass;
 *   - introspection, where the deployment offers it: Core 2785 "The AS MUST reflect revocation immediately in introspection:
 *     the revoked grant is inactive at once". `active: true` fails; only an explicit `active: false` passes, and an answer with no
 *     `active` member is Inconclusive;
 *   - the election itself, kept: Core 1576 "An effective instruction MUST NOT be cancelled or postponed", and Core 1612 "At most
 *     one erasure instruction applies to a grant". The lifecycle answer carries one `erasure` object, so a product that lost the
 *     election shows no erasure at all and fails on the lifecycle answer.
 * The case sees the record of the deletion (the answer's held data and stop-use time), not the deletion itself: no outside read
 * shows that a client's copy was deleted, and Core 1729 asks the client to stop using it by the deadline.
 * Core defines no separate client-facing notice for this path: the client learns of the ending from the lifecycle answer and from
 * the refused read. The owner-facing statements are display duties judged by other cases.
 *
 * Identity is judged apart, and does not fail. Core 1576 says the AS "MUST retain the instruction identifier and original
 * acceptance record" for "an immediate erasure request for the same grant", and Core 1612 says "a repeated request returns the
 * existing instruction". Neither sentence names the owner's own ending with deletion, so a product that records the election's
 * effect at the ending as one new instruction (new identifier or acceptance time, the same effective time and stop-use deadline,
 * and every effect above) departs from a reading, not from the text. That is Inconclusive naming the gap, and the line that
 * would make it a fail is the `identityKept` branch below. An assessment carries no case-level warning to a MUST record
 * (plan.ts: a legacy warning is a suite error there), so Inconclusive is the verdict that does not claim a failure or a pass.
 *
 * An ending that is not acknowledged is Inconclusive too: nothing in the case then shows the ending happened.
 * The immediate erasure request is the other ending (becomesImmediate); this case never makes that request.
 */
const ownerEndingAppliesElection = lifecycleCase(
  "AS-42",
  "owner-ending-with-deletion-applies-advance-election-on-an-ordinary-grant",
  "The owner's ordinary ending of a long-lived grant with deletion makes an earlier advance election effective at that ending: the grant reads revoked with erasure due, its token no longer reads, and the election's identifier and acceptance record are kept.",
  "protocol-visible",
  fromAdvanceErasure(async (fixture, query) => {
    const { read } = fixture;
    if (!(read && fixture.readObservation)) {
      return lifecycleControlGap(
        fixture,
        ["read", "readObservation"],
        "No ordinary read of the grant's token that reports whether its reply was a decision, which shows that the owner's ending ends reads (Core 2785, 2789)."
      );
    }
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
    const readBefore = await read(grant.accessToken);
    if (isNonDecision(readBefore)) {
      return inconclusive(`The read before the ending returned non-decision status ${readBefore}.`);
    }
    if (!served(readBefore)) {
      return notRun(
        reason.fixture(
          "readable-ordinary-grant",
          `The ordinary grant's token did not read before the ending (${readBefore}), so a refusal after it would show nothing.`
        )
      );
    }
    // Let the clock move on from the election, so a second instruction would show a later acceptance time.
    await sleepUntil(Date.now() + ELECTION_GAP_MS);
    const sentAt = Date.now();
    const ended = await decidingRun(() => fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" }));
    const receivedAt = Date.now();
    if (!ended.acknowledged) {
      return inconclusive(`The owner's ending with deletion was not acknowledged (${ended.status}), so nothing shows it happened.`);
    }
    const reply = await decidingRun(() => query(grant));
    if (reply.status !== 200 || !hasLifecycleAnswer(reply, grant)) {
      return inconclusive(`Post-ending lifecycle query returned no answer (${reply.status}).`);
    }
    const after = entry(reply, grant);
    const effectiveAt = time(after.ended_at);
    // What each check is pinned by. A fail needs the text to pin the value; a value the text leaves open is Inconclusive.
    //   - Core 1612 "An instruction that takes effect while its grant is active also revokes the grant" and Core 1731 "If it is
    //     revoked before `expires_at`, `read_state` stays `revoked` and `ended_at` stays the revocation time": a revoked answer
    //     with erasure due, ended before the grant's own expiry. Pinned.
    //   - Core 1612 "Its effective time is its acceptance time, or the end of the grant for an election made in advance":
    //     `erasure.effective_at` equals `ended_at`. Pinned. Core 1729 pins the stop-use deadline to the effective time (`matches`).
    //   - Where `ended_at` falls is NOT pinned to the request: Core 1727 says only "When the grant expired or was revoked", and
    //     the product's clock is not the observer's. The case allows CLOCK_SLACK_MS, the clock difference the held-data receipt
    //     cases already allow, either side of the request window; an instant outside it is Inconclusive.
    const erasure = object(after.erasure);
    const endingEffects =
      effectiveAt < grant.expiresAt && matches(after, "revoked", "erase", effectiveAt) && time(erasure.effective_at) === effectiveAt;
    if (!endingEffects) {
      return fail(
        "The owner's ending of the grant with deletion did not end it with erasure due from that ending: a revoked grant, ended before its expiry, with an erasure instruction effective at the ending and its stop-use deadline two days later (Core 1612 \"An instruction that takes effect while its grant is active also revokes the grant\" and \"Its effective time is ... the end of the grant for an election made in advance\"; Core 1729, 1731)."
      );
    }
    const gaps: string[] = [];
    if (!recordedWithinRequest(effectiveAt, sentAt, receivedAt)) {
      gaps.push(
        `the recorded ending (ended_at) lies outside the ending request's window by more than the ${CLOCK_SLACK_MS} ms clock difference the suite allows (CLOCK_SLACK_MS); Core 1727 says only "When the grant expired or was revoked" and does not tie the instant to the request`
      );
    }
    if (elected && effectiveAt <= elected.acceptedAt) {
      gaps.push(
        "the recorded ending (ended_at) is no later than the product's own time for the earlier advance choice, although the ending was asked for after it"
      );
    }
    if (fixture.introspect) {
      const introspected = object(await fixture.introspect(grant.accessToken));
      if (introspected.active === true) {
        return fail(
          "Introspection still reported the revoked grant's token active right after the owner's ending. Core 2785: \"The AS MUST reflect revocation immediately in introspection: the revoked grant is inactive at once\"."
        );
      }
      if (introspected.active !== false) {
        gaps.push("introspection did not answer `active: false` explicitly (the answer had no `active` member)");
      }
    }
    // The refusal Core 2785 gives a request that uses a revoked grant: "No later than 60 seconds after revocation, a request that
    // uses the revoked grant fails. When the token is bound to no other active grant, the request fails with HTTP 401 and Bearer
    // error `invalid_token`." The fixture token is bound to this one grant. The reply must be that decision: status 401 with a
    // body the adapter decoded as a decision. A 404, a 5xx or an undecoded body shows no refusal for the ending.
    const readOnce = async () =>
      fixture.readObservation
        ? await fixture.readObservation(grant.accessToken)
        : { status: await read(grant.accessToken), decodedDecision: false };
    let readAfter = await readOnce();
    if (served(readAfter.status)) {
      // Core 2785 lets a read succeed for up to 60 seconds after revocation. Wait past that bound, then read again.
      await waitForCaseWallClock(REVOCATION_PROPAGATION.waitMs);
      readAfter = await readOnce();
    }
    if (served(readAfter.status)) {
      return fail(
        "The grant's token still read after the owner ended the grant and the 60-second propagation bound had passed. Core 2789: \"Revocation ends future reads.\" Core 2785: \"No later than 60 seconds after revocation, a request that uses the revoked grant fails.\""
      );
    }
    if (!(readAfter.status === 401 && readAfter.decodedDecision)) {
      gaps.push(
        `the read after the ending answered status ${readAfter.status}${readAfter.decodedDecision ? "" : " without a decoded decision"}, not the refusal Core 2785 gives (HTTP 401 with Bearer error \`invalid_token\`)`
      );
    }
    const identityKept = matchesInstruction(after, elected, effectiveAt);
    if (gaps.length > 0) {
      return inconclusive(
        `The case sees the record of the deletion (the answer's held data and stop-use time), not the deletion itself. It could not settle the ending: ${gaps.join("; ")}.`
      );
    }
    return identityKept
      ? pass()
      : inconclusive(
          "Core text to settle: the owner's ending of the grant with deletion applied the election as an instruction with a different identifier or acceptance time than the one the election was accepted with, though every effect held (the grant is revoked, ended in the request, its read refused, erasure effective at the ending). Core 1576 requires the AS to \"retain the instruction identifier and original acceptance record\" for \"an immediate erasure request for the same grant\", and Core 1612 says \"a repeated request returns the existing instruction\"; neither names the owner's own ending with deletion."
        );
  })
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
 * restart, restored state ... MUST NOT extend a deadline." The owner erases a grant now; the wall clock the machine
 * shows the AS is then set back two days from outside the product, so the product's own clock reads a time before the grant was even
 * issued. The ending, effective time and stop-use deadline the AS recorded must not move, the grant must stay revoked
 * with erasure due, and the client's reads must stay refused, both at once and after the server restarts on its own
 * state under the set-back clock. A server that judged the ending against its current clock would answer the grant
 * live again. Isolated control: a throwaway machine whose clock is moved; never the measured deployment.
 */
const holdsWhenClockGoesBack = disruptiveCase(lifecycleCase(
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
    // A clock that could not be set right now is set right by the hand-back; it never replaces the verdict.
    await clock.setRight?.().catch(() => undefined);
    return labelHistoryLossVerdict(verdict, clock.control ? `${SYSTEM_CLOCK_SET_BACK} (${clock.control})` : SYSTEM_CLOCK_SET_BACK);
  }
));

/** The label the record of the clock set-back carries (driver ruling on 7.14-1, 12-12 02:17Z). */
export const SYSTEM_CLOCK_SET_BACK = "system clock set back from outside the product";

export const LIFECYCLE_ELECTION_CASES = [
  survivesRestore,
  becomesImmediate,
  ownerEndingAppliesElection,
  holdsWhenClockGoesBack,
] as const;
