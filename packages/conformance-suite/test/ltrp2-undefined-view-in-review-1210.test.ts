// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-13 for a target that decides a selection only in the owner's review: the request naming an undefined view URI is
// staged on the selection fixture and judged by the entry answer and the review's decision.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import type { SelectionFixture, SelectionSubmission } from "../src/harness/selection-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM: SeededStream = {
  name: "entries",
  fields: ["id", "title"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
};
const OPAQUE = VIEW_CASES.find(({ caseId }) => caseId === "AS-13/unrecognized-view-uri-treated-as-opaque");
const STAGED: SelectionOutcome = { status: 201, body: JSON.stringify({ session_id: "as_1" }) };

const issuing: SelectionOutcome = { status: 200, body: { access_token: "t", authorization_details: [{}] } };

/** `listed` is what the review answers to the same request with its fields listed instead of the view. */
function target(staged: SelectionSubmission | null, sent: unknown[] = [], listed: SelectionOutcome = issuing): TargetAdapter {
  const fixture = {
    submit: (details: readonly unknown[]) => {
      sent.push(details);
      return Promise.resolve(JSON.stringify(details).includes('"view"') ? staged : reviewDecides(listed));
    },
  } as unknown as SelectionFixture;
  return { capabilities: { views: true }, selectionFixture: () => Promise.resolve(fixture) } as unknown as TargetAdapter;
}

const reviewDecides = (outcome: SelectionOutcome): SelectionSubmission =>
  ({
    outcome: STAGED,
    choose: () => Promise.resolve({ review: { approve: () => Promise.resolve({ outcome }) } }),
  }) as unknown as SelectionSubmission;

async function outcomeOf(adapter: TargetAdapter) {
  assert.ok(OPAQUE);
  return legacyOutcomeName((await runCase(OPAQUE, makeContext(adapter, [STREAM]))).outcome);
}

it("AS-13 sends the undefined view to the owner's review and passes when the review refuses it", async () => {
  const sent: unknown[] = [];
  const refused = reviewDecides({ status: 403, errorCode: "access_denied" });
  assert.equal(await outcomeOf(target(refused, sent)), "pass");
  assert.match(JSON.stringify(sent), /pdpp_conformance_undefined_view/u);
});

it("AS-13 passes an entry refusal classified as invalid_authorization_details", async () => {
  assert.equal(
    await outcomeOf(target({ outcome: { status: 400, errorCode: "invalid_authorization_details" } } as SelectionSubmission)),
    "pass"
  );
});

it("AS-13 fails when the review issues authority for the undefined view", async () => {
  const issued = reviewDecides({ status: 200, body: { access_token: "t", authorization_details: [] } });
  assert.equal(await outcomeOf(target(issued)), "fail");
});

it("AS-13 does not decide on a review that ends without a decision", async () => {
  assert.equal(await outcomeOf(target(reviewDecides({ status: 200, body: {} }))), "not-verified");
  assert.equal(await outcomeOf(target(reviewDecides({ status: 503 }))), "not-verified");
});

const REGISTERED = "https://client.example/callback";
const returnedToClient = (query: string): SelectionOutcome => ({
  status: 302,
  errorCode: "access_denied",
  redirect: { location: `${REGISTERED}?${query}`, registeredUri: REGISTERED },
});

it("AS-13 passes when the approved review sends the client access_denied and no code", async () => {
  assert.equal(await outcomeOf(target(reviewDecides(returnedToClient("error=access_denied&state=s")))), "pass");
});

it("AS-13 does not credit access_denied to the view when the same request with its fields listed is denied too", async () => {
  const denied = returnedToClient("error=access_denied&state=s");
  assert.equal(await outcomeOf(target(reviewDecides(denied), [], denied)), "not-verified");
  const plain: SelectionOutcome = { status: 403, errorCode: "access_denied" };
  assert.equal(await outcomeOf(target(reviewDecides(plain), [], plain)), "not-verified");
});

it("AS-13 does not read a refusal from a callback that also carries a code or lacks the state", async () => {
  assert.equal(
    await outcomeOf(target(reviewDecides(returnedToClient("error=access_denied&state=s&code=c")))),
    "not-verified"
  );
  assert.equal(await outcomeOf(target(reviewDecides(returnedToClient("error=access_denied")))), "not-verified");
});
