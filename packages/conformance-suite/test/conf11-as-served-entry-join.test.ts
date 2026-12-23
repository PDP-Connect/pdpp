// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { joinSyntheticServedEntryFiles } from "./fixtures/conf11-as-served-entry-join.ts";

const release = "fixture-release-a";
const authorization = { entryId: "authorization", binding: "interactive", route: "/fixture-authorization",
  transactionAlias: "fixture-authorization-a" } as const;
const pushed = { entryId: "pushed", binding: "pushed", route: "/fixture-pushed", transactionAlias: "fixture-pushed-a" } as const;
const inventory = {
  schema: "synthetic-served-entry-inventory/v1",
  release,
  observer: "fixture-catalog",
  advertised: [authorization],
};
const events = [
  { kind: "public-validated", order: 10, observer: "fixture-validator" },
  { kind: "client-observed", order: 20, observer: "fixture-client", diagnostic: "not-observed" },
  { kind: "owner-authenticated", order: 30, observer: "fixture-owner" },
  { kind: "owner-resolved", order: 40, observer: "fixture-owner" },
  { kind: "owner-reviewed", order: 50, observer: "fixture-owner", diagnostic: "observed" },
  { kind: "client-observed", order: 60, observer: "fixture-client", diagnostic: "not-observed" },
] as const;
const actual = { ...authorization, events };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const encode = (value: unknown) => JSON.stringify(value);

function capture(inventoryBytes: string, observed: readonly unknown[] = [actual]) {
  return {
    schema: "synthetic-served-entry-capture/v1",
    release,
    inventorySha256: digest(inventoryBytes),
    observed,
  };
}

test("file-only fixture joins a declared entry through both pinned readers", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-conf11-entry-fixture-"));
  try {
    const inventoryPath = join(directory, "inventory.json");
    const capturePath = join(directory, "capture.json");
    const bytes = encode(inventory);
    await writeFile(inventoryPath, bytes);
    await writeFile(capturePath, encode(capture(bytes)));
    const result = joinSyntheticServedEntryFiles(await readFile(inventoryPath, "utf8"), await readFile(capturePath, "utf8"));
    assert.deepEqual(result, {
      status: "fixture-matched", productCoverage: "not-verified",
      advertised: ["authorization"], observed: ["authorization"],
      entries: [{
        entryId: "authorization", status: "fixture-recorded", chronology: "fixture-matched",
        first: { validation: 10, authentication: 30, resolution: 40 },
        visibility: { owner: "observed", client: "not-observed" },
      }],
    });
    const summary = encode(result);
    for (const omitted of [authorization.route, authorization.transactionAlias, "fixture-owner", release])
      assert.equal(summary.includes(omitted), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("advertised-only and unlisted observed IDs remain open", () => {
  const bytes = encode({ ...inventory, advertised: [authorization, pushed] });
  const extra = { ...actual, entryId: "unknown", route: "/fixture-unknown", transactionAlias: "fixture-unknown-a" };
  const result = joinSyntheticServedEntryFiles(bytes, encode(capture(bytes, [actual, extra])));
  assert.equal(result.status, "open");
  assert.equal(result.productCoverage, "not-verified");
  assert.deepEqual(result.advertised, ["authorization", "pushed"]);
  assert.deepEqual(result.observed, ["authorization", "unknown"]);
  assert.equal(result.entries.find((row) => row.entryId === "authorization")?.status, "fixture-recorded");
  assert.equal(result.entries.find((row) => row.entryId === "unknown")?.reason, "unlisted-capture");
  assert.equal(result.entries.find((row) => row.entryId === "pushed")?.reason, "missing-capture");
});

test("absent or shared stage observers cannot imply a resolved owner transaction", () => {
  const bytes = encode(inventory);
  const unobserved = events.map((row) =>
    row.kind === "owner-authenticated" ? { kind: row.kind, order: row.order } : row
  );
  const shared = events.map((row) =>
    row.kind === "owner-authenticated" ? { ...row, observer: "fixture-client" } : row
  );
  for (const [variant, expected] of [[unobserved, "missing-origin"], [shared, "shared-observer"]] as const) {
    const result = joinSyntheticServedEntryFiles(bytes, encode(capture(bytes, [{ ...actual, events: variant }])));
    assert.equal(result.status, "open");
    assert.equal(result.entries[0]?.reason, expected);
    assert.equal(result.entries[0]?.first, undefined);
  }
});

test("an unordered chronology, repeated resolution, or a mismatched route/transaction has no first resolution", () => {
  const bytes = encode(inventory);
  const swapped = [events[0], events[1], events[3], events[2], events[4], events[5]];
  const duplicate = [...events.slice(0, 4), { ...events[3], order: 45 }, ...events.slice(4)];
  for (const [variant, expected] of [
    [{ ...actual, events: swapped }, "unordered-observations"],
    [{ ...actual, events: duplicate }, "incomplete-observations"],
    [{ ...actual, transactionAlias: "fixture-foreign-a" }, "wrong-lineage"],
    [{ ...actual, route: "/fixture-different" }, "unjoined-event"],
  ] as const) {
    const result = joinSyntheticServedEntryFiles(bytes, encode(capture(bytes, [variant])));
    assert.equal(result.entries[0]?.reason, expected);
    assert.equal(result.entries[0]?.first, undefined);
    assert.equal(result.productCoverage, "not-verified");
  }
});

test("capture digests bind exact inventory bytes and a synthetic release", () => {
  const bytes = encode(inventory), recorded = encode(capture(bytes));
  for (const result of [
    joinSyntheticServedEntryFiles(bytes + "\n", recorded),
    joinSyntheticServedEntryFiles(bytes, encode({ ...capture(bytes), release: "fixture-other-release" })),
  ]) {
    assert.equal(result.reason, "wrong-lineage");
    assert.equal(result.productCoverage, "not-verified");
    assert.equal(result.entries.length, 0);
  }
  assert.equal(joinSyntheticServedEntryFiles(bytes, undefined).reason, "missing-file");
  assert.equal(joinSyntheticServedEntryFiles(bytes, encode({
    ...capture(bytes), observed: [{ ...actual, privateField: "fixture-extra-not-allowed" }],
  })).reason, "invalid-file");
});

test("noninteractive observation does not fill owner stages or imply owner visibility", () => {
  const entry = { entryId: "automated", binding: "noninteractive", route: "/fixture-automated",
    transactionAlias: "fixture-automated-a" } as const;
  const bytes = encode({ ...inventory, advertised: [entry] });
  const result = joinSyntheticServedEntryFiles(bytes, encode(capture(bytes, [{ ...entry, events: events.slice(0, 2) }])));
  assert.equal(result.status, "fixture-matched");
  assert.equal(result.entries[0]?.chronology, "not-verified");
  assert.deepEqual(result.entries[0]?.first, { validation: 10 });
  assert.deepEqual(result.entries[0]?.visibility, { owner: "unknown", client: "not-observed" });
  assert.equal(result.productCoverage, "not-verified");
});
