// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  DAY, MINUTE, decodedAnswer, decodedOwner, iso, issue, observed, ownerCase, ownerRow, stage, status, time,
} from "./owner-lifecycle-kit.ts";

const RECORD = "7-1654-1";

export function judgeReceiptDate(
  reportedAt: number | undefined,
  shownWithReceipt: unknown,
  shownWithoutReceipt: unknown,
  observedBoth: boolean
): "pass" | "fail" | "not-run" | "not-applicable" {
  if (shownWithoutReceipt !== undefined) {
    return "fail";
  }
  if (!observedBoth || reportedAt === undefined || !Number.isFinite(reportedAt)) {
    return "not-run";
  }
  if (shownWithReceipt === undefined) {
    return "not-applicable";
  }
  return time(shownWithReceipt) === reportedAt + 30 * DAY ? "pass" : "fail";
}

export const NOTEST_N2_02_CASES = [
  ownerCase("owner-deletion-date-uses-reported-receipt", [RECORD], async (fixture, query) => {
    const explicit = await issue(fixture);
    const omitted = await issue(fixture);
    const reportedAt = Date.parse(iso(fixture.now() - MINUTE));
    const a = await query(explicit, { pdpp_disposition: "delete", reported_at: iso(reportedAt) });
    const b = await query(omitted, { pdpp_disposition: "delete" });
    const view = await fixture.ownerHistory.view("erasure");
    const withTime = ownerRow(view, explicit.grantId);
    const withoutTime = ownerRow(view, omitted.grantId);
    const both =
      decodedAnswer(a) && decodedAnswer(b) && decodedOwner(view) &&
      status(a, explicit.grantId, "revoked", "erase") && status(b, omitted.grantId, "revoked", "erase") &&
      stage(withTime.stage) === "receipt-reported" && time(withTime.receipt) === reportedAt &&
      (stage(withoutTime.stage) === "recorded" || stage(withoutTime.stage) === "sent");
    const verdict = judgeReceiptDate(
      reportedAt, withTime.deletionDate, both ? withoutTime.deletionDate : undefined, both
    );
    if (verdict === "not-run") {
      return { [RECORD]: { outcome: "not-run", reason: reason.fixture(
        "owner-reported-and-omitted-receipt-views", "Two captured grant-bound owner rows and their ordinary lifecycle replies."
      ) } };
    }
    const outcome = observed(
      verdict !== "fail",
      "Owner deletion date with and without explicit receipt",
      [a, b, view]
    );
    const trigger = requirementRecord(RECORD).trigger;
    if (verdict === "not-applicable" && outcome.outcome === "pass") {
      if (trigger.kind !== "unconditional") {
        return { [RECORD]: {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: outcome.evidence,
        } };
      }
      return { [RECORD]: { outcome: "not-run", reason: reason.fixture(
        "optional-owner-receipt-date", "The view showed no optional receipt-derived date to compare."
      ), evidence: outcome.evidence } };
    }
    return { [RECORD]: outcome };
  }),
] as const;
