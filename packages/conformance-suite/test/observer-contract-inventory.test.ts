// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The served half of the release contract inventory, observed by the suite (adapter contract round 5, section 2.3).
//
// Protected risk: a release that serves a contract nobody approved, or serves another document under an approved
// identifier, passes because the inventory came from the product's own listing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ContractInventoryInput, observeContractInventory } from "../src/harness/observers/contract-inventory.ts";
import { judgeReleaseInventory } from "../src/harness/release-contract-receipt.ts";
import { documentDigest, type Fault, observerStandIn, VERSIONS } from "./fixtures/observer-stand-in.ts";

const RELEASE = "a".repeat(64);
const approvedInventory = (): ContractInventoryInput => ({
  releaseDigest: RELEASE,
  documentUrl: (version) => `/v1/contracts/${version}`,
  approved: {
    provenance: "release-owner-approved-inventory",
    releaseDigest: RELEASE,
    approvalId: "approval-1",
    inventoryComplete: true,
    contracts: [
      { digest: documentDigest(VERSIONS.compatible), version: VERSIONS.compatible, compatibleWithCore01: true },
      { digest: documentDigest(VERSIONS.incompatible), version: VERSIONS.incompatible, compatibleWithCore01: false },
    ],
    routes: [],
  },
});

async function observe(fault: Fault, given: ContractInventoryInput | "none" = approvedInventory()) {
  const input = given === "none" ? undefined : given;
  const product = await observerStandIn(fault);
  try {
    const context = product.context();
    // The document address is relative to the product; the observer reads it on the product's own origin.
    const withOrigin = input && { ...input, documentUrl: (version: string) => `${context.queryBase}/contracts/${version}` };
    return await observeContractInventory(context, withOrigin, "run-1");
  } finally {
    await product.close();
  }
}

describe("the suite's observed contract inventory", () => {
  it("passes when the product serves exactly the approved contracts, by their own documents", async () => {
    const receipt = await observe("clean");
    assert.equal(receipt?.inventoryComplete, true);
    assert.equal(receipt?.served.length, 2);
    assert.equal(judgeReleaseInventory(receipt).outcome, "pass");
    assert.notEqual(receipt?.observationId, receipt?.approved.approvalId);
  });

  it("fails a release that also serves a contract the owner did not approve", async () => {
    assert.equal(judgeReleaseInventory(await observe("serves-unapproved")).outcome, "fail");
  });

  it("fails a document that is not the approved one served under an approved identifier", async () => {
    assert.equal(judgeReleaseInventory(await observe("wrong-document")).outcome, "fail");
  });

  it("decides nothing when one approved identifier is answered under another, because the inventory is not complete", async () => {
    const receipt = await observe("substitutes");
    assert.equal(receipt?.inventoryComplete, false);
    assert.equal(judgeReleaseInventory(receipt).outcome, "not-run");
  });

  it("builds nothing without a signed inventory, and the records keep their old not-run reason", async () => {
    const receipt = await observe("clean", "none");
    assert.equal(receipt, undefined);
    const outcome = judgeReleaseInventory(receipt);
    assert.ok(outcome.outcome === "not-run" && outcome.reason.code === "control:reviewReceipts.contractInventory.approved");
  });
});
