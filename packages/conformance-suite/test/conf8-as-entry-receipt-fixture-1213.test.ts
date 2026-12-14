// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectSyntheticAuthorizationEntry } from "../src/harness/synthetic-authorization-entry-receipt.ts";

const entryPoint = "authorization";
const transactionAlias = "fixture-authorization-a";
const inventoryValue = {
  schema: "synthetic-authorization-entry-inventory/v1",
  entries: [
    { entryPoint, transactionAlias },
    { entryPoint: "pushed", transactionAlias: "fixture-pushed-a" },
  ],
};
const inventory = JSON.stringify(inventoryValue);
const chronology = {
  schema: "synthetic-authorization-entry-chronology/v1",
  inventorySha256: createHash("sha256").update(inventory).digest("hex"),
  entryPoint,
  transactionAlias,
  complete: true,
  events: [
    { kind: "entry-observed", transactionAlias, order: 0 },
    { kind: "owner-authenticated", transactionAlias, order: 2 },
    { kind: "owner-interaction-completed", transactionAlias, order: 5 },
  ],
};

test("a caller can supply two ordinary synthetic files without claiming deployed coverage", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pdpp-as-entry-fixture-"));
  try {
    const inventoryFile = join(dir, "inventory.json");
    const chronologyFile = join(dir, "chronology.json");
    await writeFile(inventoryFile, inventory);
    await writeFile(chronologyFile, JSON.stringify(chronology));
    const actual = inspectSyntheticAuthorizationEntry(
      entryPoint,
      await readFile(inventoryFile, "utf8"),
      await readFile(chronologyFile, "utf8")
    );
    assert.deepEqual(actual.supportedEntryPoints, ["authorization", "pushed"]);
    assert.deepEqual(actual.entries, [
      { entryPoint, chronology: "fixture-matched" },
      { entryPoint: "pushed", chronology: "not-verified" },
    ]);
    assert.equal(actual.productCoverage, "not-verified");
    assert.equal(actual.reason, "fixture-matched");
    assert.equal(JSON.stringify(actual).includes(transactionAlias), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("absent evidence and an undeclared entry point stay not verified", () => {
  for (const [actual, reason] of [
    [inspectSyntheticAuthorizationEntry(entryPoint, undefined, JSON.stringify(chronology)), "inventory-missing"],
    [inspectSyntheticAuthorizationEntry(entryPoint, inventory), "chronology-missing"],
    [inspectSyntheticAuthorizationEntry("device", inventory, JSON.stringify(chronology)), "entry-not-declared"],
  ] as const) {
    assert.equal(actual.reason, reason);
    assert.equal(actual.productCoverage, "not-verified");
    assert.ok(actual.entries.every(({ chronology: coverage }) => coverage === "not-verified"));
  }
});

test("a wrong inventory, entry, or transaction binding never credits another fixture", () => {
  for (const capture of [
    { ...chronology, inventorySha256: "0".repeat(64) },
    { ...chronology, entryPoint: "pushed" },
    { ...chronology, transactionAlias: "fixture-other-a" },
    {
      ...chronology,
      events: chronology.events.map((event, index) =>
        index === 1 ? { ...event, transactionAlias: "fixture-other-a" } : event
      ),
    },
  ]) {
    const actual = inspectSyntheticAuthorizationEntry(entryPoint, inventory, JSON.stringify(capture));
    assert.equal(actual.reason, "wrong-lineage");
    assert.ok(actual.entries.every(({ chronology: coverage }) => coverage === "not-verified"));
    assert.equal(actual.productCoverage, "not-verified");
  }
});

test("an incomplete or out-of-order capture or one carrying extra data cannot qualify", () => {
  const rejected = [
    { ...chronology, complete: false },
    { ...chronology, events: chronology.events.slice(0, 2) },
    { ...chronology, events: chronology.events.map((event, index) => (index === 2 ? { ...event, order: 1 } : event)) },
    { ...chronology, events: [chronology.events[1], chronology.events[0], chronology.events[2]] },
    { ...chronology, extra: "not part of the sanitized schema" },
  ];
  for (const capture of rejected) {
    const actual = inspectSyntheticAuthorizationEntry(entryPoint, inventory, JSON.stringify(capture));
    assert.equal(actual.reason, "chronology-invalid");
    assert.ok(actual.entries.every(({ chronology: coverage }) => coverage === "not-verified"));
    assert.equal(actual.productCoverage, "not-verified");
  }
});

test("malformed or ambiguous inventory never credits a chronology", () => {
  for (const supplied of [
    "{",
    JSON.stringify({ ...inventoryValue, entries: [...inventoryValue.entries, inventoryValue.entries[0]] }),
    JSON.stringify({
      ...inventoryValue,
      entries: [...inventoryValue.entries, { entryPoint: "device", transactionAlias }],
    }),
    JSON.stringify({ ...inventoryValue, entries: [{ entryPoint: "authorization", transactionAlias: "unspecified" }] }),
  ]) {
    const actual = inspectSyntheticAuthorizationEntry(entryPoint, supplied, JSON.stringify(chronology));
    assert.equal(actual.reason, "inventory-invalid");
    assert.deepEqual(actual.supportedEntryPoints, []);
    assert.equal(actual.productCoverage, "not-verified");
  }
});
