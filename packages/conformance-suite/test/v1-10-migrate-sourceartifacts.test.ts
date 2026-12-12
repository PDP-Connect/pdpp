// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { v1PublishedPresets } from "../src/harness/standins/v1-10-migrate-sourceartifacts.ts";
import { V1_10_SOURCE_ARTIFACT_CASES } from "../src/tests/v1-10-migrate-sourceartifacts.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const [candidate] = V1_10_SOURCE_ARTIFACT_CASES;
assert.ok(candidate);
const a = { name: "items" };
const b = { name: "archives" };

test("6.17-1 is not applicable when the published declaration omits selection presets", async () => {
  const declaration = { streams: [a] };
  const result = await runFamilyCase(candidate, {
    families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration } },
  });
  assert.equal(result.outcome, "not-applicable");
  assert.equal(result.condition.coreLine, 1318);
});

test("6.17-1 judges observed duplicates independently within each preset", async () => {
  assert.deepEqual(
    candidate.requirements.map(({ id }) => id),
    ["6.17-1"]
  );
  const verdict = async (...streams: unknown[]) =>
    (await runLegacyFamilyCase(candidate, { families: { sourceArtifacts: v1PublishedPresets(...streams) } })).outcome;
  assert.equal(await verdict([a, b], [a]), "pass");
  assert.equal(await verdict([a, a]), "fail");
  assert.equal(await verdict(undefined, [a, a]), "fail");
  assert.equal(await verdict([a, {}]), "not-verified");
  assert.equal(await verdict(), "not-verified");
});
