// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// D1-4 (Core 1820, a replica) is cited by a test of its own. The stale-replica case that the restore rules (7.23-14 and
// 7.23-16, Core 1823) cite no longer cites it, so a signed statement that the deployment keeps no replica can close the
// D1-4 test without declaring the restore rules inapplicable.

import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyLinkedRecords } from "../src/report/plan.ts";

const ROLES = ["client", "authorization-server", "resource-server"] as const;
const records = legacyLinkedRecords(ROLES);
const ids = (caseId: string) => (records.get(caseId) ?? []).map(({ id }) => id).sort();

test("the D1-4 test cites D1-4 alone", () => {
  assert.deepEqual(ids("AS-44/D1-4-stale-replica-returns-authoritative-instruction-or-unavailable"), ["D1-4"]);
});

test("the stale-replica case cites the restore rules and not D1-4", () => {
  const cited = ids("AS-44/D1-stale-replica-never-promotes-obsolete-advance-election");
  assert.ok(cited.includes("7.23-14") && cited.includes("7.23-16"), cited.join(","));
  assert.ok(!cited.includes("D1-4"), cited.join(","));
});
