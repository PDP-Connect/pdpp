// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { isNonDecision } from "../harness/http.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { DAY, HOUR, T0 } from "./held-data.ts";
import type { LifecycleClient } from "./lifecycle-case.ts";
import { entry, iso, lifecycleCase, matches, object } from "./lifecycle-case.ts";

const BASIS = "Synthetic record-keeping obligation";
const SCOPE = "Invoices in the synthetic tax audit";
const EVENT = "event: synthetic tax audit closes";
const END_DATE = iso(T0 + 90 * DAY);

interface RetentionFixture {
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
  await fixture.advanceTo(T0 + HOUR);
  const erased = entry(await query(grant), grant);
  const { instruction_id: instructionId } = object(erased.erasure);
  if (typeof instructionId !== "string" || !matches(erased, "revoked", "erase", T0)) {
    return undefined;
  }
  const recovered = await fixture.recover(grant.clientId, [grant.grantId]);
  const token = object(recovered.body).access_token;
  if (typeof token !== "string" || recovered.status !== 200) {
    return undefined;
  }
  return {
    grant,
    token,
    fields: { report: "retained", instruction_id: instructionId, retention_basis: BASIS, retention_scope: SCOPE },
  };
}

const retainedUntilValidation = lifecycleCase(
  "AS-42",
  "C9-retained-until-accepts-only-three-forms",
  "C9. The AS accepts event, date-time and unknown legal-retention ends and rejects other forms and dates before reported_at.",
  "protocol-visible",
  async (fixture, query) => {
    const staged = await arrangeRetention(fixture, query);
    if (!staged) {
      return notRun(
        reason.fixture(
          "erasure-instruction-and-current-recovery-credential",
          "No erasure instruction and current recovery credential."
        )
      );
    }
    const { grant, fields, token } = staged;
    const reportedAt = T0 + 2 * HOUR;
    await fixture.advanceTo(reportedAt);
    for (const retainedUntil of ["planned", "event: ", iso(T0 + HOUR)]) {
      // biome-ignore lint/performance/noAwaitInLoops: each invalid submission targets the same grant.
      const refused = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      if (isNonDecision(refused.status)) {
        return inconclusive(`The invalid retained_until submission returned non-decision status ${refused.status}.`);
      }
      if (refused.status !== 400 || object(refused.json).error !== "invalid_request") {
        return fail("An invalid retained_until did not receive HTTP 400 invalid_request.");
      }
    }
    const future = await query(
      grant,
      { ...fields, reported_at: iso(reportedAt + HOUR), retained_until: END_DATE },
      token
    );
    if (isNonDecision(future.status)) {
      return inconclusive(`The future reported_at submission returned non-decision status ${future.status}.`);
    }
    if (future.status !== 400 || object(future.json).error !== "invalid_request") {
      return fail("A retained report cannot name a future reported_at.");
    }
    for (const retainedUntil of [EVENT, END_DATE, "unknown"]) {
      // biome-ignore lint/performance/noAwaitInLoops: corrections are submitted in order to the same instruction.
      const accepted = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      if (isNonDecision(accepted.status)) {
        return inconclusive(`A valid retained_until submission returned non-decision status ${accepted.status}.`);
      }
      if (!matches(entry(accepted, grant), "revoked", "erase", T0)) {
        return fail("A valid legal-retention end was refused or lost the effective instruction.");
      }
    }
    return pass();
  }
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
    const { grant, fields, token } = staged;
    const legalEnds = [EVENT, END_DATE, "unknown"];
    for (const [index, retainedUntil] of legalEnds.entries()) {
      // biome-ignore-start lint/performance/noAwaitInLoops: the progression through correction stages is the behavior under test.
      const reportedAt = T0 + (index + 2) * HOUR;
      await fixture.advanceTo(reportedAt);
      const accepted = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      if (!matches(entry(accepted, grant), "revoked", "erase", T0)) {
        return fail("A legal retention report was not accepted.");
      }
      const displayed = (await fixture.ownerReview("erasure", [grant.grantId])).grants.find(
        (row) => row.grantId === grant.grantId
      );
      if (displayed?.stage !== "retained" || displayed.retainedUntil !== retainedUntil) {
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
            event.retainedUntil === expectedHistory[position] && event.reportedAt === T0 + (position + 2) * HOUR
        )
      ) {
        return fail("A retained correction removed or changed an earlier report.");
      }
      // biome-ignore-end lint/performance/noAwaitInLoops: observe each stage before the next correction.
    }
    const completion = await query(
      grant,
      { report: "completed", instruction_id: fields.instruction_id, reported_at: iso(T0 + 4 * HOUR) },
      token
    );
    const completed = (await fixture.ownerReview("erasure", [grant.grantId])).grants.find(
      (row) => row.grantId === grant.grantId
    );
    return matches(entry(completion, grant), "revoked", "erase", T0) && completed?.stage === "completed"
      ? pass()
      : fail("Completion after legal retention was not independently recorded and shown.");
  }
);

export const LIFECYCLE_RETENTION_REPORT_CASES = [retainedUntilValidation, retainedDisplay] as const;
