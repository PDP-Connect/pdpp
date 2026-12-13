// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

interface Contract {
  readonly digest: string;
  readonly version: string;
  readonly compatibleWithCore01: boolean;
}

interface ApprovedRoute {
  readonly requestAlias: string;
  readonly requestedVersion: string;
  readonly originalContractDigest: string | null;
}

export interface ReleaseContractReceipt {
  readonly provenance: "independently-observed-release";
  readonly releaseDigest: string;
  readonly inventoryComplete: boolean;
  readonly approved: {
    readonly provenance: "release-owner-approved-inventory";
    readonly releaseDigest: string;
    readonly contracts: readonly Contract[];
    readonly routes: readonly ApprovedRoute[];
  };
  readonly served: readonly Contract[];
  readonly routing?: readonly (ApprovedRoute & {
    readonly releaseDigest: string;
    readonly provenance: "independent-router-capture";
    readonly attempts: readonly string[];
    readonly complete: boolean;
  })[];
}

const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const valid = (entry: Contract | undefined) => entry !== undefined && digest(entry.digest) &&
  typeof entry.version === "string" && entry.version.length > 0 && typeof entry.compatibleWithCore01 === "boolean";

function observed(matches: boolean, detail: string): AssertionOutcome {
  const evidence = [{ source: "Independent release receipt and approved contract inventory", observation: detail }] as const;
  return matches ? { outcome: "pass", evidence } : { outcome: "fail", detail, evidence };
}

function missing(member: string, explanation: string): AssertionOutcome {
  return { outcome: "not-run", reason: reason.control(`reviewReceipts.contractInventory.${member}`, explanation) };
}

function approvedForRelease(receipt: ReleaseContractReceipt | undefined): receipt is ReleaseContractReceipt {
  return receipt?.provenance === "independently-observed-release" && digest(receipt.releaseDigest) &&
    receipt.approved?.provenance === "release-owner-approved-inventory" &&
    receipt.approved.releaseDigest === receipt.releaseDigest;
}

export function judgeReleaseInventory(receipt: ReleaseContractReceipt | undefined): AssertionOutcome {
  if (!approvedForRelease(receipt) || !Array.isArray(receipt.served) || !Array.isArray(receipt.approved.contracts) ||
      receipt.approved.contracts.length === 0 || !receipt.approved.contracts.every(valid) || !receipt.served.every(valid)) {
    return missing("served", "A release-approved contract inventory and independently captured actual mappings on that exact release.");
  }
  const approved = new Map(receipt.approved.contracts.map((row) => [row.digest, row]));
  if (approved.size !== receipt.approved.contracts.length ||
      new Set(receipt.approved.contracts.map(({ version }) => version)).size !== approved.size ||
      !receipt.approved.contracts.some(({ version, compatibleWithCore01 }) => version === "0.1" && compatibleWithCore01)) {
    return missing("approved", "A coherent inventory with one binding per contract and identifier, including Core 0.1.");
  }
  const versions = new Map<string, string>();
  for (const row of receipt.served) {
    const expected = approved.get(row.digest);
    const prior = versions.get(row.version);
    if ((prior && prior !== row.digest) ||
        ((expected?.compatibleWithCore01 === false || row.compatibleWithCore01 === false) && row.version === "0.1") ||
        (expected && (expected.version !== row.version || expected.compatibleWithCore01 !== row.compatibleWithCore01))) {
      return observed(false, "The observed release served a contract under an incompatible, shared, or unapproved mapping.");
    }
    versions.set(row.version, row.digest);
  }
  if (receipt.inventoryComplete !== true || versions.size !== approved.size ||
      !receipt.served.every((row) => approved.has(row.digest))) {
    return missing("served", "A complete attributable actual inventory matching the approved release inventory.");
  }
  return observed(true, "Every observed served contract matches the approved release mapping; incompatible contracts have distinct identifiers.");
}

/** Output evidence for later routing review. A response header never supplies the attempt list. */
export function judgeOriginalRoute(receipt: ReleaseContractReceipt | undefined, requestAlias: string): AssertionOutcome {
  const gap = () => missing("routing", "A same-release complete attempt sequence for the exact original request and approved contract.");
  if (!approvedForRelease(receipt) || !Array.isArray(receipt.approved.routes) || !Array.isArray(receipt.routing)) {
    return gap();
  }
  const entries = receipt.approved.routes.filter((route) => route?.requestAlias === requestAlias);
  const captures = receipt.routing.filter((route) => route?.requestAlias === requestAlias);
  const [expected] = entries;
  const [actual] = captures;
  if (entries.length !== 1 || captures.length !== 1 || !expected || !actual ||
      actual.provenance !== "independent-router-capture" ||
      actual.complete !== true || actual.releaseDigest !== receipt.releaseDigest ||
      expected.originalContractDigest !== actual.originalContractDigest ||
      expected.requestedVersion !== actual.requestedVersion || !Array.isArray(actual.attempts) ||
      !actual.attempts.every(digest) ||
      (expected.originalContractDigest !== null && !receipt.approved.contracts?.some(
        (row) => row.version === expected.requestedVersion && row.digest === expected.originalContractDigest
      ))) {
    return gap();
  }
  const original = expected.originalContractDigest;
  if (!Array.isArray(receipt.approved.contracts) || receipt.approved.contracts.length === 0 ||
      typeof expected.requestedVersion !== "string" || expected.requestedVersion.length === 0) {
    return gap();
  }
  const sameVersion = receipt.approved.contracts.filter((row) => row?.version === expected.requestedVersion);
  // A route receipt cannot stand in for the release's requested-version mapping.
  // In particular, no attempts only proves refusal when that version is actually unsupported.
  if (original === null
    ? sameVersion.length !== 0
    : sameVersion.length !== 1 || !valid(sameVersion[0]) || sameVersion[0]?.digest !== original) {
    return gap();
  }
  const matches = original === null ? actual.attempts.length === 0 :
    actual.attempts.length > 0 && actual.attempts.every((attempt: unknown) => attempt === original);
  return observed(matches, matches ? "The exact request used no substitute contract." : "An attempt used a substitute contract or the expected route was absent.");
}
