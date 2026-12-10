// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { DAY, HOUR } from "./held-data.ts";
import type { LifecycleClient } from "./lifecycle-case.ts";
import { entry, iso, lifecycleCase, matches, object, time } from "./lifecycle-case.ts";
import { clockStateNeeded, endedByAssessment } from "./lifecycle-clock.ts";

const BASIS = "Synthetic record-keeping obligation";
const SCOPE = "Invoices in the synthetic tax audit";
const EVENT = "event: synthetic tax audit closes";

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
    const { assessedAt, endedAt, grant, fields, token } = staged;
    // Every time below is the product's own: reported_at is the assessed_at it just answered with (not after its
    // present), the "earlier" end sits an hour before that, and the future report sits an hour after it.
    const reportedAt = assessedAt;
    const endDate = iso(reportedAt + 90 * DAY);
    for (const retainedUntil of ["planned", "event: ", iso(reportedAt - HOUR)]) {
      // biome-ignore lint/performance/noAwaitInLoops: each invalid submission targets the same grant.
      const refused = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      if (refused.status !== 400 || object(refused.json).error !== "invalid_request") {
        return fail("An invalid retained_until did not receive HTTP 400 invalid_request.");
      }
    }
    const future = await query(
      grant,
      { ...fields, reported_at: iso(reportedAt + HOUR), retained_until: endDate },
      token
    );
    if (future.status !== 400 || object(future.json).error !== "invalid_request") {
      return fail("A retained report cannot name a future reported_at.");
    }
    for (const retainedUntil of [EVENT, endDate, "unknown"]) {
      // biome-ignore lint/performance/noAwaitInLoops: corrections are submitted in order to the same instruction.
      const accepted = await query(
        grant,
        { ...fields, reported_at: iso(reportedAt), retained_until: retainedUntil },
        token
      );
      if (!matches(entry(accepted, grant), "revoked", "erase", endedAt)) {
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
  async (fixture) => {
    if (!fixture.ownerReview) {
      return notRun(
        reason.control("lifecycleDeployment.open.ownerReview", "No owner lifecycle stages and retained reports probe.")
      );
    }
    // The correction history is judged by four reports at known, increasing reported_at times, which the case sets by
    // moving the fixture clock. That is barred, and the product's own clock cannot be waited through four hours.
    return clockStateNeeded("four report times an hour apart, each not after the target's present");
  }
);

export const LIFECYCLE_RETENTION_REPORT_CASES = [retainedUntilValidation, retainedDisplay] as const;
