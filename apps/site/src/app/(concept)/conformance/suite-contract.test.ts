// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The page opens reports the suite writes. These tests run the suite at this revision and open what it wrote, so a
// change to the report format fails here rather than in a visitor's browser. The oracle is the suite itself: the
// synthetic exercise server the page demonstrates with, and the suite's own Source fixture.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  projectApprovedFields,
  startProjectionTarget,
} from "../../../../../../packages/conformance-suite/examples/projection-server.mjs";
import config from "../../../../../../packages/conformance-suite/examples/projection-target.json" with { type: "json" };
import { rolePlan } from "../../../../../../packages/conformance-suite/src/plan.ts";
import { shareableReport } from "../../../../../../packages/conformance-suite/src/report/shareable.ts";
import { CORE_ROLES, SPEC_SOURCE } from "../../../../../../packages/conformance-suite/src/requirements/catalog.ts";
import { runSourceSuite } from "../../../../../../packages/conformance-suite/src/source/runner.ts";
import { parseSourceTarget } from "../../../../../../packages/conformance-suite/src/source/target.ts";
import { ALL_CASES, runSuite } from "../../../../../../packages/conformance-suite/src/suite.ts";
import { SUITE_SHA256 } from "../../../../../../packages/conformance-suite/src/suite-identity.ts";
import { httpTargetFromConfig } from "../../../../../../packages/conformance-suite/src/targets/http-target.ts";
import {
  OWNER_TOKEN,
  sourceFixture,
} from "../../../../../../packages/conformance-suite/test/fixtures/source-target.ts";
import { parseReport } from "./report.ts";
import { parseSourceReport } from "./source-report.ts";

const caseId = "RS-2/field-projection-not-exceeded";
const plans = Object.fromEntries(
  CORE_ROLES.map((role) => {
    const plan = rolePlan(role);
    return [
      role,
      {
        cases: Object.fromEntries(plan.cases.map(({ id, assertion }) => [id, assertion])),
        clauses: Object.fromEntries(
          plan.clauses
            .filter(({ level }) => level === "must")
            .map(({ id, text, applicability }) => [id, { statement: text, line: 1, applicability }])
        ),
      },
    ];
  })
);

// A shareable report names the checkout it ran from and refuses a dirty one; a test run may be dirty.
/**
 * What a reader gets after the suite writes a report to a file: the value serialized, then read back.
 * A deep copy is not the intent here. Fields JSON drops, such as undefined ones, must be gone, as they are on disk.
 */
function readBack(value: unknown): unknown {
  const file = JSON.stringify(value);
  return JSON.parse(file);
}

async function shareableRun(projectFields: (record: Record<string, unknown>, fields: string[]) => unknown) {
  const server = await startProjectionTarget({ projectFields });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const target = httpTargetFromConfig({ ...config, baseUrl: `http://127.0.0.1:${address.port}` });
    const cases = ALL_CASES.filter((entry) => entry.caseId === caseId);
    const report = await runSuite(target, cases, { selectedCaseId: caseId });
    return readBack(shareableReport({ ...report, suite: { ...report.suite, revision: "0".repeat(40), dirty: false } }));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("the page opens the single-case Core reports the suite writes, before and after a repair", async () => {
  const before = parseReport(await shareableRun((record) => record), SUITE_SHA256, SPEC_SOURCE.sha256, plans);
  assert.equal(before.selected, caseId);
  assert.deepEqual(
    before.cases.map(({ id, outcome }) => [id, outcome]),
    [[caseId, "fail"]]
  );
  assert.equal(before.caseCounts.failed, 1);
  assert.ok(before.openClauses.some(({ outcome }) => outcome === "fail"));

  const after = parseReport(await shareableRun(projectApprovedFields), SUITE_SHA256, SPEC_SOURCE.sha256, plans);
  assert.deepEqual(
    after.cases.map(({ id, outcome }) => [id, outcome]),
    [[caseId, "pass"]]
  );
  assert.equal(after.caseCounts.passed, 1);
  assert.equal(after.openClauses.filter(({ outcome }) => outcome === "fail").length, 0);
});

test("the page opens the Source report the suite writes", async (t) => {
  const fixture = await sourceFixture(t);
  const written = readBack(await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN));
  const opened = parseSourceReport(written, SUITE_SHA256, SPEC_SOURCE.sha256);
  assert.equal(opened.status, "pass");
  assert.deepEqual(
    opened.records.streams.map(({ status }) => status),
    ["pass", "pass"]
  );
});
