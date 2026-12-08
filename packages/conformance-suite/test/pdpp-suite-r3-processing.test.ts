// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Round 3 (processing and held-data disclosure): each record this group closes is judged by a registered authorization
// case, and its own seeded stand-in fault fails that record while the stand-in passes with the fault off. Each record
// the group does not judge names the input it needs, so the plan shows a reason rather than an empty gap.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const ONE_PROBE = /one probe in which the stand-in client offers deletion/u;

/** Each record judged on an exchange, with the seeded fault that breaks exactly its statement. */
const JUDGED: readonly (readonly [record: string, fault: AuthorizationFault])[] = [
  ["6.R1286-1", "6.R1286-1"],
  ["6.R1288-1", "6.R1288-1"],
  ["6.R1290-1", "6.R1290-1"],
  ["6.R1291-1", "6.R1291-1"],
  ["6.R1292-1", "6.R1292-1"],
  ["6.R1293-1", "6.R1293-1"],
  ["6.R1294-1", "6.R1294-1"],
  ["6.R1295-1", "6.R1295-1"],
  ["6.R1297-1", "6.R1297-1"],
  ["6.R1298-1", "6.R1298-1"],
  ["6.8-24a", "6.8-24a"],
  ["O7-1", "O7-1"],
];

/**
 * Records a registered case cites with a named reason, because the stand-in supplies no input for them. The
 * processing-authority duties are no longer here: with no processing permission advertised they are Not applicable
 * (Core 1144, 2660), and with one they are the target's, both decided by the case itself (authorization-family.test.ts).
 */
const NAMED = ["6.R1299-1"];

const citing = (record: string, judged: boolean): FamilyCase<"authorization"> | undefined =>
  AUTHORIZATION_CASES.find(
    (testCase) =>
      testCase.requirements.some(({ id }) => id === record) && (testCase.unjudged?.[record] === undefined) === judged
  );

/** The stand-in the case needs: the processing-permission case is the only one that issues a supported permission. */
const standInFor = (testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) => {
  const authorization = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission: ["AS-36d", "7.3-4"].includes(testCase.requirements[0]?.id ?? ""),
  });
  authorization.fault(fault);
  return authorization;
};

for (const [record, fault] of JUDGED) {
  test(`${record} is judged by a registered case, and its ${fault} fault fails only that record`, async () => {
    const testCase = citing(record, true);
    assert.ok(testCase, `${record} has no registered case that judges it`);
    const cited = testCase.requirements.find((entry) => entry.id === record);
    assert.ok(cited, `${record} is not among the records ${testCase.caseId} cites`);
    const id = assertionId(testCase, cited);
    const clean = await runFamilyAssertions(testCase, { families: { authorization: standInFor(testCase) } });
    assert.equal(clean.find((result) => result.caseId === id)?.outcome, "pass", `${record} with the fault off`);
    const faulted = await runFamilyAssertions(testCase, { families: { authorization: standInFor(testCase, fault) } });
    assert.equal(faulted.find((result) => result.caseId === id)?.outcome, "fail", `${record} with the ${fault} fault`);
  });
}

for (const record of NAMED) {
  test(`${record} is cited with a named reason the stand-in cannot supply`, () => {
    const testCase = citing(record, false);
    assert.ok(testCase, `${record} is not cited with a named reason`);
    const reason = testCase.unjudged?.[record] ?? "";
    assert.ok(reason.length > 40, `${record} reason is too short: ${reason}`);
  });
}

test("6.R1299-1 is the suite's to observe, naming the probe in which the stand-in client offers deletion", () => {
  const testCase = citing("6.R1299-1", false);
  assert.ok(testCase);
  assert.equal(testCase.targetInputs?.["6.R1299-1"], undefined, "no target input can supply a client the suite owns");
  assert.match(testCase.unjudged?.["6.R1299-1"] ?? "", ONE_PROBE);
});
