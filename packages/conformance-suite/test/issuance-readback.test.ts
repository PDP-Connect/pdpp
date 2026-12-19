// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { pairedIssuanceReads } from "../src/harness/families/issuance-readback.ts";

it("retains both observed listings and does not erase an unexpected issuance", async () => {
  const before = { body: { grants: [] as string[] } };
  const after = { body: { grants: ["synthetic newly issued grant"] } };
  let reads = 0;
  const evidence = await pairedIssuanceReads(before, async () => {
    reads++;
    return after;
  });
  assert.equal(reads, 1);
  assert.equal(evidence.issuanceReads?.before, before);
  assert.equal(evidence.issuanceReads?.after, after);
});

it("does not synthesize issuance evidence from an absent or incomplete observation", async () => {
  const before = { body: { grants: [] } };
  let reads = 0;
  assert.deepEqual(await pairedIssuanceReads(undefined, async () => { reads++; return before; }), {});
  assert.equal(reads, 0);
  assert.deepEqual(await pairedIssuanceReads(before, async () => undefined), {});
});
