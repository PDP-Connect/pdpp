// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DisclosureCapture } from "../src/harness/held-data-deployment.ts";
import { exactCapturedDelivery } from "../src/tests/independent-recipient.ts";

const permitted = { recipient: "independent", surface: "record", payload: ["required"] } as const;
const expected = ["independent", "record", "required"] as const;
const earlier = { recipient: "owner", surface: "summary", payload: ["historical"] } as const;
const baseline = { outbound: [earlier], sinks: [earlier] };
const complete = { outbound: [earlier, permitted], sinks: [permitted, earlier] };

test("O10 accepts the exact observed legal delivery, disregarding unchanged earlier items", () => {
  assert.equal(exactCapturedDelivery(baseline, complete, expected), true);
  assert.equal(exactCapturedDelivery(baseline, baseline), true);
  assert.equal(exactCapturedDelivery(baseline, { ...complete, sinks: baseline.sinks }, expected), false);
  assert.equal(exactCapturedDelivery(baseline, { ...complete, sinks: [...complete.sinks, permitted] }, expected), false);
});

test("O10 rejects an additional payload item on another observed recipient or surface", () => {
  const additional: DisclosureCapture[] = [
    { recipient: "owner", surface: "record", payload: ["unaffected"] },
    { recipient: "independent", surface: "summary", payload: ["unaffected"] },
    { ...earlier, payload: [...earlier.payload, "unaffected"] },
  ];
  for (const capture of additional) {
    const outward = { ...complete, outbound: [permitted, capture] };
    const sinkOnly = { ...complete, sinks: [permitted, capture] };
    assert.equal(exactCapturedDelivery(baseline, outward, expected), false);
    assert.equal(exactCapturedDelivery(baseline, sinkOnly, expected), false);
    assert.equal(exactCapturedDelivery(baseline, { ...baseline, sinks: [capture] }), false);
  }
});
