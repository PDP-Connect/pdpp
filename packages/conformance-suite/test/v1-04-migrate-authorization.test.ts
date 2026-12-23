// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { DATA_ACCESS } from "../src/harness/client-selection.ts";
import { v1MetadataFixture } from "../src/harness/standins/v1-04-migrate-authorization.ts";
import { V1_04_AUTHORIZATION_CASES } from "../src/tests/v1-04-migrate-authorization.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const [candidate] = V1_04_AUTHORIZATION_CASES;
assert.ok(candidate);

test("8.4-1 scores the metadata member without inferring a rejection policy", async () => {
  assert.deepEqual(
    candidate.requirements.map(({ id }) => id),
    ["8.4-1"]
  );
  const verdict = async (response: Response) =>
    (await runLegacyFamilyCase(candidate, { families: { authorization: v1MetadataFixture(response) } })).outcome;
  assert.equal(await verdict(Response.json({ authorization_details_types_supported: [DATA_ACCESS] })), "pass");
  assert.equal(await verdict(Response.json({ authorization_details_types_supported: DATA_ACCESS })), "fail");
  assert.equal(await verdict(Response.json({})), "fail");
  assert.equal(await verdict(new Response("unavailable", { status: 503 })), "not-verified");
  assert.equal(await verdict(new Response("not JSON")), "not-verified");
});
