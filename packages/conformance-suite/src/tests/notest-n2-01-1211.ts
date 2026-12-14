// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { issue } from "./authorization-family-grants.ts";
import {
  exchangeEvidence, observed, record, selection, withExchangeEvidence,
} from "./authorization-family-support.ts";
import { PURPOSE_CODE } from "./selection-request-shape.ts";

const RECORD = "7-1382-4";

export function judgeIssuedPurpose(expected: string, grant: unknown, approved: unknown): "pass" | "fail" | "not-run" {
  if (grant === undefined) {
    return "not-run";
  }
  if (record(grant).purpose_code !== expected) {
    return "fail";
  }
  if (approved !== undefined && record(approved).purposeCode !== expected) {
    return "fail";
  }
  return approved === undefined ? "not-run" : "pass";
}

export const NOTEST_N2_01_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: `${RECORD}/authorization-family-issued-machine-purpose-matches-approval`,
    family: "authorization",
    requirements: requirementRecords([RECORD]),
    async run(family) {
    const exchange = await issue(family, selection({ purpose_code: PURPOSE_CODE }));
    const judgment = judgeIssuedPurpose(
      PURPOSE_CODE,
      exchange.issued ? exchange.grant : undefined,
      exchange.review.artifact ?? undefined
    );
    if (judgment === "not-run") {
      return { byRecord: { [RECORD]: { outcome: "not-run", reason: reason.fixture(
        "approved-issued-purpose-evidence", "The same ordinary approved exchange with a retained review artifact and issued grant."
      ) } } };
    }
    const verdict = withExchangeEvidence(
      observed(
        "Retained approval and issued grant purpose",
        judgment === "pass",
        "The issued machine purpose exactly matched the approved purpose URI.",
        "The issued or approved machine purpose was absent or different from the ordinary approved purpose."
      ),
      await exchangeEvidence(exchange.approval, ...(exchange.response ? [exchange.response] : []))
    );
    return { byRecord: { [RECORD]: verdict } };
    },
  },
];
