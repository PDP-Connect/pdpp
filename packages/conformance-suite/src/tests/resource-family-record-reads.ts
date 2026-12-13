// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { CURSOR_PRIVACY_CASE, SESSION_COMPARISON_CASE } from "./resource-family-cursor-privacy.ts";
import { OWNER_BLOB_SCOPE_CASE } from "./resource-family-owner-blob-scope.ts";
import { PAGE_CONTEXT_CASE } from "./resource-family-page-context.ts";
import { READ_GAP_CASES } from "./resource-family-read-gaps.ts";
import { REFERENCE_SCOPE_CASE } from "./resource-family-references.ts";
import { SIGNED_REDIRECT_CASES } from "./resource-family-signed-redirect.ts";
import { SYNC_RETENTION_CASES } from "./resource-family-sync-retention.ts";

const missingFixture: Readonly<Record<string, string>> = {
  "8.L2247a": "paired cursor contexts and valid continuation controls",
  "8.L2362a": "an owner blob with independently scoped credentials and a removable reference",
  "8.L2373a": "a storage redirect and independently configured public verification key",
  "RS-7a": "an independent stream inventory, removable records and a retention clock",
  "RS-7c": "a frozen client grant and comparable owner fields and view over editable records",
  "RS-18e": "a storage redirect with independent verification and delayed authenticated introspection",
  "RS-20b": "retained sync horizons, a retention clock and controlled history loss",
  "RS-21c": "comparable cursor reads, a restricted owner scope and writes outside the sampled scope",
  "RS-23b": "local and foreign-source references with independently visible targets",
  "RS-23f": "a blob, a record spanning owner and client scopes, and a disposable owner delete",
  "RS-30d": "a sparse sync over a frozen field floor with edit and deletion controls",
};

export const RECORD_READ_CASES: readonly FamilyCase<"resources">[] = [
  ...READ_GAP_CASES,
  CURSOR_PRIVACY_CASE,
  SESSION_COMPARISON_CASE,
  REFERENCE_SCOPE_CASE,
  OWNER_BLOB_SCOPE_CASE,
  ...SYNC_RETENTION_CASES,
  PAGE_CONTEXT_CASE,
  ...SIGNED_REDIRECT_CASES,
].map((testCase) => ({
  ...testCase,
  async run(family) {
    const witness = missingFixture[testCase.requirements[0]?.id ?? ""];
    const fixture = await needed(
      family.openRecordReads?.(),
      reason.fixture(
        "disposable-record-read-fixture",
        `The target supplies no disposable record-read fixture with ${witness}.`
      )
    );
    try {
      return await testCase.run(fixture.family);
    } finally {
      await fixture.close();
    }
  },
}));
