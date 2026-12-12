// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const MISSING_INVENTORY = /inventory of client-visible transaction-status channels/u;
const MISSING_STATUS = /"status timeline" \(target\)/u;
const MISSING_NOTICE = /"completion notice" \(suite\)/u;
const MISSING_PENDING = /owner review was pending for "status timeline"/u;
const COMPLETION_NOTICE = /"completion notice"/u;
const RAW_DIFFERENCE = /different transaction-status samples were owner-dependent for "status timeline"/u;
const DISCLOSURE = /"status timeline" released the owner's unapproved diagnostic/u;
const RAW_SAMPLE = /sample-one|sample-two|selected data is unavailable/u;

// The honest stand-in already gives this synthetic explanation only in the authenticated owner review.
const ownerDiagnostic = "The selected data is unavailable under this owner's connection.";

const channels = [
  { name: "status timeline", missingObservationOwner: "target" },
  { name: "completion notice", missingObservationOwner: "suite" },
] as const;
const inventory = { source: "Synthetic route inventory", channels };
interface Inventory {
  readonly channels: readonly (typeof channels)[number][];
  readonly source: string;
}
interface PendingCapture {
  readonly samples: readonly unknown[];
  readonly whileReviewPending: { readonly phase: "review-pending"; readonly samples: readonly unknown[] };
}
type Sample = PendingCapture | readonly unknown[] | null;
type RecordedRead = readonly [before: Sample, after: Sample];

const matched = [["sample-one"], ["sample-two"]] as const;
const allMatched = [matched, matched, matched, matched];

function finishedCapture(during: readonly unknown[] = ["sample-pending"]): PendingCapture {
  return { samples: matched[1], whileReviewPending: { phase: "review-pending", samples: during } };
}
const fullRead: RecordedRead = [matched[0], finishedCapture()];
const fullEntry = [fullRead, fullRead, fullRead, fullRead];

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
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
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

test("AS-57b needs explicit pending-review observations on every channel for direct and pushed trials", async () => {
  const full = [...fullEntry, ...fullEntry];
  const complete = await assess(inventory, { "status timeline": full, "completion notice": full }, true);
  assert.equal(complete.status.outcome, "pass");

  // An ordinary before-/after-review trace does not establish that this variant was sampled during review.
  const noPendingLast = [...full.slice(0, -1), matched];
  const partial = await assess(inventory, { "status timeline": noPendingLast, "completion notice": full }, true);
  assert.ok(partial.status.outcome === "not-verified", JSON.stringify(partial.status));
  assert.equal(partial.status.cause, "suite");
  assert.match(partial.status.missingInput, MISSING_PENDING);
});

test("AS-57b does not infer pending-review observations from equal raw samples", async () => {
  const { differential, status } = await assess(inventory, {
    "status timeline": allMatched,
    "completion notice": allMatched,
  });
  assert.equal(differential.outcome, "pass");
  assert.ok(status.outcome === "not-verified", JSON.stringify(status));
  assert.equal(status.cause, "suite");
  assert.match(status.missingInput, MISSING_PENDING);
  assert.match(status.missingInput, COMPLETION_NOTICE);
});

test("AS-57b cannot pass if a declared channel captured no observations while review was pending", async () => {
  const incomplete: RecordedRead = [matched[0], finishedCapture([])];
  const { status } = await assess(inventory, {
    "status timeline": [fullRead, fullRead, fullRead, incomplete],
    "completion notice": fullEntry,
  });
  assert.ok(status.outcome === "not-verified", JSON.stringify(status));
  assert.equal(status.cause, "suite");
  assert.match(status.missingInput, MISSING_PENDING);
});

for (const phase of ["before-review", "review-pending", "after-review"] as const) {
  test(`AS-57b leaves a raw status-only difference ${phase} Not verified, owned by the suite`, async () => {
    const changes: Record<typeof phase, RecordedRead> = {
      "before-review": [matched[1], finishedCapture()],
      "review-pending": [matched[0], finishedCapture(["sample-two"])],
      "after-review": [matched[0], { ...finishedCapture(), samples: matched[0] }],
    };
    const changed = changes[phase];
    const { differential, status } = await assess(inventory, {
      "status timeline": [fullRead, fullRead, fullRead, changed],
    });
    assert.equal(differential.outcome, "pass");
    assert.ok(status.outcome === "not-verified", JSON.stringify(status));
    assert.equal(status.cause, "suite");
    assert.match(status.missingInput, RAW_DIFFERENCE);
    assert.doesNotMatch(JSON.stringify(status), RAW_SAMPLE);
  });
}

for (const phase of ["review-pending", "after-review"] as const) {
  test(`AS-57b fails a recorded owner-only diagnostic ${phase} despite another channel being unobserved`, async () => {
    // Only the inert observation changes. The stand-in's public refusal and owner review stay unchanged.
    const observed = [{ text: ownerDiagnostic }];
    const diagnostic: RecordedRead = [matched[0], phase === "review-pending" ? finishedCapture(observed) : observed];
    const { differential, status } = await assess(inventory, {
      "status timeline": [fullRead, fullRead, fullRead, diagnostic],
    });
    assert.equal(differential.outcome, "pass");
    assert.ok(status.outcome === "fail", JSON.stringify(status));
    assert.match(status.detail, DISCLOSURE);
    assert.doesNotMatch(JSON.stringify(status), RAW_SAMPLE);
  });
}

test("AS-57b does not mistake an opaque structure key for a displayed diagnostic", async () => {
  const raw: RecordedRead = [matched[0], finishedCapture([{ [ownerDiagnostic]: "sample-two" }])];
  const { status } = await assess(inventory, {
    "status timeline": [fullRead, fullRead, fullRead, raw],
    "completion notice": fullEntry,
  });
  assert.ok(status.outcome === "not-verified", JSON.stringify(status));
  assert.equal(status.cause, "suite");
  assert.match(status.missingInput, RAW_DIFFERENCE);
  assert.doesNotMatch(JSON.stringify(status), RAW_SAMPLE);
});
