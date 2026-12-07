// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createHeldDataDeployment } from "../src/harness/standins/held-data-deployment.ts";
import { DAY, record, T0 } from "../src/tests/held-data.ts";

// A zero or negative Retry-After must not stall the controlled clock. The
// loop in advanceTo only ends when the next attempt moves past the target
// time, so each wait must be positive. A hang fails the test by timeout.
for (const retryAfterMs of [0, -1, -DAY, Number.NaN]) {
  test(`a Retry-After of ${retryAfterMs} ms does not hang the controlled clock`, { timeout: 20_000 }, async () => {
    const fixture = await createHeldDataDeployment().open({ now: T0 });
    assert.ok(fixture);
    const input = record("fixture-backoff");
    await fixture.acquire(input);
    await fixture.setLifecycle({ retryAfterMs });
    await fixture.forceQuery(input.grant);
    const before = (await fixture.observe()).attempts.length;
    await fixture.advanceTo(T0 + 60_000);
    const attempts = (await fixture.observe()).attempts.length - before;
    assert.ok(attempts <= 60_000, `attempts ${attempts}`);
  });
}
