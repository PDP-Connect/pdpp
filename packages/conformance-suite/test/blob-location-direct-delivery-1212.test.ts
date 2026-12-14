// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2372-2373: a blob redirect (HTTP 302) carries a Location pointing to a signed URL. A target with no separated
// redirect fixture is still read: its ordinary authorized blob read answering 200 with no Location is the observation
// that leaves 8.L2373a Not applicable under the record's own condition, with the sample stated. Core defines no place
// where a resource server advertises redirect delivery. A target that offers the redirect fixture is judged by it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { SIGNED_REDIRECT_CASES } from "../src/tests/resource-family-signed-redirect.ts";
import { behind } from "./fixtures/resource-front.ts";

const signature = SIGNED_REDIRECT_CASES.find(({ caseId }) =>
  caseId.endsWith("/blob-location-verifies-with-storage-authority")
);
assert.ok(signature);

const run = (family: ResourcesFamily) => {
  assert.ok(signature);
  return runFamilyAssertions(signature, { families: { resources: family } });
};

test("8.L2373a is Not applicable on an observed direct 200 when no redirect fixture is offered", async () => {
  await behind({}, async ({ openSeparatedResources: _fixture, ...family }) => {
    const [outcome] = await run(family);
    assert.equal(outcome?.outcome, "not-applicable", JSON.stringify(outcome));
    if (outcome?.outcome !== "not-applicable") return;
    assert.deepEqual(outcome.condition, { coreLine: 2372, condition: "Redirect response (HTTP 302)" });
    assert.match(outcome.evidence[0].source, /One authorized GET of the fixture blob/u);
    assert.match(outcome.evidence[0].observation, /HTTP 200 .*no Location header/u);
  });
});

test("a target that offers the redirect fixture is judged by it, never by the ordinary read", async () => {
  await behind({}, async (family) => {
    const [outcome] = await run(family);
    assert.equal(outcome?.outcome, "pass", JSON.stringify(outcome));
  });
});
