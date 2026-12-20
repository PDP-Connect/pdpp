// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Blob cases need a positive control: a product that refuses every blob read with an instance selector gives them none.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Exchange } from "./fixtures/edit-proxy.ts";
import { behind } from "./fixtures/resource-front.ts";

const refusesInstanceOnBlobs = {
  answer: (exchange: Exchange) =>
    exchange.url.pathname.includes("/blobs/") && exchange.url.searchParams.has("instance_id")
      ? {
          status: 400,
          headers: { "content-type": "application/json" },
          body: '{"error":{"code":"invalid_request","type":"invalid_request_error","message":"unsupported parameter","param":"instance_id"}}',
        }
      : undefined,
};

const outcomeOf = async (caseId: string, front: typeof refusesInstanceOnBlobs | { answer: () => undefined }) => {
  const probe = RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(probe, `${caseId} is registered`);
  let outcome: string | undefined;
  await behind(front, async (family) => {
    outcome = (await runFamilyAssertions(probe, { families: { resources: family } })).find(
      (item) => item.caseId === caseId
    )?.outcome;
  });
  return outcome;
};

test("a product that refuses the instance selector on blob reads leaves the blob cases without a control, not failed", async () => {
  assert.equal(await outcomeOf("8.L2356b/blob-authorization-is-rechecked-after-removal", refusesInstanceOnBlobs), "inconclusive");
  assert.equal(await outcomeOf("8.L2359a/blob-reference-respects-frozen-record-filter", refusesInstanceOnBlobs), "inconclusive");
});

test("the same blob cases are decided when the product serves the control", async () => {
  const untouched = { answer: () => undefined };
  assert.equal(await outcomeOf("8.L2356b/blob-authorization-is-rechecked-after-removal", untouched), "pass");
  assert.equal(await outcomeOf("8.L2359a/blob-reference-respects-frozen-record-filter", untouched), "pass");
});
