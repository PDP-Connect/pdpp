// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { exchangeEvidence, oauth, withExchangeEvidence } from "../src/tests/authorization-family-support.ts";

test("authorization evidence binds accepted and refused purpose exchanges to different records", async () => {
  const authorization = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-extension-purpose"));
  assert.ok(testCase);
  const [acceptance, refusal, unobserved] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(acceptance?.outcome, "pass");
  assert.equal(refusal?.outcome, "pass");
  assert.equal(unobserved?.outcome, "not-verified");
  const accepted = acceptance.evidence.filter(({ source }) => source.endsWith("(POST)"));
  const refused = refusal.evidence.filter(({ source }) => source.endsWith("(POST)"));
  assert.equal(accepted.length, 1);
  assert.equal(refused.length, 2);
  assert.ok(accepted[0]?.observation.startsWith("HTTP 201;"));
  assert.ok(refused.every(({ observation }) => observation.startsWith("HTTP 400;")));
  assert.ok(accepted[0]?.observation.includes("request_uri present"));
  assert.ok(refused.every(({ observation }) => observation.includes("request_uri absent")));
});

test("authorization evidence reports the actual no-PAR response without exposing the redirect", async () => {
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const [result] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(result?.outcome, "pass");
  const exchanges = result.evidence.filter(({ source }) => source === "OAuth authorization endpoint (GET)");
  assert.equal(exchanges.length, 2);
  assert.ok(exchanges.every(({ observation }) => observation.startsWith("HTTP 302;")));
  assert.ok(exchanges.some(({ observation }) => observation.includes("registered callback")));
  assert.ok(exchanges.every(({ observation }) => !observation.includes("https://")));
});

test("a public validation decision does not prove the retained declaration snapshot", async () => {
  const authorization = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-public-capabilities"));
  assert.ok(testCase);
  const evidence = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(evidence[0]?.outcome, "pass");
  assert.equal(evidence[1]?.outcome, "not-verified");
  assert.ok(evidence[1].missingInput.includes("retained SourceDeclaration snapshot"));
});

test("an unavailable OAuth entry point blocks selection verdicts and retains independent discovery failures", async () => {
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const authorization = {
    ...standIn,
    request: async (request: Request) => {
      if (request.url !== standIn.metadataUrl) {
        return Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      const { pdpp_grant_lifecycle_endpoint: _missing, ...metadata } = (await (
        await standIn.request(request)
      ).json()) as Record<string, unknown>;
      return Response.json(metadata);
    },
  };
  const results = (slug: string) => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(slug));
    assert.ok(testCase);
    return runFamilyAssertions(testCase, { families: { authorization } });
  };
  const envelope = await results("-rar-envelope");
  assert.equal(envelope.find(({ caseId }) => caseId.endsWith("@AS-1"))?.outcome, "fail");
  assert.equal(envelope.find(({ caseId }) => caseId.endsWith("@8.4-3"))?.outcome, "not-verified");

  const purpose = await results("-extension-purpose");
  const description = purpose.find(({ caseId }) => caseId.endsWith("@6.R1090-5a"));
  assert.equal(description?.outcome, "not-verified");
  assert.ok(description.missingInput.includes("authorization entry point"));
  assert.ok(description.missingInput.includes("HTTP 404"));

  const metadata = await results("-detail-metadata");
  assert.equal(metadata.find(({ caseId }) => caseId.endsWith("@6.9-7"))?.outcome, "not-verified");
  assert.equal(metadata.find(({ caseId }) => caseId.endsWith("@7-1692-0"))?.outcome, "fail");
});

test("authorization evidence refuses a Pass when only the control exchange was decoded", async () => {
  const standIn = createAuthorizationStandIn();
  const client = await oauth({
    ...standIn,
    request: (request) =>
      request.method === "POST"
        ? Promise.resolve(new Response("opaque synthetic response", { status: 400 }))
        : standIn.request(request),
  });
  const control = await oauth(standIn);
  const decoded = await control.submit([]);
  const opaque = await client.submit([]);
  const verdict = {
    outcome: "pass",
    evidence: [{ source: "Fixture verdict", observation: "The assertion claimed both exchanges were decoded." }],
  } as const;
  assert.equal(withExchangeEvidence(verdict, await exchangeEvidence(decoded, opaque)).outcome, "not-verified");
  assert.equal(withExchangeEvidence(verdict, await exchangeEvidence(decoded, undefined)).outcome, "not-verified");
});

test("a structured approval artifact cannot prove the owner disclosure was absent", async () => {
  await Promise.all(
    ["-post-ending-disclosure", "-independent-recipient-disclosure"].map(async (slug) => {
      const standIn = createAuthorizationStandIn();
      const { review } = standIn;
      assert.ok(review);
      const authorization = {
        ...standIn,
        async review(...args: Parameters<typeof review>) {
          const rendered = await review(...args);
          if (!rendered?.shown) {
            return rendered;
          }
          const { disclosureStatements: _disclosures, ...shown } = rendered.shown;
          const { renderedHtml: _html, ...artifactOnly } = rendered;
          return { ...artifactOnly, shown };
        },
      };
      const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(slug));
      assert.ok(testCase);
      const [verdict] = await runFamilyAssertions(testCase, { families: { authorization } });
      assert.equal(verdict?.outcome, "not-verified");
      assert.ok(verdict.missingInput.includes("rendered owner disclosure"));
      const [control] = await runFamilyAssertions(testCase, { families: { authorization: standIn } });
      assert.equal(control?.outcome, "pass");
    })
  );
});
