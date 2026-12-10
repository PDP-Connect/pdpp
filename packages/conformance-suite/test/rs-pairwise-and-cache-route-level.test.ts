// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startRouteLevelResourceStandIn } from "../src/harness/standins/resources-route-controls.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ORDER = "RS-33a/list-order-follows-the-frozen-sort-field";
const FRESHNESS = "8.10-1/freshness-lists-each-authorized-instance-once";
const CACHE = "8.L1957b/rs-cached-introspection-ages-out";

async function actualResults(family: ResourcesFamily, key: string) {
  const entry = RESOURCE_CASES.find(({ caseId }) => caseId === key);
  assert.ok(entry, key);
  return await runFamilyAssertions(entry, { families: { resources: family } });
}

function outcome(rows: readonly AssertionResult[], id: string) {
  const found = rows.find(({ caseId }) => caseId.endsWith(`@${id}`));
  assert.ok(found, id);
  return found.outcome;
}

test("ordinary key and frozen-date order use the selected client's opaque instance handles", async (t) => {
  const target = await startRouteLevelResourceStandIn();
  t.after(target.close);
  const result = await actualResults(target.family, ORDER);
  for (const id of ["RS-33a", "RS-33b", "8.L2220a", "8.L2245b", "8.L2245c", "8.L2245d", "8.L2245h", "7-1401-5"]) {
    assert.equal(outcome(result, id), "pass", id);
  }
  assert.equal(target.seen().requests, 4);
});

test("ordering the returned client records by cast handles fails the key rows but not independent direction or date", async (t) => {
  const target = await startRouteLevelResourceStandIn({ shapeFault: "sort-by-owner-handle" });
  t.after(target.close);
  const result = await actualResults(target.family, ORDER);
  for (const id of ["RS-33a", "8.L2245d", "7-1401-5"]) {
    assert.equal(outcome(result, id), "fail", id);
  }
  for (const id of ["RS-33b", "8.L2220a", "8.L2245b", "8.L2245c", "8.L2245h"]) {
    assert.equal(outcome(result, id), "pass", id);
  }
});

test("equal frozen dates are broken by issued handles, not owner's cast order", async (t) => {
  const target = await startRouteLevelResourceStandIn({ tiedDateFixture: true });
  t.after(target.close);
  const wrong = await startRouteLevelResourceStandIn({ tiedDateFixture: true, shapeFault: "sort-by-owner-handle" });
  t.after(wrong.close);
  assert.equal(outcome(await actualResults(target.family, ORDER), "8.L2245b"), "pass");
  assert.equal(outcome(await actualResults(wrong.family, ORDER), "8.L2245b"), "fail");
});

test("a malformed date sorting first fails its own row without changing null handling or valid order", async (t) => {
  const target = await startRouteLevelResourceStandIn({ shapeFault: "invalid-before-valid" });
  t.after(target.close);
  const result = await actualResults(target.family, ORDER);
  assert.equal(outcome(result, "8.L2245h"), "fail");
  for (const id of ["8.L2245b", "8.L2245c", "RS-33b"]) {
    assert.equal(outcome(result, id), "pass", id);
  }
});

test("freshness distinguishes grant handles from the cast over the resource routes", async (t) => {
  const honest = await startRouteLevelResourceStandIn();
  t.after(honest.close);
  const wrong = await startRouteLevelResourceStandIn({ shapeFault: "freshness-by-owner-handle" });
  t.after(wrong.close);
  const accepted = await actualResults(honest.family, FRESHNESS);
  const refused = await actualResults(wrong.family, FRESHNESS);
  for (const id of ["8.L2179a", "8.L2179b", "8.L2183a"]) {
    assert.equal(outcome(accepted, id), "pass", id);
    assert.equal(outcome(refused, id), "fail", id);
  }
});

test("matching cast IDs on the page and freshness do not prove use of the grant handle", async (t) => {
  const target = await startRouteLevelResourceStandIn({ shapeFault: "records-and-freshness-by-owner-handle" });
  t.after(target.close);
  const result = await actualResults(target.family, FRESHNESS);
  assert.equal(outcome(result, "8.L2183a"), "fail");
});

// The cache case waits the declared lifetime in real time (the stand-in's own cache runs on real time too), so each
// run here costs about 3 s. Runs are parallel to keep one wait of wall time.
const SHORT = { positiveCacheSeconds: 1 };

test("a revoked bearer refused after the cache lifetime passes in real time", async (t) => {
  const target = await startRouteLevelResourceStandIn({ localResolution: "current", ...SHORT });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  assert.equal(outcome(result, "8.L1957b"), "pass", JSON.stringify(result).slice(0, 800));
  assert.equal(target.seen().revocations, 1);
  assert.deepEqual(target.seen().advances, []);
});

test("the genuine synthetic stale acceptance fails after the cache lifetime", async (t) => {
  const target = await startRouteLevelResourceStandIn({ localResolution: "stale-after-revocation", ...SHORT });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  assert.equal(outcome(result, "8.L1957b"), "fail", JSON.stringify(result).slice(0, 800));
  assert.deepEqual(target.seen().advances, []);
});

test("without an ordinary revocation operation the cache case stops before any wait", async (t) => {
  const target = await startRouteLevelResourceStandIn({ localResolution: "no-revoke" });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  // No revocation operation: the case stops before any wait, naming the missing control.
  assert.equal(legacyOutcomeName(outcome(result, "8.L1957b")), "not-verified");
  assert.deepEqual(target.seen().advances, []);
});

for (const revokedStatus of [410, 429, 500, 503] as const) {
  test(`HTTP ${revokedStatus} did not establish a cache authorization decision`, async (t) => {
    const target = await startRouteLevelResourceStandIn({ revokedStatus, ...SHORT });
    t.after(target.close);
    const result = await actualResults(target.family, CACHE);
    assert.equal(legacyOutcomeName(outcome(result, "8.L1957b")), "not-verified");
  });
}
