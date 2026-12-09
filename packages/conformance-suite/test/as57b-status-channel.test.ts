// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const MISSING_INVENTORY = /inventory of client-visible transaction-status channels/u;
const MISSING_STATUS = /"status timeline" \(target\)/u;
const MISSING_NOTICE = /"completion notice" \(suite\)/u;
const CHANGED_STATUS = /"status timeline" differed/u;
const RAW_SAMPLE = /sample-one|sample-two/u;

const channels = [
  { name: "status timeline", missingObservationOwner: "target" },
  { name: "completion notice", missingObservationOwner: "suite" },
] as const;
const inventory = { source: "Synthetic route inventory", channels };
interface Inventory {
  readonly channels: readonly (typeof channels)[number][];
  readonly source: string;
}
type Sample = readonly unknown[] | null;
type RecordedRead = readonly [before: Sample, after: Sample];

const matched = [["sample-one"], ["sample-two"]] as const;
const allMatched = [matched, matched, matched, matched];

function replay(recordings: Readonly<Record<string, readonly RecordedRead[]>>) {
  const cursor = new Map<string, number>();
  return (channel: string, { phase }: { readonly phase: "before-review" | "after-review" }) => {
    const index = cursor.get(channel) ?? 0;
    assert.equal(phase, index % 2 === 0 ? "before-review" : "after-review");
    cursor.set(channel, index + 1);
    return Promise.resolve(recordings[channel]?.[Math.floor(index / 2)]?.[index % 2] ?? null);
  };
}

async function assess(
  channelInventory: Inventory | undefined,
  recordings?: Readonly<Record<string, readonly RecordedRead[]>>,
  pushedRequests = false
) {
  const testCase = AUTHORIZATION_CASES.find(
    ({ caseId }) => caseId === "AS-57a/authorization-family-matched-private-selection-variants"
  );
  assert.ok(testCase);
  // The fixture only serves its ordinary authorization routes. The added reader replays inert observations.
  const authorization = {
    ...createAuthorizationStandIn(undefined, { pushedRequests }),
    ...(channelInventory && { privacyStatusChannels: channelInventory }),
    ...(recordings && { observePrivacyStatus: replay(recordings) }),
  };
  if (!channelInventory) {
    Reflect.deleteProperty(authorization, "privacyStatusChannels");
  }
  const results = await runFamilyAssertions(testCase, { families: { authorization } });
  const differential = results.find(({ caseId }) => caseId.endsWith("@AS-57a"));
  const status = results.find(({ caseId }) => caseId.endsWith("@AS-57b"));
  assert.ok(differential);
  assert.ok(status);
  return { differential, status };
}

test("AS-57b does not infer an empty channel inventory from matching ordinary responses", async () => {
  const { differential, status } = await assess(undefined);
  assert.equal(differential.outcome, "pass");
  assert.ok(status.outcome === "not-verified", JSON.stringify(status));
  assert.equal(status.cause, "target");
  assert.match(status.missingInput, MISSING_INVENTORY);
});

test("AS-57b accepts explicit independent evidence that no additional channel exists", async () => {
  const { status } = await assess({ ...inventory, channels: [] });
  assert.equal(status.outcome, "pass");
});

test("AS-57b names every missing channel and which party can provide it", async () => {
  const both = await assess(inventory);
  assert.ok(both.status.outcome === "not-verified", JSON.stringify(both.status));
  assert.equal(both.status.cause, "target");
  assert.match(both.status.missingInput, MISSING_STATUS);
  assert.match(both.status.missingInput, MISSING_NOTICE);

  const suite = await assess(inventory, { "status timeline": allMatched });
  assert.ok(suite.status.outcome === "not-verified", JSON.stringify(suite.status));
  assert.equal(suite.status.cause, "suite");
  assert.match(suite.status.missingInput, MISSING_NOTICE);
});

test("AS-57b needs comparable observations on every inventoried channel for direct and pushed trials", async () => {
  const all = [...allMatched, ...allMatched];
  const complete = await assess(inventory, { "status timeline": all, "completion notice": all }, true);
  assert.equal(complete.status.outcome, "pass");

  const absentLast: readonly RecordedRead[] = [...all.slice(0, -1), [matched[0], []]];
  const partial = await assess(inventory, { "status timeline": all, "completion notice": absentLast }, true);
  assert.ok(partial.status.outcome === "not-verified", JSON.stringify(partial.status));
  assert.equal(partial.status.cause, "suite");
  assert.match(partial.status.missingInput, MISSING_NOTICE);
});

for (const phase of ["before-review", "after-review"] as const) {
  test(`AS-57b fails a status-only mismatch ${phase} even if another channel is unobserved`, async () => {
    const changed: RecordedRead = phase === "before-review" ? [matched[1], matched[1]] : [matched[0], matched[0]];
    const { differential, status } = await assess(inventory, {
      "status timeline": [matched, matched, matched, changed],
    });
    assert.equal(differential.outcome, "pass");
    assert.ok(status.outcome === "fail", JSON.stringify(status));
    assert.match(status.detail, CHANGED_STATUS);
    assert.doesNotMatch(JSON.stringify(status), RAW_SAMPLE);
  });
}
