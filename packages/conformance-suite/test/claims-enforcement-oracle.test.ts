// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-2 compares the grant whose request carried client claims with the same grant
// without them. An omitted field served to either grant is a failure even when
// the comparison grant cannot be read, a differential that matches only because
// both grants leak is no pass, and a field read that no decision answered is
// Not verified rather than a match.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { CLIENT_CLAIMS_ENFORCEMENT_CASES } from "../src/tests/client-claims-enforcement.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM = { name: "notes", fields: ["id", "title"], primaryKey: ["id"] } as unknown as SeededStream;
const [conformanceCase] = CLIENT_CLAIMS_ENFORCEMENT_CASES;

interface Reply {
  readonly body: unknown;
  readonly status: number;
}
type Behavior = (grant: "plain" | "claimed", fieldsRead: boolean) => Reply;

const list = (data: Record<string, unknown>[]): Reply => ({
  status: 200,
  body: { object: "list", has_more: false, data: data.map((row) => ({ object: "record", id: row.id, data: row })) },
});
const NARROW = list([{ id: "1" }]);
const LEAKING = list([{ id: "1", title: "secret" }]);
const REFUSED: Reply = {
  status: 403,
  body: { error: { type: "permission_error", code: "field_not_granted", message: "title is not granted" } },
};
const DOWN: Reply = { status: 500, body: {} };

async function outcome(t: { after: (fn: () => Promise<void>) => void }, behavior: Behavior) {
  assert.ok(conformanceCase);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const grant = request.headers.authorization === "Bearer claimed" ? "claimed" : "plain";
    const reply = behavior(grant, url.searchParams.has("fields"));
    response.writeHead(reply.status, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  await listenLoopback(server);
  t.after(() => closeLoopback(server));

  const issue = (accessToken: "plain" | "claimed") => {
    const grantId = `grant-${accessToken}`;
    const stream = { name: STREAM.name, fields: ["id"], required_fields: ["id"] };
    return {
      grantId,
      accessToken,
      streams: [{ name: STREAM.name, fields: ["id"] }],
      tokenResponseBody: { authorization_details: [{ grant: { grant_id: grantId, streams: [stream] } }] },
    };
  };
  const adapter = {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    capabilities: {},
    issueGrant: () => Promise.resolve(issue("plain")),
    stageApproval: (request: { clientClaims?: unknown }) =>
      Promise.resolve({
        handle: "fixture-review",
        approvalArtifact: () => Promise.resolve({ client_claims: request.clientClaims }),
        approve: () => Promise.resolve(issue("claimed")),
      }),
  } as unknown as TargetAdapter;
  const result = await runCase(conformanceCase, makeContext(adapter, [STREAM]));
  return { outcome: result.outcome, detail: legacyDetail(result) };
}

it("an omitted field served to the claims grant fails although the claim-free list was a 500", async (t) => {
  const result = await outcome(t, (grant, fieldsRead) => {
    if (grant === "plain") {
      return DOWN;
    }
    return fieldsRead ? REFUSED : LEAKING;
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an omitted field served to the claims grant fails although the claim-free list was empty", async (t) => {
  const result = await outcome(t, (grant, fieldsRead) => {
    if (grant === "plain") {
      return list([]);
    }
    return fieldsRead ? REFUSED : LEAKING;
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("two grants that both serve the omitted field do not pass because they match", async (t) => {
  const result = await outcome(t, () => LEAKING);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("two grants whose field read serves the omitted field fail although both lists are narrow", async (t) => {
  const result = await outcome(t, (_grant, fieldsRead) => (fieldsRead ? LEAKING : NARROW));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a field read that no decision answered for both grants is Not verified, not a match", async (t) => {
  const result = await outcome(t, (_grant, fieldsRead) => (fieldsRead ? DOWN : NARROW));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a redirect on the field read for both grants is Not verified, not a match", async (t) => {
  const result = await outcome(t, (_grant, fieldsRead) => (fieldsRead ? { status: 302, body: {} } : NARROW));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("throttled or timed-out field reads do not decide the comparison", async (t) => {
  const throttle = { status: 429, body: { error: { type: "resource_error", code: "rate_limit_exceeded" } } };
  const timeout = { status: 408, body: { error: { type: "resource_error", code: "request_timeout" } } };
  const both = await outcome(t, (_grant, field) => (field ? throttle : NARROW));
  const one = await outcome(t, (grant, field) => (field ? (grant === "plain" ? REFUSED : timeout) : NARROW));
  assert.equal(legacyOutcomeName(both.outcome), "not-verified", legacyDetail(both));
  assert.equal(legacyOutcomeName(one.outcome), "not-verified", legacyDetail(one));
});

it("narrow lists and a structured refusal of the omitted field for both grants pass", async (t) => {
  const result = await outcome(t, (_grant, fieldsRead) => (fieldsRead ? REFUSED : NARROW));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("narrow lists and a 200 field read that serves only granted fields pass", async (t) => {
  const result = await outcome(t, () => NARROW);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});
