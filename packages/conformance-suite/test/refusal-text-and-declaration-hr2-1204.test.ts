// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A report must not print a target's credential echo, and a declaration admission needs a
// decoded decision (or the target's own readback), not just a 2xx status.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { describeRefusedStep, PreconditionFailed } from "../src/harness/adapter.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import { hasDecision } from "../src/tests/declaration-admission.ts";

const HTTP_400 = /HTTP 400/u;
const REVOKE_DENIED = /revoke-denied/u;
const SECRET = "ownertok-9f8e7d6c5b4a";

describe("describeRefusedStep never prints credential material the target echoes", () => {
  const bodies = [
    `{"error":"bad","echo":"Authorization: Bearer ${SECRET}"}`,
    `invalid access_token=${SECRET} for request`,
    `{"client_secret":"${SECRET}","error":"x"}`,
    `{"refresh_token": "${SECRET}"}`,
    `password: ${SECRET}`,
  ];
  for (const body of bodies) {
    it(`redacts ${body.slice(0, 32)}`, async () => {
      const text = await describeRefusedStep("step", new Response(body, { status: 400 }));
      assert.ok(!text.includes(SECRET), text);
      assert.match(text, HTTP_400);
    });
  }
  it("keeps an ordinary refusal reason", async () => {
    const text = await describeRefusedStep("step", new Response('{"error":"revoke-denied"}', { status: 401 }));
    assert.match(text, REVOKE_DENIED);
  });
});

interface Reply {
  body: string;
  detail?: { status: number; body: string };
  status: number;
}
let reply: Reply = { status: 200, body: "" };
let server: Server;
let url = "";

before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const send = (status: number, body: string) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(body);
      };
      if (req.method === "POST") {
        return send(reply.status, reply.body);
      }
      return reply.detail ? send(reply.detail.status, reply.detail.body) : send(404, "{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const adapter = () =>
  new ReferenceAsAdapter({
    asUrl: url,
    rsUrl: url,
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
    roles: ["authorization-server"],
    source: { kind: "connector", id: "https://example.test/connectors/stub" },
    streams: [],
    subjectId: "subject_stub",
    targetId: "stub",
    targetVersion: "0",
  });

const submission = {
  declarationVersion: "v1",
  source: { kind: "connector" as const, id: "https://example.test/connectors/stub" },
  streams: [{ name: "items", fields: ["id", "title"], primaryKey: ["id"] }],
};

describe("ReferenceAsAdapter.submitDeclaration needs a decision before it reports acceptance", () => {
  it("a 2xx with an empty body and no readback is not an admission decision", async () => {
    reply = { status: 200, body: "" };
    const outcome = await adapter().submitDeclaration(submission);
    assert.equal(hasDecision(outcome) && outcome.accepted, false);
  });
  it("a 2xx with a non-JSON body and no readback is not an admission decision", async () => {
    reply = { status: 200, body: "<html>ok</html>" };
    const outcome = await adapter().submitDeclaration(submission);
    assert.equal(hasDecision(outcome) && outcome.accepted, false);
  });
  it("a decoded positive registration envelope tied to the submitted source is accepted", async () => {
    const key = `conformance-${createHash("sha256").update(submission.source.id).digest("hex").slice(0, 16)}`;
    reply = { status: 201, body: JSON.stringify({ connector_id: key, connector_key: key }) };
    const outcome = await adapter().submitDeclaration(submission);
    assert.ok(hasDecision(outcome) && outcome.accepted);
  });
  it("a 2xx with no body is not accepted from a stream-name-only readback", async () => {
    reply = {
      status: 200,
      body: "",
      detail: { status: 200, body: '{"streams":[{"name":"items","schema":{"properties":{"id":{},"title":{}}}}]}' },
    };
    const outcome = await adapter().submitDeclaration(submission);
    assert.equal(hasDecision(outcome) && outcome.accepted, false);
  });
  it("a structured 5xx stays unavailable", async () => {
    reply = { status: 503, body: '{"error":{"code":"unavailable"}}' };
    const outcome = await adapter().submitDeclaration(submission);
    assert.equal(hasDecision(outcome), false);
  });
  it("an unstructured 5xx throws without printing the target's text", async () => {
    reply = { status: 500, body: `crash dump Authorization: Bearer ${SECRET}` };
    await assert.rejects(
      () => adapter().submitDeclaration(submission),
      (error: unknown) => error instanceof PreconditionFailed && !error.message.includes(SECRET)
    );
  });
});

it("does not turn an authentication or route failure into a declaration decision", () => {
  for (const [status, errorCode] of [
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
  ] as const) {
    assert.equal(hasDecision({ accepted: false, status, errorCode }), false);
  }
});
