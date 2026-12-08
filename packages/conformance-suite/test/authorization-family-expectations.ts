// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): what the clean authorization stand-in's issued grant is expected to judge.
// authorization-family.test.ts and authorization-no-par.test.ts both read it, so the PAR and no-PAR journeys
// are held to one set of expectations.

import { PROCESSING_ABSENCE_RECORDS } from "../src/tests/authorization-profile-absence.ts";

// Conditional records the stand-in's issued grant shows absent their Core condition: not applicable on that grant.
export const NOT_APPLICABLE_ON_STAND_IN = ["7-1389-5", "7-1391-6", ...PROCESSING_ABSENCE_RECORDS] as const;

export const isNotApplicableOnStandIn = (caseId: string) =>
  NOT_APPLICABLE_ON_STAND_IN.some((record) => caseId.endsWith(`@${record}`));

/**
 * The one result that stands for a case whose records are stated apart: any failure first, then any record that is
 * neither a pass nor not applicable, then a pass. A not-applicable record neither passes nor fails the case, so a
 * case that passes its other records passes.
 */
export function chooseCaseResult<Result extends { outcome: string }>(results: readonly Result[]): Result | undefined {
  return (
    results.find(({ outcome }) => outcome === "fail") ??
    results.find(({ outcome }) => outcome !== "pass" && outcome !== "not-applicable") ??
    results.find(({ outcome }) => outcome === "pass") ??
    results[0]
  );
}

// Cases that cite a record but read another surface than the fault changes, so the fault leaves them passing: the record
// is judged by more than one case, and the report fails it when either case fails (see pdpp-suite-r2-integration.test.ts).
// AS-3a reads the client_display and policy_uri of the issued grant; the consent faults change the retained consent artifact.
export const READS_ANOTHER_SURFACE: Readonly<Record<string, readonly string[]>> = {
  "7-1379-5": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7-1379-7": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
};

// AS-3a judges the issued grant for a purpose code outside Appendix A (7-1383-5). Under AS-6a the server issues no such
// grant to inspect, so that record is not verified (its target did not issue it) rather than passed; AS-6a itself fails.
export const UNOBSERVABLE_UNDER: Readonly<Record<string, readonly string[]>> = {
  // O7-2 advertises an unsupported permission, so absence of processing support cannot be confirmed.
  "O7-2": ["AS-14a/authorization-family-closed-processing-permissions"],
  "AS-6a": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  // Without ui_locales_supported the AS-authored prose has no locale fallback to show, so the language half is unobservable.
  "6.5-2": ["6.R1057-1/authorization-family-server-access-mode-prose-and-language"],
};
