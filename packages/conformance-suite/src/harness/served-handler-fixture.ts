// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { judgeOriginalRoute, judgeReleaseInventory, type ReleaseContractReceipt } from "./release-contract-receipt.ts";

interface SyntheticHandlerBinding {
  readonly requestAlias: string;
  readonly version: string;
  readonly contractDigest: string;
  readonly handlerDigest: string;
}

export interface SyntheticHandlerInventory {
  readonly source: "synthetic-served-handler-inventory";
  readonly observationId: string;
  readonly releaseDigest: string;
  readonly releaseContractDigest: string;
  readonly complete: boolean;
  readonly handlers: readonly SyntheticHandlerBinding[];
}

export interface SyntheticHandlerObservation {
  readonly source: "synthetic-independent-router-observation";
  readonly observationId: string;
  readonly requestId: string;
  readonly releaseDigest: string;
  readonly releaseContractDigest: string;
  readonly requestAlias: string;
  readonly requestedVersion: string;
  readonly complete: boolean;
  readonly attempts: readonly SyntheticHandlerBinding[];
}

/** The original request is supplied separately; neither observation can manufacture it. */
export interface SyntheticVersionRequest {
  readonly requestAlias: string;
  readonly requestId: string;
  readonly requestedVersion: string;
}

type FixtureVerdict = "fixture-consistent" | "fixture-conflict" | "not-run";
interface FixtureComparison {
  readonly scope: "synthetic-only";
  readonly inventory: FixtureVerdict;
  readonly routing: FixtureVerdict;
}

const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const identified = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const validBinding = (binding: SyntheticHandlerBinding | undefined): binding is SyntheticHandlerBinding =>
  binding != null && typeof binding.requestAlias === "string" && binding.requestAlias.length > 0 &&
  typeof binding.version === "string" && binding.version.length > 0 &&
  digest(binding.contractDigest) && digest(binding.handlerDigest);

function comparison(inventory: FixtureVerdict, routing: FixtureVerdict = "not-run"): FixtureComparison {
  return { scope: "synthetic-only", inventory, routing };
}

/** A fixture binding, not an approved release signature or product packet. */
export function fixtureReleaseContractDigest(receipt: ReleaseContractReceipt): string {
  const contracts = receipt.approved.contracts.map(({ digest, version, compatibleWithCore01 }) =>
    JSON.stringify([digest, version, compatibleWithCore01])
  ).sort();
  return createHash("sha256")
    .update(JSON.stringify(["pdpp-synthetic-release-contract-inventory-v1", receipt.releaseDigest, contracts]))
    .digest("hex");
}

/**
 * Reuse the receipt's exact inventory and attempt judges, then independently join the
 * fictional served handler inventory and ordered router observation. This helper never
 * validates deployment signatures, reads a request/response, or emits a conformance verdict.
 */
export function joinSyntheticReleaseRoute(
  receipt: ReleaseContractReceipt | undefined,
  inventory: SyntheticHandlerInventory | undefined,
  capture: SyntheticHandlerObservation | undefined,
  request: SyntheticVersionRequest
): FixtureComparison {
  const priorInventory = judgeReleaseInventory(receipt);
  if (priorInventory.outcome === "fail") return comparison("fixture-conflict");
  if (
    priorInventory.outcome !== "pass" || !receipt || !Array.isArray(receipt.approved.routes) ||
    inventory?.source !== "synthetic-served-handler-inventory" || inventory.complete !== true ||
    !identified(inventory.observationId) || inventory.observationId === receipt.observationId ||
    inventory.observationId === receipt.approved.approvalId ||
    inventory.releaseDigest !== receipt.releaseDigest ||
    inventory.releaseContractDigest !== fixtureReleaseContractDigest(receipt) ||
    !Array.isArray(inventory.handlers) || !inventory.handlers.every(validBinding)
  ) return comparison("not-run");

  const routes = new Map(receipt.approved.routes.map((route) => [route.requestAlias, route] as const));
  const handlers = new Map(inventory.handlers.map((handler) => [handler.requestAlias, handler] as const));
  if (routes.size !== receipt.approved.routes.length || handlers.size !== inventory.handlers.length) return comparison("not-run");
  for (const handler of handlers.values()) {
    const expected = routes.get(handler.requestAlias);
    if (!expected || expected.originalContractDigest !== handler.contractDigest || expected.requestedVersion !== handler.version) {
      return comparison("fixture-conflict");
    }
  }
  if ([...routes.values()].some((route) => route.originalContractDigest !== null && !handlers.has(route.requestAlias))) {
    return comparison("not-run");
  }

  if (!identified(request?.requestAlias) || !identified(request.requestId) || !identified(request.requestedVersion)) {
    return comparison("fixture-consistent");
  }
  const expected = routes.get(request.requestAlias);
  // The landed judge must first see a distinct, complete same-release router observation
  // for this separately supplied Request-Id and version. A fixture cannot substitute for it.
  const priorRouting = judgeOriginalRoute(receipt, request);
  const prior = receipt.routing?.find((row) => row.requestId === request.requestId);
  if (
    (priorRouting.outcome !== "pass" && priorRouting.outcome !== "fail") ||
    !prior || prior.requestAlias !== request.requestAlias || !expected ||
    expected.requestedVersion !== request.requestedVersion ||
    capture?.source !== "synthetic-independent-router-observation" || capture.complete !== true ||
    !identified(capture.observationId) || capture.observationId === inventory.observationId ||
    capture.observationId === receipt.observationId || capture.observationId === receipt.approved.approvalId ||
    capture.observationId === prior.observationId || prior.observationId === inventory.observationId ||
    capture.releaseDigest !== inventory.releaseDigest || capture.releaseContractDigest !== inventory.releaseContractDigest ||
    capture.requestId !== request.requestId || capture.requestAlias !== request.requestAlias ||
    capture.requestedVersion !== request.requestedVersion ||
    !Array.isArray(capture.attempts) || !capture.attempts.every(validBinding)
  ) return comparison("fixture-consistent");

  const priorAttempts = prior.attempts;
  // Disagreeing sources cannot be repaired by choosing the richer observation.
  if (!priorAttempts || priorAttempts.length !== capture.attempts.length ||
      !capture.attempts.every((attempt, index) => attempt.contractDigest === priorAttempts[index])) {
    return comparison("fixture-consistent");
  }

  if (priorRouting.outcome === "fail") return comparison("fixture-consistent", "fixture-conflict");
  if (expected.originalContractDigest === null) {
    return comparison("fixture-consistent", capture.attempts.length === 0 ? "fixture-consistent" : "fixture-conflict");
  }
  const selected = handlers.get(request.requestAlias);
  const keptHandler = selected !== undefined && capture.attempts.length > 0 && capture.attempts.every((attempt) =>
    attempt.requestAlias === selected.requestAlias && attempt.version === selected.version &&
    attempt.contractDigest === selected.contractDigest && attempt.handlerDigest === selected.handlerDigest
  );
  return comparison("fixture-consistent", keptHandler ? "fixture-consistent" : "fixture-conflict");
}
