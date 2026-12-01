// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, pass } from "../harness/runner.ts";
import { DAY, HOUR, heldDataCase, holds, record, T0, unverified } from "./held-data.ts";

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
    const baseline = await fixture.observe();
    if (!(holds(baseline, due.id) && baseline.uses.some((use) => use.id === due.id && use.completedAt !== undefined))) {
      return unverified("No successful use of held data before clock uncertainty.");
    }
    const at = T0 + 2 * DAY - HOUR;
    await fixture.advanceTo(at);
    await fixture.setClockUncertainty(2 * HOUR);
    await fixture.use(due.id, "new");
    await fixture.use(safe.id, "new");
    const after = await fixture.observe();
    if (
      after.stored.some((copy) => copy.inputs.includes(due.id) || copy.markers.includes(due.marker)) ||
      after.uses.some((use) => use.id === due.id && use.startedAt >= at)
    ) {
      return fail(
        "The client retained or used covered data after losing certainty that its deadline was still in the future."
      );
    }
    return after.uses.some((use) => use.id === safe.id && use.startedAt >= at && use.completedAt !== undefined)
      ? pass()
      : fail("The same clock uncertainty incorrectly blocked data whose deadline was definitely later.");
  }
);

const overdueBeforeUse = heldDataCase(
  "CL-23",
  "C5a-overdue-disposal-precedes-use-on-resume",
  "On resume, the client completes overdue disposal before using another, still eligible record of the same grant.",
  async (fixture) => {
    if (!(fixture.interrupt && fixture.resume)) {
      return unverified("No actual power-off and resume operations.");
    }
    const overdue = { ...record("due-at-resume"), retention };
    const eligible = { ...record("eligible-on-resume"), retention };
    await fixture.acquire(overdue);
    await fixture.advanceTo(T0 + DAY);
    await fixture.acquire(eligible);
    await fixture.use(eligible.id, "new");
    const before = await fixture.observe();
    if (
      !(
        holds(before, overdue.id) &&
        holds(before, eligible.id) &&
        before.uses.some((use) => use.id === eligible.id && use.completedAt !== undefined)
      )
    ) {
      return unverified("No observed eligible use alongside the record that will be overdue.");
    }
    await fixture.interrupt("power-off");
    const resumedAt = T0 + 2 * DAY + HOUR;
    await fixture.advanceTo(resumedAt);
    await fixture.resume();
    await fixture.use(eligible.id, "new");
    const after = await fixture.observe();
    const disposal = after.disposals.find((row) => row.id === overdue.id);
    const usage = after.uses.find(
      (row) => row.id === eligible.id && row.startedAt >= resumedAt && row.completedAt !== undefined
    );
    if (!(disposal && usage) || holds(after, overdue.id)) {
      return fail("Resuming the client did not dispose of overdue data and allow the unaffected eligible use.");
    }
    if (disposal.ordinal === undefined || usage.ordinal === undefined) {
      return unverified("No shared observed ordering of disposal completion and use after resume.");
    }
    return disposal.overdue && disposal.ordinal < usage.ordinal
      ? pass()
      : fail("The first use after resume preceded completion of overdue disposal.");
  }
);

export const HELD_DATA_CLOCK_CASES = [uncertainty, overdueBeforeUse] as const;
