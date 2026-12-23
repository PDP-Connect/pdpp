// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The envelope consent fixture is built from the kit's own wording. Protected risk: a suite that holds one product's words
// for what the review says about the identifying envelope (so another product passes or fails on wording it never declared),
// or an owner decision that is not the one the case asked for (a denial read as an approval, an optional stream kept).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { envelopeConsentFromKit, matchesAll } from "../src/harness/families/flip-envelope-consent.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

const declared = { controlStream: "ctl", controlField: "id", restrictedStream: "res", restrictedField: "secret", identifierPatterns: ["record key", "stream name"], statementPatterns: ["still arrives"] };
const run = { parameters: { envelopeConsent: declared } } as unknown as KitRun;

const region = (text: string) => ({ found: true, text });
const ran = (listed: string, statement: string) => [{ address: "a", task: "deny", commands: [], captured: { envelopeIdentifiers: region(listed), envelopeStatement: region(statement) } }];

function journey(calls: unknown[], previewed: "refused" | "granted" = "refused", words = ["record key and stream name", "its value still arrives"]) {
  return async () => ({
    async decide(selection: unknown, options: { decision?: string; choice?: unknown }) {
      calls.push({ selection, decision: options.decision, choice: options.choice });
      if (options.decision === "deny") return previewed === "refused" ? { kind: "refused", error: "access_denied", ran: ran(words[0] as string, words[1] as string) } : { kind: "granted", grant: {} };
      return { kind: "granted", grant: { issuedGrant: { streams: [{ name: "ctl" }, ...(options.decision === "narrow" ? [] : [{ name: "res" }])] } } };
    },
  }) as never;
}

describe("envelopeConsentFromKit", () => {
  it("is absent when the kit declares no wording", () => {
    assert.equal(envelopeConsentFromKit({ journey: journey([]), run: { parameters: {} } as KitRun }), undefined);
  });
  it("reads the disclosure from the kit's patterns and asks each stream with its necessity", async () => {
    const calls: { selection: { name: string; necessity: string; fields: string[] }[] }[] = [];
    const fixture = await envelopeConsentFromKit({ journey: journey(calls), run })?.();
    const review = await fixture?.openReview("optional");
    const { words, ...answers } = review?.disclosure ?? {};
    assert.deepEqual(answers, { identifiesRecord: true, explainsIdentifierRemainsWhenFieldWithheld: true });
    assert.ok(words, "the review's own words go to the case");
    assert.deepEqual(calls[0]?.selection.map(({ name, necessity, fields }) => [name, necessity, fields]), [["ctl", "required", ["id"]], ["res", "optional", ["secret"]]]);
  });
  it("finds the wording missing when the review does not carry it", async () => {
    const fixture = await envelopeConsentFromKit({ journey: journey([], "refused", ["nothing", "nothing"]), run })?.();
    assert.deepEqual((await fixture?.openReview("required"))?.disclosure, { identifiesRecord: false, explainsIdentifierRemainsWhenFieldWithheld: false, words: "Identifiers: nothing\nExplanation: nothing" });
  });
  it("says that nothing was read when the page has neither named part", async () => {
    const fixture = await envelopeConsentFromKit({ journey: journey([], "refused", ["", ""]), run })?.();
    assert.equal((await fixture?.openReview("required"))?.disclosure?.words, "");
  });
  it("declines an optional stream by narrowing, a required one by denying, and approves when accepted", async () => {
    const calls: { decision?: string; choice?: unknown }[] = [];
    const fixture = await envelopeConsentFromKit({ journey: journey(calls), run })?.();
    const optional = await fixture?.openReview("optional");
    assert.deepEqual(await optional?.decide(false), { outcome: "issued", grantedStreams: ["ctl"] });
    assert.equal(calls.at(-1)?.decision, "narrow");
    assert.deepEqual(calls.at(-1)?.choice, { lists: { "decision.dropStreams": [{ stream: "res" }], "decision.keepFields": [], "decision.dropFields": [], "decision.timeBounds": [] }, values: {} });
    const required = await fixture?.openReview("required");
    assert.deepEqual(await required?.decide(false), { outcome: "denied", issuedToken: false });
    assert.equal(calls.at(-1)?.decision, "deny");
    assert.deepEqual(await required?.decide(true), { outcome: "issued", grantedStreams: ["ctl", "res"] });
  });
});

describe("matchesAll", () => {
  it("needs every pattern, and treats a pattern that is not an expression as no match", () => {
    assert.equal(matchesAll(["a", "b"], "A and B"), true);
    assert.equal(matchesAll(["a", "z"], "a b"), false);
    assert.equal(matchesAll(["("], "("), false);
  });
});
