// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  type ProviderActionFixtureBinding,
  type ProviderActionFixtureRead,
  readProviderActionFixture,
} from "../src/harness/provider-action-passive-fixture.ts";

// This test-only receipt shape is intentionally not the suite's report model.
type WitnessKind = keyof ProviderActionFixtureBinding["witnessOrigins"];
type ParserReason = Extract<ProviderActionFixtureRead, { status: "unavailable" }>["reason"];
type FixtureIntake =
  | {
      readonly status: "unavailable";
      readonly reason: ParserReason | "expired" | "outside-review-window" | "receipt-id-mismatch";
    }
  | {
      readonly status: "await";
      readonly source: "test-only-provider-fixture";
      readonly releaseId: string;
      readonly transactionId: string;
      readonly exportReceiptId: string;
      readonly receipts: Readonly<Record<WitnessKind, string>>;
    };

interface FixtureIntakeManifest {
  readonly binding: ProviderActionFixtureBinding;
  readonly receipts: Readonly<Record<WitnessKind, string>>;
  readonly validFromTick: number;
  readonly expiresAtTick: number;
}

const witnessKinds = ["action-permission", "data-grant", "source-row", "operation-effect"] as const;
function receiveProviderFixtureForTest(
  exported: Uint8Array,
  manifest: FixtureIntakeManifest,
  tick: number,
): FixtureIntake {
  const { binding, receipts, validFromTick, expiresAtTick } = manifest;
  if (
    ![tick, validFromTick, expiresAtTick].every(Number.isSafeInteger) ||
    validFromTick < 0 ||
    expiresAtTick <= validFromTick ||
    tick < validFromTick
  ) {
    return { status: "unavailable", reason: "outside-review-window" };
  }
  if (tick >= expiresAtTick) return { status: "unavailable", reason: "expired" };
  const parsed = readProviderActionFixture(exported, binding);
  if (parsed.status === "unavailable") return parsed;

  if (witnessKinds.some((kind) => parsed.witnesses[kind].receiptId !== receipts[kind])) {
    return { status: "unavailable", reason: "receipt-id-mismatch" };
  }
  return {
    status: "await",
    source: "test-only-provider-fixture",
    releaseId: parsed.releaseId,
    transactionId: parsed.transactionId,
    exportReceiptId: parsed.exportReceiptId,
    receipts: { ...receipts },
  };
}

// Exact compact export bytes of the pinned Plan 10 synthetic packet seed.
// The independent manifest below is literal: the intake never learns its digest,
// origin labels, identifiers or expiry from the received packet.
const text = [
  '{"schema":"pdpp-provider-action-passive-packet/1","profile":"disposable-fixture",',
  '"exportReceipt":{"receiptId":"fixture-export-one","originId":"fixture-export-recorder"},"releaseId":"fixture-release-one",',
  '"transactionId":"fixture-transaction-one","witnesses":{',
  '"action-permission":{"kind":"action-permission","observation":"fixture-allowed","receiptId":"fixture-action-permission-one","originId":"fixture-action-authority","releaseId":"fixture-release-one","transactionId":"fixture-transaction-one"},',
  '"data-grant":{"kind":"data-grant","observation":"fixture-absent","receiptId":"fixture-data-grant-one","originId":"fixture-governed-grant-record","releaseId":"fixture-release-one","transactionId":"fixture-transaction-one"},',
  '"source-row":{"kind":"source-row","observation":"fixture-seeded","receiptId":"fixture-source-row-one","originId":"fixture-row-seeder","releaseId":"fixture-release-one","transactionId":"fixture-transaction-one"},',
  '"operation-effect":{"kind":"operation-effect","observation":"fixture-unobserved","receiptId":"fixture-operation-effect-one","originId":"fixture-effect-recorder","releaseId":"fixture-release-one","transactionId":"fixture-transaction-one"}',
  "}}",
].join("");

const manifest = {
  binding: {
    sha256: "dd61a3ab69f85b7fb5df5d07308df3161828e75e22021d889e24bbe5779ef3db",
    exportReceiptId: "fixture-export-one",
    exportOriginId: "fixture-export-recorder",
    releaseId: "fixture-release-one",
    transactionId: "fixture-transaction-one",
    witnessOrigins: {
      "action-permission": "fixture-action-authority",
      "data-grant": "fixture-governed-grant-record",
      "source-row": "fixture-row-seeder",
      "operation-effect": "fixture-effect-recorder",
    },
  },
  receipts: {
    "action-permission": "fixture-action-permission-one",
    "data-grant": "fixture-data-grant-one",
    "source-row": "fixture-source-row-one",
    "operation-effect": "fixture-operation-effect-one",
  },
  validFromTick: 2,
  expiresAtTick: 9,
} as const satisfies FixtureIntakeManifest;

const encode = (packet = text) => new TextEncoder().encode(packet);
const sha = (packet: Uint8Array) => createHash("sha256").update(packet).digest("hex");

test("provider fixture report intake preserves four separate receipts and awaits judgment", () => {
  assert.equal(sha(encode()), manifest.binding.sha256, "the immutable synthetic fixture bytes changed");
  assert.deepEqual(receiveProviderFixtureForTest(encode(), manifest, 4), {
    status: "await",
    source: "test-only-provider-fixture",
    releaseId: "fixture-release-one",
    transactionId: "fixture-transaction-one",
    exportReceiptId: "fixture-export-one",
    receipts: manifest.receipts,
  });
});

test("provider fixture report intake rejects foreign release, transaction, and receipt IDs", () => {
  for (const binding of [
    { ...manifest.binding, releaseId: "fixture-release-other" },
    { ...manifest.binding, transactionId: "fixture-transaction-other" },
  ]) {
    assert.deepEqual(receiveProviderFixtureForTest(encode(), { ...manifest, binding }, 4), {
      status: "unavailable",
      reason: "unbound",
    });
  }
  for (const kind of witnessKinds) {
    assert.deepEqual(
      receiveProviderFixtureForTest(
        encode(),
        {
          ...manifest,
          receipts: { ...manifest.receipts, [kind]: "fixture-unrelated-receipt" },
        },
        4,
      ),
      { status: "unavailable", reason: "receipt-id-mismatch" },
    );
  }
});

test("provider fixture report intake leaves unsupported or misattributed exports unavailable", () => {
  const unsupported = encode(text.replace("passive-packet/1", "passive-packet/2"));
  assert.deepEqual(receiveProviderFixtureForTest(unsupported, manifest, 4), {
    status: "unavailable",
    reason: "integrity-mismatch",
  });
  // Test control: even if an independent manifest pins this unsupported fixture,
  // its bytes and structural parser acceptance are different questions.
  assert.deepEqual(
    receiveProviderFixtureForTest(
      unsupported,
      {
        ...manifest,
        binding: { ...manifest.binding, sha256: sha(unsupported) },
      },
      4,
    ),
    { status: "unavailable", reason: "unsupported" },
  );
  const witnessOrigins = {
    ...manifest.binding.witnessOrigins,
    "operation-effect": manifest.binding.witnessOrigins["source-row"],
  };
  assert.deepEqual(
    receiveProviderFixtureForTest(
      encode(),
      {
        ...manifest,
        binding: { ...manifest.binding, witnessOrigins },
      },
      4,
    ),
    { status: "unavailable", reason: "unattributed" },
  );
});

test("provider fixture report intake uses the independent half-open review window", () => {
  for (const tick of [1, Number.NaN]) {
    assert.deepEqual(receiveProviderFixtureForTest(encode(), manifest, tick), {
      status: "unavailable",
      reason: "outside-review-window",
    });
  }
  for (const tick of [2, 8]) assert.equal(receiveProviderFixtureForTest(encode(), manifest, tick).status, "await");
  assert.deepEqual(receiveProviderFixtureForTest(encode(), manifest, 9), { status: "unavailable", reason: "expired" });
});
