// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, pass } from "../harness/runner.ts";
import { DAY, HOUR, T0, unverified } from "./held-data.ts";
import { entry, lifecycleCase, matches, object, time } from "./lifecycle-case.ts";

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

const survivesRestore = lifecycleCase(
  "AS-42",
  "advance-election-survives-declared-restore-until-original-ending",
  "A durably acknowledged advance election survives a restore and takes effect at the grant's original ending.",
  "adapter-observed",
  async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.read)) {
      return unverified("No declared snapshot recovery path and ordinary read operation.");
    }
    const setup = await elect(fixture);
    if (!setup) {
      return unverified("No grant with a controlled future expiry.");
    }
    const { grant, election } = setup;
    const { instruction } = election;
    if (!(election.acknowledged && instruction)) {
      return unverified("The owner operation did not expose an acknowledged advance instruction identity.");
    }
    const durable = await fixture.captureMain();
    await fixture.restoreMain(durable);
    await fixture.advanceTo(grant.expiresAt - 2 * HOUR);
    if (
      !matches(entry(await query(grant), grant), "active", "permitted") ||
      (await fixture.read(grant.accessToken)) !== 200
    ) {
      return fail("The restored advance election ended reads or held-data permission before expiry.");
    }
    await fixture.advanceTo(grant.expiresAt);
    const expired = entry(await query(grant), grant);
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
    const setup = await elect(fixture);
    if (!(setup?.election.acknowledged && setup.election.instruction)) {
      return unverified("No observed original acceptance and identifier for an advance election.");
    }
    const { grant } = setup;
    const elected = setup.election.instruction;
    await fixture.advanceTo(T0 + HOUR);
    const effectiveAt = T0 + 3 * HOUR;
    if (!matches(entry(await query(grant), grant), "active", "permitted")) {
      return fail("The advance election denied a positive assessment before it was effective.");
    }
    await fixture.advanceTo(effectiveAt);
    const immediate = await fixture.ownerErase(grant.grantId, "now");
    if (!immediate.acknowledged) {
      return fail("The owner could not make an existing advance instruction immediately effective.");
    }
    const first = entry(await query(grant), grant);
    if (!(matches(first, "revoked", "erase", effectiveAt) && matchesInstruction(first, elected, effectiveAt))) {
      return fail("Making the instruction effective changed its original identity or acceptance record.");
    }
    await fixture.advanceTo(T0 + 5 * HOUR);
    await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    await fixture.ownerErase(grant.grantId, "at-end");
    await fixture.ownerErase(grant.grantId, "now");
    const next: LifecycleGrantFixture | null = await fixture.issue({ client: grant.clientId });
    if (!next || next.grantId === grant.grantId) {
      return unverified("No independent new grant for the same client after the ending.");
    }
    await fixture.advanceTo(grant.expiresAt + HOUR);
    const retried = entry(await query(grant), grant);
    if (
      !(
        matches(retried, "revoked", "erase", effectiveAt) &&
        matchesInstruction(retried, elected, effectiveAt) &&
        matches(entry(await query(next), next), "active", "permitted")
      )
    ) {
      return fail("A later operation changed an effective instruction or invalidated the unrelated new grant.");
    }
    return pass();
  }
);

export const LIFECYCLE_ELECTION_CASES = [survivesRestore, becomesImmediate] as const;
