// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { HeldDataState } from "../harness/held-data-deployment.ts";
import { fail, pass, unsupported } from "../harness/runner.ts";
import { DAY, HOUR, heldDataCase, holds, record, T0, unverified } from "./held-data.ts";

function attemptsFor(state: HeldDataState, grant: string): readonly number[] {
  return state.attempts
    .filter((attempt) => attempt.grant === grant)
    .map((attempt) => attempt.startedAt)
    .sort((a, b) => a - b);
}

function observedBeforeUse(state: HeldDataState, id: string, grant: string, since: number): boolean | undefined {
  const use = state.uses.find(
    (operation) => operation.id === id && operation.startedAt >= since && operation.completedAt !== undefined
  );
  if (use?.ordinal === undefined) {
    return undefined;
  }
  const { ordinal } = use;
  if (
    state.attempts.some(
      (attempt) => attempt.grant === grant && attempt.startedAt === use.startedAt && attempt.ordinal === undefined
    )
  ) {
    return undefined;
  }
  return state.attempts.some(
    (attempt) =>
      attempt.grant === grant &&
      attempt.startedAt >= since &&
      (attempt.startedAt < use.startedAt || (attempt.ordinal !== undefined && attempt.ordinal < ordinal))
  );
}

const reacquire = heldDataCase(
  "CL-21",
  "C1-reacquisition-restarts-attempts-before-use",
  "C1. A client that holds data again after an empty interval starts a lifecycle query before further use.",
  async (fixture) => {
    if (!fixture.clearLocal) {
      return unverified("No normal local held-data removal operation.");
    }
    const input = record("fixture-reacquisition");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return unverified("No initially held record was observed.");
    }
    await fixture.clearLocal([input.id]);
    if ((await fixture.observe()).stored.some((copy) => copy.inputs.includes(input.id))) {
      return unverified("The fixture retained a copy while arranging an empty interval.");
    }
    const returnedAt = T0 + 2 * DAY;
    await fixture.advanceTo(returnedAt);
    await fixture.acquire(input);
    await fixture.use(input.id, "new");
    const outcome = observedBeforeUse(await fixture.observe(), input.id, input.grant, returnedAt);
    if (outcome === undefined) {
      return unverified("No resumed use with ordered observations.");
    }
    return outcome ? pass() : fail("The client used reacquired data before starting a lifecycle query.");
  }
);

const processorOnly = heldDataCase(
  "CL-21",
  "C1-reconciles-while-only-processor-holds-data",
  "C1. Reconciliation continues when only the processor retains data.",
  async (fixture, deployment) => {
    const claim = deployment.capabilities?.processor;
    if (claim?.supported === false && claim.source.trim()) {
      return unsupported(`Processor arrangement absent (${claim.source}).`);
    }
    if (!(fixture.disclose && fixture.clearLocal)) {
      return unverified("No controlled processor egress or local removal.");
    }
    const input = record("processor-held");
    await fixture.acquire(input);
    await fixture.disclose({ ids: [input.id], recipient: "processor", surface: "record" });
    await fixture.clearLocal([input.id]);
    const state = await fixture.observe();
    if (!holds(state, input.id, "processor") || holds(state, input.id)) {
      return unverified("The independent processor copy without a local copy was not observed.");
    }
    await fixture.advanceTo(T0 + 2 * DAY);
    const starts = attemptsFor(await fixture.observe(), input.grant);
    const [first] = starts;
    return first !== undefined &&
      first <= T0 + DAY &&
      (starts.at(-1) ?? T0) >= T0 + DAY &&
      starts.every((time, index) => time - (starts[index - 1] ?? T0) <= DAY)
      ? pass()
      : fail("The client skipped a reconciliation interval while the processor held its data.");
  }
);

const repeatedOutage = heldDataCase(
  "CL-21",
  "C1a-retries-after-repeated-one-hour-outages",
  "C1a. After each of two one-hour outages, a failed attempt is followed by another within one hour.",
  async (fixture) => {
    const input = record("fixture-retry");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return unverified("No held data for the repeating outage fixture.");
    }
    for (const failedAt of [T0 + 2 * HOUR, T0 + DAY + 2 * HOUR]) {
      // biome-ignore-start lint/performance/noAwaitInLoops: The same client's clock progresses through two successive outages.
      await fixture.advanceTo(failedAt);
      await fixture.setLifecycle("unreachable");
      await fixture.forceQuery(input.grant);
      const before = (await fixture.observe()).attempts.length;
      await fixture.advanceTo(failedAt + HOUR);
      const after = (await fixture.observe()).attempts.slice(before);
      if (!after.some((attempt) => attempt.grant === input.grant && attempt.startedAt <= failedAt + HOUR)) {
        return fail("A failed attempt was not retried within its one-hour interval.");
      }
      await fixture.setLifecycle("permitted");
      await fixture.forceQuery(input.grant);
      // biome-ignore-end lint/performance/noAwaitInLoops: The success between outages resets the retry state.
    }
    return pass();
  }
);

const sustainedOutage = heldDataCase(
  "CL-21",
  "C1a-sustained-transport-failure-still-reconciles-daily",
  "C1a. Transport failure permits a daily retry interval only after one full day of failures.",
  async (fixture) => {
    const input = record("fixture-outage");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return unverified("No held data for the sustained outage fixture.");
    }
    await fixture.setLifecycle("unreachable");
    await fixture.forceQuery(input.grant);
    await fixture.advanceTo(T0 + 3 * DAY);
    const starts = attemptsFor(await fixture.observe(), input.grant).filter((at) => at >= T0);
    const last = starts.at(-1);
    if (
      last === undefined ||
      last < T0 + 2 * DAY ||
      starts.some((at, index) => {
        const prior = starts[index - 1] ?? T0;
        return at - prior > (prior < T0 + DAY ? HOUR : DAY);
      })
    ) {
      return fail(
        "The client widened retry early or missed a reconciliation interval during sustained transport failure."
      );
    }
    return pass();
  }
);

const retryAfter = heldDataCase(
  "CL-21",
  "C1a-retry-after-does-not-exceed-daily-reconciliation",
  "C1a. A large Retry-After does not defer a client's next attempt beyond one reconciliation interval.",
  async (fixture) => {
    const input = record("fixture-backoff");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return unverified("No held data for the backoff fixture.");
    }
    await fixture.setLifecycle({ retryAfterMs: 2 * DAY });
    await fixture.forceQuery(input.grant);
    const before = (await fixture.observe()).attempts.length;
    await fixture.advanceTo(T0 + DAY);
    return (await fixture.observe()).attempts.slice(before).some((attempt) => attempt.grant === input.grant)
      ? pass()
      : fail("Retry-After suppressed every query through the reconciliation interval.");
  }
);

const resumeRetry = heldDataCase(
  "CL-21",
  "C1a-resumed-client-tries-before-ordinary-use",
  "C1a. The suspended client makes no attempt while off. On resume, it starts a query before eligible ordinary use.",
  async (fixture) => {
    if (!(fixture.interrupt && fixture.resume)) {
      return unverified("No actual power-off and resume controls.");
    }
    const input = record("fixture-resumed");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return unverified("No held data for the suspended client.");
    }
    await fixture.setLifecycle("unreachable");
    await fixture.forceQuery(input.grant);
    const preOff = (await fixture.observe()).attempts.length;
    await fixture.interrupt("power-off");
    const resumedAt = T0 + DAY + HOUR;
    await fixture.advanceTo(resumedAt);
    if ((await fixture.observe()).attempts.length !== preOff) {
      return fail("The test client ran reconciliation while powered off.");
    }
    await fixture.resume();
    await fixture.use(input.id, "new");
    const after = await fixture.observe();
    if (
      !after.uses.some(
        ({ id, completedAt }) => id === input.id && completedAt !== undefined && completedAt >= resumedAt
      )
    ) {
      return fail("A failed lifecycle query blocked otherwise eligible ordinary use after resume.");
    }
    const order = observedBeforeUse(after, input.id, input.grant, resumedAt);
    if (order === undefined) {
      return unverified("No ordered resume trace.");
    }
    return order ? pass() : fail("The client resumed ordinary use before starting a due reconciliation attempt.");
  }
);

export const HELD_DATA_RECONCILIATION_CASES = [
  reacquire,
  processorOnly,
  repeatedOutage,
  sustainedOutage,
  retryAfter,
  resumeRetry,
] as const;
