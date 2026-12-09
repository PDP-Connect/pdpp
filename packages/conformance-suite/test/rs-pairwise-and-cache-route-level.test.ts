// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startRouteLevelResourceStandIn } from "../src/harness/standins/resources-route-controls.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ORDER = "RS-33a/list-order-follows-the-frozen-sort-field";
const FRESHNESS = "8.10-1/freshness-lists-each-authorized-instance-once";
const LEAKED_TOKEN = /abcdef0123456789/u;
const NAMES_CAPABILITY = /introspection-cache/u;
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

test("locally resolving the revoked bearer after both cache bounds passes", async (t) => {
  const target = await startRouteLevelResourceStandIn({ localResolution: "current" });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  assert.equal(outcome(result, "8.L1957b"), "pass", JSON.stringify(result).slice(0, 800));
  assert.deepEqual(target.seen(), { requests: 4, advances: [61, 6], revocations: 2 });
});

test("the genuine synthetic stale acceptance fails after the 60-second bound", async (t) => {
  const target = await startRouteLevelResourceStandIn({ localResolution: "stale-after-revocation" });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  assert.equal(outcome(result, "8.L1957b"), "fail", JSON.stringify(result).slice(0, 800));
  assert.deepEqual(target.seen(), { requests: 4, advances: [61, 6], revocations: 2 });
});

for (const localResolution of ["no-revoke", "no-lookup-observation"] as const) {
  test(`a local run without ${localResolution} stays undecided`, async (t) => {
    const target = await startRouteLevelResourceStandIn({ localResolution });
    t.after(target.close);
    const result = await actualResults(target.family, CACHE);
    // A run that never asked for revocation leaves the exchange undecided (a rerun); the missing lookup is a missing control.
    assert.equal(outcome(result, "8.L1957b"), localResolution === "no-revoke" ? "inconclusive" : "not-run");
  });
}

for (const revokedStatus of [410, 429, 500, 503] as const) {
  test(`HTTP ${revokedStatus} did not establish a cache authorization decision`, async (t) => {
    const target = await startRouteLevelResourceStandIn({ revokedStatus });
    t.after(target.close);
    const result = await actualResults(target.family, CACHE);
    assert.equal(legacyOutcomeName(outcome(result, "8.L1957b")), "not-verified");
  });
}

test("a requested advance without advancing the observed local clock does not earn a cache Pass", async (t) => {
  const target = await startRouteLevelResourceStandIn({ ignoreClockAdvance: true });
  t.after(target.close);
  const result = await actualResults(target.family, CACHE);
  assert.equal(legacyOutcomeName(outcome(result, "8.L1957b")), "not-verified");
  assert.deepEqual(target.seen(), { requests: 4, advances: [61, 6], revocations: 2 });
});

test("a declared-absent introspection cache is not-run with the source redacted, and a non-string source is ignored", async (t) => {
  const target = await startRouteLevelResourceStandIn();
  t.after(target.close);
  const entry = RESOURCE_CASES.find(({ caseId }) => caseId === CACHE);
  assert.ok(entry);
  const run = (source: unknown) =>
    runFamilyAssertions(entry, {
      families: { resources: target.family },
      lifecycleDeployment: {
        capabilities: { "introspection-cache": { supported: false, source } },
      } as unknown as LifecycleDeployment,
    });
  const secret = "Bearer abcdef0123456789abcdef0123456789";
  const declared = await run(`docs say no cache ${secret}`);
  assert.equal(outcome(declared, "8.L1957b"), "not-run");
  assert.doesNotMatch(JSON.stringify(declared), LEAKED_TOKEN);
  assert.match(JSON.stringify(declared), NAMES_CAPABILITY);
  // A source that is not a string is no declaration: the case runs normally instead of throwing.
  const malformed = await run({ nested: true });
  assert.notEqual(outcome(malformed, "8.L1957b"), "not-run");
});
