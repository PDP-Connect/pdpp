// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The release contract inventory is approved by a signed document: a `release-inventory` subject signed by a key the
// product team registered with the suite. The suite compares it with the inventory it observed itself.
//
// Protected risk: an inventory the kit wrote (or one signed by another key, signed for another build, or changed after
// signing) closing "complete and approved", so a release that serves an unapproved contract passes.

import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import { ed25519Verifier, subjectSha256 } from "../src/report/attestation.ts";
import { judgeReleaseInventory } from "../src/harness/release-contract-receipt.ts";
import {
  judgeSignedReleaseInventory,
  type ReleaseInventoryFields,
  releaseInventoryPayload,
} from "../src/harness/release-inventory.ts";

const keys = () => generateKeyPairSync("ed25519");
const registered = keys();
const other = keys();
const pem = (key: ReturnType<typeof keys>) => key.publicKey.export({ format: "pem", type: "spki" }).toString();
const verifier = ed25519Verifier({ "release-team": pem(registered) });

const pins = { party: { id: "product-team" }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
const RELEASE = "c".repeat(64);
const CORE = { digest: "d".repeat(64), version: "0.1", compatibleWithCore01: true };
const NEXT = { digest: "e".repeat(64), version: "0.2", compatibleWithCore01: false };
const NOW = new Date("2026-12-15T12:00:00Z");

const fields = (change: Partial<ReleaseInventoryFields> = {}): ReleaseInventoryFields => ({
  kind: "release-inventory",
  signer: "release-team",
  releaseDigest: RELEASE,
  approvalId: "approval-1",
  subjectSha256: subjectSha256(pins),
  issuedAt: "2026-12-10T00:00:00Z",
  expiresAt: "2027-06-01T00:00:00Z",
  inventoryComplete: true,
  contracts: [CORE, NEXT],
  routes: [],
  ...change,
});
const signed = (f: ReleaseInventoryFields, by = registered) => ({ ...f, signature: sign(null, Buffer.from(releaseInventoryPayload(f)), by.privateKey).toString("base64") });

const observed = (served = [CORE, NEXT]) => ({ releaseDigest: RELEASE, observationId: "observation-1", inventoryComplete: true, served });
const judge = (document: unknown, served?: typeof CORE[]) => judgeSignedReleaseInventory({ document, verifier, subject: pins, now: NOW, observed: observed(served) });
const text = (outcome: ReturnType<typeof judge>) => JSON.stringify(outcome);

describe("a release inventory approved by a signed document", () => {
  it("passes when the registered key signed the inventory and the observed release serves exactly it", () => {
    assert.equal(judge(signed(fields())).outcome, "pass");
  });

  it("fails, not not-run, when a signed inventory is complete and the release serves another contract", () => {
    const outcome = judge(signed(fields()), [CORE, { ...NEXT, digest: "f".repeat(64) }]);
    assert.equal(outcome.outcome, "fail");
  });

  it("keeps today's not-run reason when there is no inventory", () => {
    assert.deepEqual(judge(undefined), judgeReleaseInventory(undefined));
  });

  it("broken twin: an unsigned inventory approves nothing", () => {
    const { signature: _drop, ...unsigned } = signed(fields());
    const outcome = judge(unsigned);
    assert.equal(outcome.outcome, "not-run");
    assert.match(text(outcome), /unsigned/u);
  });

  it("broken twin: an inventory signed by a key the team did not register approves nothing", () => {
    const outcome = judge(signed(fields(), other));
    assert.equal(outcome.outcome, "not-run");
    assert.match(text(outcome), /bad-signature/u);
    assert.equal(judge(signed(fields({ signer: "kit" }), other)).outcome, "not-run");
    assert.match(text(judge(signed(fields({ signer: "kit" }), other))), /unknown-signer/u);
  });

  it("broken twin: an inventory changed after it was signed approves nothing", () => {
    const document = signed(fields());
    const outcome = judge({ ...document, contracts: [CORE, { ...NEXT, digest: "f".repeat(64) }] });
    assert.equal(outcome.outcome, "not-run");
    assert.match(text(outcome), /bad-signature/u);
  });

  it("broken twin: an inventory signed for another build or another release approves nothing", () => {
    const otherBuild = judge(signed(fields({ subjectSha256: subjectSha256({ ...pins, configSha256: "9".repeat(64) }) })));
    assert.match(text(otherBuild), /wrong-subject/u);
    const otherRelease = judge(signed(fields({ releaseDigest: "1".repeat(64) })));
    assert.equal(otherRelease.outcome, "not-run");
    assert.match(text(otherRelease), /wrong-subject/u);
  });

  it("broken twin: an expired inventory approves nothing", () => {
    const outcome = judge(signed(fields({ expiresAt: "2026-12-14T00:00:00Z" })));
    assert.equal(outcome.outcome, "not-run");
    assert.match(text(outcome), /stale/u);
  });

  it("broken twin: an inventory that is not marked complete approves nothing", () => {
    assert.equal(judge(signed(fields({ inventoryComplete: false }))).outcome, "not-run");
  });
});
