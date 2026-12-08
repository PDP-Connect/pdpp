// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { UuApiGrantSeed } from "../src/targets/uu-api-adapter.ts";
import type { RunSql } from "../src/targets/uu-api-seed.ts";
import { grantSeeder, seedApp, tokenDueMaker } from "../src/targets/uu-api-seed.ts";

const APP_KEY = /^uu_test_sk_[0-9a-f]{48}$/u;
const CONNECTION_ID = /^conn_[0-9a-f]{32}$/u;
const KEY = Buffer.alloc(32, 3).toString("base64");

function recorder() {
  const calls: { sql: string; variables: Readonly<Record<string, string>> }[] = [];
  const run: RunSql = (sql, variables) => {
    calls.push({ sql, variables });
    return Promise.resolve("");
  };
  return { calls, run };
}

test("the app key is stored by lookup and sha-256 hash, the way UU API authenticates it", async () => {
  const { calls, run } = recorder();
  const { appId, appKey } = await seedApp(run, KEY);
  const [call] = calls;
  assert.match(appKey, APP_KEY);
  assert.equal(call?.variables.app, appId);
  assert.equal(call?.variables.lookup, appKey.slice("uu_test_sk_".length, "uu_test_sk_".length + 12));
  assert.equal(call?.variables.hash, createHash("sha256").update(appKey).digest("hex"));
  assert.ok(!call?.sql.includes(appKey), "the key travels as a variable, never in the SQL text");
});

test("a grant seed becomes one connection and one active grant row, with data only in variables", async () => {
  const { calls, run } = recorder();
  const seed: UuApiGrantSeed = {
    accessToken: "t",
    artifact: { grant_id: "g", streams: [{ name: "fixture_stream" }] },
    clientId: "fixture-client",
    coreQueryBaseUrl: "http://127.0.0.1:1/v1",
    grantId: "g",
    issuer: "http://127.0.0.1:1",
    lifecycleEndpoint: "http://127.0.0.1:1/grant-lifecycle",
    revocationEndpoint: "http://127.0.0.1:1/revoke",
    source: "fixture",
    sourceId: "https://example.invalid/conformance-source",
    sourceKind: "connector",
    streams: ["fixture_stream"],
    tokenEndpoint: "http://127.0.0.1:1/token",
  };
  const { connectionId } = await grantSeeder(run, "app_x")(seed, "cipher");
  const [call] = calls;
  assert.match(connectionId, CONNECTION_ID);
  assert.equal(call?.variables.connection, connectionId);
  assert.equal(call?.variables.scope, "pdpp.fixture.fixture_stream");
  assert.equal(call?.variables.query_base, "http://127.0.0.1:1/v1");
  assert.deepEqual(JSON.parse(call?.variables.artifact ?? "{}"), seed.artifact);
  assert.ok(!call?.sql.includes("127.0.0.1"), "no value is spliced into the SQL text");
});

test("the token-due hook updates the connection of the id UU API itself makes (twelve random bytes), and no other", async () => {
  const { calls, run } = recorder();
  const due = tokenDueMaker(run, "app_1");
  await due(`conn_${"ab".repeat(12)}`);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.variables, { app: "app_1", connection: `conn_${"ab".repeat(12)}` });
  await assert.rejects(due("conn_1'; DROP TABLE pdpp_grants; --"));
  assert.equal(calls.length, 1);
});
