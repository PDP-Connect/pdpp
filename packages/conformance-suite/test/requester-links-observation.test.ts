// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { requesterLinkObservations, requesterLinkRegion } from "../src/harness/families/flip-auth-review-capture.ts";
import { retainedLinksVerdict } from "../src/tests/authorization-family-review.ts";

test("requester links: a nameless control must independently show neither link", () => {
  const offered = { policy_uri: "https://client.invalid/privacy", tos_uri: "https://client.invalid/terms" };
  const args = {
    html: "<main>Final review</main>",
    supplied: offered,
    shownLinks: offered,
    retainedDisplay: offered,
    absentDisplay: {},
    absentShownDisplay: undefined,
  };
  assert.equal(retainedLinksVerdict(args).outcome, "not-run");
  assert.equal(retainedLinksVerdict({ ...args, absentLinks: { policy_uri: null } }).outcome, "not-run");
  const control = { ...args, absentLinks: { policy_uri: null, tos_uri: null } } as const;
  assert.equal(retainedLinksVerdict(control).outcome, "pass");
  assert.equal(retainedLinksVerdict({ ...control, absentDisplay: { tos_uri: offered.tos_uri } }).outcome, "fail");
  const hiddenTerms = { ...control, html: '<a hidden href="https://client.invalid/terms">Terms</a>', shownLinks: { ...offered, tos_uri: null } };
  assert.equal(retainedLinksVerdict(hiddenTerms).outcome, "fail");
  assert.equal(retainedLinksVerdict({ ...hiddenTerms, retainedDisplay: { policy_uri: offered.policy_uri } }).outcome, "pass");
  assert.equal(retainedLinksVerdict({ ...control, shownLinks: { policy_uri: offered.policy_uri } }).outcome, "not-run");
});

test("requester link capture distinguishes hidden and missing links from unavailable visibility", () => {
  const href = "https://client.invalid/terms";
  assert.equal(requesterLinkRegion({ found: true, visible: true, href }, true), href);
  assert.equal(requesterLinkRegion({ found: true, visible: false, href }, true), null);
  assert.equal(requesterLinkRegion({ found: true, visible: false, href }, false), undefined);
  assert.equal(requesterLinkRegion({ found: true, href }, true), undefined);
  assert.equal(requesterLinkRegion({ found: false }, true), null);
  assert.equal(requesterLinkRegion(undefined, true), undefined);
});

test("hidden terms and policy anchors cannot certify display when markup and the grant contain both", () => {
  const offered = { policy_uri: "https://client.invalid/privacy", tos_uri: "https://client.invalid/terms" };
  const shownLinks = requesterLinkObservations({
    accessMode: { found: true, visible: true },
    requesterPolicyLink: { found: true, visible: false, href: offered.policy_uri },
    requesterTermsLink: { found: true, visible: false, href: offered.tos_uri },
  });
  assert.deepEqual(shownLinks, { policy_uri: null, tos_uri: null });
  assert.equal(retainedLinksVerdict({
    html: `<a hidden href="${offered.policy_uri}"></a><a hidden href="${offered.tos_uri}"></a>`,
    supplied: offered, retainedDisplay: offered, absentDisplay: {}, absentShownDisplay: undefined,
    ...(shownLinks && { shownLinks }),
    absentLinks: { policy_uri: null, tos_uri: null },
  }).outcome, "fail");
});
