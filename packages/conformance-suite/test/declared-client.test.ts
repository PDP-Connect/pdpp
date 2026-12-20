// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeclaredClient, recoveryClientFor } from "../src/harness/families/declared-client.ts";

const clients = [
  { name: "client", clientId: "first" },
  { name: "client2", clientId: "second" },
];

test("a read as a declared second client is accepted, by id or kit name", () => {
  assert.equal(isDeclaredClient(clients, "second"), true);
  assert.equal(isDeclaredClient(clients, "client2"), true);
  assert.equal(isDeclaredClient(clients, "first"), true);
});

test("a read as an undeclared client still stops", () => {
  assert.equal(isDeclaredClient(clients, "third"), false);
  assert.equal(isDeclaredClient(undefined, "second"), false);
  assert.equal(isDeclaredClient([], "second"), false);
});

test("recovery is asked as the holder: own client, declared second client, or no one", () => {
  const client = { id: "first" };
  const other = { id: "second" };
  assert.equal(recoveryClientFor(client, other, "first"), client);
  assert.equal(recoveryClientFor(client, other, "second"), other);
  assert.equal(recoveryClientFor(client, other, "third"), undefined);
  assert.equal(recoveryClientFor(client, undefined, "second"), undefined);
});

test("a read as the client the suite issued the token to is accepted, whatever id the product names it by", async () => {
  const { mayReadAs } = await import("../src/harness/families/declared-client.ts");
  assert.equal(mayReadAs(clients, "https://client.example/doc.json", "https://client.example/doc.json"), true);
  assert.equal(mayReadAs(clients, undefined, "https://client.example/doc.json"), false);
  assert.equal(mayReadAs(clients, "first", "third"), false);
  assert.equal(mayReadAs(clients, "first", "second"), true);
});
