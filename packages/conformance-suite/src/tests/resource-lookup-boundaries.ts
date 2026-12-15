// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { reviewFieldLookupOrder } from "../harness/field-lookup-trace.ts";
import { reviewFirstLookupOrder } from "../harness/first-resource-lookup.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { defineCase } from "./resource-family-kit.ts";
import { withTargetInputs } from "./target-inputs.ts";

const FIELD_ORDER = "4.7-15";
const FIRST_LOOKUP_ORDER = ["8.12-11", "8.13-3", "8.L2234a", "RS-9a-lookup-order"] as const;
const receiptRecords = new Set<string>([FIELD_ORDER, ...FIRST_LOOKUP_ORDER]);

export const LOOKUP_BOUNDARY_CASES: readonly FamilyCase<"resources">[] = [
  {
    ...defineCase("captured-field-denial-before-lookups", [FIELD_ORDER], async ({ reviewReceipts }) =>
      reviewFieldLookupOrder(reviewReceipts?.fieldLookupOrder)
    ),
    receiptOnly: true,
  },
  {
    ...defineCase("captured-first-lookup-order", FIRST_LOOKUP_ORDER, async ({ reviewReceipts }) => ({
      byRecord: reviewFirstLookupOrder(reviewReceipts?.firstLookupOrder, reviewReceipts?.lookupWire),
    })),
    receiptOnly: true,
    verdict: "per-record",
  },
];

/** Preserve wire evidence and its declared statement remainder; only a matched capture judges lookup order. */
export function canonicalResourceLookupCases(
  cases: readonly FamilyCase<"resources">[]
): readonly FamilyCase<"resources">[] {
  return cases.flatMap((testCase) => {
    if (!testCase.requirements.some(({ id }) => receiptRecords.has(id))) {
      return [testCase];
    }
    const residue = withTargetInputs(testCase).statementResidue ?? [];
    const [first, ...rest] = testCase.requirements.filter(({ id }) => !receiptRecords.has(id) || residue.includes(id));
    return first === undefined ? [] : [{ ...testCase, requirements: [first, ...rest] as const }];
  });
}
