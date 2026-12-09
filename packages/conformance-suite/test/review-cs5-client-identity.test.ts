// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A malformed or unfetched URL-hosted client identity is refused only when the
// refusal is a real document-validation refusal. A 5xx, a local-policy denial or
// a refusal with no fetch evidence is not that observation.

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
const ACCEPT: UrlHostedClientOutcome = { accepted: true, status: 200, documentFetched: true };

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

describe("URL-hosted client identity: only a validating refusal passes", () => {
  const cases: ReadonlyArray<readonly [string, UrlHostedClientOutcome, string]> = [
    ["a 5xx with fetch evidence", { accepted: false, status: 500, documentFetched: true }, "not-verified"],
    ["a refusal with no fetch evidence", { accepted: false, status: 400 }, "not-verified"],
    [
      "a local-policy denial",
      { accepted: false, status: 403, documentFetched: true, policyDenied: true },
      "not-verified",
    ],
    [
      "a fetched 4xx refusal",
      { accepted: false, status: 400, documentFetched: true, errorCode: "invalid_client" },
      "not-verified",
    ],
    ["a refusal without a fetch", { accepted: false, status: 400, documentFetched: false }, "not-verified"],
    ["a rate limit after fetch", { accepted: false, status: 429, documentFetched: true }, "not-verified"],
    ["an unavailable response without fetch", { accepted: false, status: 503, documentFetched: false }, "not-verified"],
  ];
  for (const [name, impostor, expected] of cases) {
    it(`malformed document: ${name} is ${expected}`, async () => {
      const result = await run(NEGATIVE, new Scripted(ACCEPT, impostor));
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    });
  }

  it("a control accepted without fetching the document does not pass the malformed case", async () => {
    const result = await run(
      NEGATIVE,
      new Scripted(
        { accepted: true, status: 200, documentFetched: false },
        { accepted: false, status: 400, documentFetched: true }
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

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

it("the negative control still catches acceptance of a fetched document asserting a different identity", async () => {
  const result = await run(NEGATIVE, new Scripted(ACCEPT, ACCEPT));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a fetched HTTPS identity may not be refused solely for lack of registration", async () => {
  const refused = { accepted: false, status: 400, errorCode: "unregistered_client", documentFetched: true };
  assert.equal(legacyOutcomeName((await run(POSITIVE, new Scripted(ACCEPT, ACCEPT, true))).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(POSITIVE, new Scripted(refused, ACCEPT, true))).outcome), "fail");
});

it("the self-test HTTP probe withholds a pass and still discriminates a fetched identity mismatch", async () => {
  assert.equal(legacyOutcomeName((await run(NEGATIVE, new SelfTestAdapter())).outcome), "not-verified");
  const mutant = new SelfTestAdapter(undefined, new Set(["accept-unbound-url-hosted-client-document"]));
  assert.equal(legacyOutcomeName((await run(NEGATIVE, mutant)).outcome), "fail");
});

it("a trusted HTTPS negative control accepts a decoded identity refusal after fetch", async () => {
  const refused = { accepted: false, status: 401, errorCode: "invalid_client", documentFetched: true, request: REQ };
  assert.equal(legacyOutcomeName((await run(NEGATIVE, new Scripted(ACCEPT, refused, true))).outcome), "pass");
});

it("the mismatched document differs from the control only in client_id", async () => {
  const offers: { document: string }[] = [];
  const probe = new Scripted(ACCEPT, ACCEPT, true);
  const original = probe.offerUrlHostedClientIdentity.bind(probe);
  probe.offerUrlHostedClientIdentity = (offer) => {
    offers.push(offer);
    return original(offer);
  };
  await run(NEGATIVE, probe);
  assert.equal(offers.length, 2);
  const [control, impostor] = offers.map((o) => JSON.parse(o.document));
  assert.notEqual(control.client_id, impostor.client_id);
  assert.deepEqual({ ...impostor, client_id: control.client_id }, control);
});

it("a generic 400 refusal after fetch is not credited as an identity decision", async () => {
  // A bare status, a generic OAuth code, an unattributable code, or a reply with no captured exchange is not an identity decision.
  const invalidRequest = { accepted: false, status: 400, errorCode: "invalid_request", documentFetched: true, request: REQ };
  const unauthorized = { accepted: false, status: 400, errorCode: "unauthorized_client", documentFetched: true, request: REQ };
  const noCode = { accepted: false, status: 400, documentFetched: true, request: REQ };
  const route404 = { accepted: false, status: 404, errorCode: "not_found", documentFetched: true, request: REQ };
  const adapterOnly = { accepted: false, status: 400, errorCode: "invalid_client", documentFetched: true };
  for (const generic of [invalidRequest, unauthorized, noCode, route404, adapterOnly]) {
    // biome-ignore lint/performance/noAwaitInLoops: each scripted reply is an independent run.
    assert.equal(legacyOutcomeName((await run(NEGATIVE, new Scripted(ACCEPT, generic, true))).outcome), "not-verified");
  }
});

it("a purported acceptance without evidence of fetching the mismatched document is undecided", async () => {
  const outcome = await run(NEGATIVE, new Scripted(ACCEPT, { accepted: true, status: 200 }, true));
  assert.equal(legacyOutcomeName(outcome.outcome), "not-verified");
});

it("HTTPS acceptance without a fetch observation leaves the valid identity duty unverified", async () => {
  const result = await run(POSITIVE, new Scripted({ accepted: true, status: 200 }, ACCEPT, true));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("fetched over HTTPS"));
});
