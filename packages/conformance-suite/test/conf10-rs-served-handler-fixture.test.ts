// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ReleaseContractReceipt } from "../src/harness/release-contract-receipt.ts";
import {
  fixtureReleaseContractDigest,
  joinSyntheticReleaseRoute,
  type SyntheticHandlerInventory,
  type SyntheticHandlerObservation,
} from "../src/harness/served-handler-fixture.ts";

const releaseDigest = "1".repeat(64);
const core = { digest: "a".repeat(64), version: "0.1", compatibleWithCore01: true };
const next = { digest: "b".repeat(64), version: "1.0", compatibleWithCore01: false };
const sameContractOtherHandler = "c".repeat(64);
const handlerDigest = "d".repeat(64);
const supported = { requestAlias: "fixture-original", requestedVersion: "0.1", originalContractDigest: core.digest };
const unsupported = { requestAlias: "fixture-unsupported", requestedVersion: "2.0", originalContractDigest: null };
// Each ID denotes a separate fictional evidence origin, not a signed release or product capture.
const supportedRequest = { requestAlias: "fixture-original", requestId: "fixture-wire-original", requestedVersion: "0.1" };
const unsupportedRequest = { requestAlias: "fixture-unsupported", requestId: "fixture-wire-unsupported", requestedVersion: "2.0" };
const receipt = {
  provenance: "independently-observed-release", releaseDigest, observationId: "fixture-served-contracts",
  inventoryComplete: true, served: [core, next],
  approved: {
    provenance: "release-owner-approved-inventory", releaseDigest, approvalId: "fixture-owner-approval",
    inventoryComplete: true, contracts: [core, next], routes: [supported, unsupported],
  },
  routing: [
    { ...supported, provenance: "independent-router-capture", complete: true, releaseDigest,
      requestId: "fixture-wire-original", observationId: "fixture-contract-router", attempts: [core.digest] },
    { ...unsupported, provenance: "independent-router-capture", complete: true, releaseDigest,
      requestId: "fixture-wire-unsupported", observationId: "fixture-empty-contract-router", attempts: [] },
  ],
} as const satisfies ReleaseContractReceipt;

const manifest = fixtureReleaseContractDigest(receipt);
const route = { requestAlias: supported.requestAlias, version: core.version, contractDigest: core.digest, handlerDigest };
const inventory = {
  source: "synthetic-served-handler-inventory", observationId: "fixture-served-handlers", releaseDigest, releaseContractDigest: manifest,
  complete: true, handlers: [route],
} as const satisfies SyntheticHandlerInventory;
const capture = {
  source: "synthetic-independent-router-observation", observationId: "fixture-handler-router", requestId: "fixture-wire-original", releaseDigest, releaseContractDigest: manifest,
  requestAlias: supported.requestAlias, requestedVersion: supported.requestedVersion, complete: true, attempts: [route],
} as const satisfies SyntheticHandlerObservation;

test("independent exact-release fixture maps the same version to the original handler", () => {
  const result = joinSyntheticReleaseRoute(receipt, inventory, capture, supportedRequest);
  assert.deepEqual(result, { scope: "synthetic-only", inventory: "fixture-consistent", routing: "fixture-consistent" });
  assert.equal(fixtureReleaseContractDigest({ ...receipt, approved: { ...receipt.approved, contracts: [next, core] } }), manifest);
  assert.notEqual(fixtureReleaseContractDigest({ ...receipt, approved: { ...receipt.approved, contracts: [next, { ...core, version: "0.2" }] } }), manifest);
});

test("a valid receipt and expected header cannot replace the handler inventory or original capture", () => {
  assert.equal(joinSyntheticReleaseRoute(receipt, undefined, capture, supportedRequest).inventory, "not-run");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, undefined, supportedRequest).routing, "not-run");
  const headerOnly = { header: "0.1", ...capture, attempts: undefined } as unknown as SyntheticHandlerObservation;
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, headerOnly, supportedRequest).routing, "not-run");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, attempts: [], complete: false }, supportedRequest).routing, "not-run");
  assert.equal(joinSyntheticReleaseRoute({ ...receipt, routing: [] }, inventory, capture, supportedRequest).routing, "not-run");
});

test("stale, mismatched and incomplete scoped evidence cannot establish the route", () => {
  for (const wrong of [{ releaseDigest: "0".repeat(64) }, { releaseContractDigest: "0".repeat(64) }, { complete: false }]) {
    assert.equal(joinSyntheticReleaseRoute(receipt, { ...inventory, ...wrong }, capture, supportedRequest).inventory, "not-run");
    assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, ...wrong }, supportedRequest).routing, "not-run");
  }
  assert.equal(joinSyntheticReleaseRoute(receipt, { ...inventory, handlers: [] }, capture, supportedRequest).inventory, "not-run");
  assert.equal(joinSyntheticReleaseRoute(receipt, { ...inventory, handlers: [route, route] }, capture, supportedRequest).inventory, "not-run");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, requestAlias: "fixture-sibling" }, supportedRequest).routing, "not-run");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, requestedVersion: "1.0" }, supportedRequest).routing, "not-run");
});

test("a second handler or effective version fails even though the contract digest agrees", () => {
  for (const attempt of [
    { ...route, handlerDigest: sameContractOtherHandler },
    { ...route, version: "1.0" },
    { ...route, requestAlias: "fixture-sibling" },
  ]) {
    assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, attempts: [attempt] }, supportedRequest).routing, "fixture-conflict");
  }
  const duplicateDigestCapture = { ...receipt, routing: [{ ...receipt.routing[0], attempts: [core.digest, core.digest] }] };
  assert.equal(joinSyntheticReleaseRoute(duplicateDigestCapture, inventory, {
    ...capture, attempts: [route, { ...route, handlerDigest: sameContractOtherHandler }],
  }, supportedRequest).routing, "fixture-conflict");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, {
    ...capture, attempts: [{ ...route, contractDigest: next.digest }],
  }, supportedRequest).routing, "not-run");
});

test("an incompatible served binding is distinct from a missing mapping", () => {
  const wrong = { ...inventory, handlers: [{ ...route, contractDigest: next.digest }] };
  assert.equal(joinSyntheticReleaseRoute(receipt, wrong, capture, supportedRequest).inventory, "fixture-conflict");
  assert.equal(joinSyntheticReleaseRoute(receipt, wrong, capture, supportedRequest).routing, "not-run");
});

test("unsupported version is consistent only with both complete no-dispatch observations", () => {
  const refusal = { ...capture, requestAlias: unsupported.requestAlias, requestId: "fixture-wire-unsupported",
    observationId: "fixture-empty-handler-router", requestedVersion: unsupported.requestedVersion, attempts: [] };
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, refusal, unsupportedRequest).routing, "fixture-consistent");
  const dispatched = { ...receipt, routing: [receipt.routing[0], { ...receipt.routing[1], attempts: [core.digest] }] };
  assert.equal(joinSyntheticReleaseRoute(dispatched, inventory, { ...refusal, attempts: [route] }, unsupportedRequest).routing, "fixture-conflict");
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...refusal, complete: false }, unsupportedRequest).routing, "not-run");
});

test("owner approval and an independent complete served inventory are not inferred from the fixture", () => {
  for (const pending of [
    { ...receipt, approved: { ...receipt.approved, inventoryComplete: false } },
    { ...receipt, approved: { ...receipt.approved, approvalId: receipt.observationId } },
    { ...receipt, inventoryComplete: false },
    { ...receipt, served: [core] },
  ]) {
    assert.deepEqual(joinSyntheticReleaseRoute(pending, inventory, capture, supportedRequest),
      { scope: "synthetic-only", inventory: "not-run", routing: "not-run" });
  }
  assert.equal(joinSyntheticReleaseRoute(receipt,
    { ...inventory, observationId: receipt.approved.approvalId }, capture, supportedRequest).inventory, "not-run");
});

test("the original request and ordered handler observations cannot be manufactured from a header or shared issuer", () => {
  for (const observed of [
    { ...supportedRequest, requestId: "fixture-unrelated-wire-id" },
    { ...supportedRequest, requestAlias: "fixture-sibling" },
    { ...supportedRequest, requestedVersion: "1.0" },
  ]) {
    assert.equal(joinSyntheticReleaseRoute(receipt, inventory, capture, observed).routing, "not-run");
  }
  for (const observationId of [receipt.routing[0].observationId, receipt.approved.approvalId, inventory.observationId]) {
    assert.equal(joinSyntheticReleaseRoute(receipt, inventory, { ...capture, observationId }, supportedRequest).routing, "not-run");
  }
  assert.equal(joinSyntheticReleaseRoute(receipt, inventory,
    { ...capture, requestId: "fixture-unrelated-wire-id" }, supportedRequest).routing, "not-run");
  assert.equal(joinSyntheticReleaseRoute({ ...receipt, routing: [receipt.routing[0], receipt.routing[0]] },
    inventory, capture, supportedRequest).routing, "not-run");
});
