// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { judgeMinimumCollection, judgeOwnerRemoval, recordMinimumCollection } from "../harness/collection-removal-receipts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { recordMinimumComparison } from "./minimum-collection-independence.ts";

export const CAPTURED_MINIMUM_COLLECTION_CASE: FamilyCase<"authorization"> = {
  caseId: "6.15-18/minimum-independent-of-captured-collection-state",
  family: "authorization",
  usesDisposableSelectionFixture: true,
  requirements: requirementRecords(["6.15-18"]),
  run: async (family, _context, disposableSelectionFixture) => {
    const supplied = family.minimumCollectionCapture;
    // An explicitly supplied but incomplete capture never falls back to preassembled evidence or runs fixture effects.
    if (supplied !== undefined) return judgeMinimumCollection(recordMinimumCollection(supplied));
    if (family.minimumCollectionEvidence !== undefined) return judgeMinimumCollection(family.minimumCollectionEvidence);
    // The runner provides this only from the target it matched, opened and arranged for this case.
    const source = disposableSelectionFixture ?? family.throwawaySelectionFixture;
    const fixture = source ? await Promise.resolve().then(source).catch(() => null) : null;
    if (!fixture) return judgeMinimumCollection(undefined);
    const result = await recordMinimumComparison(fixture);
    return "verdict" in result ? result.verdict : judgeMinimumCollection(recordMinimumCollection(result.capture));
  },
};

export const CAPTURED_OWNER_REMOVAL_CASE: FamilyCase<"resources"> = {
  caseId: "RS-20d/captured-owner-removal-reasons",
  family: "resources",
  requirements: requirementRecords(["RS-20d", "8.14-3"]),
  verdict: "per-record",
  run: (family) => Promise.resolve({ byRecord: judgeOwnerRemoval(family.reviewReceipts?.ownerRemoval) }),
};
