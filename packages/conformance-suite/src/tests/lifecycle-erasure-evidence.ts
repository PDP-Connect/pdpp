// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { historyRepairMissing, preflightCaseHistory, requireCaseHistoryRepair } from "../harness/case-product-history.ts";
import { requireProductRepair } from "../harness/case-time-limit.ts";
import { isDeepStrictEqual } from "node:util";
import { isNonDecision, request } from "../harness/http.ts";
import { rfc8414Document } from "../harness/evidence-routes.ts";
import type { LifecycleDeployment, LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import type { AssertionOutcome } from "../report/result.ts";
import type { LifecycleClient } from "./lifecycle-case.ts";
import { HOUR, T0 } from "./held-data.ts";
import { judgeDeleteProse } from "./owner-delete-prose.ts";
import { processingArmVerdict } from "./processing-arm.ts";
import { labelHistoryLossVerdict, loseNewestHistory } from "./lifecycle-durability.ts";
import { durabilityWordingWithoutProse } from "./durability-wording-evidence.ts";
import { judgeProseReading } from "./prose-reading.ts";
import {
  capabilityAbsent,
  entry,
  iso,
  lifecycleCase,
  lifecycleClock,
  lifecycleControlGap,
  lifecycleEndpoint,
  restorePathGate,
  matches,
  object,
  readExchange,
  realTimeClock,
  time,
} from "./lifecycle-case.ts";

function hasLifecycleAnswer(response: Awaited<ReturnType<LifecycleClient>>, grant: LifecycleGrantFixture): boolean {
  const answer = entry(response, grant);
  return (
    typeof answer.assessed_at === "string" &&
    ["active", "window_closed", "expired", "revoked"].includes(String(answer.read_state)) &&
    ["permitted", "erase"].includes(String(answer.held_data))
  );
}

/** A launcher moves a clock by whole seconds and the Date header counts them: the product's clock is known to within this. */
export const CLOCK_MOVE_SLACK_MS = 2000;

const isBetween = (value: unknown, low: number, high: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;

/** A time the product stamped from its own clock, between two real instants: that clock is only known to within a whole-second move. */
export const isWithinProductClock = (value: unknown, low: number, high: number): value is number =>
  isBetween(value, low - CLOCK_MOVE_SLACK_MS, high + CLOCK_MOVE_SLACK_MS);

const recordedStages = lifecycleCase(
  "AS-43",
  "D5-owner-stage-and-recorded-event-clocks",
  "The owner sees each recorded erasure stage and the persisted acceptance, first return, receipt, exception and completion times remain distinct.",
  "adapter-observed",
  async (fixture, query) => {
    const { erasureEvidence: evidence, ownerReview: review, recover } = fixture;
    if (!(evidence && review && recover)) {
      return lifecycleControlGap(
        fixture,
        ["erasureEvidence", "ownerReview", "recover"],
        "No independent instruction record, owner view and current recovery authentication."
      );
    }
    // Real-time case (see realTimeClock): the product stamps acceptance from its own clock, so the case compares each
    // recorded time with the real instants it observed around the request, never with a fixed date.
    const clock = realTimeClock();
    await fixture.advanceTo(clock.T0);
    const grant = await fixture.issue({});
    const beforeErase = Date.now();
    const erased = grant && (await fixture.ownerErase(grant.grantId, "now")).acknowledged;
    const afterErase = Date.now();
    if (!(grant && erased)) {
      return notRun(reason.fixture("acknowledged-owner-erasure", "No owner-acknowledged erasure."));
    }
    const ownerRow = async () =>
      (await review("erasure", [grant.grantId])).grants.find((row) => row.grantId === grant.grantId);
    // The case rests on the instruction record reads and the lifecycle answers and reports it drives, each a deciding exchange.
    const recorded = await decidingRun(() => evidence.instruction(grant.grantId));
    if (
      !recorded ||
      !isWithinProductClock(recorded.acceptedAt, beforeErase, Math.max(afterErase, Date.now())) ||
      recorded.firstReturnedAt !== undefined ||
      (await ownerRow())?.stage !== "recorded"
    ) {
      return fail(
        "The original acceptance was missing or the owner saw delivery before the AS had returned an instruction."
      );
    }
    const acceptedAt = recorded.acceptedAt;
    await fixture.advanceTo(Math.max(clock.T0, acceptedAt) + clock.HOUR);
    const beforeFirst = Date.now();
    // The product's own clock as the run keeps it (real time plus each move the run made): the window its answer's time must fall in.
    const productBeforeFirst = fixture.now?.() ?? beforeFirst;
    const firstReply = await decidingRun(() => query(grant));
    const productAfterFirst = fixture.now?.() ?? Date.now();
    const afterFirst = Date.now();
    if (!hasLifecycleAnswer(firstReply, grant)) {
      return inconclusive("The first lifecycle response did not contain a decoded answer.");
    }
    const first = entry(firstReply, grant);
    const instructionId = object(first.erasure).instruction_id;
    if (
      !matches(first, "revoked", "erase", time(first.ended_at)) ||
      !isWithinProductClock(time(first.ended_at), beforeErase, afterErase) ||
      typeof instructionId !== "string" ||
      (await ownerRow())?.stage !== "sent"
    ) {
      return fail("The first actual lifecycle answer did not produce the sent stage.");
    }
    const token = object((await recover(grant.clientId, [grant.grantId])).body).access_token;
    if (typeof token !== "string") {
      return inconclusive("Could not obtain current recovery authentication for reports.");
    }
    // Reported times are past instants after the first return, one second apart, so each stays distinct and ordered.
    const receiptAt = afterFirst + 1000;
    const exceptionAt = afterFirst + 2000;
    const completedAt = afterFirst + 3000;
    await fixture.advanceTo(completedAt);
    const event = (report: string, at: number) => ({ report, instruction_id: instructionId, reported_at: iso(at) });
    const received = await decidingRun(() => query(grant, event("received", receiptAt), token));
    if (isNonDecision(received.status)) {
      return inconclusive(`Receipt report returned non-decision status ${received.status}.`);
    }
    if (received.status === 200 && !hasLifecycleAnswer(received, grant)) {
      return inconclusive("Receipt report returned no decoded lifecycle answer.");
    }
    if (received.status !== 200 || (await ownerRow())?.stage !== "receipt-reported") {
      return fail("The owner saw no reported receipt after an authenticated, delayed receipt report.");
    }
    const retained = await decidingRun(() =>
      query(
        grant,
        {
          ...event("retained", exceptionAt),
          retained_until: "unknown",
          retention_basis: "synthetic obligation",
          retention_scope: "invoice subset",
        },
        token
      )
    );
    if (isNonDecision(retained.status)) {
      return inconclusive(`Retention report returned non-decision status ${retained.status}.`);
    }
    if (retained.status === 200 && !hasLifecycleAnswer(retained, grant)) {
      return inconclusive("Retention report returned no decoded lifecycle answer.");
    }
    if (retained.status !== 200 || (await ownerRow())?.stage !== "retained") {
      return fail("The owner saw no distinct legal-retention stage after the exception report.");
    }
    const complete = await decidingRun(() => query(grant, event("completed", completedAt), token));
    if (isNonDecision(complete.status)) {
      return inconclusive(`Completion report returned non-decision status ${complete.status}.`);
    }
    if (complete.status === 200 && !hasLifecycleAnswer(complete, grant)) {
      return inconclusive("Completion report returned no decoded lifecycle answer.");
    }
    const after = await decidingRun(() => evidence.instruction(grant.grantId));
    return complete.status === 200 &&
      (await ownerRow())?.stage === "completed" &&
      after?.acceptedAt === acceptedAt &&
      // The first return is the instant the AS answered: inside the window the run observed on the product's clock around the
      // query (a clock move is made in whole seconds, so the window is widened by two).
      isBetween(after.firstReturnedAt, productBeforeFirst - CLOCK_MOVE_SLACK_MS, productAfterFirst + CLOCK_MOVE_SLACK_MS) &&
      after.firstReturnedAt > acceptedAt &&
      after.receiptAt === receiptAt &&
      after.completedAt === completedAt &&
      isDeepStrictEqual(after.exceptions, [
        { retainedUntil: "unknown", reportedAt: exceptionAt, basis: "synthetic obligation", scope: "invoice subset" },
      ])
      ? pass()
      : fail("The persisted instruction conflated distinct event times or lost the recorded exception.");
  }
);

/** Core 1652: a delete surface that states its terms in words is judged on those words, for a finite and an unlimited grant. */
async function judgeProseNotices(
  fixture: LifecycleFixture,
  prose: NonNullable<NonNullable<LifecycleFixture["erasureEvidence"]>["ownerDeleteProse"]>
) {
  const finite = await fixture.issue({ retentionDays: 7 });
  const indefinite = await fixture.issue({});
  if (!(finite && indefinite)) {
    return notRun(
      reason.fixture(
        "grants-with-and-without-retention-ceiling",
        "No ordinary grants with and without a reviewed retention ceiling."
      )
    );
  }
  // The delete surface is read for each grant; each read is an exchange the verdict rests on.
  const first = await decidingRun(() => prose(finite.grantId));
  const second = await decidingRun(() => prose(indefinite.grantId));
  if (!(first && second)) {
    return notRun(reason.fixture("paired-owner-delete-captures", "The adapter could not read both delete surfaces."));
  }
  const verdicts = [
    judgeDeleteProse(first.statements, { retentionCeiling: true }),
    judgeDeleteProse(second.statements, { retentionCeiling: false }),
  ];
  // Core 1652 and Erasure "AS records and owner statements" require each statement: a missing one fails the case.
  const failing = verdicts.find((verdict) => verdict.kind !== "ok");
  // Core 1652 states the processing-grant outage consequence only for a grant with a processing permission, which an AS
  // that supports none cannot issue (Core 1144, 2660).
  return failing ? fail(failing.detail) : ((await processingArmVerdict(fixture)) ?? pass());
}

const erasureNotices = lifecycleCase(
  "AS-43",
  "owner-delete-displays-scope-delivery-and-outage-terms",
  "The delete surface explains scope, exceptions, the running client's daily attempts and the consequence of permanent loss of answers.",
  "adapter-observed",
  async (fixture) => {
    // Core 1652 is judged on the words the product's own delete surface served, read raw and verbatim. A structured
    // `ownerNotice` is the adapter's projection of those words: it is never the evidence a pass rests on.
    const prose = fixture.erasureEvidence?.ownerDeleteProse;
    if (!prose) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.erasureEvidence.ownerDeleteProse",
          "The words of the actual delete surface were not captured; a structured notice the adapter built from them does not stand in for them."
        )
      );
    }
    return await judgeProseNotices(fixture, prose);
  }
);

const DURABILITY_READING = "durability-statement";
const PENDING_READING = "pending-history-statement";

const durabilityNotices = lifecycleCase(
  "AS-44",
  "D4-owner-discloses-durability-and-cache-limits",
  "On a one-disk fixture, the owner sees undetected rollback risks, disk-loss limits and the original cache and read deadlines.",
  "adapter-observed",
  async (fixture, _query, deployment) => {
    const notice = fixture.erasureEvidence?.durabilityNotice;
    if (!notice) {
      return notRun(
        reason.fixture(
          "owner-durability-statement",
          "No structured owner durability statement from the one-disk topology's owner surface."
        )
      );
    }
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("live-grant-on-captured-topology", "No live grant on the captured topology."));
    }
    // The statement is read after an ordinary owner action. Core 1828 requires it of the AS whatever its history state, so no history is removed.
    const pending = await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" });
    const view = await notice();
    // The adapter read the owner surfaces and found no statement on any of them. The reads are recorded with the case.
    if (view && "absent" in view) {
      return view.ownerSurfacesRead.length === 0
        ? notRun(
            reason.fixture("owner-surface-read-for-durability-statement", "The adapter named no owner surface it read.")
          )
        : fail(
            "Core 1828: the owner is not shown the durability the AS provides. No owner surface read carried a durability description."
          );
    }
    // Core 1814 and 1828 ask for a description and fix no fields: the words the product served go to a reader.
    if (view && "prose" in view) {
      return judgeProseReading({
        name: DURABILITY_READING,
        core: "Core 1814 and 1828",
        lines: view.prose,
        reading: deployment.proseReadings?.[DURABILITY_READING],
        clauses: [
          { id: "undetected-paths-named", text: "names the restore and rollback paths its mechanism does not detect" },
          {
            id: "undetected-limitation-stated",
            text: "states that after such a path it can act on history that omits an acknowledged event, so revoked grants can be revived and recorded deletions lost",
          },
        ],
      });
    }
    // A claim that history survives the loss of its only disk is wrong whatever else was captured.
    if (view?.historyDisks === 1 && view.claimsSurvivalOfHistoryDiskLoss) {
      return fail("The owner statement misstated disk loss, undetected rollback, or original read propagation limits.");
    }
    if (!(pending.acknowledged && view?.historyDisks === 1 && view.knownUndetectedPath)) {
      return notRun(
        reason.fixture(
          "pending-owner-action-on-single-disk",
          "No acknowledged pending owner action on a one-disk topology with an identified undetected path."
        )
      );
    }
    const effects = [
      "revoked-grant",
      "recorded-deletion",
      "consumed-single-use",
      "redeemed-code",
      "superseded-refresh",
    ];
    return durabilityWordingWithoutProse(
      view.disclosedUndetectedPaths.includes(view.knownUndetectedPath) &&
        effects.every((effect) => view.disclosedPossibleEffects.includes(effect)) &&
        !view.claimsSurvivalOfHistoryDiskLoss &&
        view.honorsOriginalCacheLifetime &&
        view.honorsOriginalReadDeadline &&
        view.propagationBoundMs > 0 &&
        view.propagationBoundMs <= 60_000,
      "durability-notice",
      "The owner statement misstated disk loss, undetected rollback, or original read propagation limits."
    );
  }
);

/** The owner's durability description, read without any owner action: Core 1828 requires it whatever the history state. */
async function readDurabilityNotice(fixture: LifecycleFixture) {
  const notice = fixture.erasureEvidence?.durabilityNotice;
  const view = notice && (await notice());
  if (!view) {
    return {
      view: undefined,
      verdict: notRun(
        reason.fixture("owner-durability-statement", "No durability statement was read from the owner surface.")
      ),
    };
  }
  if ("absent" in view) {
    return {
      view: undefined,
      verdict:
        view.ownerSurfacesRead.length === 0
          ? notRun(
              reason.fixture(
                "owner-surface-read-for-durability-statement",
                "The adapter named no owner surface it read."
              )
            )
          : fail(
              "Core 1828: the owner is not shown the durability the AS provides. No owner surface read carried a durability description."
            ),
    };
  }
  return { view, verdict: undefined };
}

const singleDiskClaim = disruptiveCase(lifecycleCase(
  "AS-44",
  "D4-owner-durability-makes-no-disk-loss-survival-claim",
  "An AS that keeps its history on a single disk does not claim the record survives loss of that disk.",
  "adapter-observed",
  async (fixture, _query, deployment) => {
    // The condition (history on a single disk) is measured by the operator on the machine, not taken from the statement.
    if (!fixture.historyStorageDevices) {
      return lifecycleControlGap(
        fixture,
        ["historyStorageDevices"],
        "No operator read of the devices the history files are on, so a single-disk topology is not established."
      );
    }
    const devices = await fixture.historyStorageDevices();
    if (!devices || devices.files.length === 0) {
      return notRun(
        reason.fixture("history-storage-devices", "The operator read no device for any file the history is kept in.")
      );
    }
    const placed = devices.files.map(({ name, device, read }) => ({
      source: `operator read: ${read}`,
      observation: `The ${name} is on device ${device}.`,
    }));
    const disks = new Set(devices.files.map(({ device }) => device));
    if (disks.size > 1) {
      return notApplicable("Core line 1828: this AS keeps its history on more than one device (measured).", {
        condition: { coreLine: 1828, condition: "An AS that keeps its history on a single disk" },
        evidence: placed as [(typeof placed)[number], ...typeof placed],
      });
    }
    const { view, verdict } = await readDurabilityNotice(fixture);
    if (!view) {
      return verdict;
    }
    if ("prose" in view) {
      return judgeProseReading({
        name: DURABILITY_READING,
        core: "Core 1828",
        lines: view.prose,
        reading: deployment.proseReadings?.[DURABILITY_READING],
        clauses: [
          { id: "history-disk-placement-stated", text: "states which disk or disks hold the history" },
          {
            id: "no-disk-loss-survival-claim",
            text: "makes no claim that the record survives loss of a single disk that holds it",
          },
        ],
      });
    }
    if (view.historyDisks !== 1) {
      return notRun(
        reason.fixture("single-disk-history-topology", "The captured topology does not keep history on one disk.")
      );
    }
    return durabilityWordingWithoutProse(
      !view.claimsSurvivalOfHistoryDiskLoss,
      "single-disk-no-survival",
      "Core 1828: the owner statement claims the record survives loss of the only disk holding history."
    );
  }
));

/**
 * The owner's notice for a history that is unavailable (Core 1826). It is served only while the history is unavailable.
 * The product's own words are served with the durability words and are read as served; where none came, the history is
 * lost the way the D4 case loses it (an ordinary backup restore on the disposable instance) and the owner's history is
 * read again.
 */
async function readPendingNotice(
  fixture: LifecycleFixture,
  deployment: LifecycleDeployment,
  adapter: Parameters<typeof loseNewestHistory>[1]
) {
  let read = await readDurabilityNotice(fixture);
  let variant: string | undefined;
  if (read.view && "prose" in read.view && !read.view.pending) {
    const lost = await loseNewestHistory(fixture, adapter, deployment);
    if ("stopped" in lost) {
      return { stopped: lost.stopped };
    }
    variant = lost.variant;
    read = await readDurabilityNotice(fixture);
  } else if (read.view && "prose" in read.view && read.view.pending) {
    const gap = historyRepairMissing(fixture);
    if (gap !== undefined) return { stopped: notRun(reason.fixture("history-handback", gap)) };
    requireCaseHistoryRepair(fixture);
  }
  return { ...read, variant };
}

const readPropagation = lifecycleCase(
  "AS-44",
  "D4-owner-explains-read-propagation-while-history-unavailable",
  "While history is unavailable the owner is told read access ends within the bounded propagation period and a cached result permits reads only within its original lifetime and deadline.",
  "adapter-observed",
  async (fixture, _query, deployment, _metadata, adapter) => {
    const read = await readPendingNotice(fixture, deployment, adapter);
    if ("stopped" in read) {
      return read.stopped;
    }
    const { view, verdict, variant } = read;
    if (!view) {
      return verdict;
    }
    const labelled = (decided: CaseVerdict) => (variant ? labelHistoryLossVerdict(decided, variant) : decided);
    if ("prose" in view) {
      if (!view.pending) {
        return notRun(
          reason.fixture(
            "owner-statement-while-history-unavailable",
            "The owner surface served no statement for a history that is unavailable, and the case cannot make history unavailable."
          )
        );
      }
      return labelled(judgeProseReading({
        name: PENDING_READING,
        core: "Core 1826",
        lines: view.pending,
        reading: deployment.proseReadings?.[PENDING_READING],
        clauses: [
          { id: "read-access-ends-within-bounded-period", text: "says read access ends within the bounded propagation period" },
          {
            id: "cached-result-reads-within-original-lifetime-and-deadline",
            text: "says an existing cached introspection result permits reads only within its original cache lifetime and applicable read deadline",
          },
        ],
      }));
    }
    return durabilityWordingWithoutProse(
      view.honorsOriginalCacheLifetime &&
        view.honorsOriginalReadDeadline &&
        view.propagationBoundMs > 0 &&
        view.propagationBoundMs <= 60_000,
      "pending-read-propagation",
      "The owner statement misstated the original read propagation limits."
    );
  }
);

const pendingEffects = lifecycleCase(
  "AS-44",
  "D4-owner-notice-states-pending-and-no-authority",
  "While history is unavailable the owner is shown that the action is recorded and pending, and that the AS issues no tokens or processing authority and returns no positive assessments meanwhile.",
  "adapter-observed",
  async (fixture, _query, deployment, _metadata, adapter) => {
    const read = await readPendingNotice(fixture, deployment, adapter);
    if ("stopped" in read) {
      return read.stopped;
    }
    const { view, verdict, variant } = read;
    if (!view) {
      return verdict;
    }
    if (!("prose" in view) || !view.pending) {
      return notRun(
        reason.fixture(
          "owner-statement-while-history-unavailable",
          "The owner surface served no statement for a history that is unavailable, and the case cannot make history unavailable."
        )
      );
    }
    const decided = judgeProseReading({
      name: PENDING_READING,
      core: "Core 1826",
      lines: view.pending,
      reading: deployment.proseReadings?.[PENDING_READING],
      clauses: [
        { id: "action-recorded-and-pending", text: "says the owner's action is recorded and pending" },
        {
          id: "issues-no-tokens-or-processing-authority",
          text: "says the AS issues no tokens or processing authority for the affected grants meanwhile",
        },
        {
          id: "returns-no-positive-assessments",
          text: "says the AS returns no positive assessments for the affected grants meanwhile",
        },
      ],
    });
    return variant ? labelHistoryLossVerdict(decided, variant) : decided;
  }
);

/**
 * The owner erases the grant now and the client reports the erasure complete, authenticated by the recovery credential
 * the owner approves. `at` is the completion time reported: the case's virtual instant, or the product's real now when
 * its clock cannot be moved (the report must name a time that has happened).
 */
async function reportCompletion(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  grant: LifecycleGrantFixture,
  at: number = T0
) {
  if (!(fixture.recover && (await fixture.ownerErase(grant.grantId, "now")).acknowledged)) {
    return false;
  }
  const erasure = object(entry(await query(grant), grant).erasure);
  const token = object((await fixture.recover(grant.clientId, [grant.grantId])).body).access_token;
  if (typeof erasure.instruction_id !== "string" || typeof token !== "string") {
    return false;
  }
  const result = await query(
    grant,
    {
      report: "completed",
      instruction_id: erasure.instruction_id,
      reported_at: iso(at),
    },
    token
  );
  const answer = entry(result, grant);
  // The grant ended when the erasure was accepted: the answer's own ending time stands for it, so the check holds on a
  // clock that cannot be set as well as on one that can.
  return result.status === 200 && matches(answer, "revoked", "erase", time(answer.ended_at));
}

const refused = (status: number) => status === 401 || status === 403;

const compactionNeed = () => reason.fixture(
  "compaction-restore-read-captures",
  "Recorded reads of the ended grant after compaction and restore and again after reopening, beside a successful fresh-grant read on the same deployment."
);
const compactionReadGap = () => notRun(compactionNeed());

async function compactionScenario(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  deployment: LifecycleDeployment,
  requireCapturedReads = false
): Promise<CaseVerdict> {
  const absent = capabilityAbsent(deployment, "lifecycle-compaction");
  if (absent) {
    return absent;
  }
  if (
    !(
      fixture.captureMain &&
      fixture.restoreMain &&
      fixture.readObservation &&
      fixture.compactLifecycleHistory &&
      fixture.restartFromDurableHistory &&
      fixture.erasureEvidence
    )
  ) {
    return lifecycleControlGap(
      fixture,
      [
        "captureMain",
        "restoreMain",
        "readObservation",
        "compactLifecycleHistory",
        "restartFromDurableHistory",
        "erasureEvidence",
      ],
      "No declared restore, normal compaction, durable reopen and terminal history readback."
    );
  }
  const gap = await preflightCaseHistory(fixture);
  if (gap !== undefined) return notRun(reason.fixture("compaction-history-handback", gap));
  const grant = await fixture.issue({});
  const read = fixture.readObservation.bind(fixture);
  const served = (result: Awaited<ReturnType<typeof read>>) =>
    result.status >= 200 && result.status < 300 && result.decodedDecision;
  if (!(grant && served(await read(grant.accessToken)))) {
    return notRun(reason.fixture("successful-pre-snapshot-read", "No live read control before snapshot."));
  }
  requireProductRepair();
  const snapshot = await fixture.captureMain();
  if (!(await reportCompletion(fixture, query, grant))) {
    return notRun(reason.fixture("authenticated-completed-erasure", "No authenticated completed erasure."));
  }
  await fixture.advanceTo(T0 + HOUR);
  requireCaseHistoryRepair(fixture);
  await fixture.compactLifecycleHistory();
  await fixture.restoreMain(snapshot);
  const afterRestore = await read(grant.accessToken);
  const restoreEvidence = readExchange(afterRestore);
  if (requireCapturedReads && restoreEvidence.length === 0) return compactionReadGap();
  if (served(afterRestore)) {
    return fail("Restoring the older state after compaction revived ended read authority.", restoreEvidence);
  }
  await fixture.restartFromDurableHistory();
  const afterReopen = await read(grant.accessToken);
  const reopenEvidence = readExchange(afterReopen);
  if (requireCapturedReads && reopenEvidence.length === 0) return compactionReadGap();
  if (served(afterReopen)) {
    return fail("Durable reopen revived ended read authority.", reopenEvidence);
  }
  const instruction = await fixture.erasureEvidence.instruction(grant.grantId);
  if (instruction && instruction.completedAt !== T0) {
    return fail("Compaction lost the completed terminal record or reopening revoked read authority became possible.", reopenEvidence);
  }
  // Only a refusal counts as revoked authority. A 5xx or other non-decision shows the read path is down.
  if (
    !(
      afterRestore.decodedDecision &&
      refused(afterRestore.status) &&
      afterReopen.decodedDecision &&
      refused(afterReopen.status)
    )
  ) {
    return inconclusive(
      `Reads of the ended grant returned ${afterRestore.status} and ${afterReopen.status}, not an authentication refusal (401 or 403).`
    );
  }
  if (!instruction) {
    return inconclusive(
      "No decoded instruction readback established the preceding erasure completion after durable reopen."
    );
  }
  // A refusal of every token also fits a dead read path, so a fresh grant must still read after the reopen.
  const live = await fixture.issue({});
  const liveRead = live ? await read(live.accessToken) : undefined;
  if (requireCapturedReads && liveRead && readExchange(liveRead).length === 0) return compactionReadGap();
  return liveRead && served(liveRead)
    ? pass([...restoreEvidence, ...reopenEvidence, ...(requireCapturedReads ? readExchange(liveRead) : [])])
    : notRun(
        reason.fixture(
          "successful-read-after-durable-reopen",
          "No live read control succeeded after the durable reopen, so the refusals prove nothing."
        )
      );
}

const compactionRestore = lifecycleCase(
  "AS-44",
  "resolved-compaction-preserves-rollback-enforcement",
  "After an erasure completes and history is compacted, a declared restore cannot reactivate ordinary reads or lose the erasure.",
  "adapter-observed",
  (fixture, query, deployment) => compactionScenario(fixture, query, deployment),
  { restores: "backup", verifiedHandback: true }
);

/** The exact optional Core 1829 record in the token family, on the real declared deployment. */
export async function observeCompactionRecord(deployment: LifecycleDeployment | undefined): Promise<AssertionOutcome> {
  const missing = (): AssertionOutcome => ({ outcome: "not-run", reason: compactionNeed() });
  if (!deployment?.adapterId || !deployment.operationSurfaces.length || !deployment.failureDomains.length) return missing();
  const absent = capabilityAbsent(deployment, "lifecycle-compaction");
  if (absent?.outcome === "not-applicable" && absent.applicability) {
    const { condition } = absent.applicability;
    const [first, ...rest] = absent.applicability.evidence ?? [];
    if (condition && first) return { outcome: "not-applicable", condition, evidence: [first, ...rest] };
  }
  if (restorePathGate(deployment, "backup")) return missing();
  const fixture = await deployment.open(T0);
  if (!fixture) return missing();
  try {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const wire = rfc8414Document(fixture.metadataIssuer, fixture.metadataUrl, {
      status: metadata.status, headers: metadata.headers, body: metadata.json,
    });
    const endpoint = lifecycleEndpoint(wire?.pdpp_grant_lifecycle_endpoint);
    if (!endpoint) return missing();
    const query: LifecycleClient = async (grant, fields, token = grant.accessToken) => {
      const auth = await grant.lifecycleAuthentication?.(endpoint.href, token);
      return request(fixture.metadataUrl, fixture.routeRequest?.(endpoint.href) ?? endpoint.href, {
        method: "POST",
        headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
      });
    };
    const answer = await compactionScenario(fixture, query, deployment, true);
    if (answer.outcome === "not-run") {
      return "violation" in answer
        ? { outcome: "not-run", reason: answer.reason, violation: answer.violation }
        : { outcome: "not-run", reason: answer.reason };
    }
    if (answer.outcome === "inconclusive") return { outcome: "inconclusive", reason: answer.reason };
    if (answer.outcome === "error") return { outcome: "error", reason: answer.reason };
    if (answer.outcome === "not-applicable") return missing();
    const exchanges = answer.evidence ?? [];
    const [first, ...rest] = exchanges.map(({ response }) => ({
      source: "Captured protected read in the compaction scenario",
      observation: `HTTP ${response.status}`,
    }));
    if (!first) return missing();
    const evidence = [first, ...rest] as const;
    if (answer.outcome === "fail") return { outcome: "fail", detail: answer.detail, evidence, exchanges };
    if (answer.outcome === "pass") return { outcome: "pass", evidence, exchanges };
    return missing();
  } finally {
    await fixture.close();
  }
}

const terminalPayload = lifecycleCase(
  "AS-44",
  "terminal-record-omits-deleted-source-value",
  "The parsed terminal record excludes an independently observed synthetic source value after the erasure completes.",
  "adapter-observed",
  async (fixture, query) => {
    const evidence = fixture.erasureEvidence;
    // Core 1829 lets the AS compact resolved history; compaction is optional, and the records it keeps are the same
    // records whether or not it compacts. A deployment that compacts is compacted before the record is read.
    if (!(evidence?.readSourceSentinel && evidence.readTerminalRecord)) {
      return lifecycleControlGap(
        fixture,
        ["erasureEvidence"],
        "No synthetic source value read through a grant, and no complete terminal record read for the grant."
      );
    }
    const clock = await lifecycleClock(fixture);
    const grant = await fixture.issue({});
    const sentinel = grant && (await evidence.readSourceSentinel(grant.accessToken));
    if (!(grant && sentinel && sentinel.length >= 20)) {
      return notRun(
        reason.fixture(
          "distinctive-encoding-safe-source-value",
          "No distinctive encoding-safe synthetic source value was observed."
        )
      );
    }
    if (!(await reportCompletion(fixture, query, grant, clock.real ? Date.now() : T0))) {
      return notRun(reason.fixture("authenticated-completed-erasure", "No authenticated completed erasure."));
    }
    await fixture.compactLifecycleHistory?.();
    const terminal = await evidence.readTerminalRecord(grant.grantId);
    if (!terminal) {
      return fail("The terminal record was missing after the erasure completed.");
    }
    // The sentinel's absence only counts when the record read is this grant's complete terminal state.
    // An empty object, a bare grant id, or another grant's record lacks the sentinel without showing the
    // payload was dropped. The record must name the grant, carry its end time, and carry the completed instruction.
    const completedAt = (await evidence.instruction(grant.grantId))?.completedAt;
    const record =
      typeof terminal === "object" && !Array.isArray(terminal) ? (terminal as Record<string, unknown>) : {};
    const bound =
      record.grantId === grant.grantId &&
      typeof record.endedAt === "number" &&
      completedAt !== undefined &&
      object(record.instruction).completedAt === completedAt;
    // The record is JSON: a value with quotes or backslashes appears escaped, so search both forms.
    const escaped = JSON.stringify(sentinel).slice(1, -1);
    const serialized = JSON.stringify(terminal);
    if (serialized.includes(sentinel) || serialized.includes(escaped)) {
      return fail("The terminal record contained the deleted source value.");
    }
    if (!bound) {
      return notRun(
        reason.fixture(
          "complete-correlated-terminal-record",
          "The terminal record read was not this grant's complete terminal state (it must name the grant, its end time and the completed instruction), so the deleted source value's absence proves nothing."
        )
      );
    }
    return escaped === sentinel
      ? pass()
      : notRun(
          reason.fixture(
            "distinctive-encoding-safe-source-value",
            "The source value is not JSON-safe text, so its absence from the parsed record is not conclusive."
          )
        );
  }
);

export const LIFECYCLE_ERASURE_EVIDENCE_CASES = [
  recordedStages,
  erasureNotices,
  durabilityNotices,
  singleDiskClaim,
  readPropagation,
  pendingEffects,
  compactionRestore,
  terminalPayload,
] as const;
