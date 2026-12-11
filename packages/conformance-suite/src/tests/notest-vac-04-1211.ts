// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { FamilyCase } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { issue } from "./authorization-family-grants.ts";
import { exchangeEvidence, observed, plain, record, selection, withExchangeEvidence } from "./authorization-family-support.ts";
import { RETENTION } from "./selection-request-shape.ts";

const RECORD = "6.R1254-1";

function byStream(value: unknown): ReadonlyMap<string, readonly string[]> | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return;
  }
  const result = new Map<string, string[]>();
  for (const entry of value) {
    const { name, fields } = record(entry);
    if (
      typeof name !== "string" || !name ||
      !Array.isArray(fields) || fields.length === 0 ||
      !fields.every((field): field is string => typeof field === "string" && field.length > 0) ||
      new Set(fields).size !== fields.length || result.has(name)
    ) {
      return;
    }
    result.set(name, [...fields].sort());
  }
  return result;
}

export function judgeDisclosedCommitments(shown: unknown, grant: unknown): "pass" | "fail" | "not-run" {
  if (shown === undefined || grant === undefined) {
    return "not-run";
  }
  const review = record(shown);
  const issued = record(grant);
  const promised = byStream(review.streams);
  const allowed = byStream(issued.streams);
  if (!(promised && allowed) || typeof review.purposeCode !== "string" || review.retention === undefined) {
    return "fail";
  }
  const matches = isDeepStrictEqual(promised, allowed) &&
    review.purposeCode === issued.purpose_code && isDeepStrictEqual(review.retention, issued.retention);
  return matches ? "pass" : "fail";
}

export const NOTEST_VAC_04_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: `${RECORD}/resolved-review-equals-issued-commitments`,
    family: "authorization",
    requirements: requirementRecords([RECORD]),
    async run(family) {
      const exchange = await issue(family, selection({
        retention: RETENTION,
        streams: [plain, { name: FIXTURE.optional, fields: [FIXTURE.floor] }],
      }));
      const shown = exchange.review.renderedHtml?.trim() ? exchange.review.shown ?? undefined : undefined;
      const result = judgeDisclosedCommitments(shown, exchange.issued ? exchange.grant : undefined);
      if (result === "not-run") {
        return { outcome: "not-run", reason: reason.fixture(
          "same-review-and-issued-commitments", "A captured final owner review with the shown terms and the exact issued grant."
        ) };
      }
      return withExchangeEvidence(
        observed(
          "Final owner disclosure and the same accepted grant",
          result === "pass",
          "All displayed streams, fields, purpose and retention matched the issued grant.",
          "The final disclosed terms did not exactly match the issued streams, fields, purpose or retention."
        ),
        await exchangeEvidence(exchange.approval, ...(exchange.response ? [exchange.response] : []))
      );
    },
  },
];
