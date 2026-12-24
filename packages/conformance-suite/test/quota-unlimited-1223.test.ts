// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { openStandInOwnerLifecycle } from "../src/harness/standins/owner-lifecycle-adapter.ts";
import { lifecycleQueriesUnlimited } from "../src/tests/owner-lifecycle-authority.ts";

type Open = Parameters<typeof lifecycleQueriesUnlimited>[0];

test("an owner quota control excludes the unlimited observation and closes the fixture", async () => {
  let closed = 0;
  let controlCalls = 0;
  const open = (async () => ({
    ownerHistory: {
      enableQueryLimit: async () => {
        controlCalls += 1;
        assert.fail("the preflight must not call the quota control");
      },
    },
    close: async () => {
      closed += 1;
    },
  })) as unknown as Open;

  assert.equal(await lifecycleQueriesUnlimited(open), undefined);
  assert.equal(controlCalls, 0);
  assert.equal(closed, 1);
});

test("missing owner history is not an unlimited observation and closes the fixture", async () => {
  let closed = 0;
  const open = (async () => ({
    close: async () => {
      closed += 1;
    },
  })) as unknown as Open;
  assert.equal(await lifecycleQueriesUnlimited(open), undefined);
  assert.equal(closed, 1);
});

/** The stand-in admits every query until its own limit is on; a kit without a control for it hands none over. */
const withoutControl = (limited: boolean, queryLimitAbsent?: string): Open => async () => {
  const fixture = await openStandInOwnerLifecycle(startClientFixture, undefined, { queriesPerInterval: 5 });
  assert.ok(fixture.ownerHistory);
  const { enableQueryLimit, ...ordinary } = fixture.ownerHistory;
  if (limited) {
    await enableQueryLimit?.();
  }
  return { ...fixture, ownerHistory: { ...ordinary, ...(queryLimitAbsent && { queryLimitAbsent }) } };
};

test("a whole burst admitted shows no limit only where the kit states there is none", async () => {
  const undeclared = await lifecycleQueriesUnlimited(withoutControl(false));
  assert.equal(undeclared?.outcome, "not-run", JSON.stringify(undeclared));
  assert.match(JSON.stringify(undeclared), /500 queries of one grant by one client.*absentCapabilities\.lifecycle-query-limit/u);
  assert.match(JSON.stringify(undeclared), /ownerHistory\.enableQueryLimit/u);

  const stated = await lifecycleQueriesUnlimited(withoutControl(false, "docs/limits.md: lifecycle queries are not limited"));
  assert.equal(stated?.outcome, "not-applicable");
  assert.match(JSON.stringify(stated), /500 queries of one grant by one client.*none with HTTP 429/u);
  assert.match(JSON.stringify(stated), /docs\/limits\.md/u);

  // A statement the server contradicts excuses nothing.
  assert.equal(await lifecycleQueriesUnlimited(withoutControl(true, "docs/limits.md: none")), undefined);
});

test("a server that limits the burst is left to the case that measures its limit", async () => {
  assert.equal(await lifecycleQueriesUnlimited(withoutControl(true)), undefined);
});
