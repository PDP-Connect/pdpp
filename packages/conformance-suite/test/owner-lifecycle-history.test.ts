// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { OwnerLifecycleFault } from "../src/harness/standins/owner-lifecycle-faults.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { OWNER_DIRECT_READ_CASES } from "../src/tests/owner-direct-reads.ts";
import { OWNER_LIFECYCLE_AUTHORITY_CASES } from "../src/tests/owner-lifecycle-authority.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { OWNER_REPORT_CASES } from "../src/tests/owner-lifecycle-reports.ts";

const cases = [
  ...OWNER_ENDING_CASES,
  ...OWNER_LIFECYCLE_AUTHORITY_CASES,
  ...OWNER_DIRECT_READ_CASES,
  ...OWNER_INSTRUCTION_CASES,
  ...OWNER_REPORT_CASES,
];
const MISSING_OWNER_OPERATION = /owner-ending and erasure-history operation/u;
const unverified = new Set(["AS-41b", "AS-43a"]);

for (const scenario of cases) {
  test(`${scenario.caseId} judges the real fixture exchanges and names missing inputs`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    assert.ok(FAMILY_CASES.tokens?.includes(scenario));
    const clean = await runFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
    for (const [index, item] of clean.entries()) {
      const id = scenario.requirements[index]?.id ?? "";
      assert.equal(item.outcome, unverified.has(id) ? "not-verified" : "pass", JSON.stringify(item));
    }
    const { openOwnerLifecycle: _open, ...missing } = peer.tokenLifecycle;
    const absent = await runFamilyAssertions(scenario, { families: { tokens: missing } });
    for (const item of absent) {
      assert.equal(item.outcome, "not-verified");
      assert.match(item.missingInput, MISSING_OWNER_OPERATION);
      assert.equal(item.cause, "target");
    }
  });
}

const mutations: readonly (readonly [OwnerLifecycleFault, string, string?])[] = [
  ["default-missing-disposition", "P1-2"],
  ["default-missing-disposition", "AS-41a"],
  ["default-missing-disposition", "7.15-9b"],
  ["preselect-disposition", "P1-1", "7.15-11"],
  ["omit-single-use", "AS-41b"],
  ["omit-retention-limit", "7.15-11", "P1-1"],
  ["omit-delete-scope", "7.15-12", "P1-1"],
  ["omit-delete-scope", "AS-43a"],
  ["apply-one-choice-to-all", "P1-3"],
  ["ignore-erasure-after-keep", "P1-5", "P1-3"],
  ["hide-security-reason", "7.15-4b", "P7-1"],
  ["hide-security-reason", "P7-2", "P7-3"],
  ["security-ending-erases", "P7-1"],
  ["ignore-security-delete", "P7-3", "P7-1"],
  ["omit-decommission-grant", "P9-1"],
  ["omit-decommission-warning", "P9-2", "P9-1"],
  ["immediate-keeps-active", "AS-42b"],
  ["advance-ends-early", "AS-42c", "7-1746-4"],
  ["advance-restarts-clock", "7-1746-2", "AS-42c"],
  ["new-wrong-clock", "7-1746-4", "7-1746-2"],
  ["first-return-at-acceptance", "7-1652-0", "7-1748-1"],
  ["first-return-at-acceptance", "AS-42d", "D5-4"],
  ["drop-exception-report", "AS-42d", "7-1748-1"],
  ["drop-first-completion", "7-1748-1", "7-1652-0"],
  ["overwrite-first-report", "7-1748-2", "7-1748-1"],
  ["overwrite-retained", "7-1748-3", "C9-4"],
  ["overwrite-retained", "C9-5", "C9-6"],
  ["display-retained-as-completed", "AS-42e", "C9-5"],
  ["display-retained-as-completed", "C9-4", "C9-6"],
  ["accept-invalid-retained-end", "C9-6", "C9-5"],
  ["arrival-as-receipt", "D5-5"],
  ["infer-client-receipt", "D5-6", "D5-5"],
  ["deadline-from-acceptance", "AS-43b", "C4-4"],
  ["deadline-from-first-return", "AS-43b", "D5-4"],
  ["deadline-from-acceptance", "D5-4", "7-1748-1"],
  ["deadline-before-receipt", "C4-4", "7-1748-1"],
  ["misreport-sent-stage", "AS-43c", "C4-4"],
  ["misreport-sent-stage", "D5-3", "D5-4"],
  ["ack-failed-write", "AS-42a"],
  ["lose-persisted-instruction", "AS-42a"],
];

for (const [fault, record, sibling] of mutations) {
  test(`${record} fails when the stand-in ${fault}`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    const scenario = cases.find(({ requirements }) => requirements.some(({ id }) => id === record));
    assert.ok(scenario);
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    const results = await runFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
    const resultFor = (id: string) => results[scenario.requirements.findIndex((requirement) => requirement.id === id)];
    assert.equal(resultFor(record)?.outcome, "fail", JSON.stringify(results));
    if (sibling) {
      assert.equal(resultFor(sibling)?.outcome, "pass", JSON.stringify(results));
    }
  });
}

for (const [fault, record, sibling] of [
  ["recovery-deadline-from-issuance", "7.L1808-1", "D5-4"],
  ["distinguish-foreign-lifecycle-token", "7-1739-2", "7.21-21b"],
  ["share-lifecycle-query-quota", "7.21-21b", "7-1739-2"],
  ["read-with-lifecycle-recovery", "7.22-9b", "7.L1808-1"],
  ["omit-latest-terminal-event", "7.23-6b", "7.23-9"],
  ["skip-direct-history-check", "7.23-9", "7.23-6b"],
  ["trust-restored-history", "7.23-14b", "7.23-16b"],
  ["read-with-unknown-history", "7.23-16b", "7.23-14b"],
] as const) {
  test(`${fault} changes only ${record} in the lifecycle authority and write controls`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    await Promise.all(
      [
        [record, "fail"],
        [sibling, "pass"],
      ].map(async ([id, expected]) => {
        const scenario = cases.find(({ requirements }) => requirements.some(({ id: row }) => row === id));
        assert.ok(scenario);
        const results = await runFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
        const verdict = results[scenario.requirements.findIndex(({ id: row }) => row === id)];
        assert.equal(verdict?.outcome, expected, JSON.stringify(verdict));
      })
    );
  });
}
