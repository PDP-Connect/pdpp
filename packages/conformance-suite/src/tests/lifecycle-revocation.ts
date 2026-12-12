// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { MeasuredBuild } from "../harness/answering-build.ts";
import { answeringProcessTie, comparisonNote, measureAnsweringBuild, readHealth } from "../harness/answering-build.ts";
import { exchangeOrigin, withExchangeLog } from "../harness/case-exchanges.ts";
import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { CaseVerdictForRecord, Evidence } from "../report/result.ts";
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

async function receiptMatches(fixture: LifecycleFixture, grant: LifecycleGrantFixture, expected?: number) {
  return (await observeReceipt(fixture, grant, expected)) === "match";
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
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Revocation, lifecycle answer and owner receipt are one ordered protocol observation and stay local to the case.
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
        return inconclusive("The revocation reply did not establish whether the grant ending and disposition were durable.");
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

const crashAndRetry = lifecycleCase(
  "AS-44",
  "P4-revocation-completes-after-durable-request-crash",
  "P4. An authenticated delete request interrupted after durable retention completes on retry with the same credential and receipt time.",
  "adapter-observed",
  async (fixture, query, deployment) => {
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
    const clock = await lifecycleClock(fixture);
    const grant = await fixture.issue({ refresh: true });
    if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
      return crashUnverified(
        "No live family for the retry fixture.",
        reason.fixture("live-refresh-family-for-retry", "A live refresh family for the retry fixture")
      );
    }
    // The owner's chosen time is a moment before the request is sent: the case's own start on the real clock.
    const choseAt = clock.real ? clock.T0 : T0 + HOUR;
    await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
    const request = { disposition: "delete" as const, reportedAt: choseAt };
    // The process that answers before the interruption, read so a later health reply can be tied to a restart.
    const beforeCrash = await readHealth(fixture.healthUrl);
    await fixture.crashAfterRetainingRevocation();
    const interruptedAt = Date.now();
    if ((await fixture.revokeToken(grant.refreshToken, "refresh_token", request)) !== null) {
      return crashUnverified(
        "The configured interruption did not terminate the request before its response.",
        reason.fixture(
          "interruption-before-revocation-response",
          "An interruption from crashAfterRetainingRevocation that ends the revocation request before its response"
        )
      );
    }
    await advance(fixture, clock, clock.T0 + 4 * clock.HOUR);
    await fixture.restartAfterRevocationCrash();
    // The state the owner and the client would see between the interruption and the retry: a lifecycle read, no effect.
    // The suite keeps its own record of that reply; S10-revocation-17 is decided on it.
    const { value: beforeResponse, exchanges: beforeExchanges } = await withExchangeLog(() => query(grant));
    // The process that gave that reply: read now, before anything else can restart it.
    const afterRestart = await readHealth(fixture.healthUrl);
    const beforeRetry = entry(beforeResponse, grant);
    const retry = await fixture.revokeToken(grant.refreshToken, "refresh_token", request);
    const after = await query(grant);
    const entryAfter = entry(after, grant);
    const verdict =
      retry !== 200 ||
      entryAfter.read_state !== "revoked" ||
      entryAfter.held_data !== "erase" ||
      !objectInstruction(entryAfter) ||
      !(await receiptMatches(fixture, grant, choseAt))
        ? fail("Restart lost the authenticated request or retry reset its original receipt clock.", [after.evidence])
        : pass([after.evidence]);
    const ordering = onRecordedReplies(recordedBeforeEnded(beforeRetry, verdict), beforeExchanges, beforeResponse.evidence);
    const retention = await retainedNotReplaced(fixture, query, clock, request, choseAt);
    // Once, after the last deciding reply: the build the answering server reports, against the run's declared build.
    const build = await measureAnsweringBuild(fixture.healthUrl, deployment.declaredBuild);
    const orderingTie = answeringProcessTie({
      decidingOrigins: beforeExchanges.map(exchangeOrigin),
      before: beforeCrash?.reading,
      after: afterRestart?.reading,
      interruptedAt,
    });
    const retentionTie = retention.restart
      ? answeringProcessTie({
          decidingOrigins: retention.restart.deciding.map(exchangeOrigin),
          before: afterRestart?.reading,
          after: build.reading,
          interruptedAt: retention.restart.interruptedAt,
        })
      : undefined;
    const health = (...reads: ({ readonly evidence: Evidence } | undefined)[]) =>
      reads.flatMap((read) => (read ? [read.evidence] : []));
    return {
      ...verdict,
      byRecord: crashRecords(
        verdict,
        boundToBuild(retention.verdict, build, retentionTie, health(afterRestart)),
        orderIsTheImplementersStatement(boundToBuild(ordering, build, orderingTie, health(beforeCrash, afterRestart)))
      ),
    };
  }
);

/**
 * S10-revocation-16 and -17 pass only on product provenance for the replies that decide them: the suite holds its own
 * record of those replies (the HTTP exchanges it captured while the case ran), and the server that gave them reports
 * the build the run declares (`boundToBuild`). Records without either stay not run; they can still show a defect. The
 * deciding replies are kept as the pass's evidence.
 */
function onRecordedReplies(verdict: CaseVerdict, recorded: readonly Evidence[], read?: Evidence): CaseVerdict {
  if (verdict.outcome !== "pass") {
    return verdict;
  }
  if (recorded.length === 0) {
    return notRun(
      reason.fixture(
        "recorded-deciding-replies",
        "The suite's own record of the product replies that decide this record"
      )
    );
  }
  return pass([...(verdict.evidence ?? []), ...recorded, ...(read ? [read] : [])]);
}

/**
 * The binding of a pass to the product: the build the answering server reports equals the run's declared build, and
 * the health replies describe the process that gave the deciding replies (`answeringProcessTie`: same origin, same
 * server key, a process started after the interruption). Equal and tied keeps the pass and records the comparison on
 * it; otherwise the record is not run with the reason, the build comparison's first. A failure stands whatever the
 * build: the binding only withholds a pass. `earlier` is the health exchanges read before the last one, kept with it.
 */
function boundToBuild(
  verdict: CaseVerdict,
  build: MeasuredBuild,
  untied: string | undefined,
  earlier: readonly Evidence[]
): CaseVerdict {
  if (verdict.outcome !== "pass") {
    return verdict;
  }
  const note = comparisonNote(build.comparison);
  const health = [...earlier, ...(build.evidence ? [build.evidence] : [])];
  if (build.comparison.kind === "equal" && untied !== undefined) {
    return notRun(
      reason.control(
        "lifecycleDeployment.observationFor.answeringBuild",
        `A health reply from the process that gave the deciding replies, read on their origin before and after the interruption. ${untied}`
      ),
      health
    );
  }
  if (build.comparison.kind === "equal") {
    return {
      outcome: "pass",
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
  query: Parameters<Parameters<typeof lifecycleCase>[4]>[1],
  clock: Awaited<ReturnType<typeof lifecycleClock>>,
  request: { readonly disposition: "delete"; readonly reportedAt: number },
  choseAt: number
): Promise<{
  readonly verdict: CaseVerdict;
  /** When the second interruption was made and the exchanges that decided the record after it. */
  readonly restart?: { readonly interruptedAt: number; readonly deciding: readonly Evidence[] };
}> {
  if (!(fixture.revokeToken && fixture.crashAfterRetainingRevocation && fixture.restartAfterRevocationCrash)) {
    return { verdict: notRun(reason.control("lifecycleDeployment.open.crashAfterRetainingRevocation", CRASH_SEAMS)) };
  }
  const grant = await fixture.issue({ refresh: true });
  if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
    return {
      verdict: notRun(
        reason.fixture("live-refresh-family-for-retry", "A live refresh family for the second interruption")
      ),
    };
  }
  await fixture.crashAfterRetainingRevocation();
  const interruptedAt = Date.now();
  if ((await fixture.revokeToken(grant.refreshToken, "refresh_token", request)) !== null) {
    return {
      verdict: notRun(
        reason.fixture(
          "interruption-before-revocation-response",
          "An interruption from crashAfterRetainingRevocation that ends the revocation request before its response"
        )
      ),
    };
  }
  await fixture.restartAfterRevocationCrash();
  const other = { disposition: "keep" as const, reportedAt: choseAt + clock.HOUR };
  const revokeToken = fixture.revokeToken;
  const refreshToken = grant.refreshToken;
  // The two retries and the read after them decide the record; the suite keeps its own record of each reply.
  const { value: decided, exchanges: deciding } = await withExchangeLog(async () => {
    const different = await revokeToken(refreshToken, "refresh_token", other);
    const matching = await revokeToken(refreshToken, "refresh_token", request);
    return { different, matching, after: await query(grant) };
  });
  const { different, matching, after } = decided;
  const entryAfter = entry(after, grant);
  const restart = { interruptedAt, deciding };
  if (entryAfter.read_state !== "revoked" && (matching !== 200 || supersededRevocationUndecided(different))) {
    return {
      verdict: inconclusive(
        "Neither the retry with other values nor the matching retry finished the interrupted request."
      ),
      restart,
    };
  }
  const verdict =
    entryAfter.read_state !== "revoked" ||
    entryAfter.held_data !== "erase" ||
    !objectInstruction(entryAfter) ||
    !(await receiptMatches(fixture, grant, choseAt))
      ? fail(
          "A retry carrying another disposition and reported_at replaced what the AS had durably retained: the grant did not end with the retained delete and the retained receipt time.",
          [...deciding, after.evidence]
        )
      : onRecordedReplies(pass([after.evidence]), deciding);
  return { verdict, restart };
}

function objectInstruction(entryResult: Readonly<Record<string, unknown>>): boolean {
  return typeof entryResult.erasure === "object" && entryResult.erasure !== null;
}

const durableFamilyRevocation = lifecycleCase(
  "AS-44",
  "P4-family-delete-survives-takeover-and-reopen",
  "The AS keeps an acknowledged family revocation, its original erasure instruction and the owner's receipt through replica takeover and durable restart.",
  "adapter-observed",
  async (fixture, query, deployment) => {
    const absent = await replicaAbsent(fixture, deployment);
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
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Decide a decoded contradiction before querying the next independent witness.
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
);

export const LIFECYCLE_REVOCATION_CASES = [
  revokeCurrent(true),
  revokeCurrent(false),
  revokeSuperseded("public"),
  revokeSuperseded("confidential"),
  crashAndRetry,
  durableFamilyRevocation,
] as const;
