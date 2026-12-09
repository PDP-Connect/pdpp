// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// TEMPORARY, with `src/report/interim-legacy.ts`. A case now stops with a typed outcome (not-run, inconclusive,
// error) that names the action it needs. Every report still reads such an outcome as the string `not-verified`.
// A test that checks what a report says reads the typed outcome through the same projection the report builders
// use (`legacyAssertion`, `legacyStop`, or `legacyOutcomeName` for the label alone), so the claim it makes is the one
// the report carries: the string, the cause and the missing input. A test of the typed reason itself asserts `outcome` and `reason.code` directly.

import type { FamilyAdapters } from "../src/harness/family.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { LegacyAssertionResult } from "../src/report/interim-legacy.ts";
import { interimLegacyOutcome } from "../src/report/interim-legacy.ts";
import type { AssertionOutcome, AssertionResult } from "../src/report/result.ts";

/** A verdict's outcome as the old report names it: every outcome that decides nothing reads `not-verified`. */
export const legacyOutcomeName = (outcome: string | undefined): string | undefined =>
  outcome === "inconclusive" || outcome === "not-run" || outcome === "error" ? "not-verified" : outcome;

/** A family-case result as the report builders read it, with its cause and missing input. */
export const legacyAssertion = (result: AssertionResult): LegacyAssertionResult => interimLegacyOutcome(result);

/** What an undecided result says it needs, as the old report words it. Empty for a decided result. */
export const missingInputOf = (result: AssertionResult): string => {
  const view = legacyAssertion(result);
  return view.outcome === "not-verified" ? view.missingInput : "";
};

/** A case outcome that carries no case id, read as the report builders read it. */
export const legacyStop = (outcome: AssertionOutcome): LegacyAssertionResult =>
  legacyAssertion({ caseId: "fixture", ...outcome });

/** `runFamilyAssertions`, with each result read as the report builders read it. */
export async function runLegacyFamilyAssertions<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyAssertions>[1]
): Promise<readonly LegacyAssertionResult[]> {
  return (await runFamilyAssertions(testCase, adapter)).map(legacyAssertion);
}

/** The typed results a report builder reads, and the same results as the old report names them. */
export async function runFamilyBoth<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyAssertions>[1]
): Promise<{ readonly legacy: readonly LegacyAssertionResult[]; readonly typed: readonly AssertionResult[] }> {
  const typed = await runFamilyAssertions(testCase, adapter);
  return { typed, legacy: typed.map(legacyAssertion) };
}

/** `runFamilyCase`, with the result read as the report builders read it. */
export async function runLegacyFamilyCase<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyCase>[1]
): Promise<LegacyAssertionResult> {
  return legacyAssertion(await runFamilyCase(testCase, adapter));
}
