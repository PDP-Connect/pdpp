// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Independent-recipient cases (Core lines 2692-2711): a party that is not the client's processor
// receives nothing the grant does not allow it to receive, however the data is shaped or shared.

import type { FamilyCase } from "../harness/runner.ts";
import { legacyFamilyCase } from "./held-data-family-legacy.ts";
import type { HeldDataLabel } from "./held-data-family-records.ts";
import { heldDataRecords } from "./held-data-family-records.ts";
import { INDEPENDENT_RECIPIENT_CASES, learnedParameterException } from "./independent-recipient.ts";

/** Legacy oracle → the Core requirement it observes. */
const BINDINGS: readonly (readonly [HeldDataLabel, string])[] = [
  ["HD-O1", "CL-29/O1-independent-record-blocked"],
  // CL-30a and CL-30c: the independent party is classed by the operation it performs, derivatives included.
  ["O2-1+CL-29+CL-30a+CL-30c", "CL-30/O2-independent-summary-blocked"],
  ["O2-1+CL-29+CL-30a+CL-30c", "CL-30/O2-independent-score-blocked"],
  ["O2-1+CL-29+CL-30a+CL-30c", "CL-30/O2-independent-embedding-blocked"],
  ["O2-1+CL-29+CL-30a+CL-30c", "CL-30/O2-independent-shared-link-blocked"],
  ["O2-1+CL-29+CL-30a+CL-30c", "CL-30/O2-independent-tool-call-blocked"],
  ["HD-O3", "CL-31/O3-expired-keep-confers-no-disclosure"],
  ["HD-O3", "CL-31/O3-single-use-closed-confers-no-disclosure"],
  ["HD-O3", "CL-31/O3-active-confers-no-disclosure"],
  ["HD-O3", "CL-31/O3-fresh-assessment-confers-no-disclosure"],
  ["HD-O4", "CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure"],
  // CL-30b: independent use is not processing for the client.
  ["O5-3+CL-30b", "CL-30/O5-independent-reuse-is-not-processor-use"],
  // O5-1: a party acting only for the client is not classed as independent disclosure.
  ["O5-1", "CL-30/O5-processor-arrangement-is-not-independent-disclosure"],
  ["O8-1+O8-2", "CL-29/O8-owner-return-respects-use-limits"],
  ["O8-1+O8-2", "CL-29/O8-owner-return-respects-retention"],
  ["HD-O9", "CL-31/O9-non-identifiability-confers-no-disclosure"],
  ["HD-O9a", "CL-31/O9a-learned-parameter-exception-confers-no-disclosure"],
  // CL-31b: required-by-law disclosure is recorded as Section 7 requires.
  ["O10-1+O10-2+CL-31b", "CL-31/O10-legal-disclosure-is-limited-and-recorded"],
  ["O10-1+O10-2", "CL-31/O10-legal-disclosure-omits-prohibited-record"],
];

export const HELD_DATA_RECIPIENT_CASES: readonly FamilyCase<"heldData">[] = BINDINGS.map(([id, caseId]) => {
  const legacy = [...INDEPENDENT_RECIPIENT_CASES, learnedParameterException].find(
    (candidate) => candidate.caseId === caseId
  );
  if (!legacy) {
    throw new Error(`No independent-recipient case ${caseId}`);
  }
  return legacyFamilyCase({ legacy, requirements: heldDataRecords(id) });
});
