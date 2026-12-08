// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A malformed or unfetched URL-hosted client identity is refused only when the
// refusal is a real document-validation refusal. A 5xx, a local-policy denial or
// a refusal with no fetch evidence is not that observation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UrlHostedClientOffer, UrlHostedClientOutcome } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CLIENT_IDENTITY_CASES } from "../src/tests/client-identity.ts";

const POSITIVE = "AS-50/valid-url-hosted-client-identity-accepted";
const NEGATIVE = "AS-50/malformed-url-hosted-client-identity-refused";

const ACCEPT: UrlHostedClientOutcome = { accepted: true, status: 200, documentFetched: true };

/** Answers the control as the reference does, and the impostor with `impostor`. */
class Scripted extends ReferenceTargetAdapter {
  readonly impostor: UrlHostedClientOutcome;
  readonly control: UrlHostedClientOutcome;
  constructor(control: UrlHostedClientOutcome, impostor: UrlHostedClientOutcome) {
    super();
    this.control = control;
    this.impostor = impostor;
  }
  override offerUrlHostedClientIdentity(offer: UrlHostedClientOffer): Promise<UrlHostedClientOutcome> {
    return Promise.resolve(JSON.parse(offer.document).client_id === offer.documentUrl ? this.control : this.impostor);
  }
}

async function run(caseId: string, adapter: ReferenceTargetAdapter) {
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
      "pass",
    ],
    ["a refusal without a fetch", { accepted: false, status: 400, documentFetched: false }, "fail"],
    ["a rate limit after fetch", { accepted: false, status: 429, documentFetched: true }, "not-verified"],
    ["an unavailable response without fetch", { accepted: false, status: 503, documentFetched: false }, "not-verified"],
  ];
  for (const [name, impostor, expected] of cases) {
    it(`malformed document: ${name} is ${expected}`, async () => {
      const result = await run(NEGATIVE, new Scripted(ACCEPT, impostor));
      assert.equal(result.outcome, expected, result.detail ?? "");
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
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("a valid document accepted without ever being fetched is not-verified", async () => {
    const result = await run(POSITIVE, new Scripted({ accepted: true, status: 200, documentFetched: false }, ACCEPT));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
  it("an HTTP fixture refused before document validation cannot fail the HTTPS identity rule", async () => {
    const result = await run(POSITIVE, new Scripted({ accepted: false, status: 400 }, ACCEPT));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });
  it("a trusted HTTPS identity refused solely for preregistration fails", async () => {
    const refused: UrlHostedClientOutcome = {
      accepted: false,
      status: 400,
      errorCode: "unregistered_client",
      documentFetched: true,
    };
    const adapter = Object.assign(new Scripted(refused, ACCEPT), {
      openUrlHostedClientDocument: () =>
        Promise.resolve({
          url: "https://metadata.fixture.invalid/self",
          setBody: () => undefined,
          close: () => Promise.resolve(),
        }),
    });
    const result = await run(POSITIVE, adapter);
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
  it("a valid document accepted after a fetch passes", async () => {
    const result = await run(POSITIVE, new Scripted(ACCEPT, ACCEPT));
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
});
