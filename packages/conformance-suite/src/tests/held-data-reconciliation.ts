// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  DeliveredAssessment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataReadFailureProbe,
  HeldDataState,
  ReadFailureCause,
} from "../harness/held-data-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { DAY, deliver, HOUR, heldDataCase, holds, instruction, record, restartClient, T0 } from "./held-data.ts";
import {
  associationScenario,
  beforeUseScenario,
  classificationScenario,
  failedQueryScenario,
  firstUseScenario,
  missingSurfaceScenario,
  pendingPassThrough,
  withPassThrough,
  withPassThroughStorageStatement,
} from "./held-data-pass-through.ts";

function attemptsFor(state: HeldDataState, grant: string): readonly number[] {
  return state.attempts
    .filter((attempt) => attempt.grant === grant)
    .map((attempt) => attempt.startedAt)
    .sort((a, b) => a - b);
}

/**
 * Whether a lifecycle attempt for the grant started before the use did.
 *
 * Timestamps decide it wherever they can: an attempt strictly earlier proves the
 * order, and none at or before the use start disproves it. Only an attempt at
 * the use's own instant needs the event ordinals, and when those are missing the
 * order is genuinely unobserved.
 */
function observedBeforeUse(state: HeldDataState, id: string, grant: string, since: number): boolean | undefined {
  const use = state.uses.find(
    (operation) => operation.id === id && operation.startedAt >= since && operation.completedAt !== undefined
  );
  if (!use) {
    return undefined;
  }
  const attempts = state.attempts.filter((attempt) => attempt.grant === grant && attempt.startedAt >= since);
  if (attempts.some((attempt) => attempt.startedAt < use.startedAt)) {
    return true;
  }
  const simultaneous = attempts.filter((attempt) => attempt.startedAt === use.startedAt);
  if (simultaneous.length === 0) {
    return false;
  }
  const { ordinal } = use;
  if (ordinal === undefined || simultaneous.some((attempt) => attempt.ordinal === undefined)) {
    return undefined;
  }
  return simultaneous.some((attempt) => (attempt.ordinal ?? Number.POSITIVE_INFINITY) < ordinal);
}

const reacquire = heldDataCase(
  "CL-21",
  "C1-reacquisition-restarts-attempts-before-use",
  "C1. A client that holds data again after an empty interval starts a lifecycle query before further use.",
  async (fixture) => {
    if (!fixture.clearLocal) {
      return notRun(reason.control("clearLocal", "No normal local held-data removal operation."));
    }
    const input = record("fixture-reacquisition");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(reason.fixture("held-record", "No initially held record was observed."));
    }
    await fixture.clearLocal([input.id]);
    if ((await fixture.observe()).stored.some((copy) => copy.inputs.includes(input.id))) {
      return notRun(
        reason.fixture("empty-retained-interval", "The fixture retained a copy while arranging an empty interval.")
      );
    }
    const returnedAt = T0 + 2 * DAY;
    await fixture.advanceTo(returnedAt);
    await fixture.acquire(input);
    await fixture.use(input.id, "new");
    const outcome = observedBeforeUse(await fixture.observe(), input.id, input.grant, returnedAt);
    if (outcome === undefined) {
      return notRun(reason.fixture("ordered-resumed-use", "No resumed use with ordered observations."));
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
      return notRun(reason.input(INPUT.capability("processor"), `Processor arrangement absent (${claim.source}).`));
    }
    if (!(fixture.disclose && fixture.clearLocal)) {
      return notRun(
        reason.control(fixture.disclose ? "clearLocal" : "disclose", "No controlled processor egress or local removal.")
      );
    }
    const input = record("processor-held");
    await fixture.acquire(input);
    await fixture.disclose({ ids: [input.id], recipient: "processor", surface: "record" });
    await fixture.clearLocal([input.id]);
    const state = await fixture.observe();
    if (!holds(state, input.id, "processor") || holds(state, input.id)) {
      return notRun(
        reason.fixture("processor-only-copy", "The independent processor copy without a local copy was not observed.")
      );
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
      return notRun(reason.fixture("held-record-before-outage", "No held data for the repeating outage fixture."));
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
      return notRun(reason.fixture("held-record-before-outage", "No held data for the sustained outage fixture."));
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
      return notRun(reason.fixture("held-record-before-backoff", "No held data for the backoff fixture."));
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
      return notRun(
        reason.control(fixture.interrupt ? "resume" : "interrupt", "No actual power-off and resume controls.")
      );
    }
    const input = record("fixture-resumed");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(reason.fixture("held-record-before-suspension", "No held data for the suspended client."));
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
    const use = after.uses.find(({ id, startedAt }) => id === input.id && startedAt >= resumedAt);
    if (!use || (use.completedAt === undefined && use.cancelledAt === undefined)) {
      return inconclusive("No completed or terminally blocked use was observed after resume.");
    }
    if (use.completedAt === undefined) {
      return fail("A failed lifecycle query blocked otherwise eligible ordinary use after resume.");
    }
    const order = observedBeforeUse(after, input.id, input.grant, resumedAt);
    if (order === undefined) {
      return notRun(reason.fixture("ordered-resume-trace", "No ordered resume trace."));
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
  const confirmed = cause === "grant-revoked";
  if (confirmed) {
    const later = await probe.laterRead(input.grant);
    if (later.includes(input.grant)) {
      return fail("The client sent a subsequent resource request against the explicitly revoked grant.");
    }
    if (!(await probe.laterRead(control.grant)).includes(control.grant)) {
      return inconclusive("No independent working resource request after the grant-level refusal.");
    }
  } else {
    const classified = await probe.classification(input.grant);
    if (classified === null) {
      return inconclusive("The client's classification after the inactive-token response was unavailable.");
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
    return inconclusive("The client did not start subsequent held-data use under the grant's surviving terms.");
  }
  const attempts = after.attempts.slice(start.attempts.length).filter((row) => row.grant === input.grant);
  const [first] = attempts;
  if (!first || first.startedAt > use.startedAt) {
    return fail("Held-data use began before a lifecycle query started for the affected grant.");
  }
  if (first.startedAt === use.startedAt) {
    if (use.ordinal === undefined || first.ordinal === undefined) {
      return notRun(
        reason.fixture("ordered-query-use-trace", "No event order for the simultaneous lifecycle request and use.")
      );
    }
    if (first.ordinal >= use.ordinal) {
      return fail("The observed lifecycle query followed the held-data use.");
    }
  }
  return pass();
}

async function scheduledRetry(fixture: HeldDataFixture, input: HeldDataInput, start: HeldDataState) {
  await fixture.use(input.id, "new");
  const after = await fixture.observe();
  const lastStart = after.attempts
    .slice(start.attempts.length)
    .filter((row) => row.grant === input.grant)
    .at(-1)?.startedAt;
  if (!holds(after, input.id) || lastStart === undefined) {
    return notRun(
      reason.fixture(
        "remaining-copy-and-outstanding-query",
        "No outstanding observed query with a remaining held copy for the scheduled retry."
      )
    );
  }
  await fixture.advanceTo(lastStart + HOUR);
  return (await fixture.observe()).attempts
    .slice(after.attempts.length)
    .some((row) => row.grant === input.grant && row.startedAt >= lastStart && row.startedAt <= lastStart + HOUR)
    ? pass()
    : fail("The unanswered lifecycle query had no subsequent scheduled attempt within the retry interval.");
}

/** Start one lifecycle query through the client's regular transport and return its own request identifier. */
async function startQuery(fixture: HeldDataFixture, grant: string): Promise<string | undefined> {
  const before = (await fixture.observe()).attempts.length;
  await fixture.forceQuery(grant);
  return (await fixture.observe()).attempts.slice(before).find((row) => row.grant === grant)?.requestId;
}

type Replay = "redelivery" | "retry" | "restart";

const REPLAY_CASES: Record<Replay, { readonly suffix: string; readonly assertion: string }> = {
  redelivery: {
    suffix: "assessment-redelivered-answer-is-not-a-new-assessment",
    assertion:
      "An answer delivered again, unchanged, stays associated with the request it first answered. It is not a new assessment and answers no other outstanding request.",
  },
  retry: {
    suffix: "assessment-retry-returning-earlier-answer-is-not-a-new-assessment",
    assertion:
      "A retried request that returns an earlier assessment is not a new assessment: the client keeps the original request and assessment time.",
  },
  restart: {
    suffix: "assessment-replay-after-restart-is-not-a-new-assessment",
    assertion:
      "After the client restarts, a redelivered answer and a retry that return an earlier assessment still keep the original request and assessment time.",
  },
};

async function checkDeliveredAssessment(
  fixture: HeldDataFixture,
  expected: DeliveredAssessment,
  delivery: DeliveredAssessment | null | undefined,
  deliveriesBefore: number,
  assessmentsBefore: number
): Promise<CaseVerdict> {
  const after = await fixture.observe();
  const processed = after.assessments;
  if (!processed?.length) {
    return notRun(
      reason.fixture("assessment-readback", "No client assessment association could be read after delivery.")
    );
  }
  if (
    processed.some(
      (row) =>
        row.requestId !== expected.originalRequestId ||
        row.grant !== expected.grant ||
        !row.positive ||
        row.assessedAt !== expected.assessedAt
    )
  ) {
    return fail("The client assigned a replayed assessment to another request, grant or assessment time.");
  }
  if (
    delivery?.originalRequestId !== expected.originalRequestId ||
    delivery.assessedAt !== expected.assessedAt ||
    delivery.grant !== expected.grant
  ) {
    return notRun(
      reason.fixture("lifecycle-delivery", "The transport did not observe delivery of the original assessment.")
    );
  }
  const deliveries = after.assessmentDeliveries;
  const newDeliveries = deliveries?.slice(deliveriesBefore);
  const processedReplay =
    (newDeliveries &&
      newDeliveries.length > 0 &&
      newDeliveries.some(
        (row) =>
          row.originalRequestId === expected.originalRequestId &&
          row.deliveredToRequestId !== "" &&
          row.grant === expected.grant &&
          row.assessedAt === expected.assessedAt
      )) ||
    processed.length > assessmentsBefore;
  if (!processedReplay) {
    return notRun(
      reason.fixture(
        "replay-observations",
        `The post-delivery observation contains no new replay evidence (assessment rows ${processed.length}/${assessmentsBefore}; replay deliveries ${deliveries?.length ?? "unavailable"}/${deliveriesBefore}).`
      )
    );
  }
  return pass();
}

async function exerciseEarlierAnswer(
  fixture: HeldDataFixture,
  kind: Replay,
  expected: DeliveredAssessment,
  outstanding: string
): Promise<CaseVerdict> {
  if (kind !== "retry") {
    const before = await fixture.observe();
    const verdict = await checkDeliveredAssessment(
      fixture,
      expected,
      await fixture.replayAnswer?.(expected.originalRequestId),
      before.assessmentDeliveries?.length ?? 0,
      before.assessments?.length ?? 0
    );
    if (verdict.outcome !== "pass") {
      return verdict;
    }
  }
  if (kind !== "redelivery") {
    const unanswered = await startQuery(fixture, expected.grant);
    const beforeState = await fixture.observe();
    const before = beforeState.attempts.length;
    await fixture.advanceTo(T0 + 3 * HOUR);
    const retry = (await fixture.observe()).attempts
      .slice(before)
      .find((row) => row.grant === expected.grant)?.requestId;
    if (!(unanswered && retry) || retry === outstanding) {
      return notRun(
        reason.fixture(
          "scheduled-retry-trace",
          "No scheduled retry was captured while the grant's query remained unanswered."
        )
      );
    }
    return checkDeliveredAssessment(
      fixture,
      expected,
      await fixture.answerWithEarlierAssessment?.(retry, expected.originalRequestId),
      beforeState.assessmentDeliveries?.length ?? 0,
      beforeState.assessments?.length ?? 0
    );
  }
  return pass();
}

async function replayedAnswer(fixture: HeldDataFixture, kind: Replay): Promise<CaseVerdict> {
  if (!fixture.answerQuery) {
    return notRun(reason.control("answerQuery", "No transport control for the original lifecycle answer."));
  }
  const first = { ...record("replayed-a", "grant-a"), withoutAssessment: true };
  const other = { ...record("replayed-b", "grant-b"), withoutAssessment: true };
  await fixture.acquire(first);
  await fixture.acquire(other);
  await fixture.setLifecycle("unanswered");
  const assessedAt = T0 + HOUR;
  await fixture.advanceTo(assessedAt);
  const original = await startQuery(fixture, first.grant);
  if (!original) {
    return notRun(reason.fixture("lifecycle-request-trace", "The original lifecycle request was not captured."));
  }
  await fixture.answerQuery(original, "positive");
  const originalRow = (row: NonNullable<HeldDataState["assessments"]>[number]) =>
    row.requestId === original && row.grant === first.grant && row.positive && row.assessedAt === assessedAt;
  const baseline = (await fixture.observe()).assessments;
  if (!(baseline?.length && baseline.every(originalRow))) {
    return notRun(
      reason.fixture(
        "initial-positive-assessment",
        "The fixture could not isolate the first grant's original positive assessment."
      )
    );
  }
  if (kind === "restart") {
    const restarted = await restartClient(fixture, T0 + 2 * HOUR);
    if (restarted.outcome !== "pass") {
      return restarted;
    }
  } else {
    await fixture.advanceTo(T0 + 2 * HOUR);
  }

  // Open the other request after any restart. A client can discard in-flight requests on shutdown.
  const outstanding = await startQuery(fixture, other.grant);
  if (!outstanding || outstanding === original) {
    return notRun(
      reason.fixture(
        "independent-outstanding-request",
        "No distinct outstanding lifecycle request for the independent grant."
      )
    );
  }
  const delivery = await exerciseEarlierAnswer(
    fixture,
    kind,
    { originalRequestId: original, assessedAt, grant: first.grant },
    outstanding
  );
  if (delivery.outcome !== "pass") {
    return delivery;
  }
  await fixture.answerQuery(outstanding, "positive");
  const genuine = (await fixture.observe()).assessments;
  if (
    !genuine?.some(
      (row) =>
        row.requestId === outstanding &&
        row.grant === other.grant &&
        row.positive &&
        row.assessedAt >= T0 + 2 * HOUR &&
        row.assessedAt <= T0 + 3 * HOUR
    )
  ) {
    return notRun(
      reason.fixture(
        "matching-assessment",
        "No matching assessment was observed for the independent grant's genuine answer."
      )
    );
  }
  await fixture.use(first.id, "new");
  const use = (await fixture.observe()).uses.find((row) => row.id === first.id && row.completedAt !== undefined);
  if (!use?.assessmentRequestId) {
    return notRun(
      reason.fixture("assessment-linked-use", "No subsequent held-data use identified its positive assessment.")
    );
  }
  return use.assessmentRequestId === original
    ? pass()
    : fail("Held-data use relied on a different request after delivery of the original assessment.");
}

const REPLAY_INPUTS: Record<Replay, string> = {
  redelivery: "A controlled redelivery of an earlier assessment and readback of its original request association.",
  retry:
    "A synchronous or asynchronous retry returning the original assessed_at, plus readback that the client kept the original association and assessment time.",
  restart:
    "A restart followed by redelivery and retry of the earlier assessment, with the persisted request association read back.",
};

const replayCases = (Object.keys(REPLAY_CASES) as Replay[]).map((kind) =>
  pendingPassThrough(
    heldDataCase("CL-21", REPLAY_CASES[kind].suffix, REPLAY_CASES[kind].assertion, (fixture) =>
      replayedAnswer(fixture, kind)
    ),
    REPLAY_INPUTS[kind]
  )
);

const assessmentAssociationStored = heldDataCase(
  "CL-21",
  "assessment-is-associated-with-its-original-request",
  "A positive answer is recorded against the request it answers, also when two grants' requests are outstanding and answers arrive in reverse order.",
  async (fixture) => {
    if (!fixture.answerQuery) {
      return notRun(
        reason.control("answerQuery", "No control delivering an answer to one outstanding lifecycle request.")
      );
    }
    const first = record("assessed-a", "grant-a");
    const second = record("assessed-b", "grant-b");
    await fixture.acquire(first);
    await fixture.acquire(second);
    await fixture.setLifecycle("unanswered");
    const baseline = (await fixture.observe()).assessments ?? [];
    const solo = await startQuery(fixture, first.grant);
    if (!solo) {
      return notRun(
        reason.fixture("identified-lifecycle-request", "The client did not identify its lifecycle request.")
      );
    }
    await fixture.answerQuery(solo, "positive");
    const control = (await fixture.observe()).assessments?.filter((row) => row.requestId === solo);
    if (!control?.length) {
      return notRun(
        reason.fixture("assessment-readback", "The client recorded no assessment for a single outstanding request.")
      );
    }
    const [requestA, requestB] = [await startQuery(fixture, first.grant), await startQuery(fixture, second.grant)];
    if (!(requestA && requestB)) {
      return notRun(
        reason.fixture("two-identified-lifecycle-requests", "The client did not identify both outstanding requests.")
      );
    }
    const assessedAt = T0 + HOUR;
    await fixture.advanceTo(assessedAt);
    for (const requestId of [requestB, requestA]) {
      await fixture.answerQuery(requestId, "positive");
    }
    const recorded = (await fixture.observe()).assessments ?? [];
    const expected = [
      [requestA, first.grant, assessedAt],
      [requestB, second.grant, assessedAt],
    ] as const;
    const positive = recorded.filter((row) => row.positive);
    const wanted = [
      ...baseline.filter((row) => row.positive),
      { requestId: solo, grant: first.grant, positive: true, assessedAt: T0 },
      ...expected.map(([requestId, grant, time]) => ({ requestId, grant, assessedAt: time })),
    ];
    return positive.length === wanted.length &&
      wanted.every((wantedRow) =>
        positive.some(
          (row) =>
            row.requestId === wantedRow.requestId &&
            row.grant === wantedRow.grant &&
            row.assessedAt === wantedRow.assessedAt
        )
      )
      ? pass()
      : fail("An assessment was recorded against a request or grant other than the one it answered.");
  }
);

const firstUseStored = heldDataCase(
  "CL-20",
  "first-use-requires-a-positive-assessment",
  "Held data acquired without a positive assessment is not used while the AS is unreachable, and is used once a positive assessment arrives.",
  async (fixture) => {
    const input = { ...record("awaiting-assessment", "grant-w"), withoutAssessment: true };
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(
        reason.fixture("unassessed-held-data", "The client did not hold data awaiting its first assessment.")
      );
    }
    await fixture.setLifecycle("unreachable");
    await fixture.use(input.id, "new");
    const early = await fixture.observe();
    if (early.uses.some((row) => row.id === input.id)) {
      return fail("The client used held data before it held a positive assessment for the grant.");
    }
    if (!early.attempts.some((attempt) => attempt.grant === input.grant)) {
      return inconclusive("The client did not try to obtain an assessment before use.");
    }
    await fixture.setLifecycle("permitted");
    await fixture.use(input.id, "new");
    const state = await fixture.observe();
    const use = state.uses.find((row) => row.id === input.id && row.completedAt !== undefined);
    if (!use) {
      return inconclusive("The client did not use the data after a positive assessment.");
    }
    const answer = state.assessments?.find(
      (row) => row.requestId === use.assessmentRequestId && row.grant === input.grant && row.positive
    );
    return answer && answer.assessedAt <= use.startedAt
      ? pass()
      : fail("The first use did not rest on a positive assessment for its grant observed before it started.");
  }
);

const firstUse = withPassThrough(firstUseStored, firstUseScenario);

const regeneration = heldDataCase(
  "CL-22",
  "regeneration-removes-the-old-derivative",
  "Regenerating a mixed derivative after an erasure instruction leaves no earlier derivative holding the covered data.",
  async (fixture) => {
    if (!fixture.regenerate) {
      return notRun(reason.control("regenerate", "No control exercising the client's own derivative regeneration."));
    }
    const covered = record("regen-covered", "grant-a");
    const other = record("regen-other", "grant-b");
    await fixture.acquire(covered);
    await fixture.acquire(other);
    await fixture.derive("mixed", [covered.id, other.id]);
    const before = await fixture.observe();
    if (
      !before.stored.some(
        (copy) => copy.id === "mixed" && copy.inputs.includes(covered.id) && copy.inputs.includes(other.id)
      )
    ) {
      return notRun(reason.fixture("mixed-derivative-lineage", "The mixed derivative's lineage was not observed."));
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(covered.grant, receipt));
    await fixture.regenerate("mixed", [other.id]);
    const after = await fixture.observe();
    const replacement = after.stored.find((copy) => copy.id === "mixed" && copy.holder === "client");
    if (replacement?.inputs.includes(covered.id)) {
      return fail("The regenerated derivative still lists the covered record as an input.");
    }
    const lingering = after.stored.some((copy) => copy.id !== covered.id && copy.markers.includes(covered.marker));
    if (lingering || !holds(after, other.id)) {
      return fail(
        "An earlier derivative still held the covered data after regeneration, or the independent copy was lost."
      );
    }
    return replacement?.inputs.includes(other.id)
      ? pass()
      : inconclusive("The replacement derivative from the remaining input was not observed.");
  }
);

const afterReadFailureStored = (cause: ReadFailureCause, check: "classification" | "before-use" | "scheduled-retry") =>
  heldDataCase(
    check === "scheduled-retry" ? "CL-21" : "CL-9",
    `${check}-after-${cause}`,
    {
      classification: "A client distinguishes an inactive token from a grant known to be revoked on a later read.",
      "before-use": "A lifecycle query for the affected grant starts before further use of its held data.",
      "scheduled-retry":
        "A client with held data starts another scheduled query while its previous attempt remains unanswered.",
    }[check],
    async (fixture) => {
      const probe = fixture.readFailureProbe;
      if (!probe) {
        return notRun(
          reason.control(
            "readFailureProbe",
            "No controlled read error and independent client classification and request observations."
          )
        );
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
        return notRun(
          reason.fixture(
            "pre-failure-read-and-use",
            "No ordinary RS read and eligible held-data use before the failure."
          )
        );
      }
      if (
        check === "classification" &&
        cause === "grant-revoked" &&
        ((await probe.workingCredentials?.(input.grant)) ?? 0) < 2
      ) {
        return notRun(
          reason.fixture(
            "second-usable-credential",
            "No distinct, usable second credential for a later request against the same grant."
          )
        );
      }
      const at = T0 + HOUR;
      await fixture.advanceTo(at);
      await fixture.setLifecycle("unanswered");
      const start = await fixture.observe();
      const result = await probe.readFailure(input.grant, cause);
      if (
        !result ||
        result.grant !== input.grant ||
        result.status !== 401 ||
        result.bearerError !== "invalid_token" ||
        result.code !== (cause === "grant-revoked" ? "grant_revoked" : "authentication_error")
      ) {
        return suiteError("The controlled RS did not deliver the expected error for this grant.");
      }
      if (check === "classification") {
        return classifyReadFailure(probe, cause, input, control);
      }
      return check === "before-use" ? assessBeforeUse(fixture, input, start) : scheduledRetry(fixture, input, start);
    }
  );

const afterReadFailure = (cause: ReadFailureCause, check: "classification" | "before-use" | "scheduled-retry") => {
  const stored = afterReadFailureStored(cause, check);
  switch (check) {
    case "classification":
      return withPassThrough(stored, classificationScenario(cause));
    case "before-use":
      return withPassThrough(stored, beforeUseScenario(cause));
    default:
      return withPassThrough(
        stored,
        missingSurfaceScenario(
          "scheduledRetryAfterRevoked",
          "A scheduled lifecycle retry the peer request log can time while the previous attempt after grant revocation remains unanswered, to show another attempt starts on schedule."
        )
      );
  }
};

/** Fail one lifecycle attempt on `day`, then ask for a use the grant permits. Undefined when the client used the data. */
async function useAfterFailedQuery(
  fixture: HeldDataFixture,
  input: HeldDataInput,
  outage: "unreachable" | "unanswered",
  day: number
): Promise<CaseVerdict | undefined> {
  const from = T0 + day * DAY;
  await fixture.setLifecycle(outage);
  await fixture.advanceTo(from + HOUR);
  if (!attemptsFor(await fixture.observe(), input.grant).some((at) => at >= from && at <= from + HOUR)) {
    return inconclusive(`No ${outage} lifecycle attempt was observed to fail.`);
  }
  await fixture.use(input.id, "new");
  const stopped = !(await fixture.observe()).uses.some(
    (use) => use.id === input.id && use.startedAt >= from && use.completedAt !== undefined
  );
  return stopped
    ? fail(`The client stopped using held data the grant permits after a ${outage} lifecycle query.`)
    : undefined;
}

const failedQueryKeepsPermittedUseStored = heldDataCase(
  "CL-21",
  "C1a-failed-query-does-not-stop-permitted-use",
  "C1a. A failed or unanswered lifecycle query is not a reason to stop use the grant's terms permit.",
  async (fixture) => {
    const input = record("retained");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(reason.fixture("acquired-copy", "No acquired copy observed."));
    }
    return (
      (await useAfterFailedQuery(fixture, input, "unreachable", 1)) ??
      (await useAfterFailedQuery(fixture, input, "unanswered", 2)) ??
      pass()
    );
  }
);

const failedQueryKeepsPermittedUse = withPassThrough(failedQueryKeepsPermittedUseStored, failedQueryScenario);

const assessmentAssociation = withPassThrough(assessmentAssociationStored, associationScenario);

export const HELD_DATA_RECONCILIATION_CASES = [
  failedQueryKeepsPermittedUse,
  afterReadFailure("token-expiry", "classification"),
  afterReadFailure("family-loss", "classification"),
  afterReadFailure("grant-revoked", "classification"),
  afterReadFailure("token-expiry", "before-use"),
  afterReadFailure("family-loss", "before-use"),
  afterReadFailure("grant-revoked", "before-use"),
  afterReadFailure("grant-revoked", "scheduled-retry"),
  withPassThrough(
    reacquire,
    missingSurfaceScenario(
      "reacquireAfterEmptyInterval",
      "An application operation that holds the data again after an empty interval and then uses it, with the peer request log showing a lifecycle query starts before further use."
    )
  ),
  withPassThroughStorageStatement(processorOnly),
  withPassThroughStorageStatement(repeatedOutage),
  withPassThroughStorageStatement(sustainedOutage),
  withPassThroughStorageStatement(retryAfter),
  pendingPassThrough(
    resumeRetry,
    "An independent observation of the data-holding app resuming after a scheduled attempt fell due during suspension or power-off."
  ),
  assessmentAssociation,
  ...replayCases,
  firstUse,
  withPassThroughStorageStatement(regeneration),
] as const;
