// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): one result for a family case that judges several records.

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { lacking } from "./fixtures/lacking.ts";

const UNOBSERVED = /^Observation of /u;

/**
 * A case's outcome as one, run once: a case that states its records apart fails if any record fails and
 * passes only if every record it judges passes. A record the case declares unobserved is not part of it.
 */
export async function collapsedFamilyCase(
  testCase: FamilyCase<"resources">,
  adapter: Parameters<typeof runFamilyAssertions>[1]
) {
  const results = await runFamilyAssertions(testCase, adapter);
  const [only] = results;
  if (testCase.requirements.length === 1) {
    // A single-record case has one result, unobserved or not; the unobserved filter is for records of a multi-record case.
    if (only === undefined) {
      throw new Error(`${testCase.caseId} produced no outcome`);
    }
    return { ...only, caseId: testCase.caseId };
  }
  // An undecided record states what it lacks, in the old `missingInput` or in the typed reason.
  // A record Not applicable under its own Core condition (a duty that arises only where a feature is served) does not
  // turn the case's other records into a non-pass.
  const unobserved = results.filter((result) => !UNOBSERVED.test(lacking(result)));
  const applicable = unobserved.filter(({ outcome }) => outcome !== "not-applicable");
  const judged = applicable.length > 0 ? applicable : unobserved;
  const chosen =
    judged.find(({ outcome }) => outcome === "fail") ?? judged.find(({ outcome }) => outcome !== "pass") ?? judged[0];
  if (chosen === undefined) {
    throw new Error(`${testCase.caseId} produced no outcome for any record`);
  }
  return { ...chosen, caseId: testCase.caseId };
}
