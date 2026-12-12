// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case stops with a typed outcome (not-run, inconclusive, error) that names the action it needs. Many tests ask only
// whether a case decided, and what it says it lacks, in the words they were first written with. `legacyAssertion`,
// `legacyStop` and `legacyOutcomeName` read a typed outcome that way (see `legacy-view.ts`). A test of the typed
// reason itself asserts `outcome` and `reason.code` directly and does not come through here.

import type { FamilyAdapters } from "../src/harness/family.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { AssertionOutcome, AssertionResult } from "../src/report/result.ts";
import type { Reason } from "../src/report/verdict.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";
import { legacyOutcome, legacyReasonText, legacyUndecided } from "./legacy-view.ts";

/** A verdict's outcome as the oldest assertions name it: every outcome that decides nothing reads `not-verified`. */
export function legacyOutcomeName(outcome: string): string;
export function legacyOutcomeName(outcome: string | undefined): string | undefined;
export function legacyOutcomeName(outcome: string | undefined): string | undefined {
  if (outcome === "inconclusive" || outcome === "not-run" || outcome === "error" || outcome === "uncovered") {
    return "not-verified";
  }
  return outcome === "warning" ? "advisory" : outcome;
}

/** A result's detail as the oldest assertions read it: its own detail, else the text of its typed reason. */
export function legacyDetail(result: { readonly detail?: string; readonly reason?: Reason } | undefined): string {
  return result?.detail ?? (result?.reason ? legacyReasonText(result.reason) : "");
}

/** A family-case result with its owner and what it lacks, as the oldest assertions read it. */
export const legacyAssertion = (result: AssertionResult): LegacyAssertionResult => legacyOutcome(result);

/** Who owns what a case result lacks and which record blocks it, as the oldest `cause` and `blockedBy` fields say it. */
export const legacyWhy = (
  result: { readonly reason?: Reason } | undefined
): { readonly blockedBy: string | undefined; readonly cause: "suite" | "target" | undefined } => {
  if (!result?.reason) {
    return { cause: undefined, blockedBy: undefined };
  }
  const { blockedBy, cause } = legacyUndecided(result.reason);
  return { cause, blockedBy };
};

/** What an undecided result says it needs. Empty for a decided result. */
export const missingInputOf = (result: AssertionResult): string => {
  const view = legacyAssertion(result);
  return view.outcome === "not-verified" ? view.missingInput : "";
};

/** A case outcome that carries no case id, read as `legacyAssertion` reads a result. */
export const legacyStop = (outcome: AssertionOutcome): LegacyAssertionResult =>
  legacyAssertion({ caseId: "fixture", ...outcome });

/** `runFamilyAssertions`, with each result read as `legacyAssertion` reads it. */
export async function runLegacyFamilyAssertions<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyAssertions>[1]
): Promise<readonly LegacyAssertionResult[]> {
  return (await runFamilyAssertions(testCase, adapter)).map(legacyAssertion);
}

/** The typed results, and the same results read as `legacyAssertion` reads them. */
export async function runFamilyBoth<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyAssertions>[1]
): Promise<{ readonly legacy: readonly LegacyAssertionResult[]; readonly typed: readonly AssertionResult[] }> {
  const typed = await runFamilyAssertions(testCase, adapter);
  return { typed, legacy: typed.map(legacyAssertion) };
}

/** `runFamilyCase`, with the result read as `legacyAssertion` reads it. */
export async function runLegacyFamilyCase<Kind extends keyof FamilyAdapters>(
  testCase: FamilyCase<Kind>,
  adapter: Parameters<typeof runFamilyCase>[1]
): Promise<LegacyAssertionResult> {
  return legacyAssertion(await runFamilyCase(testCase, adapter));
}
