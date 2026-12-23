// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

const schema = "pdpp-provider-action-passive-packet/1";
const profile = "disposable-fixture";
const maxBytes = 16 * 1024;
const kinds = ["action-permission", "data-grant", "source-row", "operation-effect"] as const;

type Kind = typeof kinds[number];
const observations = {
  "action-permission": ["fixture-allowed", "fixture-denied"],
  "data-grant": ["fixture-present", "fixture-absent"],
  "source-row": ["fixture-seeded", "fixture-absent"],
  "operation-effect": ["fixture-observed", "fixture-unobserved"],
} as const;

type Observation = typeof observations[Kind][number];
type FixtureWitness = {
  readonly kind: Kind;
  readonly receiptId: string;
  readonly originId: string;
  readonly releaseId: string;
  readonly transactionId: string;
  readonly observation: Observation;
};

export interface ProviderActionFixtureBinding {
  readonly sha256: string;
  readonly exportReceiptId: string;
  readonly exportOriginId: string;
  readonly releaseId: string;
  readonly transactionId: string;
  readonly witnessOrigins: Readonly<Record<Kind, string>>;
}

type UnavailableReason = "missing-export" | "missing-binding" | "oversize" | "integrity-mismatch" |
  "malformed" | "unsupported" | "missing-witness" | "unbound" | "unattributed";

export type ProviderActionFixtureRead =
  | { readonly status: "unavailable"; readonly reason: UnavailableReason }
  | {
    // This is structural fixture acceptance only, not evidence of authority, execution, or conformance.
    readonly status: "parsed-fixture";
    readonly exportReceiptId: string;
    readonly releaseId: string;
    readonly transactionId: string;
    readonly witnesses: Readonly<Record<Kind, FixtureWitness>>;
  };

type Properties = Record<string, unknown>;

function properties(value: unknown): value is Properties {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exact(value: unknown, keys: readonly string[]): value is Properties {
  return properties(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function fixtureId(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value && /^fixture-[a-z0-9][a-z0-9-]{0,62}$/.test(value);
}

function observationFor(kind: Kind, value: unknown): value is Observation {
  return typeof value === "string" && (observations[kind] as readonly string[]).includes(value);
}

function unavailable(reason: UnavailableReason): ProviderActionFixtureRead {
  return { status: "unavailable", reason };
}

/**
 * Inspect already received fixture-export bytes, with binding and digest supplied independently
 * of those bytes. No URI, path lookup, credential, live provider, or action interface is supported.
 * This parser does not turn producer labels, a digest, or fixture values into product evidence.
 */
export function readProviderActionFixture(
  exported: Uint8Array | null | undefined,
  binding: ProviderActionFixtureBinding | null | undefined,
): ProviderActionFixtureRead {
  if (!exported?.byteLength) return unavailable("missing-export");
  if (exported.byteLength > maxBytes) return unavailable("oversize");
  if (
    !binding || !/^[a-f0-9]{64}$/.test(binding.sha256) ||
    !fixtureId(binding.exportReceiptId) || !fixtureId(binding.exportOriginId) ||
    !fixtureId(binding.releaseId) || !fixtureId(binding.transactionId) ||
    !exact(binding.witnessOrigins, kinds) || kinds.some((kind) => !fixtureId(binding.witnessOrigins[kind]))
  ) {
    return unavailable("missing-binding");
  }
  const originIds = [binding.exportOriginId, ...kinds.map((kind) => binding.witnessOrigins[kind])];
  if (new Set(originIds).size !== originIds.length) return unavailable("unattributed");

  // Snapshot once so the hashed bytes cannot differ from the bytes decoded below.
  const bytes = Uint8Array.from(exported);
  if (createHash("sha256").update(bytes).digest("hex") !== binding.sha256) return unavailable("integrity-mismatch");

  let packet: unknown;
  try {
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    packet = JSON.parse(raw);
    // The fixture exporter uses compact JSON.stringify output. Requiring that exact encoding also rejects
    // duplicate member names rather than letting a last duplicate silently override a witness binding.
    if (JSON.stringify(packet) !== raw) return unavailable("malformed");
  } catch {
    return unavailable("malformed");
  }
  if (!properties(packet) || packet.schema !== schema || packet.profile !== profile) return unavailable("unsupported");
  if (!exact(packet, ["schema", "profile", "exportReceipt", "releaseId", "transactionId", "witnesses"])) {
    return unavailable("unsupported");
  }
  if (!exact(packet.exportReceipt, ["receiptId", "originId"])) return unavailable("unsupported");
  if (
    packet.exportReceipt.receiptId !== binding.exportReceiptId ||
    packet.exportReceipt.originId !== binding.exportOriginId ||
    packet.releaseId !== binding.releaseId || packet.transactionId !== binding.transactionId
  ) {
    return unavailable("unbound");
  }
  const witnesses = packet.witnesses;
  if (!properties(witnesses) || kinds.some((kind) => !Object.hasOwn(witnesses, kind))) return unavailable("missing-witness");
  if (!exact(witnesses, kinds)) return unavailable("unsupported");

  const checked = new Map<Kind, FixtureWitness>();
  const receiptIds = new Set([binding.exportReceiptId]);
  for (const kind of kinds) {
    const value = witnesses[kind];
    if (!exact(value, ["kind", "receiptId", "originId", "releaseId", "transactionId", "observation"])) {
      return unavailable("unsupported");
    }
    const { receiptId, originId, releaseId, transactionId, observation } = value;
    if (value.kind !== kind || !observationFor(kind, observation) || !fixtureId(receiptId)) {
      return unavailable("unsupported");
    }
    if (originId !== binding.witnessOrigins[kind] || receiptIds.has(receiptId)) return unavailable("unattributed");
    if (releaseId !== binding.releaseId || transactionId !== binding.transactionId) return unavailable("unbound");
    receiptIds.add(receiptId);
    checked.set(kind, Object.freeze({ kind, receiptId, originId, releaseId, transactionId, observation }));
  }

  const fixtureWitnesses = Object.fromEntries(checked) as Record<Kind, FixtureWitness>;
  return Object.freeze({
    status: "parsed-fixture",
    exportReceiptId: binding.exportReceiptId,
    releaseId: binding.releaseId,
    transactionId: binding.transactionId,
    witnesses: Object.freeze(fixtureWitnesses),
  });
}
