// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four records whose earlier cases could pass without observing what the record is about (6.12-14, 6.16-19: issuance
// history of a refused transaction; 6.12-15: a captured owner-facing explanation; 6.8-3: an issuer-bound metadata
// object). Each test pairs a server that shows the premise with one where the premise is missing: the missing premise
// is Not run, never a pass, which is where the earlier comparison went wrong.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationReviewEvent } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import type { OwnerSelectionResult, SelectionDecision, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES, explanationWithheld } from "../src/tests/authorization-review-privacy.ts";
import { DATA_ACCESS, DATE_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { family, reason, recordsOf } from "./declaration-deferral-kit.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

// ---------------------------------------------------------------------------------------------------------------------
// 6.12-14 and 6.16-19 (Core 1226, 1301): the checks complete before issuance, read from the transaction's issuance history.
// ---------------------------------------------------------------------------------------------------------------------

const clientId = "synthetic-client";
const chosen = "owner-selected";
const grant = {
  grant_id: "synthetic-grant",
  source: { id: FIXTURE.source },
  source_declaration: { version: FIXTURE.revision },
  streams: [
    {
      name: FIXTURE.stream,
      fields: [FIXTURE.floor, FIXTURE.minimum],
      required_fields: [FIXTURE.floor],
      instance_ids: [chosen],
      time_constraint: { field: FIXTURE.timeField, type: "date", ...DATE_RANGE },
    },
  ],
  purpose_code: PURPOSE_CODE,
  client: { client_id: clientId },
  retention: RETENTION,
  access_mode: "continuous",
};
const included = (issuance?: SelectionDecision["issuance"]): SelectionDecision => ({
  outcome: { status: 200, body: { authorization_details: [{ type: DATA_ACCESS, grant }] } },
  ...(issuance ? { issuance } : {}),
});
const refused = (issuance?: SelectionDecision["issuance"]): SelectionDecision => ({
  outcome: { status: 403, errorCode: "access_denied" },
  ...(issuance ? { issuance } : {}),
});
const SEEN_CONTROL = [{ phase: "approved" as const, grant }];

function runDeclined(caseId: string, control: SelectionDecision, routedAnswer: OwnerSelectionResult) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  let submissions = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    submit: () => {
      const arm = submissions;
      submissions += 1;
      return Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve(arm === 0 ? ({ review: { shown: {}, approve: () => Promise.resolve(control) } } as OwnerSelectionResult) : null),
        chooseRouted: () => Promise.resolve(routedAnswer),
      });
    },
  };
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const OLD = "AS-53/declining-required-stream-refuses-detail";
const HISTORY = "AS-53/declining-required-stream-issues-nothing";

test("6.12-14, 6.16-19: the old refusal comparison passes on the final state alone; the history case is Not run without the read", async () => {
  const old = await runDeclined(OLD, included(), { refusal: refused() });
  assert.equal(old.outcome, "pass", "the earlier case decides on the final access_denied only");
  const unread = await runDeclined(HISTORY, included(SEEN_CONTROL), { refusal: refused() });
  assert.equal(unread.outcome, "not-run", JSON.stringify(unread));
});

test("6.12-14, 6.16-19: a control whose history read does not show its own grant leaves the case Not run", async () => {
  const verdict = await runDeclined(HISTORY, included([]), { refusal: refused([]) });
  assert.equal(verdict.outcome, "not-run", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a refused transaction that wrote a grant on the way fails, though its final answer is access_denied", async () => {
  const verdict = await runDeclined(HISTORY, included(SEEN_CONTROL), {
    refusal: refused([{ phase: "choices-unresolved", grant: { grant_id: "temporary" } }]),
  });
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a refusal whose read history shows no grant, beside a control whose read shows its own, passes", async () => {
  const verdict = await runDeclined(HISTORY, included(SEEN_CONTROL), { refusal: refused([]) });
  assert.equal(verdict.outcome, "pass", JSON.stringify(verdict));
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.12-15 (Core 1228): the owner-facing explanation is captured and appears in no client transcript.
// ---------------------------------------------------------------------------------------------------------------------

const before: AuthorizationReviewEvent = {
  kind: "client",
  transcript: { status: 200, body: { state: "pending" }, headers: {}, transactionStates: [{ state: "pending" }] },
};
const authenticated = { kind: "owner-authenticated" } as const;
const completed = { kind: "owner-interaction-completed" } as const;
const explained = { kind: "owner-eligibility-explained", text: "Synthetic instance disconnected." } as const;
const denial = (location = "https://client.invalid/callback?error=access_denied"): AuthorizationReviewEvent => ({
  kind: "client",
  transcript: {
    status: 302,
    body: null,
    headers: { location },
    callback: { error: "access_denied" },
    transactionStates: [{ state: "finished" }],
  },
});
const declined = [before, authenticated, completed, denial()];

test("6.12-15: with no captured explanation the old comparison passes and the explanation case is Not run", async () => {
  const old = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(
    ({ caseId }) => caseId === "AS-52/private-review-finishes-before-client-denial"
  );
  assert.ok(old);
  const fixture = { reviewBoundary: { declined, ineligible: [before, authenticated, completed, denial()] } };
  const oldVerdict = await old.run({ adapter: { authorizationPrivacyFixture: async () => fixture } } as never);
  assert.equal(oldVerdict.outcome, "pass", "the earlier case's marker loop ran zero times");
  assert.equal(explanationWithheld(fixture).outcome, "not-run");
  const blank = { reviewBoundary: { declined, ineligible: [before, authenticated, { ...explained, text: "  " }, completed, denial()] } };
  assert.equal(explanationWithheld(blank).outcome, "not-run");
});

test("6.12-15: a captured explanation with no client answer after it is Not run", () => {
  const fixture = { reviewBoundary: { declined, ineligible: [before, authenticated, explained, completed] } };
  assert.equal(explanationWithheld(fixture).outcome, "not-run");
});

test("6.12-15: a captured explanation absent from every client transcript passes", () => {
  const fixture = { reviewBoundary: { declined, ineligible: [before, authenticated, explained, completed, denial()] } };
  assert.equal(explanationWithheld(fixture).outcome, "pass");
});

test("6.12-15: the explanation in the client's redirect, form-encoded, fails", () => {
  const leaked = denial(
    `https://client.invalid/callback?error=access_denied&${new URLSearchParams({ error_description: explained.text })}`
  );
  const fixture = { reviewBoundary: { declined, ineligible: [before, authenticated, explained, completed, leaked] } };
  assert.equal(explanationWithheld(fixture).outcome, "fail");
});

test("6.12-15: the explanation in a paired top-level client transcript fails", () => {
  const fixture = {
    reviewBoundary: { declined, ineligible: [before, authenticated, explained, completed, denial()] },
    ineligible: { status: 400, headers: {}, body: { error_description: explained.text }, transactionStates: [] },
  };
  assert.equal(explanationWithheld(fixture).outcome, "fail");
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.8-3 (Core 1144): "advertises nothing" is read from the issuer's own metadata object.
// ---------------------------------------------------------------------------------------------------------------------

const PERMISSIONS = "AS-14a/authorization-family-closed-processing-permissions";

/** The same server, except its RFC 8414 metadata is answered through `rewrite`. */
function rewritingMetadata(base: AuthorizationFamily, rewrite: (body: Record<string, unknown>) => unknown): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const response = await base.request(request);
      if (request.url !== base.metadataUrl || response.status !== 200) {
        return response;
      }
      return Response.json(rewrite((await response.json()) as Record<string, unknown>), { status: 200 });
    },
  };
}

test("6.8-3: issuer-bound metadata that advertises no permission, beside refused probes, passes", async () => {
  const records = await recordsOf(PERMISSIONS, family());
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "pass", reason(records["6.8-3"]));
});

test("6.8-3: metadata with no issuer binding shows no advertisement, so the record is Not verified, not passed", async () => {
  const unbound = rewritingMetadata(family(), ({ issuer: _issuer, ...rest }) => rest);
  const records = await recordsOf(PERMISSIONS, unbound);
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "not-verified", reason(records["6.8-3"]));
});

test("6.8-3: metadata naming another issuer is Not verified, not passed", async () => {
  const other = rewritingMetadata(family(), (body) => ({ ...body, issuer: "https://other-issuer.invalid" }));
  const records = await recordsOf(PERMISSIONS, other);
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "not-verified", reason(records["6.8-3"]));
});
