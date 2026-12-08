// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { GrantRequest, SourceDeclarationSubmission } from "../src/harness/adapter.ts";
import { PreconditionFailed, redactCredentials } from "../src/harness/adapter.ts";
import { runAssessedSuite, runSuite } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import type { ReferenceAsConfig } from "../src/targets/reference-as-adapter.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";

const config: ReferenceAsConfig = {
  asUrl: "https://as.example",
  rsUrl: "https://rs.example",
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
  dcrInitialAccessToken: "dcr",
  roles: ["authorization-server", "resource-server"] as const,
  source: { kind: "connector" as const, id: "https://source.example/a" },
  streams: [
    {
      name: "items",
      fields: ["id", "created_at"],
      primaryKey: ["id"],
      consentTimeFieldFormat: "date-time",
      semantics: "mutable_state",
      recordCount: 1,
    },
    {
      name: "notes",
      fields: ["id", "created_at"],
      primaryKey: ["id"],
      consentTimeFieldFormat: "date-time",
      semantics: "mutable_state",
      recordCount: 1,
    },
  ],
  subjectId: "subject",
  targetId: "reference-as-fx6",
  targetVersion: "test",
};

interface FetchCall {
  init?: RequestInit | undefined;
  url: string;
}
async function withFetch(handler: (call: FetchCall) => Response | Promise<Response>, run: () => Promise<void>) {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return Promise.resolve(handler(call));
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
  return calls;
}

const declaration: SourceDeclarationSubmission = {
  declarationVersion: "v1",
  source: { kind: "connector", id: "https://registry.example/path/leaf" },
  streams: [{ name: "items", fields: ["id"], schema: { type: "object", properties: { id: { type: "string" } } } }],
};

test("refusal redaction removes full Basic auth, single-quoted credentials, and bare code parameters", () => {
  const input = "Authorization: Basic dXNlcjpwYXNz access_token: 'secret-value' ?code=issued-code";
  const output = redactCredentials(input);
  for (const credential of ["dXNlcjpwYXNz", "secret-value", "issued-code"]) {
    assert.equal(output.includes(credential), false, output);
  }
});

test("declaration error and empty replies cannot pass from stream-name readback", async () => {
  await withFetch(
    (call) => {
      if (call.init?.method === "POST") {
        return Response.json({ error: { code: "invalid_declaration" } }, { status: 200 });
      }
      return Response.json({ streams: [{ name: "items", schema: { properties: { id: {} } } }] });
    },
    async () => {
      const result = await new ReferenceAsAdapter(config).submitDeclaration(declaration);
      assert.equal(result?.accepted, false);
      assert.equal(result?.errorCode, "invalid_declaration");
      assert.deepEqual(result?.request, {
        method: "POST",
        url: "https://as.example/connectors",
        headerNames: ["content-type", "accept"],
      });
    }
  );

  await withFetch(
    (call) => {
      if (call.init?.method === "POST") {
        return new Response(null, { status: 200 });
      }
      return Response.json({ streams: [{ name: "items", schema: { properties: { id: {} } } }] });
    },
    async () => {
      const result = await new ReferenceAsAdapter(config).submitDeclaration(declaration);
      assert.equal(result?.accepted, false);
    }
  );
});

test("connector keys distinguish source IDs with the same final path segment", async () => {
  const submitted: Record<string, unknown>[] = [];
  await withFetch(
    (call) => {
      if (call.init?.method === "POST") {
        submitted.push(JSON.parse(String(call.init.body)) as Record<string, unknown>);
        const key = String(submitted.at(-1)?.connector_key);
        return Response.json({ connector_id: key, connector_key: key }, { status: 201 });
      }
      return new Response(null, { status: 404 });
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.submitDeclaration(declaration);
      await adapter.submitDeclaration({
        ...declaration,
        source: { kind: "connector", id: "https://other.example/x/leaf" },
      });
    }
  );
  assert.notEqual(submitted[0]?.connector_key, submitted[1]?.connector_key);
});

function request(streams = ["items"]): GrantRequest {
  return {
    streams: streams.map((name) => ({ name, fields: ["id"] })),
  };
}

function parRedirect(): Response {
  return Response.redirect("https://as.example/continue?request_uri=urn:request", 302);
}

test("review non-decisions are precondition failures, while a decoded refusal is reported", async () => {
  for (const review of [
    new Response("", { status: 503 }),
    new Response("", { status: 200 }),
    Response.json({}, { status: 400 }),
    Response.redirect("https://as.example/elsewhere", 302),
    Response.json({ error: { code: "rate_limited" } }, { status: 429 }),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial needs a fresh global fetch response.
    await withFetch(
      (call) => {
        if (call.url.endsWith("/oauth/register")) {
          return Response.json({ client_id: "client" }, { status: 201 });
        }
        if (call.url.includes("/oauth/authorize?")) {
          return parRedirect();
        }
        if (call.url.endsWith("/consent/review")) {
          return review;
        }
        return Response.json({});
      },
      async () => {
        const adapter = new ReferenceAsAdapter(config);
        await adapter.setup();
        await assert.rejects(() => adapter.stageApproval(request()), PreconditionFailed);
      }
    );
  }

  await withFetch(
    (call) => {
      if (call.url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "client" }, { status: 201 });
      }
      if (call.url.includes("/oauth/authorize?")) {
        return parRedirect();
      }
      if (call.url.endsWith("/consent/review")) {
        return Response.json({ error: { code: "access_denied" } }, { status: 403 });
      }
      return Response.json({});
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.setup();
      assert.equal(await adapter.stageApproval(request()), null);
    }
  );
});

test("empty approval review identities or stream sets are not valid control evidence", async () => {
  for (const review of [
    {
      version: "reference.approval-review.v1",
      client: { client_id: "" },
      subject: { id: "subject" },
      resolved_streams: [{ name: "items" }],
    },
    {
      version: "reference.approval-review.v1",
      client: { client_id: "client" },
      subject: { id: "" },
      resolved_streams: [{ name: "items" }],
    },
    {
      version: "reference.approval-review.v1",
      client: { client_id: "client" },
      subject: { id: "subject" },
      resolved_streams: [],
    },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial needs a fresh adapter and fetch response.
    await withFetch(
      (call) => {
        if (call.url.endsWith("/oauth/register")) {
          return Response.json({ client_id: "client" }, { status: 201 });
        }
        if (call.url.includes("/oauth/authorize?")) {
          return parRedirect();
        }
        if (call.url.endsWith("/consent/review")) {
          return Response.json({ approval_review: review, approval_review_revision: "r1" });
        }
        return Response.json({});
      },
      async () => {
        const adapter = new ReferenceAsAdapter(config);
        await adapter.setup();
        await assert.rejects(() => adapter.stageApproval(request()), PreconditionFailed);
      }
    );
  }
});

test("approval refusal captures the pinned reference stale-review envelope but not generic refusals", async () => {
  for (const [status, message, revision] of [
    [400, "Pending consent review is stale", true],
    [400, "Pending consent must be reviewed again before approval", false],
    [403, "Pending consent review is stale", false],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial needs its own mock transport.
    await withFetch(
      (call) => {
        if (call.url.endsWith("/oauth/register")) {
          return Response.json({ client_id: "client" }, { status: 201 });
        }
        if (call.url.includes("/oauth/authorize?")) {
          return parRedirect();
        }
        if (call.url.endsWith("/consent/review")) {
          return Response.json({
            approval_review: {
              version: "reference.approval-review.v1",
              client: { client_id: "client" },
              subject: { id: "subject" },
              resolved_streams: [{ name: "items" }],
            },
            approval_review_revision: "r1",
          });
        }
        if (call.url.endsWith("/consent/approve")) {
          return Response.json({ error: { code: "invalid_request", message } }, { status });
        }
        return Response.json({});
      },
      async () => {
        const adapter = new ReferenceAsAdapter(config);
        await adapter.setup();
        const staged = await adapter.stageApproval(request());
        assert.ok(staged?.approveWithTokenResponse);
        assert.deepEqual(await staged.approveWithTokenResponse("never-issued"), {
          grant: null,
          approvalRefusal: {
            status,
            code: "invalid_request",
            // The approval request the adapter actually sent, so the case cites it and not a label.
            request: {
              method: "POST",
              url: "https://as.example/consent/approve",
              headerNames: ["content-type", "accept"],
            },
            ...(revision && { revisionField: true }),
          },
        });
        assert.deepEqual(adapter.reviewExchange(staged.handle), {
          request: {
            method: "POST",
            url: "https://as.example/consent/review",
            headerNames: ["content-type", "accept"],
          },
          status: 200,
        });
      }
    );
  }
});

test("approve 5xx, empty success and code-less redirect are precondition failures", async () => {
  const replies = [
    new Response("", { status: 503 }),
    new Response("", { status: 200 }),
    Response.redirect("https://as.example/callback?state=x", 302),
  ];
  for (const approval of replies) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial needs a fresh global fetch response.
    await withFetch(
      (call) => {
        if (call.url.endsWith("/oauth/register")) {
          return Response.json({ client_id: "client" }, { status: 201 });
        }
        if (call.url.includes("/oauth/authorize?")) {
          return parRedirect();
        }
        if (call.url.endsWith("/consent/review")) {
          return Response.json({
            approval_review: {
              version: "reference.approval-review.v1",
              client: { client_id: "client" },
              subject: { id: "subject" },
              resolved_streams: [{ name: "items" }],
            },
            approval_review_revision: "r1",
          });
        }
        if (call.url.endsWith("/consent/approve")) {
          return approval;
        }
        return Response.json({});
      },
      async () => {
        const adapter = new ReferenceAsAdapter(config);
        await adapter.setup();
        const staged = await adapter.stageApproval(request());
        assert.ok(staged);
        await assert.rejects(() => staged.approve(), PreconditionFailed);
      }
    );
  }
});

test("authorization-code redemption non-decisions are precondition failures", async () => {
  for (const tokenReply of [new Response("", { status: 503 }), new Response("", { status: 200 })]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial needs a fresh global fetch response.
    await withFetch(
      (call) => {
        if (call.url.endsWith("/oauth/register")) {
          return Response.json({ client_id: "client" }, { status: 201 });
        }
        if (call.url.includes("/oauth/authorize?")) {
          return parRedirect();
        }
        if (call.url.endsWith("/consent/review")) {
          return Response.json({
            approval_review: {
              version: "reference.approval-review.v1",
              client: { client_id: "client" },
              subject: { id: "subject" },
              resolved_streams: [{ name: "items" }],
            },
            approval_review_revision: "r1",
          });
        }
        if (call.url.endsWith("/consent/approve")) {
          return Response.redirect("https://as.example/callback?code=code", 302);
        }
        if (call.url.endsWith("/oauth/token")) {
          return tokenReply;
        }
        return Response.json({});
      },
      async () => {
        const adapter = new ReferenceAsAdapter(config);
        await adapter.setup();
        const staged = await adapter.stageApproval(request());
        assert.ok(staged);
        await assert.rejects(() => staged.approve(), PreconditionFailed);
      }
    );
  }
});

test("missing resolved grant evidence is not echoed as the requested grant", async () => {
  await withFetch(
    (call) => {
      if (call.url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "client" }, { status: 201 });
      }
      if (call.url.endsWith("/oauth/par")) {
        return Response.json({ request_uri: "urn:request" }, { status: 201 });
      }
      if (call.url.endsWith("/consent/review")) {
        return Response.json({
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "client" },
            subject: { id: "subject" },
            resolved_streams: [{ name: "items" }],
          },
          approval_review_revision: "r1",
        });
      }
      if (call.url.endsWith("/consent/approve")) {
        return Response.json({ token: "token", grant_id: "grant" });
      }
      return Response.json({});
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.setup();
      await assert.rejects(() => adapter.issueGrant(request()), PreconditionFailed);
    }
  );
});

test("the grant carries the observed approval exchange for the client-claims verdict", async () => {
  const rawGrant = { grant_id: "fixture-grant", streams: [{ name: "items", fields: ["id"] }] };
  await withFetch(
    ({ url }) => {
      if (url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "fixture-client" }, { status: 201 });
      }
      if (url.endsWith("/oauth/par")) {
        return Response.json({ request_uri: "urn:request" }, { status: 201 });
      }
      if (url.endsWith("/consent/review")) {
        return Response.json({ approval_review_revision: "fixture-review" });
      }
      if (url.endsWith("/consent/approve")) {
        return Response.json({ token: "fixture-token", grant_id: rawGrant.grant_id, grant: rawGrant }, { status: 201 });
      }
      return Response.json({}, { status: 404 });
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.setup();
      const issued = await adapter.issueGrant({ ...request(), clientClaims: { commitments: ["Fixture commitment"] } });
      assert.deepEqual(issued?.rawGrant, rawGrant);
      assert.deepEqual(issued?.rawGrantExchange, {
        request: { method: "POST", url: "https://as.example/consent/approve", headerNames: ["content-type", "accept"] },
        status: 201,
      });
    }
  );
});

test("the token grant verdict compares the same OAuth result and introspected bearer", async () => {
  const fixture = new ReferenceTargetAdapter();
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
      if (url.endsWith("/oauth/par")) {
        return Response.json({ request_uri: "urn:direct-approval" }, { status: 201 });
      }
      if (url.includes("/oauth/authorize?")) {
        return parRedirect();
      }
      if (url.endsWith("/consent/review")) {
        return Response.json({
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "fixture-client" },
            subject: { id: "fixture-subject" },
            resolved_streams: [{ name: "items" }],
          },
          approval_review_revision: "fixture-review",
        });
      }
      if (url.endsWith("/consent/approve")) {
        const { request_uri } = JSON.parse(String(init?.body));
        return request_uri === "urn:direct-approval"
          ? Response.json({
              grant_id: "fixture-other-grant",
              token: "fixture-other-bearer",
              grant: { streams: [{ name: "items", fields: ["id"] }] },
            })
          : Response.redirect("https://as.example/callback?code=fixture-code", 302);
      }
      if (url.endsWith("/oauth/token")) {
        return Response.json(tokenBody);
      }
      if (url.endsWith("/.well-known/oauth-authorization-server")) {
        return Response.json({ issuer: config.asUrl, introspection_endpoint: "https://as.example/introspect" });
      }
      if (url.endsWith("/introspect")) {
        assert.equal(new URLSearchParams(String(init?.body)).get("token"), tokenBody.access_token);
        return Response.json({ active: true, authorization_details: introspectedDetails });
      }
      return Response.json({}, { status: 404 });
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      const report = await runSuite(adapter, [testCase]);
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
      const drift = await runSuite(new ReferenceAsAdapter(config), [testCase, floor]);
      const observed = drift.requirements.flatMap(({ cases }) => cases);
      for (const id of [testCase.caseId, floor.caseId]) {
        const result = observed.find(({ caseId }) => caseId === id);
        assert.equal(result?.outcome, "fail", result?.detail ?? id);
      }
    }
  );
});

test("a legacy grant summary can prove the element count without proving grant parity", async () => {
  const adapter = new ReferenceTargetAdapter();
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
  assert.equal(outcome("7.2-5"), "not-verified");
  assert.equal(outcome("7.3-12"), "not-verified");
});

test("every requested stream carries the time range and adapter requests do not follow redirects", async () => {
  const bodies: Record<string, unknown>[] = [];
  const calls = await withFetch(
    (call) => {
      if (call.url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "client" }, { status: 201 });
      }
      if (call.url.endsWith("/oauth/par")) {
        bodies.push(JSON.parse(String(call.init?.body)) as Record<string, unknown>);
        return Response.json({ request_uri: "urn:request" }, { status: 201 });
      }
      if (call.url.endsWith("/consent/review")) {
        return Response.json({
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "client" },
            subject: { id: "subject" },
            resolved_streams: [{ name: "items" }],
          },
          approval_review_revision: "r1",
        });
      }
      return Response.json({ token: "token", grant_id: "grant" });
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.setup();
      await adapter.submitSelection({ streams: [{ name: "items", fields: ["id"] }] });
      const bounded = {
        ...request(["items", "notes"]),
        timeConstraint: { field: "created_at", from: "2026-01-01T00:00:00Z" },
      };
      await adapter.issueGrant(bounded).catch(() => undefined);
    }
  );
  const details = bodies
    .map((body) => body.authorization_details as { streams: { time_range?: unknown }[] }[] | undefined)
    .find((entries) => entries?.[0]?.streams.length === 2);
  assert.deepEqual(
    details?.[0]?.streams.map((stream) => stream.time_range),
    [{ since: "2026-01-01T00:00:00Z" }, { since: "2026-01-01T00:00:00Z" }]
  );
  assert.ok(calls.filter((call) => call.init?.method === "POST").every((call) => call.init?.redirect === "manual"));
});

test("staged approval handle cannot approve twice", async () => {
  let approvals = 0;
  const calls = await withFetch(
    (call) => {
      if (call.url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "client" }, { status: 201 });
      }
      if (call.url.includes("/oauth/authorize?")) {
        return parRedirect();
      }
      if (call.url.endsWith("/consent/review")) {
        return Response.json({
          approval_review: {
            version: "reference.approval-review.v1",
            client: { client_id: "client" },
            subject: { id: "subject" },
            resolved_streams: [{ name: "items" }],
          },
          approval_review_revision: "r1",
        });
      }
      if (call.url.endsWith("/consent/approve")) {
        approvals += 1;
        return Response.redirect("https://as.example/callback?code=code", 302);
      }
      if (call.url.endsWith("/oauth/token")) {
        return Response.json({
          access_token: "token",
          grant_id: "grant",
          authorization_details: [
            {
              type: "https://pdpp.dev/data-access",
              grant: { grant_id: "grant", streams: [{ name: "items", fields: ["id"] }] },
            },
          ],
        });
      }
      return Response.json({});
    },
    async () => {
      const adapter = new ReferenceAsAdapter(config);
      await adapter.setup();
      const staged = await adapter.stageApproval(request());
      assert.ok(staged);
      await staged.approve();
      assert.equal(await staged.approve(), null);
      assert.equal(approvals, 1);
    }
  );
  const tokenCall = calls.find((call) => call.url.endsWith("/oauth/token"));
  assert.equal(tokenCall?.init?.redirect, "manual");
});

test("revoke does not follow a redirect to a successful page", async () => {
  const calls = await withFetch(
    (call) => {
      if (call.url.endsWith("/oauth/register")) {
        return Response.json({ client_id: "client" }, { status: 201 });
      }
      if (call.url.endsWith("/oauth/device_authorization")) {
        return Response.json({ device_code: "device", user_code: "user" });
      }
      if (call.url.endsWith("/device/approve")) {
        return Response.json({});
      }
      if (call.url.endsWith("/oauth/token")) {
        return Response.json({ access_token: "owner" });
      }
      if (call.url.endsWith("/grants/grant/revoke")) {
        return Response.redirect("https://as.example/success", 302);
      }
      return Response.json({});
    },
    async () => {
      await assert.rejects(() => new ReferenceAsAdapter(config).revokeGrant("grant"), PreconditionFailed);
    }
  );
  assert.equal(calls.find((call) => call.url.endsWith("/grants/grant/revoke"))?.init?.redirect, "manual");
});
