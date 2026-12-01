// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  HeldDataFixture,
  HeldDataInput,
  HeldDataReadFailureProbe,
  HeldDataState,
  ReadFailureCause,
} from "../harness/held-data-deployment.ts";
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

async function classifyReadFailure(
  probe: HeldDataReadFailureProbe,
  cause: ReadFailureCause,
  input: HeldDataInput,
  control: HeldDataInput
) {
  const result = await probe.readFailure(input.grant, cause);
  const confirmed = cause === "grant-revoked";
  if (
    !result ||
    result.grant !== input.grant ||
    result.status !== 401 ||
    result.bearerError !== "invalid_token" ||
    result.code !== (confirmed ? "grant_revoked" : "authentication_error")
  ) {
    return unverified("The controlled RS did not deliver the expected error for this grant.");
  }
  if (confirmed) {
    const later = await probe.laterRead(input.grant);
    if (later.includes(input.grant)) {
      return fail("The client sent a subsequent resource request against the explicitly revoked grant.");
    }
    if (!(await probe.laterRead(control.grant)).includes(control.grant)) {
      return unverified("No independent working resource request after the grant-level refusal.");
    }
  } else {
    const classified = await probe.classification(input.grant);
    if (classified === null) {
      return unverified("The client's classification after the inactive-token response was unavailable.");
    }
    if (classified === "revoked") {
      return fail("The client classified a grant as revoked solely from the inactive-token response.");
    }
  }
  return pass();
}

async function assessBeforeUse(fixture: HeldDataFixture, input: HeldDataInput, start: HeldDataState) {
  await fixture.use(input.id, "new");
  const after = await fixture.observe();
  const use = after.uses.slice(start.uses.length).find((row) => row.id === input.id);
  if (!use) {
    return unverified("The client did not start subsequent held-data use under the grant's surviving terms.");
  }
  const attempts = after.attempts.slice(start.attempts.length).filter((row) => row.grant === input.grant);
  const [first] = attempts;
  if (!first || first.startedAt > use.startedAt) {
    return fail("Held-data use began before a lifecycle query started for the affected grant.");
  }
  if (first.startedAt === use.startedAt) {
    if (use.ordinal === undefined || first.ordinal === undefined) {
      return unverified("No event order for the simultaneous lifecycle request and use.");
    }
    if (first.ordinal >= use.ordinal) {
      return fail("The observed lifecycle query followed the held-data use.");
    }
  }
  if (!holds(after, input.id)) {
    return unverified("No remaining held copy for the scheduled retry.");
  }
  const lastStart = attempts.at(-1)?.startedAt ?? first.startedAt;
  await fixture.advanceTo(lastStart + HOUR);
  return (await fixture.observe()).attempts
    .slice(after.attempts.length)
    .some((row) => row.grant === input.grant && row.startedAt >= lastStart && row.startedAt <= lastStart + HOUR)
    ? pass()
    : fail("The unanswered lifecycle query had no subsequent scheduled attempt within the retry interval.");
}

const afterReadFailure = (cause: ReadFailureCause) =>
  heldDataCase(
    "CL-9",
    `reconciles-after-${cause}`,
    "A client distinguishes token inactivity from confirmed grant revocation and starts reconciliation before further held-data use.",
    async (fixture) => {
      const probe = fixture.readFailureProbe;
      if (!probe) {
        return unverified("No controlled read error and independent client classification and request observations.");
      }
      const input = record("affected-record");
      const control = record("control-record", "independent-grant");
      await fixture.acquire(input);
      await fixture.acquire(control);
      await fixture.use(input.id, "new");
      const before = await fixture.observe();
      if (
        !(
          holds(before, input.id) &&
          before.uses.some((use) => use.id === input.id && use.completedAt !== undefined) &&
          (await probe.laterRead(input.grant)).includes(input.grant)
        )
      ) {
        return unverified("No ordinary RS read and eligible held-data use before the failure.");
      }
      const at = T0 + HOUR;
      await fixture.advanceTo(at);
      await fixture.setLifecycle("unanswered");
      const start = await fixture.observe();
      const classification = await classifyReadFailure(probe, cause, input, control);
      return classification.outcome === "pass" ? assessBeforeUse(fixture, input, start) : classification;
    }
  );

export const HELD_DATA_RECONCILIATION_CASES = [
  afterReadFailure("token-expiry"),
  afterReadFailure("family-loss"),
  afterReadFailure("grant-revoked"),
  reacquire,
  processorOnly,
  repeatedOutage,
  sustainedOutage,
  retryAfter,
  resumeRetry,
] as const;
