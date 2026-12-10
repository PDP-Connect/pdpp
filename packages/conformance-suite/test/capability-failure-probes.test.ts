// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { legacyOutcomeName, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const records = ["8.L2431a", "8.L2431b"] as const;

function registeredCase(id: string) {
  const registered = FAMILY_CASES.resources?.find((row) => row.requirements.some((record) => record.id === id));
  assert.ok(registered, `${id} must have a registered case`);
  assert.equal(registered.requirements.length, 1, "Each refusal duty is decided independently.");
  return registered;
}

function decide(id: string, family: ResourcesFamily) {
  return runLegacyFamilyCase(registeredCase(id), { families: { resources: family } });
}

function decideTyped(id: string, family: ResourcesFamily) {
  return runFamilyCase(registeredCase(id), { families: { resources: family } });
}

for (const id of records) {
  test(`${id}: the HTTP 429 a bounded burst of reads draws decides only its own duty`, async () => {
    const clean = await startResourceStandIn(undefined, undefined, { readLimit: 3 });
    const broken = await startResourceStandIn(undefined, undefined, { readLimit: 3, failureFault: id });
    try {
      const sibling = id === "8.L2431a" ? "8.L2431b" : "8.L2431a";
      const good = await decide(id, clean);
      assert.equal(good.outcome, "pass", JSON.stringify(good));
      const bad = await decide(id, broken);
      assert.equal(bad.outcome, "fail", JSON.stringify(bad));
      const other = await decide(sibling, broken);
      assert.equal(other.outcome, "pass", JSON.stringify(other));
    } finally {
      await Promise.all([clean.close(), broken.close()]);
    }
  });
}

test("a product that never answers HTTP 429 leaves the rate-limit refusal not exercised, not passed", async () => {
  const unlimited = await startResourceStandIn();
  try {
    for (const id of records) {
      const result = await decideTyped(id, unlimited);
      assert.equal(result.outcome, "not-run", JSON.stringify(result));
    }
  } finally {
    await unlimited.close();
  }
});

const storageSiblings = {
  "8.L2419a": "8.L2432a",
  "8.L2420b": "RS-32b",
  "RS-32b": "8.L2420b",
  "8.L2427a": "7.10-3",
  "8.L2430a": "8.L2432a",
  "8.L2432a": "8.L2430a",
  "7.10-3": "8.L2427a",
} as const;

for (const [id, sibling] of Object.entries(storageSiblings) as [keyof typeof storageSiblings, string][]) {
  test(`${id}: the correlated target condition and refusal distinguish the seeded behavior`, async (t) => {
    const clean = await startResourceStandIn();
    t.after(clean.close);
    const broken = await startResourceStandIn(undefined, undefined, { failureFault: id });
    t.after(broken.close);
    const good = await decide(id, clean);
    assert.equal(good.outcome, "pass", JSON.stringify(good));
    const bad = await decide(id, broken);
    assert.equal(bad.outcome, "fail", JSON.stringify(bad));
    const other = await decide(sibling, broken);
    assert.equal(other.outcome, "pass", JSON.stringify(other));

    const { openFailureProbe: _open, ...withoutControl } = clean;
    const missing = await decide(id, withoutControl);
    assert.equal(legacyOutcomeName(missing.outcome), "not-verified");
    if (missing.outcome === "not-verified") {
      assert.equal(missing.cause, "target");
      assert.ok(missing.missingInput.includes("openFailureProbe"));
    }
  });
}

test("an HTTP 500 without the matching storage fault trace leaves the error envelope unverified", async (t) => {
  const clean = await startResourceStandIn();
  t.after(clean.close);
  const open = clean.openFailureProbe;
  assert.ok(open);
  const noTrace: ResourcesFamily = {
    ...clean,
    async openFailureProbe(kind) {
      const fixture = await open(kind);
      return { ...fixture, traceFor: async () => null };
    },
  };
  const result = await decide("8.L2432a", noTrace);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  if (result.outcome === "not-verified") {
    assert.equal(result.cause, "target");
    assert.ok(result.missingInput.includes("Request-Id-correlated internal-fault trace"));
  }
});

for (const [id, coreLine, prohibition] of [
  ["8.L2421a", 2421, /2239 reject client expansion/u],
  ["8.L2423a", 2423, /2234 reject client predicate filters/u],
] as const) {
  test(`${id}: the trigger is inapplicable on the verified Core 0.1 contract`, async (t) => {
    const clean = await startResourceStandIn();
    t.after(clean.close);
    const result = await decide(id, clean);
    assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
    if (result.outcome === "not-applicable") {
      assert.equal(result.condition.coreLine, coreLine);
      assert.ok(result.evidence.some(({ observation }) => prohibition.test(observation)));
    }

    // A grant control that throws is the adapter's error, not a missing input.
    const absent = await decideTyped(id, {
      ...clean,
      grant: () => Promise.reject(new Error("Fixture has no client grant.")),
    });
    assert.equal(absent.outcome, "error");
    if (absent.outcome === "error") {
      assert.equal(absent.reason.code, "adapter-error");
      assert.ok(absent.reason.text.includes("grant threw"), absent.reason.text);
    }
  });
}
