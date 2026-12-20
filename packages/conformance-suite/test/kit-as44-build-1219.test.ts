import assert from "node:assert/strict";
import { test } from "node:test";
import { measureAnsweringBuild } from "../src/harness/answering-build.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { healthAndBuild } from "../src/targets/http-target.ts";
import { boundToBuild } from "../src/tests/lifecycle-revocation.ts";

function run(product?: unknown): KitRun {
  return { bases: {}, secrets: {}, parameters: { subject: { pins: product === undefined ? {} : { product } } } } as unknown as KitRun;
}

test("a present product pin must be a full lowercase commit", () => {
  for (const product of [null, 42, "", "a".repeat(39), "A".repeat(40), "a".repeat(40) + "-dirty"]) {
    assert.throws(() => healthAndBuild(run(product)), /subject\.pins\.product.*40 or 64 lowercase hexadecimal/);
  }
  for (const product of ["a".repeat(40), "b".repeat(64)]) {
    assert.deepEqual(healthAndBuild(run(product)).declaredBuild, { commit: product, dirty: false });
  }
  assert.equal(healthAndBuild(run()).declaredBuild, undefined);
});

test("the Personal Server kit measures the responding build on product health, not OAuth metadata", async () => {
  const hold = "https://personal-server.example.invalid";
  const commit = "a".repeat(40);
  const fixture = run(commit);
  const addresses = { health: "{rs}/health" };
  const kit: KitRun = { ...fixture, bases: { rs: hold }, parameters: { ...fixture.parameters, addresses } };
  const { healthUrl, declaredBuild } = healthAndBuild(kit);
  assert.equal(healthUrl, `${hold}/health`);
  const observed = await measureAnsweringBuild(healthUrl, declaredBuild, async (url) =>
    Response.json(String(url) === `${hold}/health` ? { build: { commit, dirty: false, source: "embedded" } } : {})
  );
  assert.equal(observed.comparison.kind, "equal");
  const notMeasured = await measureAnsweringBuild(healthUrl, declaredBuild, async () =>
    Response.json({ build: { commit, dirty: false, source: "launcher" } })
  );
  assert.equal(notMeasured.comparison.kind, "launcher-declared");
});

test("the AS-44 sibling's top-level pass is bound to the declared build too", () => {
  assert.equal(boundToBuild({ outcome: "pass", evidence: [] }, { comparison: { kind: "absent", why: "No declared build." } }).outcome, "not-run");
});
