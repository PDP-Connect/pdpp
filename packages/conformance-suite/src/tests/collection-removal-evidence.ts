// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { judgeMinimumCollection, judgeOwnerRemoval, recordMinimumCollection } from "../harness/collection-removal-receipts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecords } from "../requirements/records/index.ts";

export const CAPTURED_MINIMUM_COLLECTION_CASE: FamilyCase<"authorization"> = {
  caseId: "6.15-18/minimum-independent-of-captured-collection-state",
  family: "authorization",
  receiptOnly: true,
  requirements: requirementRecords(["6.15-18"]),
  run: (family) => {
    const capture = family.minimumCollectionCapture;
    // An explicitly supplied but incomplete capture never falls back to preassembled evidence.
    const receipt = capture === undefined ? family.minimumCollectionEvidence : recordMinimumCollection(capture);
    return Promise.resolve(judgeMinimumCollection(receipt));
  },
};

export const CAPTURED_OWNER_REMOVAL_CASE: FamilyCase<"resources"> = {
  caseId: "RS-20d/captured-owner-removal-reasons",
  family: "resources",
  receiptOnly: true,
  requirements: requirementRecords(["RS-20d", "8.14-3"]),
  verdict: "per-record",
  run: (family) => Promise.resolve({ byRecord: judgeOwnerRemoval(family.reviewReceipts?.ownerRemoval) }),
};
