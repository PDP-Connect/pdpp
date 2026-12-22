// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { OwnerOutcome } from "../src/harness/browser/owner-pages.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { approvalDigest, attributedRequester, readOpenReview, requesterAssetTrace, saidIn } from "../src/harness/families/flip-auth-review-capture.ts";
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
  stageFinalReview: unexpected,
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

test("a held-data list is read one statement per item, and a read page without the declared explanation link offers none", async () => {
  const declared = { ...run, parameters: { ...run.parameters, disclosure: { regions: ["heldData"], language: "en", explanation: "disclosureExplanation", facets: { "attempt-not-answer": ["not an answer"] } } } } as KitRun;
  const settled = { accessMode: { found: true, text: "Ongoing access" } };
  const read = async (captured: Record<string, unknown>) => await readOpenReview(declared, owner, withRegions({ ...settled, ...captured } as unknown as Record<string, { found: boolean; text?: string }>));
  const page = await read({ heldData: { found: true, text: "First. Second sentence. A try is not an answer.", items: ["First. Second sentence.", "A try is not an answer."] }, disclosureExplanation: { found: false } });
  assert.deepEqual(page.terms.disclosureStatements, [
    { language: "en", text: "First. Second sentence." },
    { facet: "attempt-not-answer", language: "en", text: "A try is not an answer." },
  ]);
  assert.equal(page.offersNoExplanation, true);
  assert.equal((await read({ heldData: { found: true, text: "x" }, disclosureExplanation: { found: true, text: "More" } })).offersNoExplanation, false);
});

test("the owner approves with the digest of the narrowed review, else of the plain read", () => {
  assert.equal(approvalDigest({ reviewDigest: "plain" }, { reviewDigest: "narrowed" }), "narrowed");
  assert.equal(approvalDigest({ reviewDigest: "plain" }, undefined), "plain");
  assert.equal(approvalDigest({ reviewDigest: "plain" }, {}), "plain");
});

test("the asset trace is the browser's own requests beside the logo the page drew, under the policy the kit registered", async () => {
  const assets = { complete: true, requestedUrls: [`${origin}/api/review`] };
  const traced = { ...owner, pageAssets: async () => assets };
  const read = async (reader: PushedOwner, regions: Record<string, { found: boolean; text?: string; src?: string }>) => (await readOpenReview(run, reader, withRegions(regions))).assetTrace;
  const terms = { accessMode: { found: true, text: "Ongoing access" } };
  assert.deepEqual(await read(traced, { ...terms, requesterLogo: { found: false } }), { complete: true, logoPolicy: "denied", requestedUrls: assets.requestedUrls, visibleIconUrl: null });
  assert.equal((await read(traced, { ...terms, requesterLogo: { found: true, src: "/logo/1" } }))?.visibleIconUrl, `${origin}/logo/1`);
  // A kit that names no logo region, or a browser record that is not whole, does not show that no logo was drawn or requested.
  assert.equal((await read(traced, terms))?.complete, false);
  assert.equal(requesterAssetTrace(run, "c", current, null, { ...assets, complete: false }).complete, false);
  assert.equal(await read(owner, { ...terms, requesterLogo: { found: false } }), undefined);
  const registered = (client: object) => ({ parameters: { ...run.parameters, identityClients: [{ clientId: "c", sources: ["registration"], trusted: false, logoUri: "https://logo.invalid/a.png", ...client }] } }) as unknown as KitRun;
  const policy = (client: object, id = "c") => requesterAssetTrace(registered(client), id, current, null, assets).logoPolicy;
  assert.equal(policy({}), "denied");
  assert.equal(policy({ trusted: true }), "verified");
  assert.equal(policy({ proxiedLogoOrigin: origin }), "approved-proxied");
  assert.equal(policy({ trusted: true }, "another"), "denied");
});

test("AS-7b, 6.R1051-1: a heading that calls the client by the kit's own words for it attributes the claims to that client", () => {
  assert.equal(attributedRequester("The app", "Fixture Reader", ["the app"]), "Fixture Reader");
  // Only the declared words: another name, a server's own heading and a kit that declares none stay as the page wrote them.
  assert.equal(attributedRequester("Your server", "Fixture Reader", ["the app"]), "Your server");
  assert.equal(attributedRequester("The app", "Fixture Reader", undefined), "The app");
  assert.equal(attributedRequester("The app", undefined, ["the app"]), "The app");
});

test("6.R1030-1: a name inside a sentence of the page is shown only when it is the name the review states", () => {
  assert.equal(saidIn("Says it is Fixture Reader.", "Fixture Reader"), "Fixture Reader");
  assert.equal(saidIn("An app.", "Fixture Reader"), undefined);
  assert.equal(saidIn(undefined, "Fixture Reader"), undefined);
  assert.equal(saidIn("Says it is null.", null), undefined);
});
