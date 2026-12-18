// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  judgeCapturedOriginalRoute,
  judgeReleaseInventory,
  type ReleaseContractReceipt,
} from "../../src/harness/release-contract-receipt.ts";
import type {
  SyntheticHandlerInventory,
  SyntheticHandlerObservation,
  SyntheticVersionRequest,
} from "../../src/harness/served-handler-fixture.ts";
import { readVersionIntakeFixture, witnessFile } from "./conf11-version-intake-files.ts";

type Files = Parameters<typeof readVersionIntakeFixture>[0];
type FixtureVerdict = "fixture-consistent" | "fixture-conflict" | "not-run";
type Outcome = ReturnType<typeof judgeReleaseInventory>["outcome"];
export interface ContractParts {
  readonly approval: ReleaseContractReceipt["approved"];
  readonly served: Omit<ReleaseContractReceipt, "approved" | "routing">;
  readonly attempt?: NonNullable<ReleaseContractReceipt["routing"]>[number];
  readonly request: SyntheticVersionRequest;
  readonly handlers: SyntheticHandlerInventory;
  readonly router?: SyntheticHandlerObservation;
}
export interface CapturedSelection extends SyntheticVersionRequest {
  readonly source: "synthetic-independent-selection-exchange";
  readonly observationId: string;
  readonly releaseDigest: string;
}

function fixtureVerdict(outcome: Outcome): FixtureVerdict {
  if (outcome === "pass") return "fixture-consistent";
  if (outcome === "fail") return "fixture-conflict";
  return "not-run";
}

/** Test-owned immutable bytes and a separate fictional exchange only. Never a product verdict or wire probe. */
export function joinServedContractIntake(
  files: Files, parts: ContractParts, captured: readonly CapturedSelection[],
) {
  const plan11 = readVersionIntakeFixture(files);
  const result = (inventory: FixtureVerdict = "not-run", routing: FixtureVerdict = "not-run") => ({
    scope: "synthetic-only" as const,
    plan11,
    controlled: { inventory, routing },
    routingJoin: routing === "not-run" || plan11.routing === "not-run"
      ? "not-run" as const
      : routing === plan11.routing ? "agree" as const : "disagree" as const,
  });
  // Borrow only exact independent inventory witnesses. Do not replace a file from the fixture declaration.
  if (files.approval !== witnessFile("approval", parts.approval) ||
      files.served !== witnessFile("served", parts.served)) return result();
  const { provenance, observationId, releaseDigest, inventoryComplete, served } = parts.served;
  const receipt: ReleaseContractReceipt = { provenance, observationId, releaseDigest, inventoryComplete,
    served, approved: parts.approval };
  const inventory = fixtureVerdict(judgeReleaseInventory(receipt).outcome);
  const { request, attempt, handlers, router } = parts;
  if (inventory !== "fixture-consistent" || !attempt ||
      files.attempt !== witnessFile("attempt", attempt) ||
      files.request !== witnessFile("request", request) ||
      files.handlers !== witnessFile("handlers", handlers) ||
      files.router !== (router && witnessFile("router", router))) return result(inventory);

  if (attempt.requestId !== request.requestId || attempt.requestAlias !== request.requestAlias ||
      attempt.requestedVersion !== request.requestedVersion) return result(inventory);
  const matches = captured.filter(({ requestId }) => requestId === request.requestId);
  const [exchange] = matches;
  if (matches.length !== 1 || !exchange ||
      exchange.source !== "synthetic-independent-selection-exchange" ||
      !exchange.observationId.trim() ||
      [parts.approval.approvalId, parts.served.observationId, attempt.observationId,
        handlers.observationId, router?.observationId].includes(exchange.observationId) ||
      exchange.releaseDigest !== receipt.releaseDigest ||
      exchange.requestAlias !== request.requestAlias ||
      exchange.requestedVersion !== request.requestedVersion) return result(inventory);
  // Keep the existing controlled no-substitution criterion intact. A matching fixture does not promote it.
  return result(inventory, fixtureVerdict(judgeCapturedOriginalRoute(
    { ...receipt, routing: [attempt] }, [exchange],
  ).outcome));
}
