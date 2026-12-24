// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1333 and 2028: a credential over several grants is something a companion binding defines.
// Protected risk: a product that just accepts two details and issues one token, with no such binding stated anywhere,
// is excused from the one-detail rule.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { CompanionAuthorization } from "../src/harness/families/authorization.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";

const STATED = () => "kit parameters.companionToken";

test("a selection product that accepts two details is excused only where it states a companion binding", async () => {
  const kase = SELECTION_REQUEST_SHAPE_CASES.find(({ caseId }) => caseId === "AS-24/core-request-allows-only-one-data-access-detail");
  assert.ok(kase);
  const approve = async () => ({ outcome: { status: 200 }, issuance: [{ phase: "approved", grant: { grant_id: "grt_1" } }] });
  // It takes any number of details into review and issues a grant on approval.
  const fixture = {
    submit: async () => ({ outcome: { status: 201 }, choose: async () => ({ review: { shown: {}, approve } }) }),
  } as unknown as SelectionFixture;
  const run = (companionBinding?: () => string | undefined) =>
    kase.run({
      adapter: {
        selectionFixture: async () => fixture,
        issueSharedGrants: async () => ({ status: 200, evidence: { note: "token reply" } }),
        ...(companionBinding && { companionBinding }),
      },
    } as never);
  assert.equal((await run()).outcome, "fail");
  assert.equal((await run(() => undefined)).outcome, "fail");
  assert.equal((await run(STATED)).outcome, "not-applicable");
});

const sharing: CompanionAuthorization = {
  authorize: (choices) =>
    Promise.resolve(choices.map((_, detailIndex) => ({ detailIndex, decision: "approved" as const, grantIds: [`grt_${detailIndex}`], codeIssued: true }))),
  sharesCredential: () => true,
  end: () => Promise.resolve(null),
  read: () => Promise.resolve(null),
};

test("a token product's own shared credential answers the two-detail rule only with a stated companion binding", async () => {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === "AS-9/token-family-one-grant-token-binding");
  assert.ok(testCase);
  const judge = async (change: Partial<CompanionAuthorization>) => {
    const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => Date.parse("2026-12-01T00:00:00Z") });
    try {
      const family: TokenLifecycleFamily = {
        ...peer.tokenLifecycle,
        authorizationEntry: "direct",
        // The two-detail request goes on to the next step; no error is named.
        request: () => Promise.resolve(Response.json({}, { status: 200 })),
        companionAuthorization: { ...sharing, ...change },
      };
      const [result] = await runFamilyAssertions(testCase, { families: { tokens: family } });
      assert.ok(result);
      return legacyAssertion(result);
    } finally {
      await peer.close();
    }
  };
  const unstated = await judge({});
  assert.equal(unstated.outcome, "not-verified");
  assert.match(JSON.stringify(unstated), /companionToken.*pdpp_package_disconnect_endpoint/u);
  assert.equal((await judge({ statedBinding: STATED })).outcome, "pass");
});
