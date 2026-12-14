// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Oracle-discrimination proof for AS-18/introspection-requires-authentication.
//
// Protected risk: the case applies only to a separated deployment, which the
// bundled target is not, so it is never run against a bundled-server defect. A
// check that cannot fire certifies an open introspection endpoint as
// conforming. The proof runs the case against a small HTTP server that
// publishes RFC 8414 metadata and answers introspection either behind a
// credential (conforming) or without one (the defect).

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Refusal = "oauth" | "reference" | "generic" | "private-context" | "private-subject";

const AS18 =
  ALL_CASES.find((c) => c.caseId === "AS-18/introspection-requires-authentication") ??
  assert.fail("AS-18/introspection-requires-authentication must exist");

class IntrospectionServer {
  private server?: Server;
  private port = 0;
  context: unknown = { active: true };
  private readonly requireCredential: boolean;

  private readonly shape: Refusal;

  constructor(requireCredential: boolean, shape: Refusal) {
    this.requireCredential = requireCredential;
    this.shape = shape;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/.well-known/oauth-authorization-server") {
        res.end(JSON.stringify({ issuer: this.baseUrl, introspection_endpoint: `${this.baseUrl}/introspect` }));
        return;
      }
      if (req.url === "/introspect" && req.method === "POST") {
        if (this.requireCredential && !req.headers.authorization) {
          res.statusCode = 401;
          res.setHeader("WWW-Authenticate", 'Basic realm="introspection"');
          const bodies = {
            oauth: { error: "invalid_client" },
            reference: { error: { type: "authentication_error", code: "context.authentication_failed" } },
            generic: {},
            "private-subject": { error: "invalid_client", subject_id: "fixture-subject" },
            "private-context": {
              error: "invalid_client",
              pdpp_instance_bindings: [{ instance_id: "fixture-handle", rs_instance: "fixture-store" }],
            },
          };
          res.end(JSON.stringify(bodies[this.shape]));
          return;
        }
        res.end(JSON.stringify(this.context));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
    const { port } = await listenLoopback(server);
    this.server = server;
    this.port = port;
  }

  async stop(): Promise<void> {
    if (this.server) {
      await closeLoopback(this.server);
    }
  }
}

/** The bundled target, relabelled as a separated deployment whose AS is `asUrl`. */
class SeparatedAdapter extends SelfTestAdapter {
  override readonly capabilities = { ...new SelfTestAdapter().capabilities, separatedDeployment: true };
  readonly introspectionCredentials = { clientId: "synthetic-rs", clientSecret: "synthetic-secret" };
  private readonly asUrl: string;

  constructor(asUrl: string) {
    super();
    this.asUrl = asUrl;
  }
  override get authorizationServerUrl(): string {
    return this.asUrl;
  }
}

async function runAgainstIntrospection(requireCredential: boolean, shape: Refusal = "oauth") {
  const as = new IntrospectionServer(requireCredential, shape);
  await as.start();
  const adapter = new SeparatedAdapter(as.baseUrl);
  const issue = adapter.issueGrant.bind(adapter);
  adapter.issueGrant = async (request) => {
    const issued = await issue(request);
    const result = issued?.tokenResponseBody as
      | {
          authorization_details?: {
            grant: { grant_id: string; source: { id: string }; streams: { name: string; instance_ids: string[] }[] };
          }[];
        }
      | undefined;
    const grant = result?.authorization_details?.[0]?.grant;
    if (shape !== "generic" && grant) {
      as.context = {
        active: true,
        pdpp_token_kind: "client",
        grant_id: grant.grant_id,
        client_id: "fixture-client",
        subject_id: "fixture-subject",
        authorization_details: result.authorization_details,
        pdpp_instance_bindings: grant.streams.flatMap(({ name, instance_ids }) =>
          instance_ids.map((handle) => ({
            stream: name,
            instance_id: handle,
            source_id: grant.source.id,
            rs_instance: "fixture-stored",
          }))
        ),
      };
    }
    return issued;
  };
  const { streams } = await adapter.setup();
  try {
    return await runCase(AS18, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
    await as.stop();
  }
}

describe("AS-18 discriminates an authenticated from an open introspection endpoint", () => {
  it("passes when the endpoint refuses a caller with no credential", async () => {
    const result = await runAgainstIntrospection(true);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("accepts the pinned reference AS's structured authentication refusal", async () => {
    const result = await runAgainstIntrospection(true, "reference");
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("does not count a bare challenge as a decoded refusal", async () => {
    const result = await runAgainstIntrospection(true, "generic");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("fails when the endpoint answers an unauthenticated caller", async () => {
    const result = await runAgainstIntrospection(false);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(legacyDetail(result));
  });
});

it("AS-18 fails a captured authentication error that still carries RS-only context", async () => {
  const result = await runAgainstIntrospection(true, "private-context");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-18 fails a decoded refusal that exposes the private subject identifier", async () => {
  const result = await runAgainstIntrospection(true, "private-subject");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
