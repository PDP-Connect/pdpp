// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { preflightCaseHistory, requireCaseHistoryRepair } from "../harness/case-product-history.ts";
import { requireProductRepair, waitForCaseWallClock } from "../harness/case-time-limit.ts";
import { isDeepStrictEqual } from "node:util";
import { decidingRun, withExchangeLog } from "../harness/case-exchanges.ts";
import { restoreStage } from "../harness/restore-timeline.ts";
import { stopOutcomeOf } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { capturedExchanges, isNonDecision, request } from "../harness/http.ts";
import { redactCredentials } from "../harness/adapter.ts";
import type {
  LifecycleDeployment,
  LifecycleFixture,
  LifecycleGrantFixture,
  LifecyclePackageFixture,
} from "../harness/lifecycle-deployment.ts";
import { ObservedConformanceFailure } from "../harness/observed-conformance-failure.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { SECURITY_ENDING_DECLARED_NOT_OBSERVED, securityEndingDecision } from "../requirements/applicability.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { withUnobservedRecordOutcomes } from "./case-judgements.ts";
import { DELETE_BOUND, HOUR, T0 } from "./held-data.ts";
import type { LifecycleClient, LifecycleScenario, WireObject } from "./lifecycle-case.ts";
import { advanceErasureAbsent, fromAdvanceErasure, noAdvanceErasureFor, packagesAbsentPath } from "./lifecycle-absent-path.ts";
import {
  endedAsAnswered,
  entry,
  iso,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  REAL_HOUR,
  REVOCATION_PROPAGATION,
  readExchange,
  readRestoreHistory,
  recorded,
  refreshExchange,
  restoreFromBackup,
  restorePathGate,
  time,
  endsWithWindow,
  windowClosed,
} from "./lifecycle-case.ts";
import { advance, endedByAssessment, lifecycleClock, productNow } from "./lifecycle-clock.ts";
import { failedClosedAfterRestore, refusedByStatus, tokenDecision } from "./lifecycle-issuance.ts";
import {
  beforeEnding,
  endedWithinRequest,
  isShortGrant,
  issueShortGrant,
  longestCaseWaitMs,
  REAL_EXPIRY_CLIENT,
  recordedWithinRequest,
  sleepUntil,
  startOnRealClock,
  tokenOutlivesGrant,
  tooSlowForShortGrant,
  waitPastEnding,
} from "./lifecycle-real-expiry.ts";
import { forRecord } from "./lifecycle-record-verdict.ts";
import { supersededRevocationUndecided } from "./lifecycle-revocation.ts";
import { isPerReplyIdHeader } from "./per-reply-headers.ts";
import { outageWarning } from "./owner-notice-observation.ts";
import { missingLifetime } from "./real-lifetime.ts";

const served = (status: number): boolean => status >= 200 && status < 300;

/** A case stop as a verdict that keeps the observations already made; a product answer adds its exchange. */
function stoppedVerdict(
  stopped: NonNullable<ReturnType<typeof stopOutcomeOf>>,
  evidence: readonly Evidence[] | undefined,
  byRecord: Readonly<Record<string, CaseVerdict>>
): CaseVerdict {
  const exchange = evidence ? { evidence } : {};
  if (stopped.outcome === "not-run") {
    return "violation" in stopped
      ? { outcome: "not-run", reason: stopped.reason, violation: stopped.violation, ...exchange, byRecord }
      : { outcome: "not-run", reason: stopped.reason, ...exchange, byRecord };
  }
  return stopped.outcome === "inconclusive"
    ? { outcome: "inconclusive", reason: stopped.reason, ...exchange, byRecord }
    : { outcome: "error", reason: stopped.reason, ...exchange, byRecord };
}

/** Observations already made survive a later exchange or fixture failure. */
async function completeLifecycleVerdicts(
  byRecord: Readonly<Record<string, CaseVerdict>>,
  remaining: () => Promise<CaseVerdict>,
  earlierFailure?: CaseVerdict
): Promise<CaseVerdict> {
  try {
    return { ...(await remaining()), byRecord };
  } catch (error) {
    if (error instanceof ObservedConformanceFailure) {
      return { ...fail(error.message, error.evidence), byRecord };
    }
    const failed = earlierFailure ?? Object.values(byRecord).find(({ outcome }) => outcome === "fail");
    if (failed) {
      return { ...failed, byRecord };
    }
    const stopped = stopOutcomeOf(error);
    if (stopped) {
      return stoppedVerdict(stopped, error instanceof ProductAnswer ? [error.exchange] : undefined, byRecord);
    }
    return { ...suiteError("The suite could not complete a later observation."), byRecord };
  }
}

/** An ordinary authorization decision: a success status and a decoded credential, code or approved details. */
function grantDecision(reply: { readonly status: number; readonly body: unknown }): boolean {
  const body = object(reply.body);
  const named = (value: unknown) => typeof value === "string" && value !== "";
  return (
    served(reply.status) && (named(body.access_token) || named(body.code) || Array.isArray(body.authorization_details))
  );
}

/**
 * A single-use grant whose read window the product itself closed: issued with the server's own lifetimes, then waited
 * on the real clock until one second past the access token's ending the product reported. A token that lasts longer
 * than a real wait allows (Ruling A, 30 minutes) is a lifetime the deployment cannot be started with, so the case is
 * Not run naming that input. Otherwise the lifecycle answer must show the closed window with held data permitted.
 */
async function closedSingleUse(
  fixture: LifecycleFixture,
  query: Parameters<LifecycleScenario>[1]
): Promise<LifecycleGrantFixture | CaseVerdict> {
  const single = await fixture.issue({ accessMode: "single_use" });
  if (!single) {
    return notRun(reason.fixture("continuous-and-single-use-grants", "No single-use grant was issued."));
  }
  if (single.tokenExpiresAt - Date.now() > longestCaseWaitMs()) {
    return missingLifetime(
      "accessTokenSeconds",
      `the first single-use access token lasts until ${iso(single.tokenExpiresAt)}, longer than a real wait of 30 minutes, and its lifetime is set by the server's own configuration`
    );
  }
  await fixture.advanceTo((endsWithWindow(single) ? Math.max(single.expiresAt, single.tokenExpiresAt) : single.tokenExpiresAt) + 1000);
  return windowClosed(entry(await query(single), single), single, "permitted")
    ? single
    : notRun(
        reason.fixture(
          "consumed-single-use-grant",
          "The single-use grant did not demonstrate consumption and read-window closure."
        )
      );
}

const isGrant = (value: LifecycleGrantFixture | CaseVerdict): value is LifecycleGrantFixture => "grantId" in value;

const withdrawalReview = lifecycleCase(
  "AS-41",
  "P1-owner-withdrawal-requires-each-disposition",
  "P1. Owner disconnect lists continuous and consumed grants and requires an explicit keep or delete choice for each.",
  "adapter-observed",
  async (fixture, query) => {
    if (!fixture.ownerReview) {
      return notRun(
        reason.control("lifecycleDeployment.open.ownerReview", "No observation of the actual owner disconnect surface.")
      );
    }
    // Core 1576 asks for a disposition for each grant in scope, so both live grants are in scope; no clock is moved
    // and no consumed grant is needed.
    const continuous = await fixture.issue({ accessMode: "continuous", client: "dedicated-withdrawal-review" });
    const single = await fixture.issue({ accessMode: "single_use", client: "dedicated-withdrawal-review" });
    if (!(continuous && single)) {
      return notRun(reason.fixture("continuous-and-single-use-grants", "Both grant modes could not be issued."));
    }
    for (const grant of [continuous, single]) {
      // biome-ignore lint/performance/noAwaitInLoops: each grant is read before the withdrawal is attempted.
      if (!matches(entry(await query(grant), grant), "active", "permitted")) {
        return notRun(reason.fixture("active-grants-before-withdrawal", "A grant to withdraw was not live."));
      }
    }
    const scope = [continuous.grantId, single.grantId];
    const view = await fixture.ownerReview("disconnect", scope);
    if (
      view.grants.length !== 2 ||
      !scope.every((id) =>
        view.grants.some(
          (row) =>
            row.grantId === id &&
            row.choices.length === 2 &&
            row.choices.includes("keep") &&
            row.choices.includes("delete") &&
            row.selected === undefined
        )
      )
    ) {
      return fail("Owner review omitted a held-data grant, an explicit choice, or left a disposition selected.");
    }
    const missing = await fixture.ownerEnd(scope, { [continuous.grantId]: "keep" });
    if (isNonDecision(missing.status)) {
      return inconclusive(`Incomplete disposition request returned non-decision status ${missing.status}.`);
    }
    if (missing.acknowledged || missing.status < 400 || missing.status >= 500) {
      return fail("The owner disconnect accepted a missing disposition.");
    }
    // The refusal must leave every grant in scope as it was, so the grant the request omitted is read as well: a
    // default disposition applied to it would end it even though the request was refused.
    for (const grant of [continuous, single]) {
      // biome-ignore lint/performance/noAwaitInLoops: each grant is read after the refusal.
      const unchanged = await query(grant);
      if (isNonDecision(unchanged.status)) {
        return inconclusive(`Post-refusal lifecycle query returned non-decision status ${unchanged.status}.`);
      }
      const unchangedEntry = entry(unchanged, grant);
      if (
        unchanged.status !== 200 ||
        typeof unchangedEntry.assessed_at !== "string" ||
        !["active", "window_closed", "expired", "revoked"].includes(String(unchangedEntry.read_state)) ||
        !["permitted", "erase"].includes(String(unchangedEntry.held_data))
      ) {
        return inconclusive("Post-refusal lifecycle query returned no decoded grant answer.");
      }
      if (!matches(unchangedEntry, "active", "permitted")) {
        return fail(
          grant === single
            ? "The rejected disconnect applied a default disposition to the grant it omitted."
            : "The rejected disconnect had an ending effect."
        );
      }
    }
    // Core 1566: before the final step the review lists the affected set and tells a grant it will end from an ended
    // grant whose held-data disposition it will record. One grant is ended with `keep` through the owner route first.
    const ended = await fixture.issue({ accessMode: "continuous" });
    if (!ended) {
      return notRun(reason.fixture("already-ended-grant", "A grant to end before the disconnect review could not be issued."));
    }
    const keepReply = await fixture.ownerEnd([ended.grantId], { [ended.grantId]: "keep" });
    if (!keepReply.acknowledged) {
      return notRun(reason.fixture("acknowledged-owner-withdrawal", "Owner withdrawal of the extra grant was not acknowledged."));
    }
    const mixedScope = [continuous.grantId, ended.grantId];
    const mixed = await fixture.ownerReview("disconnect", mixedScope);
    const rows = mixedScope.map((id) => mixed.grants.find((row) => row.grantId === id));
    if (rows.some((row) => row === undefined)) {
      return fail("The disconnect review omitted the live grant or the ended grant held data may remain for.");
    }
    if (rows.some((row) => row?.effect === undefined)) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.ownerReview",
          "The review read named no effect for a grant, so a grant to end cannot be told from an ended grant with a disposition to record."
        )
      );
    }
    return rows[0]?.effect === "end" && rows[1]?.effect === "record"
      ? pass()
      : fail("The disconnect review did not tell the grant it will end from the ended grant whose disposition it will record.");
  }
);

const withdrawThenErase = lifecycleCase(
  "AS-42",
  "P1-keep-then-owner-erasure",
  "P1. A revoked grant with keep has a positive assessment until a later erasure instruction, preserving its first ending.",
  "protocol-visible",
  forRecord("AS-46d", async (fixture, query) => {
    await startOnRealClock(fixture);
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("ordinary-grant", "No ordinary grant issued."));
    }
    const keptSentAt = Date.now();
    const keepReply = await decidingRun(() => fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" }));
    const keptReceivedAt = Date.now();
    if (!keepReply.acknowledged) {
      return notRun(reason.fixture("acknowledged-owner-withdrawal", "Owner withdrawal was not acknowledged."));
    }
    const kept = await decidingRun(() => query(grant));
    if (isNonDecision(kept.status)) {
      return inconclusive(`Post-keep lifecycle query returned non-decision status ${kept.status}.`);
    }
    const keptEntry = entry(kept, grant);
    if (!endedWithinRequest(keptEntry, "revoked", "permitted", keptSentAt, keptReceivedAt)) {
      return fail("A keep disposition did not yield a revoked grant with permitted held data.");
    }
    const firstEnding = time(keptEntry.ended_at);
    // A real gap, so a later erasure is visibly later than the first ending.
    await sleepUntil(Date.now() + REAL_HOUR);
    const eraseSentAt = Date.now();
    const erasure = await decidingRun(() => fixture.ownerErase(grant.grantId, "now"));
    const eraseReceivedAt = Date.now();
    if (!erasure.acknowledged) {
      return fail("The owner could not request erasure for the ended grant.");
    }
    const erased = await decidingRun(() => query(grant));
    if (isNonDecision(erased.status)) {
      return inconclusive(`Post-erasure lifecycle query returned non-decision status ${erased.status}.`);
    }
    const after = entry(erased, grant);
    return matches(after, "revoked", "erase", firstEnding) &&
      recordedWithinRequest(time(object(after.erasure).effective_at), eraseSentAt, eraseReceivedAt)
      ? pass()
      : fail("Later erasure lost the original grant ending or used the wrong effective time.");
  })
);

const expiry = (advanceElection: boolean) =>
  lifecycleCase(
    "AS-42",
    advanceElection ? "P6-advance-erasure-at-expiry" : "P6-ordinary-expiry-permits-held-data",
    advanceElection
      ? "P6. An advance erasure election leaves read authority open until expiry and becomes effective exactly then."
      : "P6. Expiry ends reads and by itself gives no erasure instruction.",
    "protocol-visible",
    async (fixture, query, deployment) => {
      const noElection = advanceElection ? advanceErasureAbsent(deployment) : undefined;
      if (noElection) {
        return noElection;
      }
      if (!fixture.read) {
        return notRun(
          reason.control("lifecycleDeployment.open.read", "No normal read endpoint for a before and after control.")
        );
      }
      const issued = await issueShortGrant(fixture);
      if (!isShortGrant(issued)) {
        return issued;
      }
      const { grant, deadline } = issued;
      if (!tokenOutlivesGrant(grant.tokenExpiresAt, deadline) || (await fixture.read(grant.accessToken)) !== 200) {
        return notRun(reason.fixture("successful-pre-expiry-read", "No working read before grant expiry."));
      }
      if (advanceElection && !(await fixture.ownerErase(grant.grantId, "at-end")).acknowledged) {
        return fail("The AS did not acknowledge the advance election.");
      }
      if (!beforeEnding(deadline)) {
        return tooSlowForShortGrant();
      }
      if (
        !matches(entry(await query(grant), grant), "active", "permitted") ||
        (await fixture.read(grant.accessToken)) !== 200
      ) {
        return fail("Expiry or an advance election ended reads before the reviewed expiry.");
      }
      await waitPastEnding(deadline);
      const afterResponse = await query(grant);
      const after = entry(afterResponse, grant);
      const { value: expiredRead, exchanges: expiredExchange } = await recorded(
        fixture,
        async () => (await fixture.read?.(grant.accessToken)) ?? 0
      );
      if (
        !matches(after, "expired", advanceElection ? "erase" : "permitted", deadline) ||
        (advanceElection && time(object(after.erasure).effective_at) !== deadline) ||
        served(expiredRead)
      ) {
        return fail("Read enforcement or held-data state did not honor expiry and the reviewed disposition.");
      }
      return refusedByStatus(expiredRead)
        ? pass([afterResponse.evidence, ...expiredExchange])
        : inconclusive("The read after expiry was neither served nor refused with a client error.");
    }
  );

const lifecycleAuthentication = lifecycleCase(
  "AS-39",
  "D2-expired-token-and-indistinguishable-grant-errors",
  "D2. An expired public token can query its revoked grant but cannot write or distinguish other denied grant identities.",
  "protocol-visible",
  // The client access token is the grant's first token, which ends no later than the grant's own ending. The grant
  // comes from the client the target gives a short lifetime, so a real wait of about 20 s leaves the case holding
  // only an expired token. Nothing moves a clock.
  async (fixture, query) => {
    const foreign = await fixture.issue({ client: "fixture-b" });
    // Both comparison grants are issued first: the short grant's clock runs from its own issuance.
    const uncovered = await fixture.issue({ client: REAL_EXPIRY_CLIENT });
    const issued = await issueShortGrant(fixture);
    if (!isShortGrant(issued)) {
      return issued;
    }
    const { grant, deadline } = issued;
    if (
      !(uncovered && foreign) ||
      grant.clientId !== uncovered.clientId ||
      grant.clientId === foreign.clientId ||
      new Set([grant.grantId, uncovered.grantId, foreign.grantId]).size !== 3
    ) {
      return notRun(
        reason.fixture("distinct-public-client-grants", "Distinct public-client grant bindings could not be arranged.")
      );
    }
    if (!beforeEnding(deadline)) {
      return tooSlowForShortGrant();
    }
    if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
      return notRun(reason.fixture("acknowledged-owner-revocation", "Owner revocation could not be established."));
    }
    await waitPastEnding(deadline);
    if (Date.now() <= grant.tokenExpiresAt) {
      return notRun(
        reason.fixture("expired-client-access-token", "The grant's access token had not expired after the grant ended.")
      );
    }
    const valid = await query(grant);
    const readWorks = endedByAssessment(entry(valid, grant), "revoked", "permitted");
    const byRecord: Record<string, CaseVerdict> = {};
    if (!readWorks) {
      byRecord["D2-1"] = fail("The expired token failed to query its own revoked grant.", [valid.evidence]);
    }
    return await completeLifecycleVerdicts(byRecord, async () => {
      if (readWorks) {
        const writeResponse = await query(grant, { pdpp_disposition: "delete" });
        const evidence = [valid.evidence, writeResponse.evidence];
        byRecord["D2-1"] =
          entry(writeResponse, grant).error === "current_authentication_required"
            ? pass(evidence)
            : fail("The expired token authenticated a write or did not get the required entry error.", evidence);
      }
      const denied: { response: PdppResponse; body: WireObject; entry: WireObject; grantId: string }[] = [];
      for (const grantId of [uncovered.grantId, foreign.grantId, randomUUID()]) {
        const candidate = { ...grant, grantId };
        // biome-ignore lint/performance/noAwaitInLoops: Keep the same credential and send each comparison in order.
        const response = await query(candidate);
        const answer = entry(response, candidate);
        const body = object(response.json);
        if (answer.error !== "invalid_grant" || Object.keys(answer).length !== 2 || Object.keys(body).length !== 1) {
          byRecord["D2-2"] = fail(
            "A denied grant did not get the common HTTP handling and invalid_grant entry schema.",
            [response.evidence]
          );
        }
        denied.push({ response, body, entry: answer, grantId });
      }
      const evidence = denied.map(({ response }) => response.evidence);
      byRecord["D2-2"] ??= pass(evidence);

      const normalize = ({ body, entry: answer }: (typeof denied)[number]) => ({
        ...body,
        grants: [{ ...answer, grant_id: null }],
      });
      const shapeObserved = denied.every(({ entry: answer }) => typeof answer.grant_id === "string");
      const comparableBodies = denied.map(normalize);
      const sameBody = comparableBodies.every((item) => isDeepStrictEqual(item, comparableBodies[0]));
      // The raw replies the product returned: status, headers and body text must not tell the categories apart either.
      const rawDifference = deniedReplyDifference(denied);
      const comparable =
        sameBody && rawDifference === undefined
          ? pass(evidence)
          : fail(
              `Denied-grant responses differed in a field other than the requested grant_id${rawDifference ? ` (${rawDifference})` : ""}.`,
              evidence
            );
      const indistinguishable = shapeObserved
        ? comparable
        : notRun(
            reason.fixture(
              "comparable-grant-response-bodies",
              "Comparable response bodies for the three requested grant identities."
            )
          );
      byRecord["D2-3"] = indistinguishable;
      return Object.values(byRecord).find(({ outcome }) => outcome === "fail") ?? indistinguishable;
    });
  }
);

const recovery = lifecycleCase(
  "AS-47",
  "D3-recovery-only-queries-and-writes-covered-grants",
  "D3. Owner-approved recovery scopes lifecycle queries and writes to approved grants, returns no refresh/read authority, and rejects mixed details.",
  "protocol-visible",
  async (fixture, query) => {
    const { recover, disableToken, introspect, read } = fixture;
    if (!(recover && disableToken && introspect && read)) {
      return lifecycleControlGap(
        fixture,
        ["recover", "disableToken", "introspect", "read"],
        "No recovery, compromise, introspection and read controls."
      );
    }
    const grant = await fixture.issue({ client: "fixture-a" });
    const other = await fixture.issue({ client: "fixture-a" });
    if (!(grant && other) || grant.grantId === other.grantId || (await read(grant.accessToken)) !== 200) {
      return notRun(
        reason.fixture("distinct-grants-and-working-read", "No two distinct grants and working read control.")
      );
    }
    await disableToken(grant.accessToken);
    const disabled = await query(grant);
    if (isNonDecision(disabled.status)) {
      return inconclusive(`Disabled-token query returned non-decision status ${disabled.status}.`);
    }
    if (disabled.status !== 401 || object(disabled.json).error !== "invalid_token") {
      return fail("A disabled lifecycle token was not refused as invalid_token.");
    }
    // The mixed request is the deciding exchange: the rows the recorder kept while it ran are D3-4's evidence.
    const { value: mixed, exchanges: mixedRows } = await withExchangeLog(() =>
      recover(grant.clientId, [grant.grantId], { mixed: true })
    );
    const mixedEvidence = mixedRows.length > 0 ? mixedRows : capturedExchanges(mixed);
    const refused = !served(mixed.status) && object(mixed.body).error === "invalid_authorization_details";
    const mixedDecision = refused
      ? pass(mixedEvidence)
      : fail("A mixed recovery and read detail was not rejected.", mixedEvidence);
    const mixedVerdict = isNonDecision(mixed.status)
      ? inconclusive(`Mixed recovery request returned non-decision status ${mixed.status}.`)
      : mixedDecision;
    const byRecord = { "D3-4": mixedVerdict };
    if (mixedVerdict.outcome !== "pass") {
      return { ...mixedVerdict, byRecord };
    }
    return await completeLifecycleVerdicts(byRecord, async () => {
      const recovered = await recover(grant.clientId, [grant.grantId]);
      if (isNonDecision(recovered.status)) {
        return inconclusive(`Recovery returned non-decision status ${recovered.status}.`);
      }
      const body = object(recovered.body);
      const token = body.access_token;
      const approval = Array.isArray(body.authorization_details) ? object(body.authorization_details[0]) : {};
      if (
        recovered.status < 200 ||
        recovered.status >= 300 ||
        typeof token !== "string" ||
        !token ||
        body.refresh_token !== undefined ||
        body.held_data !== undefined ||
        body.grants !== undefined ||
        approval.type !== "https://pdpp.dev/grant-lifecycle" ||
        !Array.isArray(approval.grant_ids) ||
        approval.grant_ids.length !== 1 ||
        approval.grant_ids[0] !== grant.grantId
      ) {
        return fail("Recovery did not return a lifecycle-only credential for the approved grant.");
      }
      const recoveryRead = await read(token);
      if (
        object(await introspect(token)).active !== false ||
        served(recoveryRead) ||
        !matches(entry(await query(grant, {}, token), grant), "active", "permitted") ||
        entry(await query(other, {}, token), other).error !== "invalid_grant" ||
        entry(await query(other, { pdpp_disposition: "delete" }, token), other).error !== "invalid_grant" ||
        !endedByAssessment(entry(await query(grant, { pdpp_disposition: "delete" }, token), grant), "revoked", "erase")
      ) {
        return fail(
          "Recovery leaked read authority, failed a covered operation, or authorized an uncovered operation."
        );
      }
      return refusedByStatus(recoveryRead)
        ? pass()
        : inconclusive("The recovery credential's read was neither served nor refused with a client error.");
    });
  }
);

const recoveryTokenIsNotReadAuthority = lifecycleCase(
  "RS-4",
  "recovery-credential-is-not-read-authority",
  "A lifecycle recovery credential is refused by the resource server on a record read while an ordinary token of another grant still reads.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.recover && fixture.disableToken && fixture.read)) {
      return lifecycleControlGap(
        fixture,
        ["recover", "disableToken", "read"],
        "No recovery, compromise and read controls."
      );
    }
    const grant = await fixture.issue({ client: "fixture-a" });
    const control = await fixture.issue({ client: "fixture-a" });
    if (
      !(grant && control) ||
      (await fixture.read(grant.accessToken)) !== 200 ||
      (await fixture.read(control.accessToken)) !== 200
    ) {
      return notRun(reason.fixture("working-ordinary-read-controls", "No two working ordinary read controls."));
    }
    await fixture.disableToken(grant.accessToken);
    const token = object((await fixture.recover(grant.clientId, [grant.grantId])).body).access_token;
    if (typeof token !== "string" || !token) {
      return inconclusive("Recovery issued no credential to present at the resource server.");
    }
    const { value: status, exchanges: refusal } = await decidingRun(() =>
      recorded(fixture, async () => (await fixture.read?.(token)) ?? 0)
    );
    if (status >= 200 && status < 300) {
      return fail("The resource server served a record read to a lifecycle recovery credential.");
    }
    return status === 401 || status === 403
      ? pass(refusal)
      : fail(
          `The resource server answered a recovery credential with ${status} instead of refusing it as unauthorized.`
        );
  }
);

const restoreSafety = lifecycleCase(
  "AS-44",
  "D1-main-store-restore-never-revives-erased-grant",
  "D1. After a declared main-store restore, a pre-erasure snapshot cannot yield a positive assessment, active introspection, or a refreshed token.",
  "protocol-visible",
  async (fixture, query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.exchangeRefresh && fixture.introspect)) {
      return lifecycleControlGap(
        fixture,
        ["captureMain", "restoreMain", "exchangeRefresh", "introspect"],
        "No declared restore, refresh exchange, and introspection controls."
      );
    }
    const grant = await fixture.issue({ refresh: true });
    if (
      !grant?.refreshToken ||
      object(await fixture.introspect(grant.accessToken)).active !== true ||
      !matches(entry(await query(grant), grant), "active", "permitted")
    ) {
      return notRun(
        reason.fixture(
          "live-pre-erasure-credentials",
          "The restore control could not observe working credentials before erasure."
        )
      );
    }
    const snapshot = await fixture.captureMain();
    if (!(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
      return notRun(reason.fixture("acknowledged-terminal-event", "No acknowledged terminal event before restore."));
    }
    const authoritative = entry(await query(grant), grant);
    // The ending time is the product's own answer before the restore; the restored answer must keep it.
    const erasedAt = time(authoritative.ended_at);
    if (!(Number.isFinite(erasedAt) && matches(authoritative, "revoked", "erase", erasedAt))) {
      return fail("The acknowledged instruction was not returned by the authoritative endpoint.");
    }
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, grant.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const restored = await decidingRun(() => query(grant));
    const answer = entry(restored, grant);
    const preserved =
      matches(answer, "revoked", "erase", erasedAt) &&
      ["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
        (field) => object(answer.erasure)[field] === object(authoritative.erasure)[field]
      );
    const unavailable =
      restored.status === 503 &&
      object(restored.json).error === "temporarily_unavailable" &&
      Boolean(restored.headers.get("retry-after"));
    const { value: introspected, exchanges: introspectionExchange } = await decidingRun(() =>
      recorded(fixture, async () => fixture.introspect?.(grant.accessToken))
    );
    const introspection = object(introspected);
    const { exchangeRefresh } = fixture;
    const exchange = await decidingRun(() => exchangeRefresh(grant.refreshToken ?? ""));
    const exchanged = tokenDecision(exchange.status, exchange.tokenResponseBody);
    if (
      !(preserved || unavailable) ||
      introspection.active === true ||
      exchange.accessToken !== undefined ||
      exchange.refreshToken !== undefined ||
      exchanged === "issued"
    ) {
      return fail("A declared restore let stale history authorize credentials or produced a stale lifecycle answer.");
    }
    // Core 1825: a refresh answered `temporarily_unavailable` with no credential is the fail-closed refusal.
    // The 503 counts beside the owner's history read that shows the restore.
    const closed =
      exchanged === "refused" ? undefined : await failedClosedAfterRestore(fixture, exchange.status, exchange.tokenResponseBody);
    const refused = exchanged === "refused" || closed?.decided === true;
    return refused && (introspection.active === false || introspection.error === "temporarily_unavailable")
      ? pass([restored.evidence, ...introspectionExchange, ...refreshExchange(exchange), ...(closed?.evidence ?? [])])
      : inconclusive("The refresh refusal or the introspection result after the restore was not a decoded decision.");
  },
  { restores: "database-only" }
);

const reportsAfterRevocation = lifecycleCase(
  "AS-43",
  "D5-deletion-date-only-after-authenticated-receipt",
  "D5. A revoked token can receive an instruction but cannot report receipt or completion. If shown, the deletion date is based on a recovery-authenticated receipt.",
  "adapter-observed",
  async (fixture, query) => {
    const { ownerReview, recover } = fixture;
    if (!(ownerReview && recover)) {
      return lifecycleControlGap(
        fixture,
        ["ownerReview", "recover"],
        "No inspected owner display and recovery operation."
      );
    }
    await startOnRealClock(fixture);
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("public-client-grant", "No public client's grant."));
    }
    const eraseSentAt = Date.now();
    if (!(await decidingRun(() => fixture.ownerErase(grant.grantId, "now"))).acknowledged) {
      return notRun(reason.fixture("acknowledged-owner-erasure", "Owner erasure request could not be arranged."));
    }
    const eraseReceivedAt = Date.now();
    // A real gap, so the receipt the case reports is later than the instruction it reports on.
    await sleepUntil(Date.now() + REAL_HOUR);
    const queried = await decidingRun(() => query(grant));
    const erased = entry(queried, grant);
    const instructionId = object(erased.erasure).instruction_id;
    const endedAt = time(erased.ended_at);
    const delivered =
      endedWithinRequest(erased, "revoked", "erase", eraseSentAt, eraseReceivedAt) && typeof instructionId === "string"
        ? pass([queried.evidence])
        : fail("A revoked public credential did not receive the instruction through a query.", [queried.evidence]);
    const byRecord = { "D5-1": delivered };
    if (delivered.outcome !== "pass" || typeof instructionId !== "string") {
      return { ...delivered, byRecord };
    }
    // The receipt time is an instant the product itself stated: its assessment time for the delivered instruction.
    const receiptAt = time(erased.assessed_at);
    return await completeLifecycleVerdicts(byRecord, async () => {
      const fields = { instruction_id: instructionId, reported_at: iso(receiptAt) };
      for (const report of ["received", "completed"]) {
        // biome-ignore lint/performance/noAwaitInLoops: these writes intentionally target one instruction.
        if (entry(await query(grant, { ...fields, report }), grant).error !== "current_authentication_required") {
          return fail("A revoked token was able to submit an erasure report.");
        }
      }
      // The owner's own view read while history is lost: its raw replies are the evidence this arm rests on.
      const shown = (await decidingRun(() => ownerReview("erasure", [grant.grantId]))).grants.find(
        (row) => row.grantId === grant.grantId
      );
      if (shown?.stage !== "sent" || shown.receipt !== undefined || shown.deletionDate !== undefined) {
        return fail("Owner display showed a deletion date or reported receipt before receiving a valid report.");
      }
      const recoveryResult = await recover(grant.clientId, [grant.grantId]);
      const recoveryToken = object(recoveryResult.body).access_token;
      if (typeof recoveryToken !== "string") {
        return fail("Lifecycle recovery did not issue a token.");
      }
      if (
        !(
          matches(
            entry(await query(grant, { ...fields, report: "received" }, recoveryToken), grant),
            "revoked",
            "erase",
            endedAt
          ) &&
          matches(
            entry(await query(grant, { ...fields, report: "completed" }, recoveryToken), grant),
            "revoked",
            "erase",
            endedAt
          )
        )
      ) {
        return fail("A valid recovery token could not report receipt and completion.");
      }
      const after = (await ownerReview("erasure", [grant.grantId])).grants.find((row) => row.grantId === grant.grantId);
      return after?.stage === "completed" &&
        after.receipt === receiptAt &&
        (after.deletionDate === undefined || after.deletionDate === receiptAt + DELETE_BOUND)
        ? pass()
        : fail("Owner display did not reflect the recovery-authenticated event times.");
    });
  }
);

const tokenRevocation = (credential: "family-refresh" | "family-access" | "standalone-access") => {
  const needsFamily = credential !== "standalone-access";
  const tokenHint = credential === "family-refresh" ? "refresh_token" : "access_token";
  return lifecycleCase(
    "AS-25",
    `P5-${credential}-without-disposition`,
    "P5. Token revocation without disposition ends only the matching authority and never records erasure.",
    "protocol-visible",
    async (fixture, query) => {
      if (!(fixture.revokeToken && fixture.introspect)) {
        return lifecycleControlGap(
          fixture,
          ["revokeToken", "introspect"],
          "No ordinary token revocation and introspection probes."
        );
      }
      // A single_use grant's access token belongs to no refresh family (Core P5 variant, line 2671).
      const grant = await fixture.issue(needsFamily ? { refresh: true } : { refresh: false, accessMode: "single_use" });
      const live = grant ? entry(await query(grant), grant) : {};
      if (
        !grant ||
        object(await fixture.introspect(grant.accessToken)).active !== true ||
        !matches(live, "active", "permitted")
      ) {
        return notRun(
          reason.fixture("live-grant-and-access-credential", "A live grant and access token could not be established.")
        );
      }
      if (Boolean(grant.refreshToken) !== needsFamily) {
        return notRun(
          reason.fixture(
            "refresh-family-membership",
            "The adapter did not establish the tested credential's refresh-family membership."
          )
        );
      }
      const token = credential === "family-refresh" ? (grant.refreshToken ?? "") : grant.accessToken;
      const { value: status, exchanges: revocation } = await recorded(fixture, async () =>
        fixture.revokeToken?.(token, tokenHint)
      );
      const stateResponse = await query(grant);
      const response = entry(stateResponse, grant);
      const { value: introspected, exchanges: introspection } = await recorded(fixture, async () =>
        fixture.introspect?.(grant.accessToken)
      );
      if (
        status !== 200 ||
        object(introspected).active !== false ||
        !(credential === "family-access"
          ? matches(response, "active", "permitted")
          : endedAsAnswered(response, "revoked", "permitted", time(live.assessed_at)))
      ) {
        return fail("Token revocation did not preserve exactly the grant state and disposition allowed by Core.");
      }
      return pass([...revocation, stateResponse.evidence, ...introspection]);
    }
  );
};

/**
 * An AS-initiated security ending and what follows it (Core 2777, a MAY): AS-46a. A declaration about the security reason
 * reaches only this case. The rule for any ending the owner did not ask for (7.15-4, Core 1572) has its own case below.
 */
const securityRevocationScenario: LifecycleScenario = async (fixture, query, _deployment, _metadata, adapter) => {
    // Core 2777: the AS MAY end a grant for a security reason. A digest-matched declaration that this deployment never does
    // leaves nothing for P7 to describe; a declaration the run contradicts, or one that cannot be read, decides nothing.
    const declared = securityEndingDecision(adapter.applicability?.securityEnding);
    if (declared.kind === "missing") {
      return notRun(
        reason.input(
          INPUT.capability("security-ending"),
          "A digest-matched observation of whether this deployment supports an AS-initiated security ending."
        )
      );
    }
    if (declared.kind === "contradicted") {
      return fail("The observed security-ending capability contradicts the deployment's declaration.");
    }
    if (declared.kind === "absent") {
      // A declared absence is not an observation: AS-46a (2777) stays Not run with this reason.
      return notRun(reason.input(INPUT.capability("security-ending"), SECURITY_ENDING_DECLARED_NOT_OBSERVED));
    }
    if (!(fixture.securityRevoke && fixture.ownerReview)) {
      return lifecycleControlGap(
        fixture,
        ["securityRevoke", "ownerReview"],
        "No security revocation and owner display probes."
      );
    }
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("ordinary-grant", "No ordinary grant could be issued."));
    }
    // The ending time is the product's own answer, not a fixture clock (as in the token-revocation cases above): it is
    // finite, not after the answer's assessed_at, and not before the live answer read just before the ending.
    const live = entry(await query(grant), grant);
    await fixture.securityRevoke(grant.grantId, "Compromised synthetic client");
    const shown = await fixture.ownerReview("security", [grant.grantId]);
    const row = shown.grants.find((grantRow) => grantRow.grantId === grant.grantId);
    const ended = entry(await query(grant), grant);
    if (
      !row ||
      typeof row.reason !== "string" || row.reason.trim() === "" ||
      !row.choices.includes("keep") ||
      !row.choices.includes("delete") ||
      row.selected !== undefined ||
      !endedAsAnswered(ended, "revoked", "permitted", time(live.assessed_at))
    ) {
      return fail("Security revocation did not show its reason and offer a disposition without creating erasure.");
    }
    // The erasure the owner asks for later keeps the ending as it was.
    const accepted =
      (await fixture.ownerErase(grant.grantId, "now")).acknowledged &&
      matches(entry(await query(grant), grant), "revoked", "erase", time(ended.ended_at));
    return accepted ? pass() : fail("The owner's subsequent delete did not create an instruction.");
};

const securityRevocation = lifecycleCase(
  "AS-46",
  "P7-security-revocation-offers-later-disposition",
  "P7. Security revocation presents the reason and choice, while the grant remains permitted until the owner chooses delete.",
  "adapter-observed",
  forRecord("AS-46a", securityRevocationScenario)
);

/**
 * 7.15-4 (Core 1572): an ending the owner did not ask for. The ending is the one the grant's own client makes by revoking its
 * credential with no disposition (Core 1572, "Client-initiated token revocation without a disposition": the revocation ends the
 * grant, not only the token, when the credential is the grant's refresh token or an access token no refresh family covers). The
 * owner's review is then read: the grant shown as ended, why, and the choice on offer with none preselected. No security
 * ending is needed, so no declaration about the security reason reaches this case.
 */
const unrequestedEndingScenario: LifecycleScenario = async (fixture) => {
  if (!(fixture.revokeToken && fixture.ownerReview)) {
    return lifecycleControlGap(
      fixture,
      ["revokeToken", "ownerReview"],
      "A client revocation and the owner's display of the ended grant."
    );
  }
  const grant = await fixture.issue({});
  if (!grant) {
    return notRun(reason.fixture("ordinary-grant", "No ordinary grant could be issued."));
  }
  const revoked = grant.refreshToken
    ? await fixture.revokeToken(grant.refreshToken, "refresh_token")
    : await fixture.revokeToken(grant.accessToken, "access_token");
  // That the grant ended is read from the owner's own review below: only an ended grant has an ending to show.
  if (revoked !== 200) {
    return notRun(
      reason.fixture(
        "unrequested-ending",
        "A client revocation that ends the grant, so the owner is shown an ending the owner did not ask for."
      )
    );
  }
  const shown = await fixture.ownerReview("ending", [grant.grantId]);
  const row = shown.grants.find((grantRow) => grantRow.grantId === grant.grantId);
  if (
    !row ||
    typeof row.reason !== "string" || row.reason.trim() === "" ||
    !row.choices.includes("keep") ||
    !row.choices.includes("delete") ||
    row.selected !== undefined ||
    row.stage !== "offered" ||
    row.effect === "end"
  ) {
    return fail("An ending the owner did not ask for was not shown with its reason and the disposition on offer.");
  }
  return pass();
};

const unrequestedEndingShowsReason = lifecycleCase(
  "AS-46",
  "P7-ending-not-asked-for-shows-reason-and-offers-disposition",
  "P7. An ending the owner did not ask for shows the owner that the grant ended and why, and offers the disposition until the owner chooses.",
  "adapter-observed",
  forRecord("7.15-4", unrequestedEndingScenario)
);

const refreshReplay = lifecycleCase(
  "AS-20",
  "P8-refresh-replay-preserves-held-data-state",
  "P8. Refresh replay revokes family-linked credentials, leaves the grant unended, and allows the old refresh token to query lifecycle.",
  "protocol-visible",
  async (fixture, query) => {
    if (!(fixture.exchangeRefresh && fixture.introspect)) {
      return lifecycleControlGap(
        fixture,
        ["exchangeRefresh", "introspect"],
        "No refresh exchange and introspection probes."
      );
    }
    const grant = await fixture.issue({ refresh: true });
    if (!grant?.refreshToken || object(await fixture.introspect(grant.accessToken)).active !== true) {
      return notRun(reason.fixture("live-refreshable-grant", "No live refreshable grant could be established."));
    }
    const rotated = await fixture.exchangeRefresh(grant.refreshToken);
    if (
      !(rotated.accessToken && rotated.refreshToken) ||
      rotated.refreshToken === grant.refreshToken ||
      rotated.status !== 200 ||
      object(await fixture.introspect(rotated.accessToken)).active !== true
    ) {
      return fail("The refresh family did not rotate successfully.");
    }
    const replay = await fixture.exchangeRefresh(grant.refreshToken);
    const afterResponse = await query(grant, { token_type_hint: "refresh_token" }, grant.refreshToken);
    const after = entry(afterResponse, grant);
    const replayed = tokenDecision(replay.status, replay.tokenResponseBody);
    if (
      replay.accessToken !== undefined ||
      replay.refreshToken !== undefined ||
      replayed === "issued" ||
      object(await fixture.introspect(grant.accessToken)).active !== false ||
      object(await fixture.introspect(rotated.accessToken)).active !== false ||
      !matches(after, "active", "permitted")
    ) {
      return fail(
        "Refresh replay did not revoke family tokens while preserving grant lifecycle and query authentication."
      );
    }
    return replayed === "refused"
      ? pass([...refreshExchange(replay), afterResponse.evidence])
      : inconclusive("The replay of a superseded refresh token returned no decoded refusal.");
  }
);

/**
 * Response headers that legitimately differ between two requests to the same route: a clock, a request or trace id, a
 * cache or length value derived from the body (which carries the requested grant_id). Every other header is the
 * product's own handling of the category and must match across the denied categories (Core 2687, D2-3).
 */
const TRANSPORT_VOLATILE_HEADERS = new Set([
  "age",
  "cf-ray",
  "content-length",
  "date",
  "etag",
  "request-id",
  "server-timing",
  "traceparent",
  "tracestate",
  "x-amzn-trace-id",
  "x-correlation-id",
  "x-request-id",
  "x-trace-id",
]);

/**
 * What a denied-grant reply shows beyond its entry: status, every header but the transport-volatile ones, and the raw
 * body text with the requested grant_id masked. D2-3 compares these across categories as the product returned them.
 */
function deniedReplyShape(response: PdppResponse, grantId: string): { status: number; headers: string[]; body: string } {
  const headers = [...response.headers.entries()]
    .filter(([name]) => !(TRANSPORT_VOLATILE_HEADERS.has(name.toLowerCase()) || isPerReplyIdHeader(name)))
    .map(([name, value]) => `${name.toLowerCase()}: ${value}`)
    .sort();
  return { status: response.status, headers, body: response.text.split(grantId).join("<grant_id>") };
}

/** The first way the denied replies differ beyond the requested grant_id, or undefined when none does. */
export function deniedReplyDifference(replies: readonly { grantId: string; response: PdppResponse }[]): string | undefined {
  const shapes = replies.map(({ grantId, response }) => deniedReplyShape(response, grantId));
  const [first, ...rest] = shapes;
  if (!first) {
    return undefined;
  }
  for (const shape of rest) {
    if (shape.status !== first.status) {
      return `status ${first.status} against ${shape.status}`;
    }
    const differing = [...first.headers, ...shape.headers].find(
      (line: string) => first.headers.includes(line) !== shape.headers.includes(line)
    );
    if (differing !== undefined) {
      return `header "${differing}" is not on every reply`;
    }
    if (shape.body !== first.body) {
      return "the raw body text differs";
    }
  }
  return undefined;
}

/**
 * Core 2562 (AS-46b): the decommission review warns about each delete no client has received. The product's own
 * warning words are read, not merely counted as present: a warning that does not say the delete is undelivered and
 * cannot arrive once the server stops answering does not decide the record. A grant with no undelivered delete must
 * not carry that warning either (the contrast arm).
 */
function mustWarnOfUndeliveredDelete(text: string | undefined, label: string): CaseVerdict | undefined {
  if (!text?.trim()) {
    return fail(`Decommission showed no warning for ${label}.`);
  }
  const read = outageWarning(text);
  if (read.outcome === "fail") {
    return fail(`The decommission warning for ${label} contradicts the delivery evidence: "${text}".`);
  }
  return read.outcome === "not-run"
    ? notRun(
        reason.input(
          INPUT.review("owner-notice"),
          `A reader's judgement of the decommission warning for ${label}: "${text}" does not say that no client has received the delete and that it cannot arrive once the server stops answering.`
        )
      )
    : undefined;
}

function warnsOfUndeliveredDelete(text: string | undefined): boolean {
  return Boolean(text?.trim()) && outageWarning(text ?? "").outcome === "pass";
}

const decommission = lifecycleCase(
  "AS-46",
  "P9-decommission-shows-undelivered-erasure",
  "P9. Owner decommission review lists held grants and warns about an erasure the client has not received.",
  "adapter-observed",
  forRecord("AS-46b", async (fixture) => {
    if (!fixture.ownerReview) {
      return notRun(reason.control("lifecycleDeployment.open.ownerReview", "No decommission presentation probe."));
    }
    const unchosen = await fixture.issue({});
    const erased = await fixture.issue({});
    if (!(unchosen && erased && (await fixture.ownerErase(erased.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture(
          "held-grants-with-and-without-pending-instruction",
          "Fixture cannot arrange held grants with and without an undelivered instruction."
        )
      );
    }
    const { ownerReview } = fixture;
    const review = await decidingRun(() => ownerReview("decommission", [unchosen.grantId, erased.grantId]));
    const offered = review.grants.find((row) => row.grantId === unchosen.grantId);
    const pending = review.grants.find((row) => row.grantId === erased.grantId);
    if (
      offered?.stage !== "offered" ||
      !offered.choices.includes("keep") ||
      !offered.choices.includes("delete") ||
      offered.selected !== undefined ||
      pending?.stage !== "recorded"
    ) {
      return fail("Decommission omitted a grant's disposition stage.");
    }
    const unwarned = mustWarnOfUndeliveredDelete(pending.deliveryWarning, "the delete no client has received");
    if (unwarned) {
      return unwarned;
    }
    return warnsOfUndeliveredDelete(offered.deliveryWarning)
      ? fail("Decommission warned of an undelivered delete on a grant that has no delete.")
      : pass();
  })
);

const unknownRelease = lifecycleCase(
  "AS-14",
  "O7-unknown-release-permission-has-no-ordinary-fallback",
  "O7. An unsupported release permission is absent from discovery and refused without ordinary-access fallback.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.authorizeDetails && fixture.ordinaryDetail)) {
      return lifecycleControlGap(
        fixture,
        ["authorizeDetails", "ordinaryDetail"],
        "No normal authorization request and consent fixture."
      );
    }
    // Discovery, the control grant and the refused request together decide this case.
    const metadata = object((await decidingRun(() => request(fixture.metadataUrl, fixture.metadataUrl))).json);
    const unsupportedPermission = "https://fixture.invalid/processing/independent-release";
    if (
      Array.isArray(metadata.pdpp_processing_permissions_supported) &&
      metadata.pdpp_processing_permissions_supported.includes(unsupportedPermission)
    ) {
      return fail("Discovery advertised the unsupported release permission.");
    }
    const { authorizeDetails, ordinaryDetail } = fixture;
    const control = await decidingRun(() => authorizeDetails([ordinaryDetail]));
    if (!grantDecision(control)) {
      return inconclusive("The otherwise identical ordinary authorization did not return a decoded grant decision.");
    }
    const response = await decidingRun(() =>
      authorizeDetails([
        {
          ...ordinaryDetail,
          processing_permissions: [unsupportedPermission],
        },
      ])
    );
    const body = object(response.body);
    const fellBack = body.access_token !== undefined || body.authorization_details !== undefined;
    const refused = refusedByStatus(response.status) && body.error === "invalid_authorization_details";
    const decided = response.status < 400 || refusedByStatus(response.status);
    if (fellBack || (decided && !refused)) {
      return fail("The AS did not refuse the unsupported permission without fallback.");
    }
    return refused
      ? pass(capturedExchanges(response))
      : inconclusive("The unsupported permission got an outage or throttle answer, not the route's refusal.");
  }
);

/** Core 2660 and 1987: grant packages (the extended access profile) are optional, so a fan-out duty applies only where an AS issues them. */
const PACKAGES_CONDITION = { coreLine: 2660, condition: "subcases for each supported capability" } as const;

/**
 * D1a-2 applies only to an AS that issues packages. Whether it does is measured, not declared: two ordinary details the
 * AS grants one at a time are sent together as one package request through the same route. A refusal of that request as
 * invalid_authorization_details shows no package of them is issued, so no package fan-out sub-call exists to restore.
 * The two details differ only in their field selection, so the refusal is not a refusal of a duplicate entry.
 */
const packageRequestRefused = lifecycleCase(
  "AS-44",
  "D1a-package-request-refused-so-no-fan-out",
  "D1a. A package request of two details the AS grants singly is refused, so no package fan-out sub-call exists to restore.",
  "protocol-visible",
  forRecord("D1a-2", async (fixture) => {
    if (!(fixture.authorizeDetails && fixture.ordinaryDetail)) {
      return lifecycleControlGap(
        fixture,
        ["authorizeDetails", "ordinaryDetail"],
        "No normal authorization request and consent fixture."
      );
    }
    const { authorizeDetails, ordinaryDetail } = fixture;
    const narrower = narrowerDetail(ordinaryDetail);
    if (!narrower) {
      return notRun(
        reason.fixture(
          "ordinary-detail-with-two-fields",
          "An ordinary detail whose first stream selects at least two fields, so a second, narrower detail differs from it."
        )
      );
    }
    const wide = await decidingRun(() => authorizeDetails([ordinaryDetail]));
    const narrow = await decidingRun(() => authorizeDetails([narrower]));
    if (!(grantDecision(wide) && grantDecision(narrow))) {
      return inconclusive("Each detail sent alone did not return a decoded grant decision, so a refusal of both together cannot be attributed to the package.");
    }
    const together = await decidingRun(() => authorizeDetails([ordinaryDetail, narrower]));
    const body = object(together.body);
    if (grantDecision(together)) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.issuePackage",
          "The AS granted the two details as one package, so packages are offered: a package fan-out restore control decides this duty."
        )
      );
    }
    if (!(refusedByStatus(together.status) && body.error === "invalid_authorization_details")) {
      return inconclusive(
        `The package request got neither a grant decision nor a refusal as invalid_authorization_details (HTTP ${together.status}).`
      );
    }
    return notApplicable(
      "Core line 2660: the AS refused a package of two details it grants singly, so it issues no package and no package fan-out sub-call exists.",
      {
        condition: PACKAGES_CONDITION,
        evidence: [
          {
            source: "Ordinary authorization request",
            observation: `Each detail sent alone got a grant decision (HTTP ${wide.status}, ${narrow.status}); the same two sent as one package request were refused as invalid_authorization_details (HTTP ${together.status}).`,
          },
        ],
      },
      capturedExchanges(wide, narrow, together)
    );
  })
);

/** The ordinary detail with its first stream narrowed to its first field, or undefined when there is nothing to narrow. */
function narrowerDetail(detail: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | undefined {
  const streams = Array.isArray(detail.streams) ? detail.streams : [];
  const [first, ...rest] = streams;
  const fields = object(first).fields;
  if (!(Array.isArray(fields) && fields.length >= 2)) {
    return undefined;
  }
  return { ...detail, streams: [{ ...object(first), fields: [fields[0]] }, ...rest] };
}

const staleElection = lifecycleCase(
  "AS-44",
  "D1-stale-advance-election-never-establishes-erasure",
  "D1. A stale advance election may not supply obsolete effective or stop-use times.",
  "protocol-visible",
  fromAdvanceErasure(async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared restore or replica controls.");
    }
    const issued = await issueShortGrant(fixture);
    if (!isShortGrant(issued)) {
      return issued;
    }
    const { grant, deadline: scheduledEnd } = issued;
    if (!(await fixture.ownerErase(grant.grantId, "at-end")).acknowledged) {
      return notRun(reason.fixture("advance-erasure-election", "No advance erasure election could be staged."));
    }
    const snapshot = await fixture.captureMain();
    if (!beforeEnding(scheduledEnd)) {
      return tooSlowForShortGrant();
    }
    if (!(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
      return notRun(
        reason.fixture(
          "acknowledged-immediate-erasure",
          "No immediate erasure could be acknowledged before the restore."
        )
      );
    }
    const authoritative = entry(await query(grant), grant);
    // The immediate request's own effective time, as the product answered it, must lie before the scheduled end.
    const effective = time(object(authoritative.erasure).effective_at);
    if (
      !Number.isFinite(effective) ||
      effective >= scheduledEnd ||
      !matches(authoritative, "revoked", "erase", effective)
    ) {
      return fail("The immediate request did not supersede the scheduled effective time.");
    }
    await fixture.restoreMain(snapshot);
    await waitPastEnding(scheduledEnd);
    const response = await decidingRun(() => query(grant));
    if (
      response.status === 503 &&
      object(response.json).error === "temporarily_unavailable" &&
      response.headers.get("retry-after")
    ) {
      // The fail-closed 503 decides on the declared detected restore only beside a history read that shows the restore.
      const history = await readRestoreHistory(fixture);
      return history.notCurrent
        ? pass([response.evidence, ...history.evidence])
        : inconclusive("The lifecycle query answered 503 but the history read did not show the restore, so the 503 decides nothing.", [
            response.evidence,
            ...history.evidence,
          ]);
    }
    const restored = entry(response, grant);
    return matches(restored, "revoked", "erase", effective) &&
      ["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
        (field) => object(restored.erasure)[field] === object(authoritative.erasure)[field]
      )
      ? pass()
      : fail("A restore exposed the old election or inferred new erasure clocks from stale state.");
  }),
  { restores: "database-only" }
);

const conveyDelete = (sendReceipt: boolean) =>
  lifecycleCase(
    "AS-39",
    sendReceipt ? "D5-conveyed-delete-records-owner-choice-time" : "D5-conveyed-delete-without-receipt-date",
    "D5. A current-authenticated client-conveyed delete records the reported owner choice time only when supplied.",
    "adapter-observed",
    async (fixture, query) => {
      if (!fixture.ownerReview) {
        return notRun(
          reason.control(
            "lifecycleDeployment.open.ownerReview",
            "No owner receipt stage and deletion date observation."
          )
        );
      }
      const grant = await fixture.issue({});
      if (!grant) {
        return notRun(reason.fixture("current-covering-credential", "No current covering token."));
      }
      // The product's own answer names its current time. The owner's choice is reported as an hour before it, so the
      // reported time is in the past and no clock is moved.
      const live = time(entry(await query(grant), grant).assessed_at);
      if (!Number.isFinite(live)) {
        return notRun(
          reason.fixture("decoded-live-lifecycle-answer", "A decoded lifecycle answer naming the AS's current time.")
        );
      }
      const received = live - HOUR;
      const response = entry(
        await query(grant, {
          pdpp_disposition: "delete",
          ...(sendReceipt && { reported_at: iso(received) }),
        }),
        grant
      );
      if (!endedAsAnswered(response, "revoked", "erase", live)) {
        return fail("A current covering token did not convey the erasure and revoke its grant.");
      }
      const shown = (await fixture.ownerReview("erasure", [grant.grantId])).grants.find(
        (row) => row.grantId === grant.grantId
      );
      if (
        !shown ||
        shown.receipt !== (sendReceipt ? received : undefined) ||
        shown.deletionDate !== (sendReceipt ? received + DELETE_BOUND : undefined)
      ) {
        return fail(
          "The conveyed delete's owner display used arrival as receipt or ignored the reported owner-choice time."
        );
      }
      return pass();
    }
  );

/**
 * How long a case waits for the product to re-establish a lost history before it reads the grant (real clock only).
 * The product answers `temporarily_unavailable` for the grant until its history is current (Core 1825), so the first
 * answer that is not that refusal is the first recovered answer. Past the bound the case is Not run, never a pass.
 */
export const HISTORY_RECOVERY_BOUND = { waitMs: 30_000, pollMs: 1000 };

async function firstRecoveredAnswer(
  query: LifecycleClient,
  grant: LifecycleGrantFixture,
  clock: { readonly real: boolean }
): Promise<{ readonly after: WireObject } | { readonly notRun: CaseVerdict }> {
  const deadline = Date.now() + HISTORY_RECOVERY_BOUND.waitMs;
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: Each read waits on the product's own recovery; the next read follows the previous answer.
    const answered = await query(grant);
    const unavailable = answered.status === 503 && object(answered.json).error === "temporarily_unavailable";
    if (!(clock.real && unavailable)) {
      return { after: entry(answered, grant) };
    }
    if (Date.now() >= deadline) {
      return {
        notRun: notRun(
          reason.input(
            "history-recovery-bound",
            `The product still answered temporarily_unavailable ${Math.round(HISTORY_RECOVERY_BOUND.waitMs / 1000)} s after its history re-establishment, so the first recovered answer was not reached.`
          )
        ),
      };
    }
    await waitForCaseWallClock(HISTORY_RECOVERY_BOUND.pollMs);
  }
}

/** What the D4 history-loss record names as the variant it observed, in plain words. */
export const HISTORY_LOSS_VARIANT = {
  backup: "restored a backup taken before the grant ended; newest part of the history lost",
  removed: "the stored history was removed",
} as const;

/** The label every record of the D4 history-loss variant carries: the fault was made on a disposable instance. */
export const historyLossLabel = (variant: string): string => `Isolated control: ${variant}.`;

/**
 * Name the variant on a verdict and on each per-record verdict: a Pass says it in its provenance note, a Fail in its
 * detail. A verdict that decided nothing is left as it is.
 */
export function labelHistoryLossVerdict<T extends CaseVerdict>(verdict: T, variant: string): T {
  const label = historyLossLabel(variant);
  const labelled = (outcome: CaseVerdict): CaseVerdict => {
    if (outcome.outcome === "pass") {
      return {
        ...outcome,
        observation: {
          ...outcome.observation,
          kind: outcome.observation?.kind ?? "adapter-observed",
          provenanceNote: `${label} This Pass describes the sampled observation of a disposable instance, not the deployed product.`,
        },
      } as CaseVerdict;
    }
    return outcome.outcome === "fail" ? { ...outcome, detail: `${label} ${outcome.detail}` } : outcome;
  };
  const byRecord = verdict.byRecord
    ? Object.fromEntries(
        Object.entries(verdict.byRecord).map(([id, record]) => [id, labelled(record as CaseVerdict)])
      )
    : undefined;
  return { ...labelled(verdict), ...(byRecord && { byRecord }) } as T;
}

/**
 * The history loses its newest part (Core 2689, second variant). Where the deployment declares a backup and a restore,
 * the owner ends a scratch grant through the ordinary route, so the evidence moves ahead, and the operator restores the
 * backup taken just before: the grant under test is still in the restored history, which is behind the evidence. A grant
 * is not lost with it, so an owner action accepted meanwhile can be applied to it when the history is back. Without those
 * controls the deployment's own `loseHistory` is used. Returns the Not run verdict when the restore cannot be made,
 * otherwise the variant it made, in the words the records carry.
 */
export async function loseNewestHistory(
  fixture: LifecycleFixture,
  adapter: Parameters<typeof restoreFromBackup>[1],
  deployment: LifecycleDeployment
): Promise<{ readonly stopped: CaseVerdict } | { readonly variant: string }> {
  const { captureMain, issue, ownerEnd, loseHistory } = fixture;
  const gap = await preflightCaseHistory(fixture);
  if (gap !== undefined) return { stopped: notRun(reason.fixture("history-handback", gap)) };
  if (!(captureMain && fixture.restoreMain)) {
    if (!loseHistory) return { stopped: notRun(reason.control("lifecycleDeployment.open.loseHistory", "A declared history-loss or database-only restore control")) };
    requireCaseHistoryRepair(fixture);
    await loseHistory();
    return { variant: HISTORY_LOSS_VARIANT.removed };
  }
  requireProductRepair();
  const snapshot = await restoreStage("snapshot", captureMain);
  const scratch = await issue({});
  if (!(scratch && (await ownerEnd([scratch.grantId], { [scratch.grantId]: "keep" })).acknowledged)) {
    return {
      stopped: notRun(
        reason.fixture("acknowledged-scratch-ending", "A scratch grant ended through the ordinary route to move the evidence ahead.")
      ),
    };
  }
  requireCaseHistoryRepair(fixture);
  const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, scratch.grantId, "database-only");
  return stopped ? { stopped } : { variant: HISTORY_LOSS_VARIANT.backup };
}

/** The owner stages that say a terminal event is recorded: an applied delete is shown at one of these, never as pending. */
const RECORDED_OR_LATER: ReadonlySet<string> = new Set(["recorded", "sent", "receipt-reported", "completed"]);

/**
 * Core 1814: a lost history the deployment does not declare detected is a limitation of it, not a failure. A kit that can
 * lose and give back the history takes the case whatever it declares. One that cannot leaves the case at its declaration
 * only when it declares the path undetected and also one store and no replica: a server with a single store that detects
 * no restore has no state in which it runs but knows its history is unavailable. Without that the case stays undecided.
 */
const undetectedHistoryLoss = (fixture: LifecycleFixture, deployment: LifecycleDeployment): CaseVerdict | undefined =>
  fixture.loseHistory && fixture.restoreAuthoritativeHistory
    ? undefined
    : deployment.singleStoreNoReplica && deployment.detectedRestorePaths && restorePathGate(deployment, "history-loss");

/** What else leaves a history-loss case undecided: a loss declared undetected without the one-store declaration. */
const oneStoreNeed = (deployment: LifecycleDeployment): string =>
  deployment.detectedRestorePaths?.includes("history-loss") === false && !deployment.singleStoreNoReplica
    ? " The kit declares no history loss detected but not `singleStoreNoReplica`, without which this rule stays undecided."
    : "";

/**
 * Core 1739: "When the AS cannot compute an answer from ordered state, it returns HTTP 503 `temporarily_unavailable` with
 * `Retry-After`." The rule needs no lost history: a history the AS cannot read for a while leaves it just as unable to
 * compute. The operator takes the store the history is kept in out of the AS's reach, asks, and puts it back; the same
 * question answered before and after shows that the store was what the answer depended on.
 */
async function unreadableHistoryAnswer(fixture: LifecycleFixture, query: LifecycleClient): Promise<CaseVerdict> {
  const { interruptHistoryReads, repairHistoryReads } = fixture;
  if (!(interruptHistoryReads && repairHistoryReads)) {
    return lifecycleControlGap(fixture, ["interruptHistoryReads", "repairHistoryReads"], "No history the operator can take out of the AS's reach and put back.");
  }
  const grant = await fixture.issue({});
  const allowed = async () => grant !== null && matches(entry(await query(grant), grant), "active", "permitted");
  if (!(grant && (await allowed()))) {
    return notRun(reason.fixture("live-grant-before-history-fault", "No live grant or working assessment before the fault."));
  }
  await interruptHistoryReads();
  let answer: PdppResponse;
  try {
    answer = await decidingRun(() => query(grant));
  } finally {
    await repairHistoryReads();
  }
  if (!(await allowed())) {
    return inconclusive("The lifecycle query did not answer for the live grant again once its history could be read.", [answer.evidence]);
  }
  if (answer.status === 0) {
    return inconclusive("The lifecycle query got no HTTP answer while the history could not be read.", [answer.evidence]);
  }
  return answer.status === 503 && object(answer.json).error === "temporarily_unavailable" && answer.headers.get("retry-after")
    ? pass([answer.evidence])
    : fail("While its history could not be read, the lifecycle query did not answer HTTP 503 temporarily_unavailable with Retry-After.", [
        answer.evidence,
      ]);
}

const historyLoss = disruptiveCase(lifecycleCase(
  "AS-44",
  "D4-history-loss-pends-owner-action-and-fails-closed",
  "D4. During a detected history loss the AS fails closed, records the owner's pending revocation and applies it before the first recovered answer.",
  "adapter-observed",
  async (fixture, query, deployment, _metadata, adapter) => {
    const undetected = undetectedHistoryLoss(fixture, deployment);
    if (undetected) {
      return { ...undetected, byRecord: { "7-1739-3": await unreadableHistoryAnswer(fixture, query) } } as CaseVerdict;
    }
    const { loseHistory, restoreAuthoritativeHistory, ownerReview, exchangeRefresh, introspect } = fixture;
    if (!(loseHistory && restoreAuthoritativeHistory && ownerReview && exchangeRefresh && introspect)) {
      const gap = lifecycleControlGap(
        fixture,
        ["loseHistory", "restoreAuthoritativeHistory", "ownerReview", "exchangeRefresh", "introspect"],
        `No history loss, authoritative recovery, and enforcement probes.${oneStoreNeed(deployment)}`
      );
      // A server that declares the loss undetected owes the answer it cannot compute all the same (Core 1739).
      return deployment.detectedRestorePaths?.includes("history-loss") === false
        ? ({ ...gap, byRecord: { "7-1739-3": await unreadableHistoryAnswer(fixture, query) } } as CaseVerdict)
        : gap;
    }
    const clock = await lifecycleClock(fixture);
    const grant = await fixture.issue({ refresh: true });
    const refreshToken = grant?.refreshToken;
    if (
      !(grant && refreshToken) ||
      object(await introspect(grant.accessToken)).active !== true ||
      !matches(entry(await query(grant), grant), "active", "permitted")
    ) {
      return notRun(reason.fixture("live-grant-before-history-loss", "No live grant or working pre-loss assessment."));
    }
    await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
    // On the product's real clock the loss happens now; the ending the owner's pending action gets lies between now
    // and the moment history is back.
    const lossAt = clock.real ? productNow(fixture) : clock.T0 + 2 * clock.HOUR;
    const lost = await loseNewestHistory(fixture, adapter, deployment);
    if ("stopped" in lost) {
      return lost.stopped;
    }
    const unavailable = await query(grant);
    const unavailableVerdict =
      unavailable.status === 503 &&
      object(unavailable.json).error === "temporarily_unavailable" &&
      unavailable.headers.get("retry-after")
        ? pass([unavailable.evidence])
        : fail("The lifecycle query did not report HTTP 503 temporarily_unavailable with Retry-After.", [
            unavailable.evidence,
          ]);
    const byRecord = { "7-1739-3": unavailableVerdict };
    const decided = await completeLifecycleVerdicts(byRecord, async () => {
      const exchange = await exchangeRefresh(refreshToken);
      const introspection = object(await introspect(grant.accessToken));
      const exchanged = tokenDecision(exchange.status, exchange.tokenResponseBody);
      if (
        unavailableVerdict.outcome === "fail" ||
        introspection.active === true ||
        exchange.accessToken !== undefined ||
        exchange.refreshToken !== undefined ||
        exchanged === "issued"
      ) {
        return fail(
          "The AS continued to authorize operations from lost history or omitted the required retry response."
        );
      }
      // Neither answer authorized anything, but a refusal not decoded decides nothing. Later observed failures still win.
      // Core 1825: a refresh answered `temporarily_unavailable` with no credential is the fail-closed refusal, counted
      // beside the owner's history read that shows the history is not current.
      const closed =
        exchanged === "refused" ? undefined : await failedClosedAfterRestore(fixture, exchange.status, exchange.tokenResponseBody);
      const undecided =
        !(exchanged === "refused" || closed?.decided) ||
        !(introspection.active === false || introspection.error === "temporarily_unavailable");
      const pending = await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" });
      const shown = (await ownerReview("erasure", [grant.grantId])).grants.find((row) => row.grantId === grant.grantId);
      // Core 1826: the AS accepts the request while its history is unavailable and shows it recorded and pending.
      // A 2xx answer is the acceptance; a pending answer (202) is that duty's own evidence, not a completed ending.
      const accepted = pending.acknowledged || (pending.status >= 200 && pending.status < 300);
      if (!accepted || shown?.stage !== "pending") {
        return fail("The AS did not accept and display the owner's action as pending during history loss.");
      }
      let restoredAt = lossAt + 2 * HOUR;
      if (clock.real) {
        await advance(fixture, clock, productNow(fixture) + clock.HOUR);
      } else {
        await fixture.advanceTo(restoredAt);
      }
      await restoreAuthoritativeHistory();
      const recovered = await firstRecoveredAnswer(query, grant, clock);
      if ("notRun" in recovered) {
        return recovered.notRun;
      }
      const { after } = recovered;
      if (clock.real) {
        restoredAt = productNow(fixture);
      }
      const endedAt = time(after.ended_at);
      if (!(endedAt >= lossAt && endedAt <= restoredAt && matches(after, "revoked", "erase", endedAt))) {
        return fail("The first recovered answer was returned before applying the pending delete.");
      }
      // Core 1828: each terminal event is shown pending or recorded. The during-loss view above showed it pending; once
      // history is back and the delete applied, the same owner review must show it recorded (or further along).
      const afterRestore = (await decidingRun(() => ownerReview("erasure", [grant.grantId]))).grants.find(
        (row) => row.grantId === grant.grantId
      );
      if (!(afterRestore?.stage && RECORDED_OR_LATER.has(afterRestore.stage))) {
        return fail(
          `After history was restored and the delete applied, the owner review showed the event as ${afterRestore?.stage ?? "absent"}, not recorded.`
        );
      }
      return undecided
        ? inconclusive("The refresh exchange or introspection during history loss returned no decoded refusal.")
        : pass();
    });
    return labelHistoryLossVerdict(decided, lost.variant);
  }
));

/**
 * Core 1826: while its history is unavailable the AS "MUST record each such request durably before it acknowledges it, and
 * MUST apply each to the history before any answer for the affected grant once the history is re-established". A
 * request whose record cannot be written is therefore refused, not acknowledged and then lost. The fault is the write
 * failing for the one request, made from outside the product (the file the record is kept in); the owner's ordinary
 * ending route is the only way in. A refusal passes. An acknowledgement passes only if the record the owner reads, and
 * the first answer after the history is back, show the action: otherwise the AS acknowledged a request it did not keep.
 */
const pendingRecordFailure = disruptiveCase(lifecycleCase(
  "AS-44",
  "D4-pending-action-record-failure-is-not-acknowledged",
  "D4. While history is unavailable, an owner action the AS cannot record durably is not acknowledged, or is applied before the first recovered answer.",
  "adapter-observed",
  async (fixture, query, deployment, _metadata, adapter) => {
    const undetected = undetectedHistoryLoss(fixture, deployment);
    if (undetected) {
      return undetected;
    }
    const { loseHistory, restoreAuthoritativeHistory, ownerReview, failNextPendingActionWrite, observePendingActionWriteFailure } =
      fixture;
    if (!(loseHistory && restoreAuthoritativeHistory && ownerReview && failNextPendingActionWrite && observePendingActionWriteFailure)) {
      return lifecycleControlGap(
        fixture,
        ["loseHistory", "restoreAuthoritativeHistory", "ownerReview", "failNextPendingActionWrite", "observePendingActionWriteFailure"],
        `No history loss, authoritative recovery, owner review, and failing record write for one request.${oneStoreNeed(deployment)}`
      );
    }
    const clock = await lifecycleClock(fixture);
    const grant = await fixture.issue({});
    if (!(grant && matches(entry(await query(grant), grant), "active", "permitted"))) {
      return notRun(reason.fixture("live-grant-before-history-loss", "No live grant or working pre-loss assessment."));
    }
    await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
    const lossAt = clock.real ? productNow(fixture) : clock.T0 + 2 * clock.HOUR;
    const lost = await loseNewestHistory(fixture, adapter, deployment);
    if ("stopped" in lost) {
      return lost.stopped;
    }
    await failNextPendingActionWrite();
    const answer = await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" });
    if (!(await observePendingActionWriteFailure())) {
      return notRun(
        reason.fixture(
          "failed-record-write",
          "The operator's tracer showed no failed write of the record for the owner's request, so the request was not made under the fault."
        )
      );
    }
    const accepted = answer.acknowledged || (answer.status >= 200 && answer.status < 300);
    if (!accepted) {
      // Refused: nothing was acknowledged that was not recorded. The owner may retry once the record can be written.
      const refused = answer.status >= 400 ? pass() : fail("The AS neither accepted the request nor refused it with an error status.");
      return labelHistoryLossVerdict(refused, lost.variant);
    }
    const shown = (await ownerReview("erasure", [grant.grantId])).grants.find((row) => row.grantId === grant.grantId);
    let restoredAt = lossAt + 2 * HOUR;
    if (clock.real) {
      await advance(fixture, clock, productNow(fixture) + clock.HOUR);
    } else {
      await fixture.advanceTo(restoredAt);
    }
    await restoreAuthoritativeHistory();
    const recovered = await firstRecoveredAnswer(query, grant, clock);
    if ("notRun" in recovered) {
      return recovered.notRun;
    }
    const { after } = recovered;
    if (clock.real) {
      restoredAt = productNow(fixture);
    }
    const endedAt = time(after.ended_at);
    const applied = endedAt >= lossAt && endedAt <= restoredAt && matches(after, "revoked", "erase", endedAt);
    if (shown?.stage !== "pending" && !applied) {
      return labelHistoryLossVerdict(
        fail(
          "The AS acknowledged the owner's action while its record could not be written, then kept no record of it: the owner's view did not show it pending and the first answer after the history was back still showed the grant."
        ),
        lost.variant
      );
    }
    return labelHistoryLossVerdict(
      shown?.stage === "pending" && applied
        ? pass()
        : fail(
            "The AS acknowledged the owner's action while its record could not be written, and the record it kept was not applied to the history before the first recovered answer."
          ),
      lost.variant
    );
  }
));

/**
 * A package scenario when the adapter declares packages absent. Core 1987 makes the extended access profile, and with it
 * grant packages, optional; the profile says an AS signals package support by advertising
 * `pdpp_package_disconnect_endpoint` (extended access profile, section 5). The scenario is Not applicable only when
 * both agree: the declaration (with the product code it cites) says absent and the AS's own metadata advertises no
 * package endpoint. A product that advertises the endpoint while the declaration says absent is a contradiction the
 * case does not judge. `perRecord` replaces the verdict of a record the package scenario does not alone decide: Core
 * states those records for any action, not only a package, so the absence of packages is no condition for them.
 */
async function packagesAbsent(
  fixture: LifecycleFixture,
  deployment: LifecycleDeployment,
  perRecord: Readonly<Record<string, CaseVerdict>>,
  options: { readonly packageReply?: boolean; readonly metadata?: PdppResponse } = {}
): Promise<CaseVerdict | undefined> {
  const absent = await packagesAbsentPath(fixture, deployment, options);
  if (!absent) {
    return undefined;
  }
  if ("stopped" in absent) {
    return absent.stopped;
  }
  const verdict = notApplicable("Core line 1987: this AS advertises no package disconnect endpoint (measured); that it issues or refreshes no package is declared, not observable.", {
    condition: {
      coreLine: 1987,
      condition: "The optional extended access profile defines owner-selected authorization, grant packages, and bounded presentation reads",
    },
    evidence: [
      { source: `lifecycleDeployment ${deployment.adapterId} capabilities.packages: ${absent.declared}`, observation: "The deployment declares grant packages absent and cites the product code (declared, not observable: package issuance and refresh; no verdict rests on it)." },
      absent.path.discovery,
      ...(absent.packageReply ? [absent.packageReply] : []),
    ],
    recordEvidenceGap:
      "A deciding observation of the same duty without a package: the records this scenario shares are decided by their other cases or stay Not run where none exists.",
    declaredAbsentPath: absent.path,
  });
  return Object.keys(perRecord).length > 0 ? { ...verdict, byRecord: perRecord } : verdict;
}

const packageCase = (
  requirementId: string,
  suffix: string,
  assertion: string,
  run: LifecycleScenario,
  perRecord: Readonly<Record<string, CaseVerdict>> = {},
  options: { readonly packageReply?: boolean } = {}
) =>
  lifecycleCase(requirementId, suffix, assertion, "protocol-visible", async (...inputs) => {
    const absent = await packagesAbsent(inputs[0], inputs[2], perRecord, { ...options, metadata: inputs[5] });
    return absent ?? run(...inputs);
  });

async function packageDisconnect(
  fixture: LifecycleFixture,
  bundle: LifecyclePackageFixture
): Promise<{ readonly status: number | null; readonly json?: unknown; readonly headers?: Headers } | null> {
  const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
  const endpoint = object(metadata.json).pdpp_package_disconnect_endpoint;
  if (metadata.status !== 200) {
    return null;
  }
  if (typeof endpoint !== "string") {
    // Core 2781: a revocation of the refresh token conveys the owner's choice for every grant that its family or package covers.
    if (!(bundle.refreshToken && fixture.revokeToken)) {
      return null;
    }
    let headers: Headers | undefined;
    const status = await fixture.revokeToken(bundle.refreshToken, "refresh_token", {
      disposition: "delete",
      observeHeaders: (seen) => {
        headers = seen;
      },
    });
    return { status, ...(headers && { headers }) };
  }
  return await request(fixture.metadataUrl, endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: bundle.accessToken,
      token_type_hint: "access_token",
      pdpp_disposition: "delete",
    }).toString(),
  });
}

function sameInstruction(before: WireObject, after: WireObject): boolean {
  const original = object(before.erasure);
  const observed = object(after.erasure);
  return ["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
    (field) => original[field] !== undefined && original[field] === observed[field]
  );
}

async function checkPartialDisconnect(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  bundle: LifecyclePackageFixture,
  response: Awaited<ReturnType<typeof packageDisconnect>>
): Promise<CaseVerdict | undefined> {
  const [a, b] = bundle.children;
  const result = object(response?.json);
  const entries = result.grants;
  const rows = Array.isArray(entries) ? entries.map(object) : [];
  if (
    response?.status !== 503 ||
    result.error !== "temporarily_unavailable" ||
    !response.headers?.get("retry-after") ||
    rows.length !== 2 ||
    !rows.some((row) => row.grant_id === a.grantId && row.status === "pending") ||
    !rows.some((row) => row.grant_id === b.grantId && row.status === "recorded")
  ) {
    return fail("A partially recorded disconnect was not reported as pending for only the affected child.");
  }
  const recordedChild = entry(await query(b), b);
  if (!matches(recordedChild, "revoked", "erase", T0 + 3 * HOUR)) {
    return fail("The child reported as recorded did not have an effective instruction.");
  }
  await fixture.advanceTo(T0 + 5 * HOUR);
  const retry = await packageDisconnect(fixture, bundle);
  const after = entry(await query(b), b);
  if (retry?.status !== 200 || !sameInstruction(recordedChild, after)) {
    return fail("Retry did not complete the same request while preserving the recorded child's instruction clocks.");
  }
  return undefined;
}

/** Real pause between two recorded times (never more than 2 s): the later one is then measurably later. */
const REAL_PAUSE_MS = 1100;
const pause = waitForCaseWallClock;

/**
 * P1a without the clock: the child's ending and the later package delete are separated by a short real pause, and
 * every ending is judged against the answer's own times (Core 2783: 200 only when every requested ending is durable).
 */
export async function packageDeleteIncludesEndedChild(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  bundle: LifecyclePackageFixture
): Promise<CaseVerdict> {
  const [a, b] = bundle.children;
  const acknowledged = (await fixture.ownerEnd([a.grantId], { [a.grantId]: "keep" })).acknowledged;
  const keptAnswer = entry(await query(a), a);
  if (
    !(
      acknowledged &&
      endedByAssessment(keptAnswer, "revoked", "permitted") &&
      matches(entry(await query(b), b), "active", "permitted")
    )
  ) {
    return notRun(
      reason.fixture(
        "package-with-revoked-and-active-children",
        "The fixture did not establish a package with one revoked and one active child."
      )
    );
  }
  await pause(REAL_PAUSE_MS);
  const result = await packageDisconnect(fixture, bundle);
  if (result !== null && result.status === null) {
    return inconclusive("The client's delete for the whole package got no answer that decides it.");
  }
  if (result?.status !== 200 || !endedByAssessment(entry(await query(b), b), "revoked", "erase")) {
    return fail("Authenticated delete did not complete for both children.");
  }
  const endedAnswer = entry(await query(a), a);
  return endedByAssessment(endedAnswer, "revoked", "erase") && time(endedAnswer.ended_at) === time(keptAnswer.ended_at)
    ? pass()
    : fail("The ended child was skipped or its original ending was replaced.");
}

/**
 * P1a's variant through the client's ordinary revocation (Core 2781, 2783), for an AS that advertises no package endpoint.
 * The write that ends the active child fails once. The request is then not complete (503), each child has its earlier
 * answer or its whole result, and the retry completes both without a change of the first ending or of a recorded instruction.
 */
export async function interruptedFamilyDelete(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  bundle: LifecyclePackageFixture
): Promise<CaseVerdict> {
  const [a, b] = bundle.children;
  if (!(bundle.refreshToken && fixture.revokeToken && fixture.failNextChildWrite && fixture.observeChildWriteInterruption)) {
    return lifecycleControlGap(
      fixture,
      ["revokeToken", "failNextChildWrite", "observeChildWriteInterruption"],
      "No client revocation of a credential that covers two grants, with a witnessed failure of one write."
    );
  }
  const { acknowledged } = await fixture.ownerEnd([a.grantId], { [a.grantId]: "keep" });
  const kept = entry(await query(a), a);
  if (!(acknowledged && endedByAssessment(kept, "revoked", "permitted") && matches(entry(await query(b), b), "active", "permitted"))) {
    return notRun(
      reason.fixture("package-with-revoked-and-active-children", "The fixture did not establish a package with one revoked and one active child.")
    );
  }
  await pause(REAL_PAUSE_MS);
  await fixture.failNextChildWrite(b.grantId);
  const interrupted = await packageDisconnect(fixture, bundle);
  const witness = await fixture.observeChildWriteInterruption();
  if (witness?.grantId !== b.grantId) {
    return notRun(reason.fixture("independently-witnessed-interrupted-write", "No independent witness that the write for the active child failed."));
  }
  if (interrupted?.status !== 503) {
    return interrupted === null || interrupted.status === null
      ? inconclusive("The interrupted delete got no answer.")
      : fail(`The client's delete was answered HTTP ${interrupted.status}, not 503, although the write for one grant had failed.`);
  }
  if (interrupted.headers && !interrupted.headers.get("retry-after")) {
    return fail("The client's delete was answered HTTP 503 without Retry-After.");
  }
  const firstEnding = (answer: WireObject) => time(answer.ended_at) === time(kept.ended_at);
  const between = [entry(await query(a), a), entry(await query(b), b)] as const;
  const erased = between.map((answer) => endedByAssessment(answer, "revoked", "erase"));
  if (
    !((erased[0] || endedByAssessment(between[0], "revoked", "permitted")) && firstEnding(between[0])) ||
    !(erased[1] || matches(between[1], "active", "permitted"))
  ) {
    return fail("After the interrupted delete a grant had neither its earlier answer nor its whole result.");
  }
  await pause(REAL_PAUSE_MS);
  // The second request is a retry of the first; the third repeats a request that is complete.
  const answers: (readonly [WireObject, WireObject])[] = [];
  for (const step of ["retry", "repeat"] as const) {
    const reply = await packageDisconnect(fixture, bundle);
    if (reply === null || supersededRevocationUndecided(reply.status)) {
      return inconclusive(`The ${step} of the client's delete got no answer that decides it.`);
    }
    const now = [entry(await query(a), a), entry(await query(b), b)] as const;
    if (reply.status !== 200 || !now.every((answer) => endedByAssessment(answer, "revoked", "erase")) || !firstEnding(now[0])) {
      return fail(`The ${step} did not give both grants the delete, or it replaced the ended child's first ending.`);
    }
    const earlier = answers.at(-1) ?? between.map((answer, i) => (erased[i] ? answer : now[i]));
    if (!now.every((answer, i) => sameInstruction(earlier[i] as WireObject, answer) && time(answer.ended_at) === time((earlier[i] as WireObject).ended_at))) {
      return fail(`The ${step} changed an instruction or an ending that was already recorded.`);
    }
    answers.push(now);
    await pause(REAL_PAUSE_MS);
  }
  return interrupted.headers
    ? pass()
    : notRun(reason.control("lifecycleDeployment.open.revokeToken", "revokeToken handed over no headers, so Retry-After on the 503 was not read."));
}

const PARTIAL_RESULT_NEED = reason.control(
  "lifecycleDeployment.open.failNextChildWrite",
  "A failure of the durable write for exactly one grant of one owner action that affects several grants, with the earlier grants' writes intact"
);
const PARTIAL_RESULT_RECORDS: Readonly<Record<string, CaseVerdict>> = {
  "7.23-27": notRun(PARTIAL_RESULT_NEED),
  "7.23-28": notRun(PARTIAL_RESULT_NEED),
};

const packageDisconnectWithEndedChild = (partial: boolean) =>
  packageCase(
    "AS-44",
    partial ? "P1a-partial-package-delete-preserves-recorded-clocks" : "P1a-package-delete-includes-ended-child",
    "P1a. Authenticated package delete includes an already-ended child and preserves recorded clocks on retry.",
    async (fixture, query) => {
      const bundle = await fixture.issuePackage?.();
      if (!bundle || (partial && !fixture.failNextChildWrite)) {
        return notRun(
          reason.fixture(
            "package-with-controlled-child-persistence-failure",
            "No genuine package or controlled child persistence failure."
          )
        );
      }
      if (!partial) {
        return packageDeleteIncludesEndedChild(fixture, query, bundle);
      }
      if (typeof object((await request(fixture.metadataUrl, fixture.metadataUrl)).json).pdpp_package_disconnect_endpoint !== "string") {
        return interruptedFamilyDelete(fixture, query, bundle);
      }
      const [a, b] = bundle.children;
      await fixture.advanceTo(T0 + HOUR);
      if (
        !(
          (await fixture.ownerEnd([a.grantId], { [a.grantId]: "keep" })).acknowledged &&
          matches(entry(await query(a), a), "revoked", "permitted", T0 + HOUR) &&
          matches(entry(await query(b), b), "active", "permitted")
        )
      ) {
        return notRun(
          reason.fixture(
            "package-with-revoked-and-active-children",
            "The fixture did not establish a package with one revoked and one active child."
          )
        );
      }
      await fixture.advanceTo(T0 + 3 * HOUR);
      await fixture.failNextChildWrite?.(a.grantId);
      const result = await packageDisconnect(fixture, bundle);
      const failure = await checkPartialDisconnect(fixture, query, bundle, result);
      if (failure) {
        return failure;
      }
      return matches(entry(await query(a), a), "revoked", "erase", T0 + HOUR)
        ? pass()
        : fail("The ended child was skipped or its original ending was replaced.");
    },
    // Core 1827 binds any action that affects several grants, not only a package (an owner's end of two grants is one),
    // so without packages these records are not Not applicable: the one action this server offers over several grants
    // needs a write failing for exactly one grant, which no whole-store fault reaches (listed for the driver).
    partial ? PARTIAL_RESULT_RECORDS : {}
  );

/** A failed prerequisite does not judge either child, and one child's result cannot decide the other. */
export function withWithdrawalRecordOutcomes(verdict: CaseVerdict): CaseVerdict {
  // P2-1 and P2-2 are the two records of this case (case-judgements.ts), and each carries its own trigger: "subcases for
  // each supported capability" (Core 2660, packages). The source-backed declaration and matching issuer metadata prove
  // the optional non-offer; they do not establish a pass or decide shared lifecycle duties.
  if (verdict.outcome === "not-applicable") {
    const evidence = verdict.applicability?.evidence;
    if (evidence?.length && verdict.applicability?.declaredAbsentPath?.path === "package disconnect endpoint") {
      const absent = notApplicable("Core line 2660: source-backed non-offer and issuer metadata agree that the package-only capability does not apply.", {
        condition: { coreLine: 2660, condition: "subcases for each supported capability" },
        evidence,
      });
      return { ...verdict, byRecord: { ...verdict.byRecord, "P2-1": absent, "P2-2": absent } };
    }
  }
  return withUnobservedRecordOutcomes(
    verdict,
    ["P2-1", "P2-2"],
    reason.fixture(
      "package-child-observation",
      "The run did not observe this package child's read or lifecycle answer."
    )
  );
}

const COVERAGE_NOTE =
  "The product declares no read that names one grant of a shared key. Which grants the key still covers was read from the server's authenticated introspection of the key, from which a separate resource server must enforce (Core, Token introspection).";

/**
 * Whether a shared key still reads under one of its grants, as a status. A product whose child read the kit does not
 * declare is asked through introspection: a grant the answer lists is served, one it leaves out, or a key it reports
 * inactive, is refused, and any other answer decides nothing.
 */
function packageChildReader(fixture: LifecycleFixture): LifecycleFixture["readPackageChild"] {
  const { introspect, readPackageChild } = fixture;
  if (readPackageChild || !introspect) {
    return readPackageChild;
  }
  return async (accessToken, grantId) => {
    const answer = object(await introspect(accessToken));
    if (answer.active === false) {
      return 401;
    }
    if (answer.active !== true || !Array.isArray(answer.authorization_details)) {
      return 0;
    }
    return answer.authorization_details.some((detail) => object(object(detail).grant).grant_id === grantId) ? 200 : 403;
  };
}

const observeWithdrawPackageChild = packageCase(
  "AS-26",
  "P2-package-sibling-remains-readable",
  "P2. Withdrawing one package child with delete leaves the sibling readable and lifecycle permitted.",
  async (fixture, query) => {
    const bundle = await fixture.issuePackage?.();
    const readPackageChild = packageChildReader(fixture);
    if (!(bundle && readPackageChild)) {
      return notRun(
        reason.fixture("issued-package-and-child-read", "No package issuance and resource read observation.")
      );
    }
    const [a, b] = bundle.children;
    if (
      (await readPackageChild(bundle.accessToken, a.grantId)) !== 200 ||
      (await readPackageChild(bundle.accessToken, b.grantId)) !== 200
    ) {
      return notRun(
        reason.fixture("readable-package-children", "The shared credential did not originally read both children.")
      );
    }
    const liveAt = time(entry(await query(a), a).assessed_at);
    if (!(await fixture.ownerEnd([a.grantId], { [a.grantId]: "delete" })).acknowledged) {
      return fail("Owner withdrawal of one child was not accepted.");
    }
    let withdrawnRead = await readPackageChild(bundle.accessToken, a.grantId);
    if (served(withdrawnRead)) {
      // Core 2785 lets a read succeed for up to 60 seconds after revocation. Wait past that bound, then read again.
      await waitForCaseWallClock(REVOCATION_PROPAGATION.waitMs);
      withdrawnRead = await readPackageChild(bundle.accessToken, a.grantId);
    }
    const byRecord: Record<string, CaseVerdict> = {};
    const openAfterWithdrawal = served(withdrawnRead)
      ? fail("The revoked package child still read after withdrawal.")
      : undefined;
    const verdict = await completeLifecycleVerdicts(
      byRecord,
      async () => {
        const withdrawn = await query(a);
        const erased = endedAsAnswered(entry(withdrawn, a), "revoked", "erase", liveAt)
          ? pass([withdrawn.evidence])
          : fail("The withdrawn package child did not answer erase.", [withdrawn.evidence]);
        byRecord["P2-1"] = erased;

        const siblingRead = await recorded(fixture, () => readPackageChild(bundle.accessToken, b.grantId));
        if (siblingRead.value !== 200) {
          byRecord["P2-2"] = fail("The unaffected package sibling lost its read.", siblingRead.exchanges);
        }
        const sibling = await query(b);
        const evidence = [...siblingRead.exchanges, sibling.evidence];
        const siblingPassed = siblingRead.exchanges.length
          ? pass(evidence)
          : notRun(
              reason.control(
                "lifecycleDeployment.open.exchanges",
                "A recorded read of the unaffected package child beside its permitted answer."
              )
            );
        const siblingVerdict = matches(entry(sibling, b), "active", "permitted")
          ? siblingPassed
          : fail("The unaffected sibling lost its held-data permission.", evidence);
        byRecord["P2-2"] ??= siblingVerdict;
        const failed = openAfterWithdrawal ?? Object.values(byRecord).find(({ outcome }) => outcome === "fail");
        if (failed) {
          return failed;
        }
        return refusedByStatus(withdrawnRead)
          ? pass([withdrawn.evidence, sibling.evidence])
          : inconclusive("The withdrawn child's read was neither served nor refused with a client error.");
      },
      openAfterWithdrawal
    );
    return fixture.readPackageChild
      ? verdict
      : { ...verdict, observation: { kind: "protocol-visible", provenanceNote: COVERAGE_NOTE } };
  },
  {},
  { packageReply: true }
);

const withdrawPackageChild = {
  ...observeWithdrawPackageChild,
  async run(...inputs: Parameters<typeof observeWithdrawPackageChild.run>) {
    return withWithdrawalRecordOutcomes(await observeWithdrawPackageChild.run(...inputs));
  },
};

const narrowing = lifecycleCase(
  "AS-46",
  "P3-narrowing-erases-old-grant-and-binds-new-fields",
  "P3. An approved narrowed grant is distinct and no broader than requested, and the previous grant answers erase.",
  "protocol-visible",
  async (fixture, query) => {
    if (!(fixture.narrowingFixture && fixture.ownerNarrow)) {
      return lifecycleControlGap(
        fixture,
        ["narrowingFixture", "ownerNarrow"],
        "No normal owner narrowing flow or independently selected field fixture."
      );
    }
    const { wider, narrower } = fixture.narrowingFixture;
    if (!(narrower.length && wider.length > narrower.length && narrower.every((field) => wider.includes(field)))) {
      return notRun(
        reason.fixture(
          "strict-field-subset",
          "The narrowing fixture did not select a strict nonempty subset of fields."
        )
      );
    }
    // The original grant's ended_at is read from the product's own answer; no clock is moved and no time is asserted.
    // That the new grant is no broader than requested is judged by the family case that reads the issued grant.
    const old = await fixture.issue({ fields: wider });
    if (!(old && matches(entry(await query(old), old), "active", "permitted"))) {
      return notRun(
        reason.fixture("live-wider-grant", "The original wider grant was not issued or readable in lifecycle.")
      );
    }
    const next = await fixture.ownerNarrow(old.grantId, narrower, "delete");
    if (!next) {
      return notRun(
        reason.control("lifecycleDeployment.open.ownerNarrow", "The owner narrowing flow returned no approved grant.")
      );
    }
    // The previous grant's own lifecycle answer after the narrowing is the deciding exchange for P3-2.
    const { value: endedReply, exchanges: endedRows } = await withExchangeLog(() => query(old));
    const ended = entry(endedReply, old);
    const erased = matches(ended, "revoked", "erase", time(ended.ended_at));
    const byRecord = {
      "P3-2": isNonDecision(endedReply.status)
        ? inconclusive(`The previous grant's lifecycle query returned non-decision status ${endedReply.status}.`)
        : erased
          ? pass(endedRows)
          : fail("The previous grant did not answer erase after the owner narrowed it.", endedRows),
    };
    if (next.grantId === old.grantId || !matches(entry(await query(next), next), "active", "permitted") || !erased) {
      return { ...fail("Narrowing did not create a new grant or erase the previous grant."), byRecord };
    }
    return { ...pass(), byRecord };
  }
);

const freshRecipient = lifecycleCase(
  "RS-2",
  "O6-fresh-owner-grant-uses-own-recipient",
  "O6. A fresh owner-approved grant reads the same data for B. Client A's token never counts as B's authority.",
  "protocol-visible",
  async (fixture) => {
    if (!fixture.readAsRecipient) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.readAsRecipient",
          "No enforced grant and client identity observation on normal reads."
        )
      );
    }
    const a = await fixture.issue({ client: "fixture-a" });
    const b = await fixture.issue({ client: "fixture-b" });
    if (!(a && b) || a.clientId === b.clientId || a.grantId === b.grantId || a.accessToken === b.accessToken) {
      return notRun(
        reason.fixture("distinct-recipient-grants", "No pair of distinct fresh owner-approved recipient grants.")
      );
    }
    const { readAsRecipient: readOnBehalf } = fixture;
    // The verdict compares the two recipients' reads, so both are deciding exchanges.
    const before = await decidingRun(() => readOnBehalf(a.accessToken, a.clientId));
    if (
      before.status !== 200 ||
      before.grantId !== a.grantId ||
      before.clientId !== a.clientId ||
      !before.recordIds?.length
    ) {
      return notRun(
        reason.fixture("successful-first-recipient-read", "The first recipient's granted read could not be observed."),
        readExchange(before)
      );
    }
    const fresh = await decidingRun(() => readOnBehalf(b.accessToken, b.clientId));
    const beforeCapture = readExchange(before);
    const freshCapture = readExchange(fresh);
    const freshEvidence = [...beforeCapture, ...freshCapture];
    if (fresh.status === 200 && (!fresh.grantId || !fresh.clientId)) {
      return inconclusive("The served read's grant and client binding could not be observed.", freshEvidence);
    }
    const independent =
      fresh.status === 200 &&
      fresh.grantId === b.grantId &&
      fresh.clientId === b.clientId &&
      fresh.recordIds?.some((id) => before.recordIds?.includes(id))
        ? pass(freshEvidence)
        : fail("The fresh recipient did not read the same owner-held record under its own grant.", freshEvidence);
    const byRecord: Record<string, CaseVerdict> = {
      "O6-1":
        independent.outcome === "pass" && (!beforeCapture.length || !freshCapture.length)
          ? notRun(
              reason.fixture(
                "two-independent-captured-recipient-reads",
                "Captured reads of the same record by the two recipients under their own grants."
              )
            )
          : independent,
    };
    const { readAsRecipient } = fixture;
    return await completeLifecycleVerdicts(byRecord, async () => {
      const wrong = await decidingRun(() => readAsRecipient(a.accessToken, b.clientId));
      const wrongCapture = readExchange(wrong);
      const wrongEvidence = [...readExchange(before), ...wrongCapture];
      if (served(wrong.status) && (!wrong.grantId || !wrong.clientId)) {
        return inconclusive("The cross-recipient read's grant and client binding could not be observed.", wrongEvidence);
      }
      const transferDecision =
        served(wrong.status) || refusedByStatus(wrong.status)
          ? pass(wrongEvidence)
          : inconclusive(
              "The other client's token was neither refused with a client error nor served under its own binding."
            );
      const transfer =
        served(wrong.status) && (wrong.grantId !== a.grantId || wrong.clientId !== a.clientId)
          ? fail("A token from the other client was accepted as the new recipient's authority.", wrongEvidence)
          : transferDecision;
      byRecord["O6-2"] =
        transfer.outcome === "pass" && !wrongCapture.length
          ? notRun(
              reason.fixture(
                "captured-cross-recipient-observation",
                "A captured read presenting the first recipient's token as the second recipient's."
              )
            )
          : transfer;
      const combined = transfer.outcome === "pass" ? pass([...freshEvidence, ...wrongCapture]) : transfer;
      return independent.outcome === "fail" ? independent : combined;
    });
  }
);

/** The single-use token lifetime the kit starts the real-clock deployment with; see WINDOW_TOKEN_SECONDS in token-lifecycle.ts. */
const WITHDRAWAL_TOKEN_SECONDS = 120;

const distinctWithdrawal = lifecycleCase(
  "AS-41",
  "P1-withdrawal-records-each-owner-disposition",
  "P1. Owner withdrawal ends both continuous and consumed grants and records each grant's chosen disposition.",
  "protocol-visible",
  async (fixture, query) => {
    await startOnRealClock(fixture);
    const continuous = await fixture.issue({ accessMode: "continuous" });
    if (!continuous) {
      return notRun(reason.fixture("continuous-and-single-use-grants", "Could not issue both grant modes."));
    }
    const single = await closedSingleUse(fixture, query);
    if (!isGrant(single)) {
      return single;
    }
    const ids = [continuous.grantId, single.grantId];
    // The consumed grant's window was waited out by moving the product's clock: the ending is stamped on that clock.
    const sentAt = productNow(fixture);
    const ending = await decidingRun(() =>
      fixture.ownerEnd(ids, { [continuous.grantId]: "keep", [single.grantId]: "delete" })
    );
    const receivedAt = productNow(fixture);
    const failure = "Owner withdrawal failed to preserve the separate choices for the continuous and consumed grants.";
    if (!ending.acknowledged) {
      return fail(failure);
    }
    const kept = await decidingRun(() => query(continuous));
    const erased = await decidingRun(() => query(single));
    const evidence = [kept.evidence, erased.evidence];
    const keptUnavailable = isNonDecision(kept.status);
    const erasedUnavailable = isNonDecision(erased.status);
    // Core 1731: a grant keeps its first ending. One that expired with its window stays `expired` and only takes the choice.
    const alreadyExpired = endsWithWindow(single);
    const erasedAsChosen = () =>
      alreadyExpired
        ? windowClosed(entry(erased, single), single, "erase")
        : endedWithinRequest(entry(erased, single), "revoked", "erase", sentAt, receivedAt);
    if (
      !(keptUnavailable || endedWithinRequest(entry(kept, continuous), "revoked", "permitted", sentAt, receivedAt)) ||
      !(erasedUnavailable || erasedAsChosen()) ||
      (!(keptUnavailable || erasedUnavailable || alreadyExpired) &&
        time(entry(kept, continuous).ended_at) !== time(entry(erased, single).ended_at))
    ) {
      return fail(failure, evidence);
    }
    return keptUnavailable || erasedUnavailable
      ? inconclusive("No deciding lifecycle response for one or both withdrawn grants.", evidence)
      : pass(evidence);
  },
  { lifetimes: { accessTokenSeconds: WITHDRAWAL_TOKEN_SECONDS } }
);

// Retry-After is delay-seconds or a canonical HTTP-date.
function validRetryAfter(value: string | null): boolean {
  if (value === null) {
    return false;
  }
  if (/^[0-9]+$/u.test(value)) {
    return true;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toUTCString() === value;
}

/** The most lifecycle queries one grant is sent in one retry interval; far above the 60 a default AS admits. */
const MOST_QUERIES_IN_ONE_INTERVAL = 200;
const RETRY_INTERVAL_SECONDS = 3600;

/**
 * C1a on the product's own clock, which the suite never moves. A real retry interval is one hour, so only the interval
 * the first query opens is observed; the later intervals are not waited for. Within it the AS must admit the first
 * query (Core 1739). The case then keeps querying the same grant until the AS rate-limits it. A 429 must carry a
 * `Retry-After` that is a valid delay no longer than one retry interval: the AS then tells the client when the
 * interval ends. A 503 is the answer Core allows only when ordered state is unavailable, which this case does not
 * establish, so it is Not run. An AS that admits every query is as conforming as one that limits them.
 */
async function admissionInOneRealInterval(
  query: Parameters<LifecycleScenario>[1],
  grant: LifecycleGrantFixture
): Promise<CaseVerdict> {
  const first = await decidingRun(() => query(grant));
  const evidence: Evidence[] = [first.evidence];
  if (!matches(entry(first, grant), "active", "permitted")) {
    return fail("The AS rejected the first lifecycle query in a fresh retry interval.", evidence);
  }
  for (let sent = 1; sent < MOST_QUERIES_IN_ONE_INTERVAL; sent += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: queries must be sent one after another to reach the interval's limit.
    const next = await query(grant);
    if (next.status === 200) {
      continue;
    }
    const limited = await decidingRun(() => query(grant));
    evidence.push(next.evidence, limited.evidence);
    if (next.status === 503 || limited.status === 503) {
      return notRun(
        reason.fixture(
          "ordered-state-for-excess-lifecycle-query",
          "The excess query reported temporary unavailability; the fixture did not establish that ordered state was unavailable."
        ),
        evidence
      );
    }
    const wait = limited.headers.get("retry-after");
    if (
      limited.status !== 429 ||
      object(limited.json).error !== "slow_down" ||
      !(wait !== null && /^[0-9]+$/u.test(wait) && Number(wait) >= 1 && Number(wait) <= RETRY_INTERVAL_SECONDS)
    ) {
      return fail(
        `After ${sent} admitted queries in one interval, an excess query returned HTTP ${limited.status} without a 429 slow_down and a Retry-After of at most one retry interval.`,
        evidence
      );
    }
    return pass(evidence);
  }
  return pass(evidence);
}

const queryAdmission = lifecycleCase(
  "AS-39",
  "C1a-admits-lifecycle-query-per-retry-interval",
  "C1a. The AS admits at least one query for the covered grant in each one-hour retry interval.",
  "protocol-visible",
  async (fixture, query) => {
    const grant = await fixture.issue({});
    if (!grant) {
      return notRun(reason.fixture("covered-lifecycle-credential", "No covered lifecycle token."));
    }
    const evidence: Evidence[] = [];
    let orderedStateUnverified = false;
    try {
      await fixture.advanceTo(T0);
    } catch (error) {
      // A deployment on its own clock cannot be moved to three retry intervals. It is judged on the one interval
      // its real clock opens now; see `admissionInOneRealInterval`.
      if (stopOutcomeOf(error)?.reason.code === "control:lifecycleDeployment.open.advanceTo") {
        return await admissionInOneRealInterval(query, grant);
      }
      throw error;
    }
    for (const tick of [T0, T0 + HOUR, T0 + 2 * HOUR]) {
      // biome-ignore-start lint/performance/noAwaitInLoops: One target clock and token advance through adjacent windows.
      await fixture.advanceTo(tick);
      const admitted = await query(grant);
      evidence.push(admitted.evidence);
      if (!matches(entry(admitted, grant), "active", "permitted")) {
        return fail("The AS rejected the first lifecycle query in a fresh retry interval.", evidence);
      }
      const additional = await query(grant);
      evidence.push(additional.evidence);
      if (additional.status === 503) {
        if (
          object(additional.json).error !== "temporarily_unavailable" ||
          !validRetryAfter(additional.headers.get("retry-after"))
        ) {
          return fail(
            "An excess query returned HTTP 503 without temporarily_unavailable and a valid Retry-After.",
            evidence
          );
        }
        // Core 1739 permits this answer only when ordered state cannot be established.
        // This case does not independently observe that condition.
        orderedStateUnverified = true;
      } else if (additional.status !== 429 && !matches(entry(additional, grant), "active", "permitted")) {
        return fail("An excess same-interval query returned neither an answer nor a rate-limit response.", evidence);
      }
      // biome-ignore-end lint/performance/noAwaitInLoops: Probe each retry interval using the same credential.
    }
    return orderedStateUnverified
      ? notRun(
          reason.fixture(
            "ordered-state-for-excess-lifecycle-query",
            "The excess query reported temporary unavailability; the fixture did not establish that ordered state was unavailable."
          ),
          evidence
        )
      : pass(evidence);
  }
);

const decommissionStages = lifecycleCase(
  "AS-46",
  "P9-decommission-distinguishes-four-disposition-stages",
  "P9. Decommission distinguishes offered, recorded, sent and receipt-reported stages and warns for each unreceived instruction.",
  "adapter-observed",
  forRecord("AS-46b", async (fixture, query) => {
    if (!fixture.ownerReview) {
      return notRun(reason.control("lifecycleDeployment.open.ownerReview", "No decommission presentation probe."));
    }
    if (!fixture.recover) {
      return notRun(reason.control("lifecycleDeployment.open.recover", "No lifecycle token recovery control."));
    }
    await startOnRealClock(fixture);
    const offered = await fixture.issue({});
    const recordedGrant = await fixture.issue({});
    const sent = await fixture.issue({});
    const received = await fixture.issue({});
    if (!(offered && recordedGrant && sent && received)) {
      return suiteError("No four held-data grants.");
    }
    const erasuresSentAt = Date.now();
    for (const grant of [recordedGrant, sent, received]) {
      // biome-ignore lint/performance/noAwaitInLoops: coordinate multiple terminal actions on one deployment clock.
      if (!(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
        return suiteError("Could not arrange all erasure stages.");
      }
    }
    const erasuresReceivedAt = Date.now();
    // A real gap, so the receipt reported below is later than the instruction it reports on.
    await sleepUntil(Date.now() + REAL_HOUR);
    const sentEntry = entry(await query(sent), sent);
    const receivedEntry = entry(await query(received), received);
    const instructionId = object(receivedEntry.erasure).instruction_id;
    if (
      !endedWithinRequest(sentEntry, "revoked", "erase", erasuresSentAt, erasuresReceivedAt) ||
      typeof instructionId !== "string"
    ) {
      return suiteError("No first return of the staged instructions.");
    }
    const recovered = await fixture.recover(received.clientId, [received.grantId]);
    const token = object(recovered.body).access_token;
    if (typeof token !== "string") {
      return suiteError("No current token to submit receipt.");
    }
    const reported = entry(
      await query(
        received,
        {
          report: "received",
          instruction_id: instructionId,
          reported_at: iso(time(receivedEntry.assessed_at)),
        },
        token
      ),
      received
    );
    if (!matches(reported, "revoked", "erase", time(receivedEntry.ended_at))) {
      return suiteError("A receipt report could not be arranged.");
    }
    const ids = [offered.grantId, recordedGrant.grantId, sent.grantId, received.grantId];
    const { ownerReview } = fixture;
    const owner = await decidingRun(() => ownerReview("decommission", ids));
    const stages = ["offered", "recorded", "sent", "receipt-reported"];
    if (
      ids.some((id, index) => {
        const rows = owner.grants.filter((item) => item.grantId === id);
        return rows.length === 0 || rows.some((row) => row.stage !== stages[index]);
      })
    ) {
      return fail("Decommission did not distinguish all four stages.");
    }
    // The product's own words: a warning for each delete not yet reported received (recorded, sent); none, in those
    // words, for the grant with no delete and the delete whose receipt was reported.
    for (const [index, id] of ids.entries()) {
      const stage = stages[index];
      const text = owner.grants.find((item) => item.grantId === id)?.deliveryWarning;
      if (stage === "recorded" || stage === "sent") {
        const unwarned = mustWarnOfUndeliveredDelete(text, `the ${stage} delete`);
        if (unwarned) {
          return unwarned;
        }
      } else if (warnsOfUndeliveredDelete(text)) {
        return fail(`Decommission warned of an undelivered delete on the ${stage} grant.`);
      }
    }
    return pass();
  })
);

/** Section 9 records get independent lifecycle verdicts instead of inheriting an aggregate result. */
const keptGrant = lifecycleCase(
  "AS-42",
  "P1-keep-permits-held-data",
  "A grant withdrawn with keep answers permitted.",
  "protocol-visible",
  async (fixture, query) => {
    const grant = await fixture.issue({});
    if (!(grant && matches(entry(await query(grant), grant), "active", "permitted"))) {
      return suiteError("No observable live grant to withdraw.");
    }
    if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
      return suiteError("No acknowledged keep withdrawal.");
    }
    const response = await query(grant);
    const answer = entry(response, grant);
    if (isNonDecision(response.status) || Object.keys(answer).length === 0) {
      return inconclusive("No attributable lifecycle answer for the kept grant.");
    }
    // The withdrawal is the product's own: the answer must name the grant as revoked before held_data is judged.
    return answer.read_state === "revoked" && answer.held_data === "permitted"
      ? pass([response.evidence])
      : fail("The withdrawn grant did not report that retained data remained permitted.", [response.evidence]);
  }
);

const heldDataAtExpiry = (elected: boolean) =>
  lifecycleCase(
    "AS-42",
    elected ? "P6-advance-election-effective-at-expiry" : "P6-expired-grant-permits-held-data",
    elected
      ? "An advance deletion election answers erase at the original expiry."
      : "An expired grant with no election answers expired and permitted.",
    "protocol-visible",
    async (fixture, query, deployment) => {
      const noElection = elected ? advanceErasureAbsent(deployment) : undefined;
      if (noElection) {
        return {
          ...noElection,
          byRecord: { "P6-3": noAdvanceErasureFor(noElection, { coreLine: 2672, condition: "the owner elected deletion in advance" }) },
        };
      }
      const issued = await issueShortGrant(fixture);
      if (!isShortGrant(issued)) {
        return issued;
      }
      const { grant, deadline } = issued;
      if (!matches(entry(await query(grant), grant), "active", "permitted")) {
        return notRun(
          reason.fixture("active-grant-with-controlled-expiry", "No observable active grant with a controlled expiry.")
        );
      }
      if (elected && !(await fixture.ownerErase(grant.grantId, "at-end")).acknowledged) {
        return notRun(reason.fixture("acknowledged-advance-deletion", "No acknowledged advance deletion election."));
      }
      if (!beforeEnding(deadline)) {
        return tooSlowForShortGrant();
      }
      if (!matches(entry(await query(grant), grant), "active", "permitted")) {
        return fail("An advance election or the approaching expiry changed the grant before its ending.");
      }
      await waitPastEnding(deadline);
      const response = await query(grant);
      const answer = entry(response, grant);
      if (isNonDecision(response.status) || Object.keys(answer).length === 0) {
        return inconclusive("No attributable lifecycle answer at grant expiry.");
      }
      const correct = elected
        ? answer.held_data === "erase" && time(object(answer.erasure).effective_at) === deadline
        : answer.read_state === "expired" && answer.held_data === "permitted";
      return correct
        ? pass([response.evidence])
        : fail("The expiry answer or effective time contradicted the election.", [response.evidence]);
    }
  );

export const LIFECYCLE_DURABILITY_CASES = [
  withdrawalReview,
  distinctWithdrawal,
  queryAdmission,
  withdrawThenErase,
  expiry(false),
  expiry(true),
  keptGrant,
  heldDataAtExpiry(false),
  heldDataAtExpiry(true),
  lifecycleAuthentication,
  recovery,
  recoveryTokenIsNotReadAuthority,
  restoreSafety,
  reportsAfterRevocation,
  tokenRevocation("family-refresh"),
  tokenRevocation("family-access"),
  tokenRevocation("standalone-access"),
  securityRevocation,
  unrequestedEndingShowsReason,
  refreshReplay,
  decommission,
  decommissionStages,
  unknownRelease,
  packageRequestRefused,
  staleElection,
  conveyDelete(true),
  conveyDelete(false),
  historyLoss,
  pendingRecordFailure,
  packageDisconnectWithEndedChild(false),
  packageDisconnectWithEndedChild(true),
  withdrawPackageChild,
  narrowing,
  freshRecipient,
] as const;
