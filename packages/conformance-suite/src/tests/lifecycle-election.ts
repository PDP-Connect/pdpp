// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { processingArmVerdict } from "./processing-arm.ts";
import { entry, lifecycleCase, lifecycleControlGap, matches, object, time } from "./lifecycle-case.ts";
import {
  beforeEnding,
  isShortGrant,
  issueShortGrant,
  recordedWithinRequest,
  sleepUntil,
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

export const LIFECYCLE_ELECTION_CASES = [survivesRestore, becomesImmediate] as const;
