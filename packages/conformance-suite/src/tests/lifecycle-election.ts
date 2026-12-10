// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { DAY, HOUR, T0 } from "./held-data.ts";
import {
  entry,
  LIFECYCLE_EXPIRY_CLIENT,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  realTimeClock,
  time,
} from "./lifecycle-case.ts";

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
  const expiresAt = T0 + 5 * DAY;
  const grant = await fixture.issue({ expiresAt, tokenExpiresAt: expiresAt });
  if (!grant || grant.expiresAt !== expiresAt) {
    return null;
  }
  const election = await fixture.ownerErase(grant.grantId, "at-end");
  return { grant, election };
}

/** The real-clock variant of elect: the grant is issued on the expiry client; its observed ending is the reference. */
async function electOnRealClock(fixture: LifecycleFixture, expiresAt: number) {
  const grant = await fixture.issue({ client: LIFECYCLE_EXPIRY_CLIENT, expiresAt });
  if (!grant || grant.expiresAt < expiresAt) {
    return null;
  }
  const election = await fixture.ownerErase(grant.grantId, "at-end");
  return { grant, election };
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
    if (!setup) {
      return notRun(reason.fixture("grant-with-controlled-future-expiry", "No grant with a controlled future expiry."));
    }
    const { grant, election } = setup;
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
    await fixture.advanceTo(grant.expiresAt - 2 * HOUR);
    const beforeExpiry = await query(grant);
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
    await fixture.advanceTo(grant.expiresAt);
    const expiryReply = await query(grant);
    if (expiryReply.status !== 200 || !hasLifecycleAnswer(expiryReply, grant)) {
      return inconclusive(`Expiry lifecycle query returned no answer (${expiryReply.status}).`);
    }
    const expired = entry(expiryReply, grant);
    return matches(expired, "expired", "erase", grant.expiresAt) &&
      matchesInstruction(expired, instruction, grant.expiresAt)
      ? pass()
      : fail("The restored advance election did not preserve the original instruction or expiry.");
  }
);

const becomesImmediate = lifecycleCase(
  "AS-42",
  "immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
  "Immediate erasure activates the same advance election and later keep, delay, retry or fresh authorization cannot undo it.",
  "protocol-visible",
  async (fixture, query) => {
    // Real-time case (see realTimeClock): the instants below are short real spans starting at this case's start.
    const { T0, HOUR, DAY } = realTimeClock();
    const setup = await electOnRealClock(fixture, T0 + DAY);
    if (!(setup?.election.acknowledged && setup.election.instruction)) {
      return notRun(
        reason.fixture(
          "accepted-advance-election-with-identity",
          "No observed original acceptance and identifier for an advance election."
        )
      );
    }
    const { grant } = setup;
    const elected = setup.election.instruction;
    await fixture.advanceTo(T0 + HOUR);
    const effectiveAt = T0 + 3 * HOUR;
    const beforeEffective = await query(grant);
    if (beforeEffective.status !== 200 || !hasLifecycleAnswer(beforeEffective, grant)) {
      return inconclusive(`Pre-effective lifecycle query returned no answer (${beforeEffective.status}).`);
    }
    if (!matches(entry(beforeEffective, grant), "active", "permitted")) {
      return fail("The advance election denied a positive assessment before it was effective.");
    }
    await fixture.advanceTo(effectiveAt);
    const immediate = await fixture.ownerErase(grant.grantId, "now");
    if (!immediate.acknowledged) {
      return fail("The owner could not make an existing advance instruction immediately effective.");
    }
    const effectiveReply = await query(grant);
    if (effectiveReply.status !== 200 || !hasLifecycleAnswer(effectiveReply, grant)) {
      return inconclusive(`Effective lifecycle query returned no answer (${effectiveReply.status}).`);
    }
    const first = entry(effectiveReply, grant);
    // Real-time case: the product stamps the effective time it recorded for the immediate erasure, which is the real
    // instant of the request, not the instant the case asked for. That stamp is the reference; it cannot precede the request.
    const effective = time(object(first.erasure).effective_at);
    if (!(effective >= effectiveAt && matches(first, "revoked", "erase", effective) && matchesInstruction(first, elected, effective))) {
      return fail("Making the instruction effective changed its original identity or acceptance record.");
    }
    await fixture.advanceTo(T0 + 5 * HOUR);
    await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    await fixture.ownerErase(grant.grantId, "at-end");
    await fixture.ownerErase(grant.grantId, "now");
    const next: LifecycleGrantFixture | null = await fixture.issue({ client: grant.clientId });
    if (!next || next.grantId === grant.grantId) {
      return notRun(
        reason.fixture(
          "new-grant-for-original-client",
          "No independent new grant for the same client after the ending."
        )
      );
    }
    await fixture.advanceTo(grant.expiresAt + HOUR);
    const retriedReply = await query(grant);
    const newGrantReply = await query(next);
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
        matches(retried, "revoked", "erase", effective) &&
        matchesInstruction(retried, elected, effective) &&
        matches(entry(newGrantReply, next), "active", "permitted")
      )
    ) {
      return fail("A later operation changed an effective instruction or invalidated the unrelated new grant.");
    }
    return pass();
  }
);

export const LIFECYCLE_ELECTION_CASES = [survivesRestore, becomesImmediate] as const;
