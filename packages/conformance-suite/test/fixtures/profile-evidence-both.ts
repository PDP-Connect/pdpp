// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The evidence-profile check is two cases: the delivery duties and RS-28d, and the four conditions a reply cannot show
// (4.7-8a, 4.7-8b, 4.7-29a, RS-28b) so that a signed declaration can close them alone. These tests judge all 13 records of
// the original case, so they run both and read each result under the original case's assertion id.

import type { ResourcesFamily } from "../../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../../src/harness/runner.ts";
import {
  PROFILE_EVIDENCE_CASE,
  PROFILE_EVIDENCE_CONDITIONS_CASE,
} from "../../src/tests/resource-family-evidence-profile.ts";

export const PROFILE_EVIDENCE_BOTH = [PROFILE_EVIDENCE_CASE, PROFILE_EVIDENCE_CONDITIONS_CASE] as const;

type Options = Parameters<typeof runFamilyAssertions>[1];

/** Every record's result, each under the id of the case that now holds it. */
export async function runProfileEvidence(options: Options) {
  const delivery = await runFamilyAssertions(PROFILE_EVIDENCE_CASE, options);
  const conditions = await runFamilyAssertions(PROFILE_EVIDENCE_CONDITIONS_CASE, options);
  return [...(delivery ?? []), ...(conditions ?? [])];
}

/** The same results with the conditions case's rows renamed to sit under the delivery case's id. */
export async function runProfileEvidenceAsOne(options: Options) {
  const delivery = await runFamilyAssertions(PROFILE_EVIDENCE_CASE, options);
  const conditions = await runFamilyAssertions(PROFILE_EVIDENCE_CONDITIONS_CASE, options);
  const prefix = `${PROFILE_EVIDENCE_CONDITIONS_CASE.caseId}@`;
  return [
    ...(delivery ?? []),
    ...(conditions ?? []).map((row) =>
      row.caseId.startsWith(prefix)
        ? { ...row, caseId: `${PROFILE_EVIDENCE_CASE.caseId}@${row.caseId.slice(prefix.length)}` }
        : row
    ),
  ];
}

export type { ResourcesFamily };
