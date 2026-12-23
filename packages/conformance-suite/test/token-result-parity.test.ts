// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The AS-32 token-result oracles, judged on what a loopback authorization server answers on the wire.
//
// Protected risk: an AS-32 parity oracle that cannot fail. The token response and the authenticated
// introspection answer must carry the same grant; the proof shows a pass when they agree and a failure
// when only the introspected required-field sets drift. The adapter is the neutral wire fixture, so the
// server alone decides each verdict.

import assert from "node:assert/strict";
import test from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";
import { runAssessedSuite, runSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { WireOAuthTarget } from "./fixtures/wire-oauth-target.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const AS_URL = "https://as.example";

const target = () =>
  new WireOAuthTarget({
    baseUrl: AS_URL,
    capabilities: {
      separatedDeployment: true,
      ownerTokens: true,
      selfExport: true,
      incrementalSync: false,
      views: false,
      singleUseGrants: false,
      refreshTokens: false,
      blobs: false,
    },
    roles: ["authorization-server", "resource-server"],
    source: { kind: "connector", id: "https://source.example/a" },
    streams: [
      {
        name: "items",
        fields: ["id", "created_at"],
        primaryKey: ["id"],
        consentTimeFieldFormat: "date-time",
        semantics: "mutable_state",
        recordCount: 1,
      },
    ],
  });

interface FetchCall {
  init?: RequestInit | undefined;
  url: string;
}
async function withFetch(handler: (call: FetchCall) => Response | Promise<Response>, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    Promise.resolve(handler({ url: String(input), init }))) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

test("refusal redaction removes full Basic auth, single-quoted credentials, and bare code parameters", () => {
  const input = "Authorization: Basic dXNlcjpwYXNz access_token: 'secret-value' ?code=issued-code";
  const output = redactCredentials(input);
  for (const credential of ["dXNlcjpwYXNz", "secret-value", "issued-code"]) {
    assert.equal(output.includes(credential), false, output);
  }
});

test("the token grant verdict compares the same OAuth result and introspected bearer", async () => {
  // A conforming token result, taken from the self-test target so the grant itself is valid.
  const fixture = new SelfTestAdapter();
  const expected = await (async () => {
    try {
      const {
        streams: [seeded],
      } = await fixture.setup();
      assert.ok(seeded);
      return await fixture.issueGrant({ streams: [{ name: seeded.name, fields: seeded.fields }] });
    } finally {
      await fixture.teardown();
    }
  })();
  assert.ok(expected);
  const testCase = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("/token-response-agrees-with-authenticated-rs")
  );
  assert.ok(testCase);
  const tokenBody: Record<string, unknown> = {
    ...(expected.tokenResponseBody as Record<string, unknown>),
    access_token: "fixture-oauth-bearer",
  };
  let introspectedDetails = tokenBody.authorization_details;
  await withFetch(
    ({ url, init }) => {
      if (url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "fixture-client" }, { status: 201 });
      }
      if (url.includes("/oauth/authorize?")) {
        return Response.redirect(`${AS_URL}/callback?code=fixture-code`, 302);
      }
      if (url.endsWith("/oauth/token")) {
        assert.equal(new URLSearchParams(String(init?.body)).get("code"), "fixture-code");
        return Response.json(tokenBody);
      }
      if (url.endsWith("/.well-known/oauth-authorization-server")) {
        return Response.json({ issuer: AS_URL, introspection_endpoint: `${AS_URL}/introspect` });
      }
      if (url.endsWith("/introspect")) {
        assert.equal(new URLSearchParams(String(init?.body)).get("token"), tokenBody.access_token);
        return Response.json({ active: true, authorization_details: introspectedDetails });
      }
      return Response.json({}, { status: 404 });
    },
    async () => {
      const report = await runSuite(target(), [testCase]);
      const verdict = report.requirements
        .flatMap(({ cases }) => cases)
        .find(({ caseId }) => caseId === testCase.caseId);
      assert.equal(verdict?.outcome, "pass", verdict?.detail ?? "No token-grant verdict");
      assert.ok(verdict.evidence?.some((exchange) => exchange.request.url.endsWith("/oauth/token")));

      const [original] = structuredClone(tokenBody.authorization_details) as {
        grant: { streams: { required_fields: string[] }[] };
      }[];
      assert.ok(original);
      assert.ok(original.grant.streams.some(({ required_fields }) => required_fields.length));
      for (const stream of original.grant.streams) {
        stream.required_fields = [];
      }
      introspectedDetails = [original];
      const floor = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
        caseId.endsWith("/token-response-required-fields-agree-with-authenticated-rs")
      );
      assert.ok(floor);
      const drift = await runSuite(target(), [testCase, floor]);
      const observed = drift.requirements.flatMap(({ cases }) => cases);
      for (const id of [testCase.caseId, floor.caseId]) {
        const result = observed.find(({ caseId }) => caseId === id);
        assert.equal(result?.outcome, "fail", result?.detail ?? id);
      }
    }
  );
});

test("a legacy grant summary can prove the element count without proving grant parity", async () => {
  const adapter = new SelfTestAdapter();
  const issueGrant = adapter.issueGrant.bind(adapter);
  adapter.issueGrant = async (selection) => {
    const issued = await issueGrant(selection);
    if (!issued) {
      return null;
    }
    return {
      ...issued,
      tokenResponseBody: {
        authorization_details: [{ type: "https://pdpp.dev/data-access", streams: [] }],
      },
    };
  };
  const cases = AUTHORIZATION_SERVER_CASES.filter(({ caseId }) => caseId.startsWith("AS-32/token-response-"));
  const { assessment } = await runAssessedSuite(adapter, cases, {}, true);
  assert.ok(assessment);
  const outcome = (id: string) =>
    assessment.required.find(
      ({ caseId, requirement }) => requirement.id === id && caseId.startsWith("AS-32/token-response-")
    )?.outcome;
  assert.equal(outcome("7.3-1"), "pass");
  assert.equal(outcome("7.3-2"), "fail");
  assert.equal(legacyOutcomeName(outcome("7.2-5")), "not-verified");
  assert.equal(legacyOutcomeName(outcome("7.3-12")), "not-verified");
});
