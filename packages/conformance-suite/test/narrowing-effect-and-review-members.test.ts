// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionMembers, narrowingEffectStated } from "../src/tests/authorization-family-grants.ts";
import type { AuthorizationReviewTerms } from "../src/harness/families/authorization.ts";

// The owner text the first product's own review showed (s-as15fix-check-2).
const FIRST_PRODUCT_KEEP =
  "Keep: the app's existing copy stays usable under the old grant's terms after it ends, including data that the new grant does not cover. The app may keep the data it already received and keep using it only for the approved purpose. It may not give it to an independent recipient. The app states no retention limit, so it may keep the data until it receives a deletion request.";
const FIRST_PRODUCT_DELETE = [
  "Delete: the app must delete its copy from the old grant, subject to the stated exclusions. Only what the new grant covers can come back, by being read again under the new grant.",
  "The app must stop using covered data as soon as practicable after it receives this request: within 48 hours after the request takes effect if it receives it by then, and at once if it receives it later.",
  "If your server never answers again before the app receives this request, the app may keep using the data for the approved purpose with no time limit, because it stated none.",
  "Learned model parameters, data made non-identifiable before the request, copies acquired independently under another grant, and legally required copies may remain.",
].join(" ");

test("The first product's own keep and delete text states the narrowing consequences, with the matched sentences recorded", () => {
  const keep = narrowingEffectStated("keep", FIRST_PRODUCT_KEEP);
  const del = narrowingEffectStated("delete", FIRST_PRODUCT_DELETE);
  assert.equal(keep.stated, true, keep.notes.join("\n"));
  assert.equal(del.stated, true, del.notes.join("\n"));
  assert.equal(keep.notes.length, 3);
  assert.match(keep.notes[1] ?? "", /old grant's terms/);
});

test("keep text that says the old copy is deleted or unusable fails", () => {
  assert.equal(narrowingEffectStated("keep", `${FIRST_PRODUCT_KEEP} The client must delete data not covered.`).stated, false);
  assert.equal(narrowingEffectStated("keep", `${FIRST_PRODUCT_KEEP} The old copy becomes unusable.`).stated, false);
});

test("delete text that says the copy stays usable fails", () => {
  assert.equal(narrowingEffectStated("delete", `${FIRST_PRODUCT_DELETE} The copy stays usable afterwards.`).stated, false);
  assert.equal(
    narrowingEffectStated("delete", `${FIRST_PRODUCT_DELETE} The app does not have to delete its copy.`).stated,
    false
  );
});

test("previous, earlier and original grant count as the old grant", () => {
  for (const word of ["previous", "earlier", "original"]) {
    const text = FIRST_PRODUCT_KEEP.replaceAll("old grant", `${word} grant`);
    assert.equal(narrowingEffectStated("keep", text).stated, true, word);
  }
});

test("the final review matches its artifact on Core 1411 members only", () => {
  const stream = { name: "s", fields: ["a"], instance_ids: ["i"], required_fields: ["a"] };
  const terms = {
    clientId: "c",
    purposeCode: "p",
    streams: [stream],
    disclosureStatements: [],
  } as unknown as AuthorizationReviewTerms;
  const layout = {
    ...terms,
    disclosureStatements: [{ x: 1 }],
    streams: [{ ...stream, sort_field: "z" }],
  } as unknown as AuthorizationReviewTerms;
  assert.deepEqual(decisionMembers(layout), decisionMembers(terms));
  const changed = { ...terms, streams: [{ ...stream, required_fields: [] }] } as unknown as AuthorizationReviewTerms;
  assert.notDeepEqual(decisionMembers(changed), decisionMembers(terms));
});

test("a client name the page reads into clientDisplay is not a member the artifact lacks", () => {
  const artifact = { clientId: "c", requesterLabel: "c", streams: [] } as unknown as AuthorizationReviewTerms;
  const shown = { ...artifact, clientDisplay: { name: "c" } } as unknown as AuthorizationReviewTerms;
  assert.deepEqual(decisionMembers(shown, artifact), decisionMembers(artifact));
  const bound = { ...artifact, clientDisplay: { name: "c" } } as unknown as AuthorizationReviewTerms;
  const renamed = { ...bound, clientDisplay: { name: "d" } } as unknown as AuthorizationReviewTerms;
  assert.notDeepEqual(decisionMembers(renamed, bound), decisionMembers(bound));
});

const terms = (over: Record<string, unknown>) => ({ clientId: "c", streams: [], ...over }) as unknown as AuthorizationReviewTerms;

test("a client name the page renders and the artifact omits is a difference", () => {
  const artifact = terms({ requesterLabel: "c" });
  const shown = terms({ clientDisplay: { name: "Acme" }, requesterLabel: "Acme" });
  assert.notDeepEqual(decisionMembers(shown, artifact), decisionMembers(artifact));
  const logoOnly = terms({ clientDisplay: { name: "c", logo_uri: "https://x/l.png" }, requesterLabel: "c" });
  assert.notDeepEqual(decisionMembers(logoOnly, artifact), decisionMembers(artifact));
});

test("a client link the record gives as null is one it does not have; a value on one side only is a difference", () => {
  const artifact = terms({ clientDisplay: { name: "Acme", logo_uri: null, policy_uri: null }, requesterLabel: "Acme" });
  const shown = terms({ clientDisplay: { name: "Acme" }, requesterLabel: "Acme" });
  assert.deepEqual(decisionMembers(shown, artifact), decisionMembers(artifact));
  const linked = terms({ clientDisplay: { name: "Acme", policy_uri: "https://x/p" }, requesterLabel: "Acme" });
  assert.notDeepEqual(decisionMembers(linked, artifact), decisionMembers(artifact));
  assert.notDeepEqual(decisionMembers(shown, linked), decisionMembers(linked));
});

test("a page that renders no client display against an artifact with none has no difference", () => {
  const artifact = terms({ requesterLabel: "c" });
  const shown = terms({ requesterLabel: "c" });
  assert.deepEqual(decisionMembers(shown, artifact), decisionMembers(artifact));
});

test("the artifact's label counts only from its client_id or a display name it binds", () => {
  const artifact = terms({ requesterLabel: "Acme" });
  assert.equal(decisionMembers(artifact).requesterLabel, undefined);
  assert.notDeepEqual(decisionMembers(terms({ requesterLabel: "Acme" }), artifact), decisionMembers(artifact));
  const bound = terms({ clientDisplay: { name: "Acme" }, requesterLabel: "Acme" });
  assert.equal(decisionMembers(bound).requesterLabel, "Acme");
  assert.deepEqual(decisionMembers(bound, bound), decisionMembers(bound));
});

test("an untagged declaration name the artifact does not state is not a difference; a tagged or changed one is", () => {
  const artifact = terms({});
  const flat = terms({ declarationLabel: { member: "display.name", language: null, text: "Fixture" } });
  assert.deepEqual(decisionMembers(flat, artifact), decisionMembers(artifact));
  const tagged = terms({ declarationLabel: { member: "display.name", language: "es", text: "Fixture" } });
  assert.notDeepEqual(decisionMembers(tagged, artifact), decisionMembers(artifact));
  const bound = terms({ declarationLabel: { member: "display.name", language: null, text: "Fixture" } });
  const renamed = terms({ declarationLabel: { member: "display.name", language: null, text: "Other" } });
  assert.notDeepEqual(decisionMembers(renamed, bound), decisionMembers(bound));
});
