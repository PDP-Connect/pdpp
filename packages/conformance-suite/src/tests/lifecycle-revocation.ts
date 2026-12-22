// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { MeasuredBuild } from "../harness/answering-build.ts";
import { comparisonNote, measureAnsweringBuild } from "../harness/answering-build.ts";
import { withExchangeLog } from "../harness/case-exchanges.ts";
import { caseTimeLeftMs, restartStepFits } from "../harness/case-time-limit.ts";
import { restoreStage } from "../harness/restore-timeline.ts";
import { exchangeBrokeOff, isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import type { CaseVerdictForRecord, Evidence } from "../report/result.ts";
import { disruptiveCase, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { judgeTerminalOrder, terminalGrantDigest } from "../harness/terminal-order-receipt.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { DAY, DELETE_BOUND, HOUR, T0 } from "./held-data.ts";
import { replicaAbsent } from "./lifecycle-absent-path.ts";
import {
  endedAsAnswered,
  entry,
  firstUnbound,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  observedTakeover,
  recorded,
  time,
} from "./lifecycle-case.ts";
import { advance, endedByAssessment, lifecycleClock } from "./lifecycle-clock.ts";
import { longestCaseWaitMs } from "./lifecycle-real-expiry.ts";
import { missingLifetime, sleep } from "./real-lifetime.ts";

async function observeReceipt(
  fixture: LifecycleFixture,
  grant: LifecycleGrantFixture,
  expected?: number,
  allowOmittedDate = false
): Promise<"match" | "conflict" | "missing"> {
  const shown = await fixture.ownerReview?.("erasure", [grant.grantId]);
  const row = shown?.grants.find(({ grantId }) => grantId === grant.grantId);
  // A row with no stage shows nothing the owner surface decoded for this grant, so an absent receipt or deadline on it
  // is no observation (undefined would equal undefined).
  if (!row || row.stage === undefined) {
    return "missing";
  }
  const deadline = expected === undefined ? undefined : expected + DELETE_BOUND;
  // Core 1654 allows omitting the date after a reported receipt; it still forbids one before receipt.
  const deadlineMatches =
    row.deletionDate === deadline || (allowOmittedDate && expected !== undefined && row.deletionDate === undefined);
  return row.receipt === expected && deadlineMatches ? "match" : "conflict";
}

/**
 * The owner's receipt as the suite recorded it: the owner review replies join `log`, and a receipt with no recorded
 * product reply behind it is "missing", never a match or a conflict.
 */
async function recordedReceipt(
  fixture: LifecycleFixture,
  grant: LifecycleGrantFixture,
  expected: number,
  log: Evidence[]
): Promise<"match" | "conflict" | "missing"> {
  const { value, exchanges } = await withExchangeLog(() => observeReceipt(fixture, grant, expected));
  log.push(...exchanges);
  return exchanges.length === 0 ? "missing" : value;
}

/** How often, one second apart, a kill point reads for the state its grant must be in before the kill. */
const STAGED_STATE_READS = 5;

/**
 * Whether the grant reads as the state a kill point starts from. The point before restarted the server, whose first
 * answers can lag, and a state that follows from a clock can arrive a moment late. Nothing is judged on these reads.
 */
export async function reachesStagedState(
  query: (grant: LifecycleGrantFixture) => Promise<Parameters<typeof entry>[0]>,
  grant: LifecycleGrantFixture,
  readState: string,
  pause: (ms: number) => Promise<void> = sleep
): Promise<boolean> {
  for (let read = 1; ; read += 1) {
    if (matches(entry(await query(grant), grant), readState, "permitted")) return true;
    if (read === STAGED_STATE_READS) return false;
    await pause(1000);
  }
}

/** How often a step that changes nothing the case judges is taken when its exchange breaks off, one second apart. */
const BROKEN_OFF_TRIES = 3;

/** Take a step again when its exchange broke off: a connection to the server that was killed, or a start still settling. */
export async function pastBrokenExchange<T>(step: () => Promise<T>, pause: (ms: number) => Promise<void> = sleep): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step();
    } catch (cause) {
      if (attempt === BROKEN_OFF_TRIES || !exchangeBrokeOff(cause)) throw cause;
    }
    await pause(1000);
  }
}

type LifecycleQuery = Parameters<Parameters<typeof lifecycleCase>[4]>[1];

/**
 * The fixture and the lifecycle read a crash case uses. It kills the server many times over, and one broken exchange must
 * not lose every kill it took. Only a read, or the issuance of a fresh grant, is taken again: neither is what a case judges.
 */
function acrossRestarts(fixture: LifecycleFixture, query: LifecycleQuery): { readonly fixture: LifecycleFixture; readonly query: LifecycleQuery } {
  const { ownerReview } = fixture;
  return {
    fixture: {
      ...fixture,
      issue: (terms) => pastBrokenExchange(() => fixture.issue(terms)),
      ...(ownerReview && { ownerReview: (...asked: Parameters<typeof ownerReview>) => pastBrokenExchange(() => ownerReview.apply(fixture, asked)) }),
    },
    query: (...asked) => pastBrokenExchange(() => query(...asked)),
  };
}

const decodedLifecycle = (answer: ReturnType<typeof entry>) =>
  typeof answer.assessed_at === "string" &&
  typeof answer.read_state === "string" &&
  typeof answer.held_data === "string";

const revokeCurrent = (reportReceipt: boolean) =>
  lifecycleCase(
    "AS-25",
    reportReceipt ? "P4-current-family-token-records-owner-delete" : "P4-family-delete-without-owner-receipt-date",
    "P4. Current family revocation records an effective erasure and preserves an earlier owner receipt only when supplied.",
    "adapter-observed",
    async (fixture, query) => {
      if (!(fixture.revokeToken && fixture.ownerReview)) {
        return lifecycleControlGap(
          fixture,
          ["revokeToken", "ownerReview"],
          "No RFC 7009 revocation or owner receipt display."
        );
      }
      const grant = await fixture.issue({ refresh: true });
      if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
        return notRun(
          reason.fixture(
            "active-refresh-family-and-lifecycle-credential",
            "No active refresh family with a valid lifecycle token."
          )
        );
      }
      const choseAt = T0 + HOUR;
      const status = await fixture.revokeToken(grant.refreshToken, "refresh_token", {
        disposition: "delete",
        ...(reportReceipt && { reportedAt: choseAt }),
      });
      const answer = await query(grant);
      const decoded = entry(answer, grant);
      const hasAnswer = decodedLifecycle(decoded);
      // The ending time is the product's own ended_at, judged against the assessed_at of the same answer.
      if (hasAnswer && !endedByAssessment(decoded, "revoked", "erase")) {
        return fail("Current family revocation produced an incorrect lifecycle state or clock.");
      }
      const receipt = await observeReceipt(fixture, grant, reportReceipt ? choseAt : undefined, reportReceipt);
      if (receipt === "conflict") {
        return fail(
          "Current family revocation displayed an observed receipt or deadline inconsistent with the supplied clock."
        );
      }
      if (isNonDecision(status ?? 0) || (status ?? 0) >= 500 || !hasAnswer || receipt === "missing") {
        return inconclusive(
          "The current-family acknowledgement, decoded lifecycle answer, or owner receipt observation was missing."
        );
      }
      if (status !== 200) {
        return inconclusive(
          "The RFC 7009 revocation did not supply an acknowledgement for the observed lifecycle state."
        );
      }
      return pass();
    }
  );

export function supersededRevocationUndecided(status: number | null): boolean {
  return status === null || status >= 500 || isNonDecision(status);
}

const revokeSuperseded = (clientAuthentication: "public" | "confidential") =>
  lifecycleCase(
    "AS-25",
    `P4-superseded-refresh-${clientAuthentication}-authentication`,
    "P4. A superseded refresh token ends its family, but only current client authentication records the new disposition.",
    "protocol-visible",
    async (fixture, query) => {
      if (!(fixture.revokeToken && fixture.exchangeRefresh)) {
        return lifecycleControlGap(
          fixture,
          ["revokeToken", "exchangeRefresh"],
          "No ordinary refresh and revocation endpoints."
        );
      }
      const grant = await fixture.issue({ refresh: true, clientAuthentication });
      if (!grant?.refreshToken || (clientAuthentication === "confidential" && !grant.lifecycleAuthentication)) {
        return notRun(
          reason.fixture(
            "refresh-family-with-ordinary-lifecycle-authentication",
            "No refresh family and ordinary lifecycle authentication for this client mode."
          )
        );
      }
      const rotated = await fixture.exchangeRefresh(grant.refreshToken);
      if (rotated.status !== 200 || !rotated.refreshToken || rotated.refreshToken === grant.refreshToken) {
        return notRun(reason.fixture("rotated-refresh-credential", "No superseded but authentic old refresh token."));
      }
      const live = entry(await query(grant), grant);
      const response = await fixture.revokeToken(grant.refreshToken, "refresh_token", {
        disposition: "delete",
        clientAuthentication,
      });
      if (supersededRevocationUndecided(response)) {
        return inconclusive(
          "The revocation reply did not establish whether the grant ending and disposition were durable."
        );
      }
      const after = entry(await query(grant), grant);
      if (
        response !== 200 ||
        !endedAsAnswered(
          after,
          "revoked",
          clientAuthentication === "public" ? "permitted" : "erase",
          time(live.assessed_at)
        )
      ) {
        return fail(
          "The AS did not distinguish a historical public token from current confidential client authentication."
        );
      }
      return pass();
    }
  );

/**
 * The seams that put the AS between durable retention and the first effect of a revocation (Core 2670, P4 variant).
 * S10-revocation-16 and S10-revocation-17 are also decided here, because only this case reads those seams.
 */
/** The seam that kills the server while a revocation request is inside it (S10-revocation-16 and -17). */
const IN_REQUEST_SEAM =
  "The lifecycle deployment adapter's crashDuringRevocation member: a kill of the server from outside a chosen time after a revocation request reached it, answered or not, with restartAfterRevocationCrash";
const CRASH_SEAMS =
  "The lifecycle deployment adapter's crashAfterRetainingRevocation and restartAfterRevocationCrash members, with revokeToken and ownerReview";
/**
 * Core 2783 states what the AS retains before any effect and the order of its writes. Neither is read from the AS's
 * account: the retry the crash case sends is the same request, so that case alone cannot show what was retained. Two
 * more observations through the ordinary routes do. S10-revocation-17: between the interruption and the retry, the
 * family is not ended without the disposition (it is untouched, or ended with the disposition recorded). S10-revocation-16:
 * a retry that carries another disposition and another reported_at does not replace what the AS retained; the
 * interrupted request finishes with its own disposition and receipt time. Both are samples of one interruption.
 */
const crashRecords = (
  p47: CaseVerdict,
  retention: CaseVerdict,
  ordering: CaseVerdict | CaseVerdictForRecord
): Record<string, CaseVerdict | CaseVerdictForRecord> => ({
  "P4-7": p47,
  "S10-revocation-16": retention,
  "S10-revocation-17": ordering,
});

/** One reason for every record when the case stopped before the variant ran. */
function crashUnverified(detail: string, need: Reason<NeedCode>): CaseVerdict {
  return {
    ...notRun({ ...need, text: detail }),
    byRecord: crashRecords(notRun(need), notRun(need), notRun(need)),
  };
}

/**
 * The crash case's own time limit. It restarts the server about 20 times (the first interruption, the retained-values
 * check and every kill point of two sweeps), and each restart is a whole start of the server.
 */
const CRASH_CASE_LIMIT_MS = 1_500_000;

const crashAndRetry = disruptiveCase(lifecycleCase(
  "AS-44",
  "P4-revocation-completes-after-durable-request-crash",
  "P4. An authenticated delete request interrupted after durable retention completes on retry with the same credential and receipt time.",
  "adapter-observed",
  async (given, read, deployment) => {
    const { fixture, query } = acrossRestarts(given, read);
    if (
      !(
        fixture.revokeToken &&
        fixture.crashAfterRetainingRevocation &&
        fixture.restartAfterRevocationCrash &&
        fixture.ownerReview
      )
    ) {
      return crashUnverified(
        "No controlled process interruption after durable retention and restart.",
        reason.control(
          `lifecycleDeployment.open.${firstUnbound(fixture, [
            "revokeToken",
            "crashAfterRetainingRevocation",
            "restartAfterRevocationCrash",
            "ownerReview",
          ])}`,
          CRASH_SEAMS
        )
      );
    }
    const firstLegAt = Date.now();
    const clock = await restoreStage("clock-step", () => lifecycleClock(fixture));
    const grant = await restoreStage("grant-setup", () => fixture.issue({ refresh: true }));
    if (!(grant?.refreshToken && matches(entry(await restoreStage("product-read", () => query(grant), (value) => value.status), grant), "active", "permitted"))) {
      return crashUnverified(
        "No live family for the retry fixture.",
        reason.fixture("live-refresh-family-for-retry", "A live refresh family for the retry fixture")
      );
    }
    // The owner's chosen time is a moment before the request is sent: the case's own start on the real clock.
    const choseAt = clock.real ? clock.T0 : T0 + HOUR;
    if (!restartStepFits(clock.real ? Math.max(0, clock.T0 + 4 * clock.HOUR - Date.now()) : 0)) {
      return crashUnverified("The time left cannot contain the required wait and restart.",
        reason.fixture("kill-points-within-case-time", "Time for the required wait, restart and its deciding observation"));
    }
    await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
    const request = { disposition: "delete" as const, reportedAt: choseAt };
    await fixture.crashAfterRetainingRevocation();
    if ((await fixture.revokeToken(grant.refreshToken, "refresh_token", request)) !== null) {
      return crashUnverified(
        "The configured interruption did not terminate the request before its response.",
        reason.fixture(
          "interruption-before-revocation-response",
          "An interruption from crashAfterRetainingRevocation that ends the revocation request before its response"
        )
      );
    }
    const firstRecoveryAt = Date.now();
    await advance(fixture, clock, clock.T0 + 4 * clock.HOUR);
    await fixture.restartAfterRevocationCrash();
    const sweepCost = { maxMs: Date.now() - firstRecoveryAt };
    // The state the owner and the client would see between the interruption and the retry: a lifecycle read, no effect.
    // The suite keeps its own record of that reply; S10-revocation-17 is decided on it.
    const { value: beforeResponse, exchanges: beforeExchanges } = await withExchangeLog(() => query(grant));
    const beforeRetry = entry(beforeResponse, grant);
    const { revokeToken } = fixture;
    const { refreshToken } = grant;
    // The retry, the read after it and the owner's receipt decide P4-7; the suite keeps its own record of each reply.
    const { value: retried, exchanges: retryExchanges } = await withExchangeLog(async () => ({
      // A retry whose exchange broke off is sent again: the same request with the same credential is what the case retries.
      retry: await pastBrokenExchange(() => revokeToken(refreshToken, "refresh_token", request)),
      after: await query(grant),
    }));
    const { retry, after } = retried;
    const entryAfter = entry(after, grant);
    const afterExchanges = [...retryExchanges];
    const receipt = await restoreStage("owner-read", () => recordedReceipt(fixture, grant, choseAt, afterExchanges));
    const unfinished =
      retry !== 200 ||
      entryAfter.read_state !== "revoked" ||
      entryAfter.held_data !== "erase" ||
      !objectInstruction(entryAfter) ||
      receipt === "conflict";
    let completed = pass([after.evidence]);
    if (unfinished) {
      completed = fail("Restart lost the authenticated request or retry reset its original receipt clock.", [
        after.evidence,
      ]);
    } else if (receipt === "missing") {
      completed = inconclusive("The owner review recorded no receipt for the grant after the retry.", [after.evidence]);
    }
    const verdict = onRecordedReplies(completed, [afterExchanges]);
    const ordering = onRecordedReplies(
      recordedBeforeEnded(beforeRetry, verdict),
      [beforeExchanges],
      [beforeResponse.evidence]
    );
    sweepCost.maxMs = Math.max(sweepCost.maxMs, Date.now() - firstLegAt);
    const retainedAt = Date.now();
    const retained = restartStepFits(0, sweepCost.maxMs)
      ? await restoreStage("evidence-finalize", () => retainedNotReplaced(fixture, query, clock, request, choseAt))
      : notRun(reason.fixture("kill-points-within-case-time", "Remaining budget for the additional restart and retained receipt"));
    sweepCost.maxMs = Math.max(sweepCost.maxMs, Date.now() - retainedAt);
    // The kills above land after the product answered, so they cannot show the order inside the request; the sweep can.
    const sweep = await inRequestSweep(fixture, query, request, choseAt, sweepCost);
    // The scope arm "including grants already ended" needs a family whose grant had already ended.
    const endedScope = await inRequestEndedSweep(fixture, query, request, choseAt, sweepCost);
    const retention = both(both(retained, sweep.retention), endedScope);
    // Once, after the last deciding reply: the build the answering server reports, against the run's declared build.
    const build = await measureAnsweringBuild(fixture.healthUrl, deployment.declaredBuild);
    const bound = boundToBuild(ordering, build);
    let dispositionOrder = orderIsTheImplementersStatement(bound);
    const id = object(entryAfter.erasure).instruction_id;
    if (bound.outcome === "pass" && fixture.readTerminalOrder && typeof id === "string" &&
        build.comparison.kind === "equal" && !build.comparison.answered.dirty) {
      const scope = {
        grantDigest: terminalGrantDigest(grant.grantId), eventAlias: terminalGrantDigest(id), operation: "client-revocation",
      } as const;
      const readback = await fixture.readTerminalOrder(scope);
      const decision = judgeTerminalOrder(
        readback, { ...scope, build: build.comparison.answered.commit, disposition: "delete" }, "disposition-before-revocation"
      );
      if (decision === "pass") {
        dispositionOrder = {
          ...bound,
          observation: {
            kind: "adapter-observed",
            provenanceNote: "Independent immutable log: matching disposition committed before, or in the same transaction as, revocation on the verified build.",
          },
        };
      }
      if (decision === "fail") dispositionOrder = fail("The independent log showed a mismatched or post-revocation disposition.", bound.evidence);
    }
    return {
      ...boundToBuild(verdict, build),
      byRecord: crashRecords(
        // P4-7 (Core 2670 variant): retention durable before effects is what the in-request kills read; the final reply
        // and receipt alone cannot show it.
        withRevocationStageOutcomes(isolatedControl(boundToBuild(both(verdict, sweep.retention), build)), {
          retry: verdict,
          sweep: sweep.retention,
        }),
        isolatedControl(boundToBuild(retention, build)),
        // The independent log can still fail the order; a pass rests on the kills inside the request.
        dispositionOrder.outcome === "fail"
          ? dispositionOrder
          : isolatedControl(boundToBuild(both(ordering, sweep.ordering), build))
      ),
    };
  },
  { timeLimitMs: CRASH_CASE_LIMIT_MS }
));

/** Report only the existing stage verdicts, not identifiers, wire messages, or timing. */
export function withRevocationStageOutcomes(
  verdict: CaseVerdict,
  stages: { readonly retry: CaseVerdict; readonly sweep: CaseVerdict }
): CaseVerdict {
  if (verdict.outcome !== "not-run" && verdict.outcome !== "inconclusive") return verdict;
  // Name which stage stopped, but copy no stage detail: a stage's reason text can carry what it observed.
  const text = `${verdict.reason.text} Stage outcomes: retry=${stages.retry.outcome}; sweep=${stages.sweep.outcome}.`;
  // Branch on the outcome so each verdict keeps the reason type its kind carries: an inconclusive
  // verdict keeps its rerun reason, a blocked not-run its blocked-by reason and violation, and a
  // plain not-run its need reason. A single spread over the union widens the reason code.
  if (verdict.outcome === "inconclusive") {
    return { ...verdict, reason: { ...verdict.reason, text } };
  }
  if ("violation" in verdict) {
    return { ...verdict, reason: { ...verdict.reason, text } };
  }
  return { ...verdict, reason: { ...verdict.reason, text } };
}

/**
 * S10-revocation-16 and -17 pass only on product provenance for the replies that decide them: the suite holds its own
 * record of those replies (the HTTP exchanges it captured while the case ran), and the server that gave them reports
 * the build the run declares (`boundToBuild`). `deciding` holds one group per deciding observation (each kill point's
 * read after the restart, with the owner review that read its receipt); a pass needs every group recorded, so one
 * recorded reply cannot stand for a sample that has none. Records without them stay not run; they can still show a
 * defect, and a failure carries the same replies as its evidence. `context` replies (the revocation requests) are kept
 * beside them but decide nothing.
 */
function onRecordedReplies(
  verdict: CaseVerdict,
  deciding: readonly (readonly Evidence[])[],
  context: readonly Evidence[] = []
): CaseVerdict {
  const replies = [...deciding.flat(), ...context];
  if (verdict.outcome === "fail") {
    const held = verdict.evidence ?? [];
    return { ...verdict, evidence: [...held, ...replies.filter((reply) => !held.includes(reply))] };
  }
  if (!observedToPass(verdict)) {
    return verdict;
  }
  if (deciding.length === 0 || deciding.some((group) => group.length === 0)) {
    return notRun(
      reason.fixture(
        "recorded-deciding-replies",
        "The suite's own record of the product replies that decide this record, for every deciding observation"
      )
    );
  }
  return { ...verdict, evidence: [...(verdict.evidence ?? []), ...replies] };
}

/** A pass, or a pass on what was observed whose remainder is the implementer's statement: both rest on the same replies. */
const observedToPass = (verdict: CaseVerdict): boolean =>
  verdict.outcome === "pass" || ("observedPass" in verdict && verdict.observedPass === true);

/**
 * The binding of a pass to the product: the build the answering server reports equals the run's declared build. Equal
 * keeps the pass and records the comparison on it; different, absent or only declared by the launcher leaves the record
 * not run with the comparison as the reason. A failure stands whatever the build: the binding only withholds a pass.
 */
export function boundToBuild(verdict: CaseVerdict, build: MeasuredBuild): CaseVerdict {
  if (!observedToPass(verdict)) {
    return verdict;
  }
  const note = comparisonNote(build.comparison);
  const health = build.evidence ? [build.evidence] : [];
  if (build.comparison.kind === "equal") {
    return {
      ...verdict,
      evidence: [...(verdict.evidence ?? []), ...health],
      observation: { kind: "adapter-observed", provenanceNote: note },
    };
  }
  return notRun(
    reason.control(
      build.comparison.kind === "absent" && !build.comparison.declared
        ? "lifecycleDeployment.declaredBuild"
        : "lifecycleDeployment.observationFor.answeringBuild",
      `A build identity reported by the server that gave the deciding replies and equal to the run's declared build. ${note}`
    ),
    health
  );
}

/**
 * S10-revocation-17: before the retry, the interrupted request has either had no effect (the family still reads) or
 * ended the family with the disposition already recorded. Ended with no disposition is the ordering Core 2783 forbids.
 */
function recordedBeforeEnded(beforeRetry: ReturnType<typeof entry>, completed: CaseVerdict): CaseVerdict {
  if (!decodedLifecycle(beforeRetry)) {
    return inconclusive("The lifecycle answer between the interruption and the retry could not be decoded.");
  }
  if (beforeRetry.read_state !== "active" && beforeRetry.held_data !== "erase") {
    return fail(
      "The family was ended by the interrupted revocation request before its delete disposition was recorded: the lifecycle answer between the interruption and the retry read " +
        `${String(beforeRetry.read_state)} with held_data ${String(beforeRetry.held_data)}.`
    );
  }
  return completed.outcome === "pass"
    ? pass(completed.evidence)
    : inconclusive("The interrupted request did not complete on retry, so the order of its effects is not decided.");
}

/**
 * S10-revocation-17 says the AS records the disposition "before, or atomically with" ending the family. The order of two
 * writes inside one request is not shown by any route: the interruption lands after the AS has answered, so both effects
 * are committed when the state is read, and only an interruption between the two writes would show the order. The check
 * above is therefore a durability observation, not a proof of order: it can fail (a family ended without its
 * disposition between the interruption and the retry) but a clean read does not pass the record. The observed pass
 * stays as measured and the order is the implementer's statement: how the two effects are committed (one transaction, or
 * the disposition first), naming the code that does it.
 */
const ORDER_STATEMENT =
  "The AS's account that it records a conveyed disposition before, or atomically with, the refresh-family revocation that carries it, naming how the two effects are committed (one transaction, or the disposition first). The case observed that after the interruption and restart the family was never found ended without its disposition recorded; the interruption lands after the AS answered, so the state read is the final, post-commit one and shows no order between the two writes.";

/** S10-revocation-17, where the kills inside the request do not show the order of its two writes. */
const SWEEP_ORDER_STATEMENT =
  "The AS's account that it records a conveyed disposition before, or atomically with, the refresh-family revocation that carries it, naming how the two effects are committed (one transaction, or the disposition first). The case observed that no kill left the family ended without its disposition recorded; the kills do not show on which side of the commit each one landed.";

/** S10-revocation-16 and P4-7, where no kill landed between the first effect and the answer. */
const RETENTION_STATEMENT =
  "The AS's account that it durably retains the request's complete grant scope, its reported_at and its conveyed disposition before it applies any effect, naming the code that does it (one transaction, or the retained record first). The case observed that every kill left the family untouched or ended with the request's own values, and that they survived a kill once the AS had acknowledged the request; no kill landed between the first effect and that acknowledgement.";

function orderIsTheImplementersStatement(verdict: CaseVerdict): CaseVerdict | CaseVerdictForRecord {
  return verdict.outcome === "pass"
    ? {
        outcome: "not-run",
        reason: reason.input(INPUT.statementList, ORDER_STATEMENT),
        ...(verdict.evidence && { evidence: verdict.evidence }),
        ...(verdict.observation && { observation: verdict.observation }),
        observedPass: true,
      }
    : verdict;
}

/**
 * S10-revocation-16: a second interruption; the retry carries another disposition and another reported_at. A retry may
 * only finish the recorded operation (Core 2783), so the grant must end with the retained delete and the retained receipt
 * time, whether the AS finishes at that retry or refuses it and finishes at the matching one.
 */
async function retainedNotReplaced(
  fixture: LifecycleFixture,
  query: LifecycleQuery,
  clock: Awaited<ReturnType<typeof lifecycleClock>>,
  request: { readonly disposition: "delete"; readonly reportedAt: number },
  choseAt: number
): Promise<CaseVerdict> {
  if (!(fixture.revokeToken && fixture.crashAfterRetainingRevocation && fixture.restartAfterRevocationCrash)) {
    return notRun(reason.control("lifecycleDeployment.open.crashAfterRetainingRevocation", CRASH_SEAMS));
  }
  const grant = await fixture.issue({ refresh: true });
  if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
    return notRun(reason.fixture("live-refresh-family-for-retry", "A live refresh family for the second interruption"));
  }
  await fixture.crashAfterRetainingRevocation();
  if ((await fixture.revokeToken(grant.refreshToken, "refresh_token", request)) !== null) {
    return notRun(
      reason.fixture(
        "interruption-before-revocation-response",
        "An interruption from crashAfterRetainingRevocation that ends the revocation request before its response"
      )
    );
  }
  await fixture.restartAfterRevocationCrash();
  const other = { disposition: "keep" as const, reportedAt: choseAt + clock.HOUR };
  const revokeToken = fixture.revokeToken;
  const refreshToken = grant.refreshToken;
  // The two retries and the read after them decide the record; the suite keeps its own record of each reply.
  const { value: decided, exchanges } = await withExchangeLog(async () => {
    const different = await pastBrokenExchange(() => revokeToken(refreshToken, "refresh_token", other));
    const matching = await pastBrokenExchange(() => revokeToken(refreshToken, "refresh_token", request));
    return { different, matching, after: await query(grant) };
  });
  const deciding = [...exchanges];
  const { different, matching, after } = decided;
  const entryAfter = entry(after, grant);
  if (entryAfter.read_state !== "revoked" && (matching !== 200 || supersededRevocationUndecided(different))) {
    return inconclusive("Neither the retry with other values nor the matching retry finished the interrupted request.");
  }
  const kept = entryAfter.read_state === "revoked" && entryAfter.held_data === "erase" && objectInstruction(entryAfter);
  const receipt = kept ? await recordedReceipt(fixture, grant, choseAt, deciding) : "conflict";
  if (receipt === "missing") {
    return inconclusive("The owner review recorded no receipt for the grant after the retries.", [after.evidence]);
  }
  return onRecordedReplies(
    receipt === "conflict"
      ? fail(
          "A retry carrying another disposition and reported_at replaced what the AS had durably retained: the grant did not end with the retained delete and the retained receipt time.",
          [after.evidence]
        )
      : pass([after.evidence]),
    [deciding]
  );
}

/**
 * The kill points of the in-request sweep, in milliseconds after the revocation request reached the server. Each sample
 * is a fresh family; the server is killed (SIGKILL, from outside) that long after the request was forwarded, answered or
 * not, and started again on the same state.
 */
export const IN_REQUEST_KILL_MS = [0, 2, 5, 10, 20, 40, 80, 160] as const;

/** Most extra kill points the crash case adds between the last untouched kill and the first answered one. */
export const REFINED_POINTS_ROOM = 6;

/** Whether another kill point fits in the case's remaining time (case-time-limit.ts). */
const sweepPointFits = (lastPointMs: number | undefined): boolean => restartStepFits(0, lastPointMs);

/** What one interrupted request left behind, read on the lifecycle route before any retry. */
export interface InRequestSample {
  readonly afterMs: number;
  /** The caller received the product's answer before the kill. */
  readonly answered: boolean;
  /** The kill was placed at the product's own acknowledgement, which it kept from the caller: past the commit, never inside it. */
  readonly atAcknowledgement?: true;
  /** untouched: the family still reads; complete: ended with the request's disposition and receipt time. */
  readonly state: "untouched" | "complete" | "ended-without-disposition" | "ended-with-other-values" | "undecoded";
  readonly detail: string;
  /**
   * Only for ended-without-disposition: whether retries after the restart, the first carrying another disposition and
   * reported_at, ended the grant with the request's own delete and receipt time ("retained"), with other values ("lost"),
   * or neither ("undecided").
   */
  readonly retry?: "retained" | "lost" | "undecided";
}

/** A sample the lifecycle route answered with something the suite could not decode is an error, never a skip. */
function undecodedSample(samples: readonly InRequestSample[]): CaseVerdict | undefined {
  const undecoded = samples.find((sample) => sample.state === "undecoded");
  return (
    undecoded &&
    inconclusive(
      `After a kill ${undecoded.afterMs} ms into the revocation request the lifecycle route answered with no decodable entry for the grant: ${undecoded.detail}.`
    )
  );
}

/** Every kill the sweep took, as the not-run reason records it: the observation that was lacked, named per kill point. */
export function killSampleSummary(samples: readonly InRequestSample[]): string {
  return samples.length === 0
    ? "no kills were taken"
    : samples.map((sample) => `${sample.afterMs} ms ${sample.state} (${sampleEnd(sample)})`).join("; ");
}

const sampleEnd = (sample: InRequestSample): string =>
  sample.atAcknowledgement ? "cut at the acknowledgement" : sample.answered ? "answered" : "cut";

/** A kill that landed while the request was still being worked on, as far as its caller can tell. */
const insideRequest = (sample: InRequestSample): boolean => !(sample.answered || sample.atAcknowledgement);

/**
 * The sweep never found a wrong state, and at least one kill found the request complete, but no kill landed where the record
 * is decided. What was seen is kept as an observed pass and the remainder is the implementer's statement.
 */
function sweepRemainder(samples: readonly InRequestSample[], remainder: string): CaseVerdict {
  return {
    outcome: "not-run",
    reason: reason.input(INPUT.statementList, `${remainder} Kills: ${killSampleSummary(samples)}.`),
    observedPass: true,
  };
}

/**
 * S10-revocation-17 on the sweep. A kill that lands inside the request shows the order of its writes from outside:
 * ended without the disposition is the order Core 2783 forbids. The record is decided only when unanswered kills fell
 * on both sides of the commit (some untouched, some complete), in order of time, so at least one kill landed inside the
 * request. Where a kill found the request complete and none found it split, but they fell on one side only or out of
 * order, the order is the implementer's statement. A kill at the acknowledgement lands on neither side.
 */
export function judgeInRequestOrdering(samples: readonly InRequestSample[]): CaseVerdict {
  const split = samples.find((sample) => sample.state === "ended-without-disposition");
  if (split) {
    return fail(
      `A kill ${split.afterMs} ms into the revocation request left the family ended without its delete disposition: ${split.detail}.`
    );
  }
  const undecoded = undecodedSample(samples);
  if (undecoded) {
    return undecoded;
  }
  // Ended with values other than the request's: the ending is seen but not whether a disposition was recorded first.
  const other = samples.find((sample) => sample.state === "ended-with-other-values");
  if (other) {
    return inconclusive(
      `A kill ${other.afterMs} ms into the revocation request left the family ended with values other than the request's, so whether a disposition was recorded before the ending is not shown: ${other.detail}.`
    );
  }
  const inside = samples.filter(insideRequest);
  const before = inside.filter((sample) => sample.state === "untouched").map((sample) => sample.afterMs);
  const after = inside.filter((sample) => sample.state === "complete").map((sample) => sample.afterMs);
  if (before.length === 0 || after.length === 0) {
    if (samples.some((sample) => sample.state === "complete")) return sweepRemainder(samples, SWEEP_ORDER_STATEMENT);
    return notRun(
      reason.fixture(
        "in-request-kills-straddle-commit",
        `Kills inside the revocation request on both sides of its commit. Of ${samples.length} kills, ${before.length} unanswered left the family untouched and ${after.length} unanswered found it ended with its disposition. Kills: ${killSampleSummary(samples)}.`
      )
    );
  }
  // A later kill found the family untouched after an earlier one found it complete: the requests did not take the same
  // time, so the kills do not show which side of the commit each landed on. No kill found a split, so the order is the
  // implementer's statement, as it is for kills that fell on one side only.
  if (Math.max(...before) > Math.min(...after)) {
    return sweepRemainder(samples, SWEEP_ORDER_STATEMENT);
  }
  // The deciding replies (the lifecycle reads after each restart) are attached as evidence by onRecordedReplies.
  return pass();
}

/**
 * S10-revocation-16 on the sweep. Where an unanswered kill found the family ended, the values the AS retained before
 * that effect must be the request's own: the delete disposition, its erasure instruction and the request's reported_at as
 * the receipt time, read before any retry re-supplies them. A family the kill left ended without its disposition (an
 * effect applied) must still have the disposition and reported_at retained: retries that carry other values must end it
 * with the request's own, or the AS did not retain them before that effect. Where only a kill after the answer, or at the
 * acknowledgement, found the family complete, retention before the effect is the implementer's statement.
 */
export function judgeInRequestRetention(samples: readonly InRequestSample[]): CaseVerdict {
  const wrong = samples.find((sample) => sample.state === "ended-with-other-values");
  if (wrong) {
    return fail(
      `A kill ${wrong.afterMs} ms into the revocation request left the family ended without the request's retained values: ${wrong.detail}.`
    );
  }
  const lost = samples.find((sample) => sample.state === "ended-without-disposition" && sample.retry === "lost");
  if (lost) {
    return fail(
      `A kill ${lost.afterMs} ms into the revocation request left the family ended without its delete disposition, and a retry carrying another disposition and reported_at did not end it with the request's own delete and receipt time, so they were not retained before that effect: ${lost.detail}.`
    );
  }
  const undecoded = undecodedSample(samples);
  if (undecoded) {
    return undecoded;
  }
  const undecided = samples.find(
    (sample) => sample.state === "ended-without-disposition" && sample.retry !== "retained"
  );
  if (undecided) {
    return inconclusive(
      `A kill ${undecided.afterMs} ms into the revocation request left the family ended without its delete disposition, and no retry ended it, so whether the disposition and reported_at were retained is not decided: ${undecided.detail}.`
    );
  }
  // A split whose retry ended with the request's own values also shows an effect with the request already retained.
  const effected = samples.filter(
    (sample) => (insideRequest(sample) && sample.state === "complete") || sample.state === "ended-without-disposition"
  );
  if (effected.length === 0) {
    if (samples.some((sample) => sample.state === "complete")) return sweepRemainder(samples, RETENTION_STATEMENT);
    return notRun(
      reason.fixture(
        "in-request-kill-after-effect",
        `An unanswered kill that found the revocation's effect, so what was retained before it could be read. Kills: ${killSampleSummary(samples)}.`
      )
    );
  }
  // The deciding replies (the lifecycle reads after each restart) are attached as evidence by onRecordedReplies.
  return pass();
}

/** Milliseconds after the request was sent, or the moment its answer arrives, which the kill keeps from the caller. */
type KillPoint = number | "acknowledged";

/**
 * The points a sweep adds once its coarse points are spent, until an unanswered kill found the delete: the milliseconds
 * between the last untouched kill and the first answered one, then the boundary again; and, where the deployment can
 * place it, one kill at the acknowledgement instead of the later rounds, which is past the commit by the AS's own word.
 */
export function pointsAfterCoarse(
  fixture: Pick<LifecycleFixture, "crashAfterRetainingRevocation">,
  samples: readonly InRequestSample[],
  points: readonly KillPoint[],
  round: number
): KillPoint[] {
  if (points.includes("acknowledged") || samples.some((sample) => !sample.answered && sample.state === "complete")) return [];
  if (!fixture.crashAfterRetainingRevocation) return nextKillPoints(samples, round, REFINED_POINTS_ROOM);
  const interior = round === 0 ? refineKillPoints(samples, REFINED_POINTS_ROOM) : [];
  return interior.length > 0 ? interior : ["acknowledged"];
}

/** Once a timed kill came after the answer and found the request complete, the later coarse points could only repeat it. */
function dropPointsPastTheAnswer(points: KillPoint[], index: number, samples: readonly InRequestSample[]): void {
  const last = samples.at(-1);
  if (index < IN_REQUEST_KILL_MS.length && last?.answered && last.state === "complete") points.length = index + 1;
}

async function armKill(fixture: LifecycleFixture, point: KillPoint): Promise<void> {
  if (point === "acknowledged") await fixture.crashAfterRetainingRevocation?.();
  else await fixture.crashDuringRevocation?.(point);
}

async function inRequestSweep(
  fixture: LifecycleFixture,
  query: LifecycleQuery,
  request: { readonly disposition: "delete"; readonly reportedAt: number },
  choseAt: number,
  sweepCost: { maxMs: number }
): Promise<{ readonly ordering: CaseVerdict; readonly retention: CaseVerdict }> {
  const { crashDuringRevocation, restartAfterRevocationCrash, revokeToken } = fixture;
  if (!(crashDuringRevocation && restartAfterRevocationCrash && revokeToken)) {
    const missing = notRun(reason.control("lifecycleDeployment.open.crashDuringRevocation", IN_REQUEST_SEAM));
    return { ordering: missing, retention: missing };
  }
  const samples: InRequestSample[] = [];
  const deciding: Evidence[][] = [];
  const sent: Evidence[] = [];
  let short = false;
  const points: KillPoint[] = [...IN_REQUEST_KILL_MS];
  let round = 0;
  let lastPointMs: number | undefined;
  for (let index = 0; ; index += 1) {
    if (!sweepPointFits(sweepCost.maxMs)) {
      short = true;
      break;
    }
    const pointStartedAt = Date.now();
    if (index === points.length) {
      points.push(...pointsAfterCoarse(fixture, samples, points, round));
      round += 1;
      if (index === points.length) break;
    }
    const point = points[index] as KillPoint;
    let grant = await fixture.issue({ refresh: true });
    // One failed issuance after a restart does not end the sweep: the point is staged once more.
    if (samples.length > 0 && !(grant?.refreshToken && (await reachesStagedState(query, grant, "active")))) {
      grant = await fixture.issue({ refresh: true });
    }
    if (!(grant?.refreshToken && (await reachesStagedState(query, grant, "active")))) {
      // The kills already taken are still judged: a split or wrong sample fails; a pass needs every kill point.
      short = true;
      break;
    }
    await armKill(fixture, point);
    const { refreshToken } = grant;
    const sentAt = Date.now();
    const { value: status, exchanges: revoking } = await withExchangeLog(() =>
      revokeToken(refreshToken, "refresh_token", request)
    );
    const afterMs = point === "acknowledged" ? Date.now() - sentAt : point;
    const atAcknowledgement = point === "acknowledged" && { atAcknowledgement: true as const };
    sent.push(...revoking);
    await restartAfterRevocationCrash();
    const { value: read, exchanges } = await withExchangeLog(() => query(grant));
    const group = sampleGroup(exchanges, deciding);
    const found = entry(read, grant);
    const detail = `read_state ${String(found.read_state)}, held_data ${String(found.held_data)}, ended_at ${String(found.ended_at)} (answer ${status === null ? "cut" : `HTTP ${status}`})`;
    const endedAt = time(found.ended_at);
    if (!decodedLifecycle(found)) {
      samples.push({ afterMs, answered: status !== null, ...atAcknowledgement, state: "undecoded", detail });
    } else if (matches(found, "active", "permitted")) {
      samples.push({ afterMs, answered: status !== null, ...atAcknowledgement, state: "untouched", detail });
    } else if (matches(found, "revoked", "permitted", endedAt)) {
      const retry = await retryAfterSplit(fixture, query, grant, request, choseAt);
      group.push(...retry.exchanges);
      samples.push({
        afterMs,
        answered: status !== null,
        ...atAcknowledgement,
        state: "ended-without-disposition",
        detail,
        retry: retry.outcome,
      });
    } else {
      const erased = matches(found, "revoked", "erase", endedAt);
      samples.push({
        afterMs,
        answered: status !== null,
        ...atAcknowledgement,
        state: erased ? endedState(await recordedReceipt(fixture, grant, choseAt, group)) : "ended-with-other-values",
        detail,
      });
    }
    dropPointsPastTheAnswer(points, index, samples);
    lastPointMs = Date.now() - pointStartedAt;
    sweepCost.maxMs = Math.max(sweepCost.maxMs, lastPointMs);
  }
  const allPoints = (verdict: CaseVerdict): CaseVerdict =>
    short && observedToPass(verdict)
      ? notRun(
          reason.fixture(
            "live-refresh-family-for-sweep",
            `A live refresh family for each kill point; only ${samples.length} of ${points.length} were issued`
          )
        )
      : verdict;
  return {
    ordering: allPoints(onRecordedReplies(judgeInRequestOrdering(samples), deciding, sent)),
    retention: allPoints(onRecordedReplies(judgeInRequestRetention(samples), deciding, sent)),
  };
}

/**
 * One kill point's deciding replies, started with its lifecycle read and added to `deciding`. A read the suite did not
 * record leaves the group empty (later replies join a detached copy), so that sample cannot carry a pass.
 */
function sampleGroup(read: readonly Evidence[], deciding: Evidence[][]): Evidence[] {
  const group = [...read];
  deciding.push(read.length > 0 ? group : []);
  return group;
}

/** An ended grant with the request's delete, by its owner receipt: a receipt the suite recorded no reply for is undecoded. */
function endedState(receipt: "match" | "conflict" | "missing"): InRequestSample["state"] {
  if (receipt === "missing") {
    return "undecoded";
  }
  return receipt === "match" ? "complete" : "ended-with-other-values";
}

/**
 * After a kill left the family ended without its disposition: a retry carrying another disposition and reported_at, then
 * the matching retry, as in retainedNotReplaced. A retry may only finish the recorded operation (Core 2783), so a grant
 * that then ends with the request's delete and receipt time had them retained before the ending; other values were not.
 */
async function retryAfterSplit(
  fixture: LifecycleFixture,
  query: LifecycleQuery,
  grant: LifecycleGrantFixture,
  request: { readonly disposition: "delete"; readonly reportedAt: number },
  choseAt: number
): Promise<{ readonly outcome: "retained" | "lost" | "undecided"; readonly exchanges: readonly Evidence[] }> {
  const { revokeToken } = fixture;
  const refreshToken = grant.refreshToken;
  if (!(revokeToken && refreshToken)) {
    return { outcome: "undecided", exchanges: [] };
  }
  const other = { disposition: "keep" as const, reportedAt: choseAt + HOUR };
  const { value: decided, exchanges } = await withExchangeLog(async () => {
    const different = await pastBrokenExchange(() => revokeToken(refreshToken, "refresh_token", other));
    const matching = await pastBrokenExchange(() => revokeToken(refreshToken, "refresh_token", request));
    return { different, matching, after: await query(grant) };
  });
  const log = [...exchanges];
  const found = entry(decided.after, grant);
  if (exchanges.length === 0 || !decodedLifecycle(found)) {
    return { outcome: "undecided", exchanges: log };
  }
  const erased = matches(found, "revoked", "erase", time(found.ended_at));
  const receipt = erased ? await recordedReceipt(fixture, grant, choseAt, log) : "conflict";
  if (receipt === "missing") {
    return { outcome: "undecided", exchanges: log };
  }
  if (receipt === "match") {
    return { outcome: "retained", exchanges: log };
  }
  // Other values are a loss only once the AS accepted a retry: a refused or unanswered retry finished nothing, so what
  // the grant reads after it does not show what was retained.
  return { outcome: decided.different === 200 || decided.matching === 200 ? "lost" : "undecided", exchanges: log };
}

/**
 * S10-revocation-16, the scope arm "including grants already ended" (Core 2783, with Core 2785: a recorded delete creates
 * an instruction for every grant in scope and keeps an ended grant's read_state and ended_at). Each sample is a fresh
 * family whose grant the owner already ended with keep; the family's client then revokes it with the delete under the same
 * in-request kill. The disposition is recorded only with current client authentication, and only a confidential client
 * still has it for an ended grant (Core 2785), so the sample uses that client. An unanswered kill that found the delete on
 * the ended grant shows that grant inside the scope the AS made durable before it answered; any other change (a new
 * ending, an erase without its instruction, another receipt time) fails.
 */
export function judgeInRequestEndedScope(samples: readonly InRequestSample[]): CaseVerdict {
  const wrong = samples.find((sample) => sample.state === "ended-with-other-values");
  if (wrong) {
    return fail(
      `A kill ${wrong.afterMs} ms into a revocation whose scope held an already-ended or consumed grant left that grant with values other than its own state and the request's delete: ${wrong.detail}.`
    );
  }
  const undecoded = undecodedSample(samples);
  if (undecoded) {
    return undecoded;
  }
  const effected = samples.filter((sample) => !sample.answered && sample.state === "complete");
  if (effected.length === 0) {
    return notRun(
      reason.fixture(
        "in-request-kill-after-effect-ended-grant",
        `An unanswered kill that found the request's delete on the already-ended or consumed grant in its scope. Kills: ${killSampleSummary(samples)}.`
      )
    );
  }
  // The deciding replies (the lifecycle reads after each restart) are attached as evidence by onRecordedReplies.
  return pass();
}

/**
 * A sweep that could not take every kill point still judges the kills it took: a split or wrong sample fails, while a
 * pass needs every point, so it reads as the missing input instead.
 */
function shortSweep(
  samples: readonly InRequestSample[],
  deciding: readonly (readonly Evidence[])[],
  sent: readonly Evidence[],
  judge: (taken: readonly InRequestSample[]) => CaseVerdict,
  missing: CaseVerdict
): CaseVerdict {
  if (samples.length === 0) {
    return missing;
  }
  const verdict = onRecordedReplies(judge(samples), deciding, sent);
  return verdict.outcome === "pass" ? missing : verdict;
}

async function inRequestEndedSweep(
  fixture: LifecycleFixture,
  query: LifecycleQuery,
  request: { readonly disposition: "delete"; readonly reportedAt: number },
  choseAt: number,
  sweepCost: { maxMs: number }
): Promise<CaseVerdict> {
  const { crashDuringRevocation, restartAfterRevocationCrash, revokeToken } = fixture;
  if (!(crashDuringRevocation && restartAfterRevocationCrash && revokeToken)) {
    return notRun(reason.control("lifecycleDeployment.open.crashDuringRevocation", IN_REQUEST_SEAM));
  }
  const confidential = { ...request, clientAuthentication: "confidential" as const };
  const samples: InRequestSample[] = [];
  const deciding: Evidence[][] = [];
  const sent: Evidence[] = [];
  const points: KillPoint[] = [...IN_REQUEST_KILL_MS];
  let round = 0;
  let lastPointMs: number | undefined;
  for (let index = 0; ; index += 1) {
    if (!sweepPointFits(sweepCost.maxMs)) {
      return shortSweep(
        samples,
        deciding,
        sent,
        judgeInRequestEndedScope,
        notRun(
          reason.fixture(
            "kill-points-within-case-time",
            `Every kill point of the sweep within the case's time limit; ${samples.length} were taken before another restart could not finish in time (the last point took ${Math.round((lastPointMs ?? 0) / 1000)} s, ${Math.round((caseTimeLeftMs() ?? 0) / 1000)} s of the case were left)`
          )
        )
      );
    }
    const pointStartedAt = Date.now();
    if (index === points.length) {
      // As in the crash case.
      points.push(...pointsAfterCoarse(fixture, samples, points, round));
      round += 1;
      if (index === points.length) break;
    }
    const point = points[index] as KillPoint;
    const grant = await fixture.issue({ refresh: true, clientAuthentication: "confidential" });
    if (!(grant?.refreshToken && grant.lifecycleAuthentication)) {
      return shortSweep(
        samples,
        deciding,
        sent,
        judgeInRequestEndedScope,
        notRun(
          reason.fixture(
            "confidential-refresh-family-for-ended-sweep",
            "A refresh family of a confidential client with ordinary lifecycle authentication, for each kill point"
          )
        )
      );
    }
    const ending = await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    const ended = entry(await query(grant), grant);
    const endedAt = time(ended.ended_at);
    if (!(ending.acknowledged && Number.isFinite(endedAt) && matches(ended, "revoked", "permitted", endedAt))) {
      return shortSweep(
        samples,
        deciding,
        sent,
        judgeInRequestEndedScope,
        notRun(
          reason.fixture(
            "owner-ended-grant-with-keep",
            "A grant the owner ended with keep before its family is revoked"
          )
        )
      );
    }
    await armKill(fixture, point);
    const { refreshToken } = grant;
    const sentAt = Date.now();
    const { value: status, exchanges: revoking } = await withExchangeLog(() =>
      revokeToken(refreshToken, "refresh_token", confidential)
    );
    const afterMs = point === "acknowledged" ? Date.now() - sentAt : point;
    const atAcknowledgement = point === "acknowledged" && { atAcknowledgement: true as const };
    sent.push(...revoking);
    await restartAfterRevocationCrash();
    const { value: read, exchanges } = await withExchangeLog(() => query(grant));
    const group = sampleGroup(exchanges, deciding);
    const found = entry(read, grant);
    const detail = `read_state ${String(found.read_state)}, held_data ${String(found.held_data)}, ended_at ${String(found.ended_at)} against the owner's ending ${new Date(endedAt).toISOString()} (answer ${status === null ? "cut" : `HTTP ${status}`})`;
    let state: InRequestSample["state"];
    if (!decodedLifecycle(found)) {
      state = "undecoded";
    } else if (matches(found, "revoked", "permitted", endedAt)) {
      state = "untouched";
    } else {
      state = matches(found, "revoked", "erase", endedAt)
        ? endedState(await recordedReceipt(fixture, grant, choseAt, group))
        : "ended-with-other-values";
    }
    samples.push({ afterMs, answered: status !== null, ...atAcknowledgement, state, detail });
    dropPointsPastTheAnswer(points, index, samples);
    lastPointMs = Date.now() - pointStartedAt;
    sweepCost.maxMs = Math.max(sweepCost.maxMs, lastPointMs);
  }
  return onRecordedReplies(judgeInRequestEndedScope(samples), deciding, sent);
}

/**
 * The access-token lifetime the consumed-grant sweep asks for. The case waits for the last token's end in real time, so the
 * lifetime stays under the harness's longest real wait (120 s) with room for the margin the case adds.
 */
export const CONSUMED_TOKEN_SECONDS = 100;

/**
 * Grants the consumed-grant sweep issues: one per kill point of the in-request sweep, and the rest for kills between the
 * last kill that found the grant untouched and the first one answered, where the request's commit lies, taken again
 * round by round (`nextKillPoints`). A consumed grant's revocation is one short write, so the coarse points can all land
 * before it or after the answer.
 */
export const CONSUMED_GRANTS = 16;

/**
 * The consumed-grant sweep's own time limit. Each of its nine kills costs a whole start of the server (over 90 s on a
 * product that starts several processes), after one real wait for the windows to close; the generic limit has room for one.
 */
const CONSUMED_SWEEP_LIMIT_MS = 1_200_000;

/** Kill points strictly between the latest untouched kill and the earliest answered complete kill, 1 ms apart. */
export function refineKillPoints(samples: readonly InRequestSample[], room: number): number[] {
  if (samples.some((sample) => !sample.answered && sample.state === "complete")) return [];
  const before = samples.filter((sample) => sample.state === "untouched").map((sample) => sample.afterMs);
  const after = samples
    .filter((sample) => sample.answered && sample.state === "complete")
    .map((sample) => sample.afterMs);
  if (before.length === 0 || after.length === 0) return [];
  const points: number[] = [];
  for (let at = Math.max(...before) + 1; at < Math.min(...after) && points.length < room; at += 1) points.push(at);
  return points;
}

/** Most times the sweeps take the boundary again once the kills 1 ms apart have found no unanswered kill that saw the delete. */
const BOUNDARY_ROUNDS = 4;

/**
 * The kill points a sweep adds after its coarse points, round by round, until an unanswered kill found the request's
 * delete. Round 0 is `refineKillPoints`: the milliseconds between the latest untouched kill and the earliest answered
 * one. The request's commit and its answer can lie less than a millisecond apart, and a kill lands later than asked by
 * however long the host's timers run late, so a pass over those milliseconds can miss the gap on a busy machine. Each
 * later round takes the boundary again, both bounds included: the same request on a fresh grant, killed at the same
 * nominal times, meets a different delay. A kill that never lands between the commit and the answer adds nothing, so the
 * rounds end when one does or after `BOUNDARY_ROUNDS`; the verdict still rests only on a kill that found the delete.
 */
export function nextKillPoints(samples: readonly InRequestSample[], round: number, room: number): number[] {
  if (round >= BOUNDARY_ROUNDS) return [];
  if (round === 0) {
    const interior = refineKillPoints(samples, room);
    if (interior.length > 0) return interior;
  }
  if (samples.some((sample) => !sample.answered && sample.state === "complete")) return [];
  const before = samples.filter((sample) => sample.state === "untouched").map((sample) => sample.afterMs);
  const after = samples
    .filter((sample) => sample.answered && sample.state === "complete")
    .map((sample) => sample.afterMs);
  if (before.length === 0 || after.length === 0) return [];
  const points: number[] = [];
  for (let at = Math.max(...before); at <= Math.min(...after) && points.length < room; at += 1) points.push(at);
  return points;
}

/**
 * S10-revocation-16, the scope arm "including grants already ... consumed" (Core 2783, 2785). A consumed single-use grant
 * has no refresh family, so the revocation that carries its disposition is its access token's, sent once its window has
 * closed. Only current client authentication records a disposition, and only a confidential client still has it for a
 * consumed grant (Core 2785), so the grants are that client's. Each grant is revoked with delete under one kill of the
 * in-request sweep, and one more under a kill at the acknowledgement when no timed kill found the delete. Before any retry the grant must read as it did (untouched) or carry the request's delete, its
 * instruction and the request's receipt time (complete); a grant whose state changed without them fails.
 */
const consumedScopeInRequest = disruptiveCase(lifecycleCase(
  "AS-44",
  "P4-consumed-grant-delete-survives-in-request-kill",
  "P4. A delete revocation of a consumed grant's token, killed inside the request, leaves the grant untouched or with the request's delete, instruction and receipt time.",
  "adapter-observed",
  async (given, read, deployment) =>
    asRetentionRecord(
      await (async () => {
        const { fixture, query } = acrossRestarts(given, read);
        const { crashDuringRevocation, crashAfterRetainingRevocation, restartAfterRevocationCrash, revokeToken } = fixture;
        if (!(crashDuringRevocation && restartAfterRevocationCrash && revokeToken && fixture.ownerReview)) {
          return notRun(reason.control("lifecycleDeployment.open.crashDuringRevocation", IN_REQUEST_SEAM));
        }
        // Every grant is issued first, so one real wait closes every window.
        // With a kill placed at the acknowledgement, that one kill lands after the commit, so no refined point is needed.
        const wanted = crashAfterRetainingRevocation ? IN_REQUEST_KILL_MS.length + 1 : CONSUMED_GRANTS;
        const grants: LifecycleGrantFixture[] = [];
        let issuanceMs = 0;
        for (let issued = 0; issued < wanted; issued += 1) {
          // Hold a real expiry wait and a whole boot in reserve during setup, before a kill is armed.
          if (!restartStepFits(CONSUMED_TOKEN_SECONDS * 1000 + issuanceMs)) break;
          const began = Date.now();
          const grant = await fixture.issue({ accessMode: "single_use", clientAuthentication: "confidential" });
          issuanceMs = Math.max(issuanceMs, Date.now() - began);
          if (!grant?.lifecycleAuthentication) {
            return notRun(
              reason.fixture(
                "confidential-single-use-grant-for-consumed-sweep",
                "A single-use grant of a confidential client with ordinary lifecycle authentication, for each kill point"
              )
            );
          }
          grants.push(grant);
        }
        if (grants.length === 0) {
          return notRun(reason.fixture("kill-points-within-case-time", "Time to stage a grant, wait for expiry and observe at least one restart"));
        }
        const closesAt = Math.max(...grants.map(({ tokenExpiresAt }) => tokenExpiresAt));
        if (!restartStepFits(Math.max(0, closesAt + 1000 - Date.now()))) {
          return notRun(reason.fixture("kill-points-within-case-time", "Time remaining for expiry and one verified restart"));
        }
        if (closesAt - Date.now() > longestCaseWaitMs()) {
          return missingLifetime(
            "accessTokenSeconds",
            `the single-use access tokens last until ${new Date(closesAt).toISOString()}, longer than the real wait this case may take`
          );
        }
        // The kills below restart the server, and its windows must still be closed on the clock it then reads.
        await fixture.advanceTo(closesAt + 1000, { acrossRestarts: true });
        const choseAt = Date.now();
        const request = {
          disposition: "delete" as const,
          reportedAt: choseAt,
          clientAuthentication: "confidential" as const,
        };
        const samples: InRequestSample[] = [];
        const deciding: Evidence[][] = [];
        const sent: Evidence[] = [];
        const points: (number | "acknowledged")[] = [...IN_REQUEST_KILL_MS];
        let round = 0;
        let lastPointMs: number | undefined;
        for (let index = 0; index < grants.length; index += 1) {
          if (!sweepPointFits(lastPointMs)) {
            return isolatedControl(
              shortSweep(
                samples,
                deciding,
                sent,
                judgeInRequestEndedScope,
                notRun(
                  reason.fixture(
                    "kill-points-within-case-time",
                    `Every kill point of the sweep within the case's time limit; ${samples.length} were taken before another restart could not finish in time (the last point took ${Math.round((lastPointMs ?? 0) / 1000)} s, ${Math.round((caseTimeLeftMs() ?? 0) / 1000)} s of the case were left)`
                  )
                )
              )
            );
          }
          const pointStartedAt = Date.now();
          if (index === points.length) {
            if (samples.some((sample) => !sample.answered && sample.state === "complete")) break;
            // The coarse points are spent. A server killed as it acknowledges, its answer kept from the caller, is past
            // the commit by its own word. Without that seam: add points where the commit lies, then the boundary again,
            // until an unanswered kill found the delete or the grants are used.
            if (crashAfterRetainingRevocation) {
              if (points.includes("acknowledged")) break;
              points.push("acknowledged");
            } else {
              points.push(...nextKillPoints(samples, round, grants.length - index));
              round += 1;
              if (index === points.length) break;
            }
          }
          const point = points[index] as number | "acknowledged";
          const grant = grants[index] as LifecycleGrantFixture;
          if (!(await reachesStagedState(query, grant, "window_closed"))) {
            return isolatedControl(
              shortSweep(
                samples,
                deciding,
                sent,
                judgeInRequestEndedScope,
                notRun(
                  reason.fixture(
                    "consumed-single-use-grant",
                    "The single-use grant did not demonstrate consumption and read-window closure."
                  )
                )
              )
            );
          }
          if (point === "acknowledged") await crashAfterRetainingRevocation?.();
          else await crashDuringRevocation(point);
          const sentAt = Date.now();
          const { value: status, exchanges: revoking } = await withExchangeLog(() =>
            revokeToken(grant.accessToken, "access_token", request)
          );
          sent.push(...revoking);
          const afterMs = point === "acknowledged" ? Date.now() - sentAt : point;
          const atAcknowledgement = point === "acknowledged" && { atAcknowledgement: true as const };
          await restartAfterRevocationCrash();
          const { value: read, exchanges } = await withExchangeLog(() => query(grant));
          const group = sampleGroup(exchanges, deciding);
          const found = entry(read, grant);
          const detail = `read_state ${String(found.read_state)}, held_data ${String(found.held_data)}, ended_at ${String(found.ended_at)} (answer ${status === null ? "cut" : `HTTP ${status}`})`;
          let state: InRequestSample["state"];
          if (!decodedLifecycle(found)) {
            state = "undecoded";
          } else if (matches(found, "window_closed", "permitted")) {
            state = "untouched";
          } else {
            // Ending the consumed grant is the revocation's own effect (Core 2777), so it may read revoked or still closed.
            const endedOrClosed =
              matches(found, "window_closed", "erase") || matches(found, "revoked", "erase", time(found.ended_at));
            state = endedOrClosed
              ? endedState(await recordedReceipt(fixture, grant, choseAt, group))
              : "ended-with-other-values";
          }
          samples.push({ afterMs, answered: status !== null, ...atAcknowledgement, state, detail });
          lastPointMs = Math.max(lastPointMs ?? 0, Date.now() - pointStartedAt);
        }
        const build = await measureAnsweringBuild(fixture.healthUrl, deployment.declaredBuild);
        const verdict = grants.length < wanted && samples.length < IN_REQUEST_KILL_MS.length
          ? shortSweep(samples, deciding, sent, judgeInRequestEndedScope,
              notRun(reason.fixture("kill-points-within-case-time", `The budget left ${samples.length} sampled kill points; the remaining coarse points were not run.`)))
          : onRecordedReplies(judgeInRequestEndedScope(samples), deciding, sent);
        return isolatedControl(boundToBuild(verdict, build));
      })()
    ),
  { lifetimes: { accessTokenSeconds: CONSUMED_TOKEN_SECONDS }, timeLimitMs: CONSUMED_SWEEP_LIMIT_MS }
));

/** The consumed-grant case decides only S10-revocation-16, so its verdict is that record's, as crashRecords names it. */
function asRetentionRecord(verdict: CaseVerdict): CaseVerdict {
  return { ...verdict, byRecord: { "S10-revocation-16": verdict } };
}

/**
 * Fail first, then any verdict that observed no pass, then a pass whose remainder is the implementer's statement, else one
 * pass. The last two carry both evidences.
 */
export function both(first: CaseVerdict, second: CaseVerdict): CaseVerdict {
  if (first.outcome === "fail") return first;
  if (second.outcome === "fail") return second;
  if (!observedToPass(first)) return first;
  if (!observedToPass(second)) return second;
  const observation = second.observation ?? first.observation;
  const held = first.outcome === "pass" ? second : first;
  return { ...held, evidence: [...(first.evidence ?? []), ...(second.evidence ?? [])], ...(observation && { observation }) };
}

const ISOLATED_CONTROL =
  "Isolated control: a throwaway server killed (SIGKILL) from outside its process during and after the revocation request, then started again on the same state; no clock moved.";

/** The label every record this case decides carries on a pass: its evidence comes from kills made from outside. */
function isolatedControl(verdict: CaseVerdict): CaseVerdict {
  if (!observedToPass(verdict)) {
    return verdict;
  }
  const note = verdict.observation?.provenanceNote;
  return {
    ...verdict,
    observation: { kind: "adapter-observed", provenanceNote: note ? `${ISOLATED_CONTROL} ${note}` : ISOLATED_CONTROL },
  };
}

function objectInstruction(entryResult: Readonly<Record<string, unknown>>): boolean {
  return typeof entryResult.erasure === "object" && entryResult.erasure !== null;
}

const durableFamilyRevocation = disruptiveCase(lifecycleCase(
  "AS-44",
  "P4-family-delete-survives-takeover-and-reopen",
  "The AS keeps an acknowledged family revocation, its original erasure instruction and the owner's receipt through replica takeover and durable restart.",
  "adapter-observed",
  async (fixture, query, deployment, _metadata, _adapter, capture) => {
    const absent = await replicaAbsent(fixture, deployment, capture);
    if (absent) {
      return absent;
    }
    if (
      !(
        fixture.revokeToken &&
        fixture.introspect &&
        fixture.ownerReview &&
        fixture.restartFromDurableHistory &&
        fixture.freezeLifecycleReplica &&
        fixture.servingInstance
      )
    ) {
      return lifecycleControlGap(
        fixture,
        [
          "revokeToken",
          "introspect",
          "ownerReview",
          "restartFromDurableHistory",
          "freezeLifecycleReplica",
          "servingInstance",
        ],
        "No disposable replica, durable reopen, AS introspection and owner receipt controls."
      );
    }
    const terms = { refresh: true, expiresAt: T0 + DAY, tokenExpiresAt: T0 + DAY };
    const grant = await fixture.issue(terms);
    const sibling = await fixture.issue(terms);
    if (
      !(
        grant?.refreshToken &&
        sibling?.refreshToken &&
        Math.min(grant.expiresAt, grant.tokenExpiresAt, sibling.expiresAt, sibling.tokenExpiresAt) > T0 + 4 * HOUR &&
        grant.grantId !== sibling.grantId &&
        grant.refreshToken !== sibling.refreshToken &&
        grant.accessToken !== sibling.accessToken &&
        object(await fixture.introspect(grant.accessToken)).active === true &&
        object(await fixture.introspect(sibling.accessToken)).active === true
      )
    ) {
      return notRun(
        reason.fixture("independent-active-refresh-families", "No two independently active families before revocation.")
      );
    }
    const reportedAt = T0 + HOUR;
    const endedAt = T0 + 2 * HOUR;
    await fixture.advanceTo(endedAt);
    if (
      (await fixture.revokeToken(grant.refreshToken, "refresh_token", { disposition: "delete", reportedAt })) !== 200
    ) {
      return notRun(
        reason.fixture("acknowledged-family-deletion", "No acknowledged family deletion to follow across takeover.")
      );
    }
    const introspect = (token: string) => recorded(fixture, async () => fixture.introspect?.(token));
    let originalInstruction: ReturnType<typeof object> | undefined;
    const observeStage = async (stage: string) => {
      const stateResponse = await query(grant);
      const after = entry(stateResponse, grant);
      const hasState = decodedLifecycle(after);
      if (hasState && !matches(after, "revoked", "erase", endedAt)) {
        return fail(`${stage} contained a conflicting lifecycle state or clock.`);
      }
      if (hasState) {
        const instruction = object(after.erasure);
        if (
          originalInstruction &&
          !["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
            (key) => instruction[key] === originalInstruction?.[key]
          )
        ) {
          return fail(`${stage} changed the recorded erasure instruction.`);
        }
        originalInstruction ??= instruction;
      }
      const receipt = await observeReceipt(fixture, grant, reportedAt);
      if (receipt === "conflict") {
        return fail(`${stage} displayed a conflicting owner receipt.`);
      }
      const primaryReply = await introspect(grant.accessToken);
      const primary = object(primaryReply.value).active;
      if (primary === true) {
        return fail(`${stage} reported the revoked family active.`);
      }
      const independentReply = await introspect(sibling.accessToken);
      const independent = object(independentReply.value).active;
      if (independent === false) {
        return fail(`${stage} reported the independent family inactive.`);
      }
      const missing: string[] = [];
      if (!hasState) {
        missing.push("decoded lifecycle state");
      }
      if (receipt === "missing") {
        missing.push("owner receipt display");
      }
      if (primary !== false || independent !== true) {
        missing.push("decoded family introspection");
      }
      return missing.length
        ? notRun(reason.input("capability:separated-topology", `${stage} missing ${missing.join(", ")}.`))
        : pass([stateResponse.evidence, ...primaryReply.exchanges, ...independentReply.exchanges]);
    };
    const initial = await observeStage("Acknowledged revocation");
    if (initial.outcome === "fail") {
      return initial;
    }
    const replica = await fixture.freezeLifecycleReplica();
    if (!(await observedTakeover(fixture, replica))) {
      return notRun(
        reason.fixture("observed-intact-replica-takeover", "No observed change of serving AS to the intact replica.")
      );
    }
    await fixture.advanceTo(endedAt + HOUR);
    const takeover = await observeStage("Replica takeover");
    if (takeover.outcome === "fail") {
      return takeover;
    }
    await fixture.restartFromDurableHistory();
    const reopened = await fixture.servingInstance();
    if (!(reopened?.trim() && reopened !== replica.instanceId)) {
      return notRun(
        reason.fixture(
          "new-serving-process-after-durable-reopen",
          "No observed new serving process after the durable reopen."
        )
      );
    }
    await fixture.advanceTo(endedAt + 2 * HOUR);
    const reopen = await observeStage("Durable reopen");
    return reopen.outcome === "fail"
      ? reopen
      : ([initial, takeover, reopen].find((stage) => stage.outcome !== "pass") ??
          pass(
            [initial, takeover, reopen].flatMap((stage) => (stage.outcome === "pass" ? (stage.evidence ?? []) : []))
          ));
  }
));

export const LIFECYCLE_REVOCATION_CASES = [
  revokeCurrent(true),
  revokeCurrent(false),
  revokeSuperseded("public"),
  revokeSuperseded("confidential"),
  crashAndRetry,
  consumedScopeInRequest,
  durableFamilyRevocation,
] as const;
