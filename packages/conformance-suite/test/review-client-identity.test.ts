// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// URL-hosted client identity: Core fixes duties only for a VALID document (1021-1025), so a document that asserts another
// URL carries no requirement and is never offered or judged. A 5xx, a local-policy denial or an acceptance with no fetch
// evidence decides nothing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UrlHostedClientDocument, UrlHostedClientOffer, UrlHostedClientOutcome } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_IDENTITY_CASES } from "../src/tests/client-identity.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const POSITIVE = "AS-50/valid-url-hosted-client-identity-accepted";
const NEGATIVE = "AS-50/malformed-url-hosted-client-identity-refused";

const REQ = { method: "GET", url: "https://as.invalid/authorize" };
const ACCEPT: UrlHostedClientOutcome = { accepted: true, status: 200, documentFetched: true, request: REQ };

/** Answers the control as the self-test does, and the impostor with `impostor`. */
class Scripted extends SelfTestAdapter {
  readonly openUrlHostedClientDocument?: () => Promise<UrlHostedClientDocument>;
  readonly impostor: UrlHostedClientOutcome;
  readonly control: UrlHostedClientOutcome;
  constructor(control: UrlHostedClientOutcome, impostor: UrlHostedClientOutcome, https = false) {
    super();
    this.control = control;
    this.impostor = impostor;
    if (https) {
      this.openUrlHostedClientDocument = () =>
        Promise.resolve({
          url: "https://fixture.invalid/client-metadata.json",
          setBody: () => Promise.resolve(),
          close: () => Promise.resolve(),
        });
    }
  }
  override offerUrlHostedClientIdentity(offer: UrlHostedClientOffer): Promise<UrlHostedClientOutcome> {
    return Promise.resolve(JSON.parse(offer.document).client_id === offer.documentUrl ? this.control : this.impostor);
  }
}

async function run(caseId: string, adapter: SelfTestAdapter) {
  const found = CLIENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return await runCase(found, makeContext(adapter, []));
}

describe("URL-hosted client identity: only the valid document is judged", () => {
  it("a valid document accepted without ever being fetched is not-verified", async () => {
    const result = await run(POSITIVE, new Scripted({ accepted: true, status: 200, documentFetched: false }, ACCEPT));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("a document fetched over HTTP does not verify the HTTPS duty", async () => {
    const result = await run(POSITIVE, new Scripted(ACCEPT, ACCEPT));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

it("loopback HTTP refusal leaves the valid HTTPS identity duty unverified", async () => {
  const result = await run(POSITIVE, new Scripted({ accepted: false, status: 400, documentFetched: false }, ACCEPT));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("HTTPS"));
});

it("a fetched HTTPS identity may not be refused solely for lack of registration", async () => {
  const refused = { accepted: false, status: 400, errorCode: "unregistered_client", documentFetched: true };
  assert.equal(legacyOutcomeName((await run(POSITIVE, new Scripted(ACCEPT, ACCEPT, true))).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(POSITIVE, new Scripted(refused, ACCEPT, true))).outcome), "fail");
});

it("the valid-document case passes an HTTPS acceptance, fails a refusal for lack of registration, and offers no mismatched document", async () => {
  const offers: { document: string }[] = [];
  const probe = new Scripted(ACCEPT, ACCEPT, true);
  const original = probe.offerUrlHostedClientIdentity.bind(probe);
  probe.offerUrlHostedClientIdentity = (offer) => {
    offers.push(offer);
    return original(offer);
  };
  assert.equal(legacyOutcomeName((await run(NEGATIVE, probe)).outcome), "pass");
  assert.equal(offers.length, 1);
  assert.equal(JSON.parse(offers[0]?.document ?? "{}").client_id, "https://fixture.invalid/client-metadata.json");
  const refused = { accepted: false, status: 400, errorCode: "unregistered_client", documentFetched: true };
  assert.equal(legacyOutcomeName((await run(NEGATIVE, new Scripted(refused, ACCEPT, true))).outcome), "fail");
});

it("a server that never fetches or refuses the valid document is not credited either way", async () => {
  const noFetch = { accepted: true, status: 200, documentFetched: false };
  assert.equal(legacyOutcomeName((await run(NEGATIVE, new Scripted(noFetch, ACCEPT, true))).outcome), "not-verified");
  const serverError = { accepted: false, status: 500, documentFetched: true };
  assert.equal(legacyOutcomeName((await run(NEGATIVE, new Scripted(serverError, ACCEPT, true))).outcome), "not-verified");
});

it("an admitted HTTPS identity requires a usable AS request and a compatible recorded response", async () => {
  for (const status of [200, 302, 303]) {
    const result = await run(POSITIVE, new Scripted({ ...ACCEPT, status }, ACCEPT, true));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.equal(result.evidence?.[0]?.response.status, status);
  }
  const unproven: UrlHostedClientOutcome[] = [
    { accepted: true, status: 200, documentFetched: true },
    { ...ACCEPT, status: 302, request: { ...REQ, url: "adapter admission" } },
    { ...ACCEPT, status: 400 },
    { ...ACCEPT, status: 304 },
    { ...ACCEPT, status: 302, errorCode: "access_denied" },
  ];
  for (const outcome of unproven) {
    const result = await run(POSITIVE, new Scripted(outcome, ACCEPT, true));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
});

it("HTTPS acceptance without a fetch observation leaves the valid identity duty unverified", async () => {
  const result = await run(POSITIVE, new Scripted({ accepted: true, status: 200 }, ACCEPT, true));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("fetched over HTTPS"));
});
