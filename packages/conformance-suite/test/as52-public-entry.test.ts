// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-52 public capability decision: decided on the recorded pre-authentication answers of the eligible and
// no-instance states, minus the members the server varies between two identical requests of one state.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyTranscript } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const scenario = SELECTION_RESOLUTION_CASES.find(
  ({ caseId }) => caseId === "AS-52/public-capability-decision-before-owner-entry"
);
assert.ok(scenario);

const answer = (requestUri: string, extra: object = {}, status = 201): AuthorizationPrivacyTranscript => ({
  status,
  headers: { "content-type": "application/json" },
  body: { request_uri: requestUri, expires_in: 90, ...extra },
  transactionStates: [],
});

interface Plan {
  eligible: AuthorizationPrivacyTranscript[];
  control: AuthorizationPrivacyTranscript[] | undefined;
  none: AuthorizationPrivacyTranscript[];
  labelled?: boolean;
}

function run({ eligible, control, none, labelled }: Plan) {
  const fixture = {
    clientId: "client",
    instanceId: "instance",
    publicEntry: (isEligible: boolean) =>
      Promise.resolve({
        eligibleInstances: isEligible ? ["connection"] : [],
        // A builder label: it must not decide.
        ...(labelled ? { inputs: ["owner-state"] as const } : {}),
        preAuthentication: isEligible ? eligible : none,
        ...(isEligible && control ? { control } : {}),
      }),
  } as unknown as SelectionFixture;
  return scenario?.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

test("answers that differ only in a member the control shows varying per request pass, whatever the builder labelled", async () => {
  const verdict = await run({
    eligible: [answer("urn:req:aaa")],
    control: [answer("urn:req:bbb")],
    none: [answer("urn:req:ccc")],
    labelled: true,
  });
  assert.equal(verdict?.outcome, "pass");
});

test("an answer that changes in a member the control holds steady fails", async () => {
  const verdict = await run({
    eligible: [answer("urn:req:aaa")],
    control: [answer("urn:req:bbb")],
    none: [answer("urn:req:ccc", { error: "no_connection" }, 201)],
  });
  assert.equal(verdict?.outcome, "fail");
});

test("a different status between the states fails", async () => {
  const verdict = await run({
    eligible: [answer("urn:req:aaa")],
    control: [answer("urn:req:bbb")],
    none: [answer("urn:req:ccc", {}, 403)],
  });
  assert.equal(verdict?.outcome, "fail");
});

test("without a same-state control the case is not run", async () => {
  const verdict = await run({ eligible: [answer("urn:req:aaa")], control: undefined, none: [answer("urn:req:ccc")] });
  assert.equal(verdict?.outcome, "not-run");
});
