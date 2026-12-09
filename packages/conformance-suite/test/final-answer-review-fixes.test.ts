// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import type { RefusalDecisions, Sent } from "../src/tests/authorization-family-support.ts";
import {
  acceptanceOutcome,
  decideSentRefusals,
  finalAnswerOf,
  refusalOutcome,
} from "../src/tests/authorization-family-support.ts";

const REGISTERED = "https://client.fixture.invalid/callback";
const OWNER_REVIEW = "https://as.fixture.invalid/offline-review";
const STATE = "receipt-only-fixture-match";
const ARTIFACT = "inert-observation-marker";
const EXPECTED = "invalid_authorization_details";
const SOURCE = "Offline synthetic observations";
const EMPTY: RefusalDecisions = {
  controlsAccepted: [],
  probesAccepted: [],
  probesRefused: [],
  probesUnanswered: [],
  publicAnswers: [],
};

function redirected(location: string, status = 302): Response {
  return new Response(null, { status, headers: { Location: location } });
}

/** Inert response evidence only. No Request is constructed and the target cannot dispatch traffic. */
function callback(fields: readonly (readonly [string, string])[], destination = REGISTERED): Response {
  const url = new URL(destination);
  url.searchParams.append("state", STATE);
  for (const [key, value] of fields) {
    url.searchParams.append(key, value);
  }
  return redirected(url.href);
}

function receipt(response: Response, viaPar = false, opened = response, knownDestination = true): Sent {
  const fixture = {
    state: STATE,
    response,
    entry: { name: viaPar ? "pushed authorization request" : "authorization request", viaPar },
    open: () => Promise.resolve(opened),
    ...(knownDestination && { registeredRedirectUri: REGISTERED }),
  };
  return fixture;
}

function family(finish?: () => Promise<Response>): AuthorizationFamily {
  const review: AuthorizationReview | null = finish
    ? {
        artifact: null,
        shown: null,
        retained: () => Promise.resolve(null),
        revision: "fixture-revision",
        finish: () => finish(),
      }
    : null;
  return {
    kind: "authorization",
    limits: [],
    client: { id: "fixture-client", redirectUri: REGISTERED },
    metadataUrl: "https://as.fixture.invalid/offline-only",
    request() {
      throw new Error("Offline fixture has no request transport.");
    },
    observeReviewEntry: () => Promise.resolve(review),
  };
}

const issued = () => callback([["code", ARTIFACT]]);
const invalid = () => callback([["error", EXPECTED]]);
const initialPar = () => Response.json({ request_uri: "offline-receipt", expires_in: 120 }, { status: 201 });

/**
 * A control that ends in a code is credited only when the owner's review was observed pending first (a code with no review
 * is not that observation). The fixtures state the control's end; this gives it the review that precedes the end.
 */
async function throughReview(target: AuthorizationFamily, control: Sent): Promise<[AuthorizationFamily, Sent]> {
  const ending = await control.open();
  if (!ending.headers.get("Location")?.includes("code=")) {
    return [target, control];
  }
  const review: AuthorizationReview = {
    artifact: null,
    shown: null,
    retained: () => Promise.resolve(null),
    revision: "fixture-revision",
    finish: () => Promise.resolve(ending),
  };
  const opened = redirected(OWNER_REVIEW);
  return [
    { ...target, observeReviewEntry: (location) => Promise.resolve(location === OWNER_REVIEW ? review : null) },
    { ...control, response: control.entry.viaPar ? control.response : opened, open: () => Promise.resolve(opened) },
  ];
}

async function evaluate(target: AuthorizationFamily, valid: Sent, probe: Sent) {
  const [reviewing, control] = await throughReview(target, valid);
  const { decisions } = await decideSentRefusals(reviewing, [control], [[probe]]);
  return {
    semantic: refusalOutcome(decisions, [0], SOURCE),
    binding: refusalOutcome(decisions, [0], SOURCE, true),
  };
}

test("a direct matched control earns refusal credit only after its review finishes successfully", async () => {
  const open = () => receipt(redirected(OWNER_REVIEW));
  const probe = () => receipt(invalid());
  const complete = await evaluate(
    family(() => Promise.resolve(issued())),
    open(),
    probe()
  );
  assert.equal(complete.semantic.outcome, "pass");

  const declined = await evaluate(
    family(() => Promise.resolve(callback([["error", "access_denied"]]))),
    open(),
    probe()
  );
  assert.equal(legacyOutcomeName(declined.semantic.outcome), "not-verified");
  assert.equal(legacyOutcomeName(declined.binding.outcome), "not-verified");
  const stalled = await evaluate(
    family(() => Promise.reject(new Error("No final owner answer was observed."))),
    open(),
    probe()
  );
  assert.equal(legacyOutcomeName(stalled.semantic.outcome), "not-verified");
});

test("a pushed receipt alone does not establish the matched valid control", async () => {
  const rejected = () => receipt(Response.json({ error: EXPECTED }, { status: 400 }), true);
  const done = await evaluate(family(), receipt(initialPar(), true, issued()), rejected());
  assert.equal(done.semantic.outcome, "pass");
  const stalled = await evaluate(family(), receipt(initialPar(), true, redirected(OWNER_REVIEW)), rejected());
  assert.equal(legacyOutcomeName(stalled.semantic.outcome), "not-verified");
});

test("an observed grant in a mixed response contradicts refusal despite its error field", async () => {
  const syntheticGrantShape = { authorization_details: [{ grant: { grant_id: ARTIFACT } }], error: EXPECTED };
  const mixed = receipt(Response.json(syntheticGrantShape, { status: 400 }), true);
  const result = await evaluate(family(), receipt(initialPar(), true, issued()), mixed);
  assert.equal(result.semantic.outcome, "fail");
  const terminal = await finalAnswerOf(family(), mixed);
  assert.deepEqual(terminal.answer.kind === "issued" ? terminal.answer.artifact : terminal.answer.kind, "grant");
});

test("a mixed correlated callback observes issuance, but an unrelated callback decides nothing", async () => {
  const mixed = callback([
    ["code", ARTIFACT],
    ["error", EXPECTED],
  ]);
  const positive = await evaluate(family(), receipt(issued()), receipt(mixed));
  assert.equal(positive.semantic.outcome, "fail");
  const unrelated = callback([["error", EXPECTED]], "https://elsewhere.fixture.invalid/callback");
  const unknown = await evaluate(family(), receipt(issued()), receipt(unrelated));
  assert.equal(legacyOutcomeName(unknown.semantic.outcome), "not-verified");
  assert.equal(legacyOutcomeName(unknown.binding.outcome), "not-verified");
});

test("direct error delivery faults belong to AS-1, not the independently observed refusal meaning", async () => {
  const valid = receipt(issued());
  const goodDelivery = await evaluate(family(), valid, receipt(invalid()));
  assert.equal(goodDelivery.binding.outcome, "pass");
  const response = () => Response.json({ error: EXPECTED }, { status: 400 });
  const wrongDelivery = await evaluate(family(), valid, receipt(response()));
  assert.equal(wrongDelivery.semantic.outcome, "pass");
  assert.equal(wrongDelivery.binding.outcome, "fail");
  assert.ok(wrongDelivery.binding.outcome === "fail" && wrongDelivery.binding.detail.includes("§4.1.2.1"));
  const noKnownRedirect = await evaluate(family(), valid, receipt(response(), false, undefined, false));
  assert.equal(legacyOutcomeName(noKnownRedirect.binding.outcome), "not-verified");
});

test("a wrong-form pushed error fails its binding record, and a later authorization callback is not a pushed error", async () => {
  const valid = receipt(initialPar(), true, issued());
  const wrong = await evaluate(family(), valid, receipt(Response.json({ error: EXPECTED }, { status: 401 }), true));
  assert.equal(wrong.semantic.outcome, "pass");
  assert.equal(wrong.binding.outcome, "fail");
  assert.ok(wrong.binding.outcome === "fail" && wrong.binding.detail.includes("§2.3"));
  const late = await evaluate(family(), valid, receipt(initialPar(), true, invalid()));
  assert.equal(late.binding.outcome, "pass");
});

test("RFC error values may include digits, duplicate error fields fail the binding, and temporary errors remain undecided", async () => {
  const digit = await finalAnswerOf(family(), receipt(callback([["error", "extension9"]])));
  assert.equal(digit.decision.kind, "wrong-refusal");
  const duplicate = await evaluate(
    family(),
    receipt(issued()),
    receipt(
      callback([
        ["error", EXPECTED],
        ["error", EXPECTED],
      ])
    )
  );
  assert.equal(duplicate.semantic.outcome, "pass");
  assert.equal(duplicate.binding.outcome, "fail");
  const temporary = await finalAnswerOf(family(), receipt(callback([["error", "temporarily_unavailable"]])));
  assert.equal(temporary.decision.kind, "unanswered");
});

test("a duplicate pushed error member is not a proof of its terminal meaning", async () => {
  const valid = receipt(initialPar(), true, issued());
  const single = Response.json({ error: EXPECTED, diagnostic: { error: "nested detail" } }, { status: 400 });
  assert.equal((await evaluate(family(), valid, receipt(single, true))).binding.outcome, "pass");
  const repeated = new Response(`{"error":"${EXPECTED}","error":"${EXPECTED}"}`, {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });
  const result = await evaluate(family(), valid, receipt(repeated, true));
  assert.equal(legacyOutcomeName(result.semantic.outcome), "not-verified");
  assert.equal(result.binding.outcome, "fail");
});

test("an authorization callback that changes a registered query value is not the verified destination", async () => {
  const expected = `${REGISTERED}?profile=registered`;
  const target = { ...family(), client: { id: "fixture-client", redirectUri: expected } };
  const control = { ...receipt(callback([["code", ARTIFACT]], expected)), registeredRedirectUri: expected };
  const clean = await evaluate(target, control, {
    ...receipt(callback([["error", EXPECTED]], expected)),
    registeredRedirectUri: expected,
  });
  assert.equal(clean.binding.outcome, "pass");
  const mismatch = `${REGISTERED}?profile=other`;
  const result = await evaluate(target, control, {
    ...receipt(callback([["error", EXPECTED]], mismatch)),
    registeredRedirectUri: expected,
  });
  assert.equal(legacyOutcomeName(result.semantic.outcome), "not-verified");
  assert.equal(legacyOutcomeName(result.binding.outcome), "not-verified");
});

test("a relative Location with no observed replying origin is not verification of the registered callback", async () => {
  const absolute = new URL(invalid().headers.get("Location") ?? REGISTERED);
  const relative = receipt(redirected(`${absolute.pathname}${absolute.search}`));
  const result = await evaluate(family(), receipt(issued()), relative);
  assert.equal(legacyOutcomeName(result.semantic.outcome), "not-verified");
  assert.equal(legacyOutcomeName(result.binding.outcome), "not-verified");
});

test("a direct short answer remains an AS-1 control defect, not proof of correct refusal", async () => {
  const results = await Promise.all(
    [204, 302].map((status) => evaluate(family(), receipt(new Response(null, { status })), receipt(invalid())))
  );
  for (const result of results) {
    assert.equal(legacyOutcomeName(result.semantic.outcome), "not-verified");
    assert.equal(result.binding.outcome, "fail");
  }
});

test("empty observation collections never provide acceptance or refusal credit", async () => {
  assert.equal(
    legacyOutcomeName((await acceptanceOutcome(family(), [], SOURCE, "the request")).outcome.outcome),
    "not-verified"
  );
  assert.equal(
    legacyOutcomeName(refusalOutcome({ ...EMPTY, controlsAccepted: [true] }, [], SOURCE).outcome),
    "not-verified"
  );
  assert.equal(
    legacyOutcomeName(refusalOutcome({ ...EMPTY, controlsAccepted: [true] }, [0], SOURCE).outcome),
    "not-verified"
  );
  assert.equal(
    legacyOutcomeName(
      refusalOutcome({ ...EMPTY, publicAnswers: [[{ kind: "terminal-error", code: EXPECTED }]] }, [0], SOURCE).outcome
    ),
    "not-verified"
  );
});
