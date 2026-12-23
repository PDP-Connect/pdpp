// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { isNonDecision } from "../harness/http.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes } from "../source/consent-time.ts";
import { DAY, HOUR } from "./held-data.ts";
import type { LifecycleClient } from "./lifecycle-case.ts";
import { entry, iso, lifecycleCase, matches, object, time } from "./lifecycle-case.ts";
import { endedByAssessment } from "./lifecycle-clock.ts";
import { sleepUntil } from "./lifecycle-real-expiry.ts";

const BASIS = "Synthetic record-keeping obligation";
const SCOPE = "Invoices in the synthetic tax audit";
const SECOND = 1000;
/** Keeps two report times, which the product states in whole seconds, apart. */
const REPORT_GAP_MS = 1100;
const EVENT = "event: synthetic tax audit closes";

/** The event an end names, without the space that may follow the `event:` prefix; undefined for any other form. */
const eventOf = (end: unknown): string | undefined => (typeof end === "string" ? /^event:\s*(\S.*)$/su.exec(end)?.[1] : undefined);

/** An RFC 3339 end can be rendered at a different offset or precision, and an event with or without the space after its prefix. */
export function sameRetainedEnd(shown: unknown, reported: unknown): boolean {
  if (typeof reported !== "string") return false;
  const event = eventOf(reported);
  return shown === reported || (event !== undefined && eventOf(shown) === event) || compareConsentTimes(shown, reported, "date-time") === 0;
}

interface RetentionFixture {
  /** The product's own assessed_at (epoch ms) on the answer that showed the erasure in effect. */
  readonly assessedAt: number;
  readonly endedAt: number;
  readonly fields: Readonly<Record<string, string>> & { readonly instruction_id: string };
  readonly grant: LifecycleGrantFixture;
  readonly token: string;
}

async function arrangeRetention(
  fixture: LifecycleFixture,
  query: LifecycleClient
): Promise<RetentionFixture | undefined> {
  const grant = await fixture.issue({});
  if (!(grant && fixture.recover && (await fixture.ownerErase(grant.grantId, "now")).acknowledged)) {
    return undefined;
  }
  const erased = entry(await query(grant), grant);
  const { instruction_id: instructionId } = object(erased.erasure);
  if (typeof instructionId !== "string" || !endedByAssessment(erased, "revoked", "erase")) {
    return undefined;
  }
  const recovered = await fixture.recover(grant.clientId, [grant.grantId]);
  const token = object(recovered.body).access_token;
  if (typeof token !== "string" || recovered.status !== 200) {
    return undefined;
  }
  return {
    assessedAt: time(erased.assessed_at),
    endedAt: time(erased.ended_at),
    grant,
    token,
    fields: { report: "retained", instruction_id: instructionId, retention_basis: BASIS, retention_scope: SCOPE },
  };
}

export async function validateRetainedUntil(fixture: LifecycleFixture, query: LifecycleClient) {
  const staged = await arrangeRetention(fixture, query);
  if (!staged) {
    return notRun(
      reason.fixture(
        "erasure-instruction-and-current-recovery-credential",
        "No erasure instruction and current recovery credential."
      )
    );
  }
  const { assessedAt, endedAt, grant, fields, token } = staged;
  // Every time below is the product's own: reported_at is the assessed_at it just answered with (not after its
  // present), the "earlier" end sits an hour before that, and the future report sits an hour after it.
  const reportedAt = assessedAt;
  const endDate = iso(reportedAt + 90 * DAY);
  for (const retainedUntil of ["planned", "event: ", iso(reportedAt - HOUR)]) {
    const refused = await query(
      grant,
      { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
      token
    );
    if (isNonDecision(refused.status)) {
      return inconclusive("The invalid retention report did not receive a settled response.");
    }
    if (refused.status !== 400 || object(refused.json).error !== "invalid_request") {
      return fail("An invalid retained_until did not receive HTTP 400 invalid_request.");
    }
  }
  const future = await query(
    grant,
    { ...fields, reported_at: iso(reportedAt + HOUR), retained_until: endDate },
    token
  );
  if (isNonDecision(future.status)) {
    return inconclusive("The future-dated retention report did not receive a settled response.");
  }
  if (future.status !== 400 || object(future.json).error !== "invalid_request") {
    return fail("A retained report cannot name a future reported_at.");
  }
  for (const retainedUntil of [EVENT, endDate, "unknown"]) {
    const accepted = await query(
      grant,
      { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
      token
    );
    if (isNonDecision(accepted.status)) {
      return inconclusive("The valid retention report did not receive a settled response.");
    }
    if (!matches(entry(accepted, grant), "revoked", "erase", endedAt)) {
      return fail("A valid legal-retention end was refused or lost the effective instruction.");
    }
  }
  return pass();
}

const retainedUntilValidation = lifecycleCase(
  "AS-42",
  "C9-retained-until-accepts-only-three-forms",
  "C9. The AS accepts event, date-time and unknown legal-retention ends and rejects other forms and dates before reported_at.",
  "protocol-visible",
  validateRetainedUntil
);

const retainedDisplay = lifecycleCase(
  "AS-42",
  "C9-legal-hold-display-and-correction-history",
  "C9. Owner display distinguishes legal retention from deletion, preserves the chronological correction history, and reports completion separately.",
  "adapter-observed",
  async (fixture, query) => {
    if (!fixture.ownerReview) {
      return notRun(
        reason.control("lifecycleDeployment.open.ownerReview", "No owner lifecycle stages and retained reports probe.")
      );
    }
    const staged = await arrangeRetention(fixture, query);
    if (!staged) {
      return notRun(
        reason.fixture(
          "erasure-instruction-and-current-recovery-credential",
          "No erasure instruction and current recovery credential."
        )
      );
    }
    const { assessedAt, grant, fields, token } = staged;
    // Every report time is one the product itself answered (an assessed_at, whole seconds, so never after its
    // present), taken from the answer to the previous report, after a pause longer than a second so the times differ. Nothing moves
    // a clock: the stages follow each other in real time.
    const reportTimes: number[] = [];
    let latest = assessedAt;
    const nextReportTime = async () => {
      await sleepUntil(Date.now() + REPORT_GAP_MS);
      const reported = Math.floor(latest / SECOND) * SECOND;
      reportTimes.push(reported);
      return reported;
    };
    const legalEnds = [EVENT, iso(Math.floor(assessedAt / SECOND) * SECOND + 90 * DAY), "unknown"];
    for (const [index, retainedUntil] of legalEnds.entries()) {
      // biome-ignore-start lint/performance/noAwaitInLoops: the progression through correction stages is the behavior under test.
      const reportedAt = await nextReportTime();
      const accepted = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      const answer = entry(accepted, grant);
      if (!matches(answer, "revoked", "erase", staged.endedAt)) {
        return fail("A legal retention report was not accepted.");
      }
      latest = Number.isFinite(time(answer.assessed_at)) ? time(answer.assessed_at) : latest;
      const displayed = (await fixture.ownerReview("erasure", [grant.grantId])).grants.find(
        (row) => row.grantId === grant.grantId
      );
      if (displayed?.stage !== "retained" || !sameRetainedEnd(displayed.retainedUntil, retainedUntil)) {
        return fail("Owner display conflated legal retention with completion or changed the reported end.");
      }
      if (!displayed.retainedHistory) {
        return notRun(
          reason.control(
            "lifecycleDeployment.open.ownerReview",
            "No adapter observation of persisted correction history."
          )
        );
      }
      const expectedHistory = legalEnds.slice(0, index + 1);
      if (
        displayed.retainedHistory.length !== expectedHistory.length ||
        !displayed.retainedHistory.every(
          (event, position) =>
            sameRetainedEnd(event.retainedUntil, expectedHistory[position]) &&
            event.reportedAt === reportTimes[position] &&
            event.basis === BASIS &&
            event.scope === SCOPE
        )
      ) {
        return fail("A retained correction removed or changed an earlier report.");
      }
      // biome-ignore-end lint/performance/noAwaitInLoops: observe each stage before the next correction.
    }
    const completedAt = await nextReportTime();
    const completion = await query(
      grant,
      { report: "completed", instruction_id: fields.instruction_id, reported_at: iso(completedAt) },
      token
    );
    const completed = (await fixture.ownerReview("erasure", [grant.grantId])).grants.find(
      (row) => row.grantId === grant.grantId
    );
    return matches(entry(completion, grant), "revoked", "erase", staged.endedAt) && completed?.stage === "completed"
      ? pass([completion.evidence])
      : fail("Completion after legal retention was not independently recorded and shown.", [completion.evidence]);
  }
);

export const LIFECYCLE_RETENTION_REPORT_CASES = [retainedUntilValidation, retainedDisplay] as const;
