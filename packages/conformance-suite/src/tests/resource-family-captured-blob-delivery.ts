// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { judgeSeparatedSignedBlobDeadline } from "../harness/captured-blob-delivery.ts";
import { judgeObservedBlobRange } from "../harness/observers/blob-range.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecord } from "../requirements/records/index.ts";

export const CAPTURED_BLOB_DELIVERY_CASES: readonly FamilyCase<"resources">[] = [
  {
    caseId: "8.L2370a/captured-blob-range-advertisement",
    family: "resources",
    receiptOnly: true,
    requirements: [requirementRecord("8.L2370a")],
    run: (family) => Promise.resolve(judgeObservedBlobRange(family.reviewReceipts?.blobRange)),
  },
  {
    caseId: "RS-18e/captured-separated-signed-blob-deadline",
    family: "resources",
    receiptOnly: true,
    requirements: [requirementRecord("RS-18e")],
    run: (family, context) =>
      Promise.resolve(
        judgeSeparatedSignedBlobDeadline(
          family.reviewReceipts?.separatedSignedBlobDeadline,
          context?.applicability?.topology
        )
      ),
  },
];
