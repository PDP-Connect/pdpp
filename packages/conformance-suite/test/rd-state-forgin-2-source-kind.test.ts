// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { runCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const testCase = SELECTION_RESOLUTION_CASES.find(
  ({ caseId }) => caseId === "AS-22/issued-grant-records-the-declared-source-kind"
);
assert.ok(testCase);
const checked = testCase;

function run(family: AuthorizationFamily | undefined) {
  const context = { adapter: { families: family && { authorization: family } } } as unknown as CaseContext;
  return runCase(checked, context);
}

test("a grant whose source.kind matches the served declaration passes", async () => {
  const authorization = createAuthorizationStandIn(undefined, { reportsReviewedRevision: true });
  assert.equal(legacyOutcomeName((await run(authorization)).outcome), "pass");
});

test("a grant whose source.kind differs from the served declaration fails", async () => {
  const standIn = createAuthorizationStandIn(undefined, { reportsReviewedRevision: true });
  const read = standIn.declarations?.read;
  assert.ok(read);
  const authorization: AuthorizationFamily = {
    ...standIn,
    declarations: {
      ...standIn.declarations,
      fetch: standIn.declarations?.fetch as never,
      admit: standIn.declarations?.admit as never,
      read: async (source, revision) => {
        const served = (await read(source, revision)) as { source: Record<string, unknown> };
        return { ...served, source: { ...served.source, kind: "browser-session" } };
      },
    },
  };
  assert.equal(legacyOutcomeName((await run(authorization)).outcome), "fail");
});

test("without declarations.read the case is Not run naming it", async () => {
  const standIn = createAuthorizationStandIn();
  const authorization: AuthorizationFamily = {
    ...standIn,
    declarations: { admit: standIn.declarations?.admit as never, fetch: standIn.declarations?.fetch as never },
  };
  const verdict = await run(authorization);
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
  assert.match(JSON.stringify(verdict), /declarations\.read/u);
});

test("without the authorization family the case is Not run", async () => {
  assert.equal(legacyOutcomeName((await run(undefined)).outcome), "not-verified");
});
