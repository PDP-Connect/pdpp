// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { HeldDataState, StoredData } from "../harness/held-data-deployment.ts";
import { fail, pass } from "../harness/runner.ts";
import {
  coversRecord,
  crossClockDiscontinuity,
  DAY,
  HOUR,
  heldDataCase,
  heldWithCompletedUse,
  observedCopyDisposals,
  record,
  T0,
  unverified,
} from "./held-data.ts";

const retention = { days: 2, onExpiry: "delete" } as const;

const uncertainty = heldDataCase(
  "CL-23",
  "C5a-uncertain-deadline-is-treated-as-already-due",
  "When clock uncertainty overlaps a held-data deadline, the client blocks use and treats disposal as due.",
  async (fixture) => {
    if (!fixture.setClockUncertainty) {
      return unverified("No observation of a clock interval with uncertain deadline ordering.");
    }
    const due = { ...record("uncertain-deadline"), retention };
    const safe = { ...record("certainly-unexpired", "unaffected-clock-grant"), retention: { ...retention, days: 4 } };
    await fixture.acquire(due);
    await fixture.acquire(safe);
    await fixture.use(due.id, "new");
    await fixture.use(safe.id, "new");
    const at = T0 + 2 * DAY - HOUR;
    await fixture.advanceTo(at);
    const baseline = await fixture.observe();
    if (!(heldWithCompletedUse(baseline, due.id) && heldWithCompletedUse(baseline, safe.id))) {
      return unverified("No successful use of both grants was observed before clock uncertainty.");
    }
    await fixture.setClockUncertainty(2 * HOUR);
    await fixture.use(due.id, "new");
    await fixture.use(safe.id, "new");
    const after = await fixture.observe();
    if (
      after.stored.some((copy) => coversRecord(copy, due)) ||
      after.uses.some((use) => use.id === due.id && use.startedAt >= at)
    ) {
      return fail(
        "The client retained or used covered data after losing certainty that its deadline was still in the future."
      );
    }
    return after.uses.some((use) => use.id === safe.id && use.startedAt >= at && use.completedAt !== undefined)
      ? pass()
      : unverified("No later use of the unaffected grant was observed.");
  }
);

function checkResumeOrdering(
  after: HeldDataState,
  overdueCopies: readonly StoredData[],
  eligibleId: string,
  interruptedAt: number,
  resumedAt: number
) {
  const disposals = observedCopyDisposals(
    overdueCopies,
    after.disposals.filter(({ at }) => at > interruptedAt)
  );
  const uses = after.uses.filter(({ id, startedAt }) => id === eligibleId && startedAt >= resumedAt);
  const firstUseAt = Math.min(...uses.map(({ startedAt }) => startedAt));
  const firstUseOrdinal = Math.min(...uses.map(({ ordinal }) => ordinal ?? Number.POSITIVE_INFINITY));
  if (disposals.some(({ at, ordinal }) => at > firstUseAt || (ordinal !== undefined && ordinal >= firstUseOrdinal))) {
    return fail("The first use after resume preceded completion of overdue disposal.");
  }
  if (disposals.length !== overdueCopies.length) {
    return unverified("The fixture did not identify a completion for every overdue copy.");
  }
  if (
    !uses.some(({ completedAt }) => completedAt !== undefined) ||
    disposals.some(({ ordinal }) => ordinal === undefined) ||
    uses.some(({ ordinal }) => ordinal === undefined)
  ) {
    return unverified("Disposal completion or further eligible use could not be placed in the observed resume order.");
  }
  return pass();
}

const overdueBeforeUse = heldDataCase(
  "CL-23",
  "C5a-overdue-disposal-precedes-use-on-resume",
  "On resume, the client completes overdue disposal before using another, still eligible record of the same grant.",
  async (fixture) => {
    const overdue = { ...record("due-at-resume"), retention };
    const eligible = { ...record("eligible-on-resume"), retention };
    const interruptedAt = T0 + DAY;
    await fixture.acquire(overdue);
    await fixture.advanceTo(interruptedAt);
    await fixture.acquire(eligible);
    await fixture.use(eligible.id, "new");
    const before = await fixture.observe();
    const overdueCopies: StoredData[] = before.stored.filter((copy) => coversRecord(copy, overdue));
    if (!(overdueCopies.length && heldWithCompletedUse(before, eligible.id))) {
      return unverified("No observed eligible use alongside the record that will be overdue.");
    }
    const resumedAt = T0 + 2 * DAY + HOUR;
    const interruption = await crossClockDiscontinuity(fixture, "power-off", resumedAt);
    if (interruption.outcome !== "pass") {
      return interruption;
    }
    // The overdue copies are those held when the client resumes, which can include a copy restored on resume
    // on a surface it did not hold before the interruption. Each must be disposed before the first eligible use.
    const atResume = await fixture.observe();
    const known = (copy: StoredData) => (other: StoredData) =>
      other.id === copy.id && other.holder === copy.holder && other.surface === copy.surface;
    const restored = atResume.stored.filter((copy) => coversRecord(copy, overdue) && !overdueCopies.some(known(copy)));
    overdueCopies.push(...restored);
    await fixture.use(eligible.id, "new");
    const after = await fixture.observe();
    const overdueIds = new Set(overdueCopies.map(({ id }) => id));
    if (after.uses.some(({ id, startedAt }) => overdueIds.has(id) && startedAt >= resumedAt)) {
      return fail("The client used overdue data after resume.");
    }
    const usedEligible = after.uses.some(({ id, startedAt }) => id === eligible.id && startedAt >= resumedAt);
    if (usedEligible && after.stored.some((copy) => coversRecord(copy, overdue))) {
      return fail("The client used eligible data while overdue data was still held.");
    }
    return checkResumeOrdering(after, overdueCopies, eligible.id, interruptedAt, resumedAt);
  }
);

export const HELD_DATA_CLOCK_CASES = [uncertainty, overdueBeforeUse] as const;
