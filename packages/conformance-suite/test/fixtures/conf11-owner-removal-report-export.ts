// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  MinimumCollectionReceipt,
  OwnerRemovalReceipt,
} from "../../src/harness/collection-removal-receipts.ts";

const fixtureDigest = (digit: string) => digit.repeat(64);
const scope = {
  build: "disposable-owner-removal-report",
  sourceDigest: fixtureDigest("1"),
  streamDigest: fixtureDigest("2"),
  ownerScopeDigest: fixtureDigest("3"),
};
const target = {
  ...scope,
  recordDigest: fixtureDigest("4"),
  controlDigest: fixtureDigest("5"),
  instanceDigest: fixtureDigest("6"),
  queryDigest: fixtureDigest("7"),
};
const minimumDigest = fixtureDigest("8");
const requestDigest = fixtureDigest("9");

function collectionArm(phase: "not-complete" | "complete", order: number) {
  return {
    owner: { ...scope, alias: `${phase}-owner`, order, complete: true, provenance: "owner-list-readback", liveCount: 0 },
    declaration: { ...scope, alias: `${phase}-declaration`, order: order + 1, complete: true,
      provenance: "independent-collection-declaration", state: phase },
    approval: { ...scope, alias: `${phase}-approval`, order: order + 2, complete: true,
      provenance: "observed-authorization-approval", requestDigest, minimumDigest,
      outcome: "issued", grantedMinimumDigest: minimumDigest },
  } as const;
}

function removalArm(cause: "deleted" | "left_query", order: number) {
  const at = (leg: string, step: number) => ({ ...target, alias: `${cause}-${leg}`, order: order + step, complete: true });
  return {
    before: { ...at("query-before", 0), provenance: "owner-query-readback", recordDigests: [target.recordDigest, target.controlDigest] },
    action: { ...at("independent-reason", 1), provenance: "independent-owner-change", cause, accepted: true },
    after: { ...at("query-after", 2), provenance: "owner-query-readback", recordDigests: [target.controlDigest] },
    store: { ...at("live-store", 3), provenance: "authoritative-live-store-readback", access: "outside-product-read-only",
      recordDigests: cause === "left_query" ? [target.recordDigest, target.controlDigest] : [target.controlDigest] },
    tombstones: { ...at("owner-tombstone", 4), provenance: "ordinary-owner-tombstone-readback", rows: [{
      object: "record", id: target.recordDigest, stream: target.streamDigest, instance_id: target.instanceDigest,
      deleted: true, removal: cause,
      ...(cause === "deleted" ? { deleted_at: "2035-01-01T00:00:00Z", emitted_at: "2035-01-01T00:00:01Z" } : {}),
    }] },
  } as const;
}

const collection = {
  provenance: "independent-authorized-capture",
  before: collectionArm("not-complete", 1),
  after: collectionArm("complete", 4),
} satisfies MinimumCollectionReceipt;

const removal = {
  provenance: "independent-authorized-capture",
  deleted: removalArm("deleted", 11),
  leftQuery: removalArm("left_query", 21),
} satisfies OwnerRemovalReceipt;

// These are explicitly fictional assertions, not signed evidence. Their distinct provenance and
// same-target binding must survive the fixture export, but no real assessment input is supplied by them.
const separateAssertions = {
  retention: { kind: "fixture-retention-assertion", recorder: "fixture-retention-recorder",
    receipt: "fixture-retention-statement", binding: target },
  permanence: { kind: "fixture-permanence-assertion", recorder: "fixture-permanence-recorder",
    receipt: "fixture-permanence-statement", binding: target },
} as const;

export interface OwnerRemovalReportFixture {
  readonly scope: "synthetic-report-input";
  readonly collection: MinimumCollectionReceipt | undefined;
  readonly removal: OwnerRemovalReceipt | undefined;
  readonly separateAssertions: typeof separateAssertions;
}

const exportBytes = JSON.stringify({
  scope: "synthetic-report-input",
  collection,
  removal,
  separateAssertions,
} satisfies OwnerRemovalReportFixture);

/** Decode only this immutable, test-owned literal; there is no file, provider, or report ingestion API. */
export function ownerRemovalExport(): OwnerRemovalReportFixture {
  return JSON.parse(exportBytes) as OwnerRemovalReportFixture;
}
