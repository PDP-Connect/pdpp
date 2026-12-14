// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ReleaseContractReceipt } from "../../src/harness/release-contract-receipt.ts";
import {
  fixtureReleaseContractDigest,
  joinSyntheticReleaseRoute,
  type SyntheticHandlerInventory,
  type SyntheticHandlerObservation,
  type SyntheticVersionRequest,
} from "../../src/harness/served-handler-fixture.ts";

interface Bodies {
  readonly request: SyntheticVersionRequest;
  readonly approval: ReleaseContractReceipt["approved"];
  readonly served: Omit<ReleaseContractReceipt, "approved" | "routing">;
  readonly attempt: NonNullable<ReleaseContractReceipt["routing"]>[number];
  readonly handlers: SyntheticHandlerInventory;
  readonly router: SyntheticHandlerObservation;
}
type Kind = keyof Bodies;
type Files = Readonly<Partial<Record<Kind, string>>>;

const unavailable = { scope: "synthetic-only", inventory: "not-run", routing: "not-run" } as const;
const missingRequest = { requestAlias: "", requestId: "", requestedVersion: "" } satisfies SyntheticVersionRequest;
const fixtureSchema = "pdpp-disposable-version-intake/1";

export function witnessFile<K extends Kind>(kind: K, body: Bodies[K]): string {
  return JSON.stringify({ schema: fixtureSchema, kind, body });
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function read<K extends Kind>(files: Files, kind: K): Bodies[K] | undefined {
  const raw = files[kind];
  if (typeof raw !== "string" || raw.length > 16_384 || new TextEncoder().encode(raw).byteLength > 16_384) return;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return; }
  if (!object(parsed) || Object.keys(parsed).length !== 3 || parsed.schema !== fixtureSchema ||
      parsed.kind !== kind || !object(parsed.body) || JSON.stringify(parsed) !== raw) return;
  // These are test-owned inputs only. The existing receipt/handler judges validate witness semantics.
  return parsed.body as unknown as Bodies[K];
}

/** Compose only the six separately labeled fictional fixture files. No real parser, signature, target or verdict. */
export function readVersionIntakeFixture(files: Files) {
  const served = read(files, "served");
  const approval = read(files, "approval");
  if (!served || !approval || !Array.isArray(approval.routes) || approval.routes.some((row) => !object(row))) {
    return unavailable;
  }
  const attempt = read(files, "attempt");
  // Neither the inventory nor the requested header can supply the independently recorded attempt.
  const receipt: ReleaseContractReceipt = {
    provenance: served.provenance, releaseDigest: served.releaseDigest,
    observationId: served.observationId, inventoryComplete: served.inventoryComplete, served: served.served,
    approved: approval,
    ...(attempt === undefined ? {} : { routing: [attempt] }),
  };
  return joinSyntheticReleaseRoute(receipt, read(files, "handlers"), read(files, "router"),
    read(files, "request") ?? missingRequest);
}

const label = (tag: string) => tag.repeat(64);
const core = { digest: label("a"), version: "0.1", compatibleWithCore01: true };
const other = { digest: label("b"), version: "1.0", compatibleWithCore01: false };
const releaseDigest = label("c");
const coreRoute = { requestAlias: "fixture-core", requestedVersion: core.version, originalContractDigest: core.digest };
const otherRoute = { requestAlias: "fixture-other", requestedVersion: other.version, originalContractDigest: other.digest };
const absentRoute = { requestAlias: "fixture-unknown", requestedVersion: "2.0", originalContractDigest: null };
const coreHandler = { requestAlias: coreRoute.requestAlias, version: core.version,
  contractDigest: core.digest, handlerDigest: label("d") };
const otherHandler = { requestAlias: otherRoute.requestAlias, version: other.version,
  contractDigest: other.digest, handlerDigest: label("e") };

export function syntheticVersionFiles(scenario: "original" | "unknown") {
  const selected = scenario === "original" ? coreRoute : absentRoute;
  const request = { requestAlias: selected.requestAlias, requestId: `fixture-request-${scenario}`,
    requestedVersion: selected.requestedVersion } satisfies SyntheticVersionRequest;
  const approval = {
    provenance: "release-owner-approved-inventory", approvalId: "fictional-owner-inventory",
    releaseDigest, inventoryComplete: true, contracts: [core, other], routes: [coreRoute, otherRoute, absentRoute],
  } as const satisfies Bodies["approval"];
  const served = {
    provenance: "independently-observed-release", observationId: "fictional-served-contracts",
    releaseDigest, inventoryComplete: true, served: [core, other],
  } as const satisfies Bodies["served"];
  const releaseContractDigest = fixtureReleaseContractDigest({ ...served, approved: approval });
  const handlers = {
    source: "synthetic-served-handler-inventory", observationId: "fictional-served-handlers", releaseDigest,
    releaseContractDigest, complete: true, handlers: [coreHandler, otherHandler],
  } as const satisfies Bodies["handlers"];
  const attempt = {
    ...selected, requestId: request.requestId, releaseDigest, provenance: "independent-router-capture",
    observationId: "fictional-contract-attempt", complete: true,
    attempts: scenario === "original" ? [core.digest] : [],
  } as const satisfies Bodies["attempt"];
  const router = {
    ...request, source: "synthetic-independent-router-observation", observationId: "fictional-handler-attempt",
    releaseDigest, releaseContractDigest, complete: true, attempts: scenario === "original" ? [coreHandler] : [],
  } as const satisfies Bodies["router"];
  const payloads = { request, approval, served, attempt, handlers, router };
  const files = {
    request: witnessFile("request", request), approval: witnessFile("approval", approval),
    served: witnessFile("served", served), attempt: witnessFile("attempt", attempt),
    handlers: witnessFile("handlers", handlers), router: witnessFile("router", router),
  } as const satisfies Files;
  return { files, payloads };
}
