// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as passive from "../src/harness/provider-action-passive-fixture.ts";

const fixtureRelease = "fixture-release-one";
const fixtureTransaction = "fixture-transaction-one";
const exportReceipt = { receiptId: "fixture-export-one", originId: "fixture-export-recorder" };
const witnessOrigins = {
  "action-permission": "fixture-action-authority",
  "data-grant": "fixture-governed-grant-record",
  "source-row": "fixture-row-seeder",
  "operation-effect": "fixture-effect-recorder",
} as const;

function witness(kind: keyof typeof witnessOrigins, observation: string) {
  return {
    kind, observation, receiptId: `fixture-${kind}-one`, originId: witnessOrigins[kind],
    releaseId: fixtureRelease, transactionId: fixtureTransaction,
  };
}

function packet() {
  return {
    schema: "pdpp-provider-action-passive-packet/1",
    profile: "disposable-fixture",
    exportReceipt,
    releaseId: fixtureRelease,
    transactionId: fixtureTransaction,
    witnesses: {
      "action-permission": witness("action-permission", "fixture-allowed"),
      "data-grant": witness("data-grant", "fixture-absent"),
      "source-row": witness("source-row", "fixture-seeded"),
      "operation-effect": witness("operation-effect", "fixture-unobserved"),
    },
  };
}

function bytesFor(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function binding(bytes: Uint8Array): passive.ProviderActionFixtureBinding {
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    exportReceiptId: exportReceipt.receiptId,
    exportOriginId: exportReceipt.originId,
    releaseId: fixtureRelease,
    transactionId: fixtureTransaction,
    witnessOrigins,
  };
}

function inspect(value: unknown) {
  const bytes = bytesFor(value);
  return passive.readProviderActionFixture(bytes, binding(bytes));
}

test("a passive provider export returns only independent structural fixture observations", () => {
  const result = inspect(packet());
  assert.equal(result.status, "parsed-fixture");
  if (result.status !== "parsed-fixture") assert.fail("expected an inert fixture read");
  assert.deepEqual(Object.keys(result).sort(), [
    "exportReceiptId", "releaseId", "status", "transactionId", "witnesses",
  ]);
  assert.equal(result.witnesses["action-permission"].observation, "fixture-allowed");
  assert.equal(result.witnesses["data-grant"].observation, "fixture-absent");
  assert.equal(result.witnesses["operation-effect"].observation, "fixture-unobserved");
  assert.equal(Object.isFrozen(result.witnesses["source-row"]), true);
});

test("a passive provider export requires independently pinned complete bytes", () => {
  const bytes = bytesFor(packet());
  assert.deepEqual(passive.readProviderActionFixture(undefined, binding(bytes)), {
    status: "unavailable", reason: "missing-export",
  });
  assert.deepEqual(passive.readProviderActionFixture(bytes, undefined), {
    status: "unavailable", reason: "missing-binding",
  });
  const replaced = bytesFor({ ...packet(), profile: "different-fixture" });
  assert.deepEqual(passive.readProviderActionFixture(replaced, binding(bytes)), {
    status: "unavailable", reason: "integrity-mismatch",
  });
  assert.deepEqual(passive.readProviderActionFixture(new Uint8Array(16 * 1024 + 1), binding(bytes)), {
    status: "unavailable", reason: "oversize",
  });
  for (const invalid of [
    new Uint8Array([0xff]),
    new TextEncoder().encode('{"schema":"one","schema":"two"}'),
  ]) {
    assert.deepEqual(passive.readProviderActionFixture(invalid, binding(invalid)), {
      status: "unavailable", reason: "malformed",
    });
  }
});

test("passive witnesses must be present and agree on the independently pinned release and transaction", () => {
  const tx = packet();
  assert.deepEqual(inspect({
    ...tx, witnesses: { "action-permission": tx.witnesses["action-permission"] },
  }), { status: "unavailable", reason: "missing-witness" });
  assert.deepEqual(inspect({ ...tx, releaseId: "fixture-unselected-release" }), {
    status: "unavailable", reason: "unbound",
  });
  assert.deepEqual(inspect({
    ...tx, witnesses: {
      ...tx.witnesses, "operation-effect": {
        ...tx.witnesses["operation-effect"], transactionId: "fixture-other-transaction",
      },
    },
  }), { status: "unavailable", reason: "unbound" });
  assert.deepEqual(inspect({
    ...tx, exportReceipt: { ...tx.exportReceipt, receiptId: "fixture-other-export" },
  }), { status: "unavailable", reason: "unbound" });
});

test("passive authorization, data grant, row and effect witnesses cannot share attribution", () => {
  const tx = packet();
  assert.deepEqual(inspect({
    ...tx, witnesses: {
      ...tx.witnesses, "data-grant": {
        ...tx.witnesses["data-grant"], originId: witnessOrigins["action-permission"],
      },
    },
  }), { status: "unavailable", reason: "unattributed" });
  assert.deepEqual(inspect({
    ...tx, witnesses: {
      ...tx.witnesses, "operation-effect": {
        ...tx.witnesses["operation-effect"], receiptId: tx.witnesses["source-row"].receiptId,
      },
    },
  }), { status: "unavailable", reason: "unattributed" });
  const bytes = bytesFor(tx);
  assert.deepEqual(passive.readProviderActionFixture(bytes, {
    ...binding(bytes), witnessOrigins: { ...witnessOrigins, "operation-effect": witnessOrigins["source-row"] },
  }), { status: "unavailable", reason: "unattributed" });
});

test("unknown packet versions, profiles and fields have no fallback", () => {
  const tx = packet();
  for (const unsupported of [
    { ...tx, schema: "pdpp-provider-action-passive-packet/2" },
    { ...tx, profile: "unqualified-product" },
    { ...tx, unsupportedMember: "fixture-no-extra-members" },
    { ...tx, witnesses: {
      ...tx.witnesses, "source-row": { ...tx.witnesses["source-row"], observation: "fixture-other" },
    } },
  ]) {
    assert.deepEqual(inspect(unsupported), { status: "unavailable", reason: "unsupported" });
  }
});
