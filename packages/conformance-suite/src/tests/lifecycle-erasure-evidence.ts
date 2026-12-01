// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { fail, pass } from "../harness/runner.ts";
import { DAY, HOUR, T0, unverified } from "./held-data.ts";
import { entry, iso, lifecycleCase, matches, object } from "./lifecycle-case.ts";

const recordedStages = lifecycleCase(
  "AS-43",
  "D5-owner-stage-and-recorded-event-clocks",
  "The owner sees each recorded erasure stage and the persisted acceptance, first return, receipt, exception and completion times remain distinct.",
  "adapter-observed",
  async (fixture, query) => {
    const evidence = fixture.erasureEvidence;
    const review = fixture.ownerReview;
    const recover = fixture.recover;
    if (!(evidence && review && recover)) {
      return unverified("No independent instruction record, owner view and current recovery authentication.");
    }
    const grant = await fixture.issue({});
    if (!grant || !(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
      return unverified("No owner-acknowledged erasure.");
    }
    const ownerRow = async () => (await review("erasure", [grant.grantId])).grants.find((row) => row.grantId === grant.grantId);
    const recorded = await evidence.instruction(grant.grantId);
    if (recorded?.acceptedAt !== T0 || recorded.firstReturnedAt !== undefined || (await ownerRow())?.stage !== "recorded") {
      return fail("The original acceptance was missing or the owner saw delivery before the AS had returned an instruction.");
    }
    await fixture.advanceTo(T0 + HOUR);
    const first = entry(await query(grant), grant);
    const instructionId = object(first.erasure).instruction_id;
    if (!matches(first, "revoked", "erase", T0) || typeof instructionId !== "string" || (await ownerRow())?.stage !== "sent") {
      return fail("The first actual lifecycle answer did not produce the sent stage.");
    }
    const token = object((await recover(grant.clientId, [grant.grantId])).body).access_token;
    if (typeof token !== "string") {
      return unverified("Could not obtain current recovery authentication for reports.");
    }
    const receiptAt = T0 + 2 * HOUR;
    const exceptionAt = T0 + 3 * HOUR;
    const completedAt = T0 + 4 * HOUR;
    await fixture.advanceTo(T0 + 2 * DAY);
    const event = (report: string, at: number) => ({ report, instruction_id: instructionId, reported_at: iso(at) });
    const received = await query(grant, event("received", receiptAt), token);
    if (received.status !== 200 || (await ownerRow())?.stage !== "receipt-reported") {
      return fail("The owner saw no reported receipt after an authenticated, delayed receipt report.");
    }
    const retained = await query(grant, { ...event("retained", exceptionAt), retained_until: "unknown",
      retention_basis: "synthetic obligation", retention_scope: "invoice subset" }, token);
    if (retained.status !== 200 || (await ownerRow())?.stage !== "retained") {
      return fail("The owner saw no distinct legal-retention stage after the exception report.");
    }
    const complete = await query(grant, event("completed", completedAt), token);
    const after = await evidence.instruction(grant.grantId);
    return complete.status === 200 && (await ownerRow())?.stage === "completed" && after?.acceptedAt === T0 &&
      after.firstReturnedAt === T0 + HOUR && after.receiptAt === receiptAt && after.completedAt === completedAt &&
      isDeepStrictEqual(after.exceptions, [{ retainedUntil: "unknown", reportedAt: exceptionAt,
        basis: "synthetic obligation", scope: "invoice subset" }])
      ? pass() : fail("The persisted instruction conflated distinct event times or lost the recorded exception.");
  }
);

const SCOPED_FIELDS = ["id", "invoice_date"] as const;
const erasureNotices = lifecycleCase(
  "AS-43",
  "owner-delete-displays-scope-delivery-and-outage-terms",
  "The delete surface explains scope, exceptions, the running client's daily attempts and the consequence of permanent loss of answers.",
  "adapter-observed",
  async (fixture) => {
    const notice = fixture.erasureEvidence?.ownerNotice;
    if (!notice) {
      return unverified("No structured statements captured from the actual delete surface.");
    }
    const finite = await fixture.issue({ fields: SCOPED_FIELDS, retentionDays: 7 });
    const indefinite = await fixture.issue({ fields: SCOPED_FIELDS });
    if (!(finite && indefinite)) {
      return unverified("No ordinary grants with and without a reviewed retention ceiling.");
    }
    const first = await notice(finite.grantId);
    const second = await notice(indefinite.grantId);
    if (!(first && second)) {
      return unverified("The adapter could not capture both delete surfaces.");
    }
    const expected = {
      coveredFields: SCOPED_FIELDS,
      exceptions: ["independently-acquired-copies", "legal-retention"],
      learnsAfter: "lifecycle-answer",
      attemptIntervalMs: DAY,
      attemptsWhile: "running-and-holding",
      attemptCountsAsDelivery: false,
      maximumDeliveryDelayMs: null,
      onPermanentOutage: "ordinary-purpose-use-until-retention-ceiling-or-indefinitely",
    };
    const normalize = ({ coveredFields, exceptions, ...terms }: typeof first) => ({
      ...terms, coveredFields: [...coveredFields].sort((a, b) => a.localeCompare(b, "en")),
      exceptions: [...exceptions].sort((a, b) => a.localeCompare(b, "en")),
    });
    return isDeepStrictEqual(normalize(first), { ...expected, grantId: finite.grantId, retentionCeilingDays: 7 }) &&
      isDeepStrictEqual(normalize(second), { ...expected, grantId: indefinite.grantId, retentionCeilingDays: null })
      ? pass() : fail("The owner received incorrect scope, delivery, exception or permanent-outage terms.");
  }
);

const durabilityNotices = lifecycleCase(
  "AS-44",
  "D4-owner-discloses-durability-and-cache-limits",
  "On a one-disk fixture, the owner sees undetected rollback risks, disk-loss limits and the original cache and read deadlines.",
  "adapter-observed",
  async (fixture) => {
    const notice = fixture.erasureEvidence?.durabilityNotice;
    if (!(notice && fixture.loseHistory)) {
      return unverified("No one-disk topology, history-loss control and structured owner durability statement.");
    }
    const grant = await fixture.issue({});
    if (!grant) {
      return unverified("No live grant on the captured topology.");
    }
    await fixture.loseHistory();
    const pending = await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "delete" });
    const view = await notice();
    if (!(pending.acknowledged && view?.historyDisks === 1 && view.testedUndetectedPath)) {
      return unverified("No acknowledged pending owner action on a one-disk topology with an identified undetected path.");
    }
    const effects = ["revoked-grant", "recorded-deletion", "consumed-single-use", "redeemed-code", "superseded-refresh"];
    return view.disclosedUndetectedPaths.includes(view.testedUndetectedPath) &&
      effects.every((effect) => view.disclosedPossibleEffects.includes(effect)) &&
      !view.claimsSurvivalOfHistoryDiskLoss && view.honorsOriginalCacheLifetime &&
      view.honorsOriginalReadDeadline && view.propagationBoundMs > 0 && view.propagationBoundMs <= 60_000
      ? pass() : fail("The owner statement misstated disk loss, undetected rollback, or original read propagation limits.");
  }
);

export const LIFECYCLE_ERASURE_EVIDENCE_CASES = [recordedStages, erasureNotices, durabilityNotices] as const;
