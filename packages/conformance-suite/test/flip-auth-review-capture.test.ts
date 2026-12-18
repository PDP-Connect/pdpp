// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { OwnerOutcome } from "../src/harness/browser/owner-pages.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { readOpenReview } from "../src/harness/families/flip-auth-review-capture.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor } from "./fixtures/kit-stand-in.ts";

const origin = "https://owner.example.invalid";
const address = `${origin}/review`;
const prior = `${address}?step=earlier`;
const current = `${address}?step=final`;
const unexpected = (): never => {
  throw new Error("The capture-only reader must not interact with the stand-in owner.");
};
const owner: PushedOwner = {
  client: unexpected,
  authorizationEndpoint: unexpected,
  ownerSession: unexpected,
  openReview: unexpected,
  decideOpenReview: unexpected,
  lastArrival: unexpected,
  shownRefusal: unexpected,
};
const run: KitRun = { bases: { as: origin, rs: origin }, parameters: parametersFor(), multiInstance: false, secrets: {} };

function capture(before: string, after: string): Extract<OwnerOutcome, { kind: "awaiting-decision" }> {
  return {
    kind: "awaiting-decision",
    url: current,
    finalOrigin: origin,
    ran: [{ address, task: "show", commands: [], captured: { requesterLabel: { found: true, text: "Observed app" } } }],
    captures: [
      { task: "show", phase: "before", url: before, html: "" },
      { task: "show", phase: "after", url: after, html: "" },
    ],
  };
}

test("a review only reads named terms captured on the final unchanged page", async () => {
  const result = await readOpenReview(run, owner, capture(current, current));
  assert.equal(result.terms.requesterLabel, "Observed app");
  assert.equal(result.terms.streams, undefined);
  assert.equal(result.artifact, null);
});

test("a display that navigated or belonged to a prior review does not witness the final terms", async () => {
  for (const [before, after] of [[prior, current], [prior, prior]] as const) {
    const result = await readOpenReview(run, owner, capture(before, after));
    assert.equal(result.terms.requesterLabel, undefined);
    assert.equal(result.shown, null);
  }
});

function withRegions(captured: Record<string, { found: boolean; text?: string }>): Extract<OwnerOutcome, { kind: "awaiting-decision" }> {
  const base = capture(current, current);
  return { ...base, ran: [{ address, task: "show", commands: [], captured }] } as Extract<OwnerOutcome, { kind: "awaiting-decision" }>;
}

test("a trust badge that says the requester is unverified is no positive indicator, and any other badge is the indicator as written", async () => {
  const read = async (badge: { found: boolean; text?: string } | undefined, settled = false) =>
    (await readOpenReview(run, owner, withRegions({ ...(settled ? { accessMode: { found: true, text: "Ongoing access" } } : {}), ...(badge ? { trustIndicator: badge } : {}) }))).terms.positiveTrustIndicator;
  assert.equal(await read({ found: true, text: "Unverified app" }), null);
  assert.equal(await read({ found: true, text: "Verified domain: app.example" }), "Verified domain: app.example");
  // A page that settled on its terms and drew no badge shows no positive indicator; a page not read leaves it unread.
  assert.equal(await read({ found: false }, true), null);
  assert.equal(await read(undefined, true), undefined);
  assert.equal(await read({ found: false }), undefined);
});

test("a review reads the monogram, the declaration's name with its language, the claims with their attribution, and the held-data statements the page drew", async () => {
  const settled = { accessMode: { found: true, text: "Ongoing access" } };
  const read = async (captured: Record<string, unknown>, parameters = run) =>
    (await readOpenReview(parameters, owner, withRegions({ ...settled, ...captured } as Record<string, { found: boolean; text?: string }>))).terms as Record<string, unknown>;
  const drawn = await read({
    requesterMonogram: { found: true, text: "A" },
    declarationLabel: { found: true, text: "Reading list", lang: "es", category: "data" },
    claimsSection: { found: true, text: "", data: { unverified: "true" } },
    claimsList: { found: true, text: "", items: ["I will print one catalogue."] },
    claimsAttribution: { found: true, text: "Observed app says:" },
    claimsDisclaimer: { found: true, text: "Not checked." },
    purposeBlock: { found: true, text: "", category: "policy" },
  });
  assert.equal(drawn.requesterMonogram, "A");
  assert.deepEqual(drawn.declarationLabel, { member: "display.name", language: "es", text: "Reading list" });
  assert.deepEqual(drawn.clientClaims, ["I will print one catalogue."]);
  assert.deepEqual(drawn.claimPresentation, {
    claim: "I will print one catalogue.",
    attributedTo: "Observed app",
    claimTreatment: "client-claims section; unverified=true; attribution heading=true; disclaimer=true",
    declarationTreatment: "data",
    fieldTreatment: "not shown",
    purposeTreatment: "policy",
  });
  // A page that settled and drew no monogram and no claims witnesses their absence; a page not read leaves them unread.
  const none = await read({ requesterMonogram: { found: false }, claimsList: { found: false } });
  assert.equal(none.requesterMonogram, null);
  assert.deepEqual(none.clientClaims, []);
  assert.equal(none.claimPresentation, undefined);
  const unread = (await readOpenReview(run, owner, capture(prior, current))).terms as Record<string, unknown>;
  assert.equal(unread.requesterMonogram, undefined);
  assert.equal(unread.disclosureStatements, undefined);
  // The held-data regions are split into sentences and tagged by the kit's facet patterns.
  const withDisclosure = { ...run, parameters: { ...run.parameters, disclosure: { regions: ["heldData"], language: "en", facets: { "deletion-any-time": ["ask for deletion at any time"] } } } } as KitRun;
  const said = await read({ heldData: { found: true, text: "You can ask for deletion at any time. Something else." } }, withDisclosure);
  assert.deepEqual(said.disclosureStatements, [
    { facet: "deletion-any-time", language: "en", text: "You can ask for deletion at any time." },
    { language: "en", text: "Something else." },
  ]);
});

test("a time explanation's language is the one the page marks, or else the page's own", async () => {
  const read = async (region: Record<string, unknown>) =>
    (await readOpenReview(run, owner, withRegions({ accessMode: { found: true, text: "Ongoing access" }, timeExplanation: region } as unknown as Record<string, { found: boolean; text?: string }>))).terms as Record<string, unknown>;
  assert.equal((await read({ found: true, text: "Until March.", pageLang: "en" })).timeExplanationLanguage, "en");
  assert.equal((await read({ found: true, text: "Hasta marzo.", lang: "es", pageLang: "en" })).timeExplanationLanguage, "es");
});
