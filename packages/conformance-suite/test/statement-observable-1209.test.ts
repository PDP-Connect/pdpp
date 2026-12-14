// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import type { HeldDataFamily } from "../src/harness/families/held-data.ts";
import { FIXTURE_AS_PATHS } from "../src/harness/evidence-routes.ts";
import { renderReview } from "../src/harness/standins/authorization-review.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { OBSERVED_CLIENT_CONSENT_CASES } from "../src/tests/observed-client-consent.ts";
import {
  requesterGrantLinks,
  requesterLinks,
  requesterMonograms,
  requesterNotice,
  unverifiedIndicator,
} from "../src/tests/requester-presentation-evidence.ts";

const clientId = "synthetic-client";
const links = {
  policy_uri: "https://client.conformance.invalid/privacy",
  tos_uri: "https://client.conformance.invalid/terms",
};

function render(display?: Readonly<Record<string, string>>, fault?: AuthorizationFault) {
  const input = display ? new URLSearchParams({ client_display: JSON.stringify(display) }) : new URLSearchParams();
  return renderReview(input, clientId, {
    streams: [],
    access_mode: "continuous",
    purpose_code: "https://pdpp.dev/purpose/personalization",
  }, {}, { language: "en" }, fault);
}

const uiCases = {
  "6.1-7": (fault?: AuthorizationFault) => requesterLinks(render({ name: "Fixture Reader", ...links }, fault), links),
  "6.1-12": (fault?: AuthorizationFault) => requesterNotice(render(undefined, fault)),
  "6.L1032-1": (fault?: AuthorizationFault) => unverifiedIndicator(render(undefined, fault)),
  "6.L1034-1": (fault?: AuthorizationFault) =>
    requesterMonograms([[render({ name: "J" }, fault), "J"], [render({ name: "M" }, fault), "M"]]),
} as const;

test("every retyped record still passes the pinned record checker", async () => {
  const spec = await readFile(new URL("../spec/spec-core.md", import.meta.url), "utf8");
  for (const id of [...Object.keys(uiCases), "6.6-4"]) {
    const record = requirementRecord(id);
    assert.equal(record.evidenceMethod, id === "6.6-4" ? "exchange" : "passive");
    assert.deepEqual(requirementRecordProblems(spec, record), [], id);
  }
});

for (const id of Object.keys(uiCases) as (keyof typeof uiCases)[]) {
  test(`the in-process renderer separately discriminates ${id}`, () => {
    assert.equal(uiCases[id]().outcome, "pass");
    for (const fault of Object.keys(uiCases) as (keyof typeof uiCases)[]) {
      assert.equal(uiCases[id](fault).outcome, fault === id ? "fail" : "pass", fault);
    }
  });
}

test("Core 1031 obligation 3 is judged in two halves: the page links are a SHOULD, the issued grant is a MUST", () => {
  const withBoth = render({ name: "Fixture Reader", ...links });
  const noLinks = render({ name: "Fixture Reader" });
  // SHOULD half: a page that shows no link fails the page reading (the record's level folds it into a warning).
  assert.equal(requesterLinks(withBoth, links).outcome, "pass");
  assert.equal(requesterLinks(noLinks, links).outcome, "fail");
  assert.equal(requesterLinks({ shown: withBoth.shown }, links).outcome, "not-run");
  // MUST half, same page that omitted both: a grant that omits both is correct, so the omission alone never fails it.
  // With no URI on the page and none on the grant the clause is undecided (875e917536): any grant satisfies "exactly
  // the URIs presented", so a Pass would rest on nothing.
  assert.equal(requesterGrantLinks(noLinks, {}, links).outcome, "not-run");
  assert.equal(requesterGrantLinks(noLinks, { name: "Fixture Reader" }, links).outcome, "not-run");
  // A grant URI the page did not present, or that differs from the presented one, fails.
  assert.equal(requesterGrantLinks(noLinks, { policy_uri: links.policy_uri }, links).outcome, "fail");
  assert.equal(requesterGrantLinks(withBoth, { ...links, tos_uri: `${links.tos_uri}/other` }, links).outcome, "fail");
  // Exactly the presented URIs pass; a link omitted from the page (fault) must be omitted from the grant.
  assert.equal(requesterGrantLinks(withBoth, links, links).outcome, "pass");
  const withoutTerms = render({ name: "Fixture Reader", ...links }, "6.1-7");
  assert.equal(requesterGrantLinks(withoutTerms, { policy_uri: links.policy_uri }, links).outcome, "pass");
  assert.equal(requesterGrantLinks(withoutTerms, links, links).outcome, "fail");
  // The other direction: a link the page presented must be in the grant. A grant that dropped or changed it fails.
  assert.equal(requesterGrantLinks(withBoth, {}, links).outcome, "fail");
  assert.equal(requesterGrantLinks(withBoth, { policy_uri: links.policy_uri }, links).outcome, "fail");
  assert.equal(requesterGrantLinks(withBoth, { ...links, policy_uri: `${links.policy_uri}/other` }, links).outcome, "fail");
  // No issued grant: undecided.
  assert.equal(requesterGrantLinks(withBoth, undefined, links).outcome, "not-run");
});

test("missing or uninterpretable captures cannot turn into a Pass or a guessed failure", () => {
  const noCapture = { shown: null };
  const base = render();
  const unrecognized = { ...base, renderedHtml: "<p>Another meaning</p>" };
  const hidden = { ...base, renderedHtml: "<div hidden><p>Unverified app</p></div>" };
  assert.equal(requesterLinks(noCapture, links).outcome, "not-run");
  assert.equal(requesterNotice(unrecognized).outcome, "not-run");
  assert.equal(unverifiedIndicator(hidden).outcome, "not-run");
  assert.equal(requesterMonograms([[render({ name: "J" }), "J"], [noCapture, "M"]]).outcome, "not-run");
});

const training = OBSERVED_CLIENT_CONSENT_CASES.find(({ caseId }) =>
  caseId === "6.6-4/captured-ai-training-permission-has-description"
);
assert.ok(training);
const trainingCase = training;

function recordedSelection(detail: Readonly<Record<string, unknown>>) {
  const exchange = {
    origin: "synthetic-fixture",
    request: {
      method: "POST",
      path: FIXTURE_AS_PATHS.par,
      rawBody: new URLSearchParams({ authorization_details: JSON.stringify([detail]) }).toString(),
      responseStatus: 400,
    },
  } as const;
  // This is an inert peer receipt, not a feature advertisement, new permission, or an accepted request.
  const family = { observedSelectionExchanges: [exchange] } as unknown as HeldDataFamily;
  return trainingCase.run(family);
}

test("the client training checker discriminates captured permission, distinct purpose code, and missing description", async () => {
  const ordinary = { type: "https://pdpp.dev/data-access", purpose_code: "https://pdpp.dev/purpose/ai_training" };
  const request = { ...ordinary, processing_permissions: ["https://pdpp.dev/processing/ai_training"] };
  const results = await Promise.all([
    recordedSelection({ ...request, purpose_description: "Synthetic model, function, and beneficiary." }),
    recordedSelection(request),
    recordedSelection({ ...request, purpose_description: " " }),
    recordedSelection(ordinary),
  ]);
  assert.deepEqual(results.map((result) => ("outcome" in result ? result.outcome : undefined)), ["pass", "fail", "fail", "not-run"]);
});
