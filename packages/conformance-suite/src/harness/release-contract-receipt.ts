// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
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

/** Redacted inputs from trusted evidence producers, not approval inferred from product HTTP responses. */
export interface ReleaseContractReceipt {
	readonly provenance: "independently-observed-release";
	readonly releaseDigest: string;
	readonly observationId: string;
	readonly inventoryComplete: boolean;
	readonly approved: {
		readonly provenance: "release-owner-approved-inventory";
		readonly releaseDigest: string;
		readonly approvalId: string;
		readonly inventoryComplete: boolean;
		readonly contracts: readonly Contract[];
		readonly routes: readonly ApprovedRoute[];
	};
	readonly served: readonly Contract[];
	readonly routing?: readonly (ApprovedRoute & {
		readonly releaseDigest: string;
		readonly provenance: "independent-router-capture";
		readonly requestId: string;
		readonly observationId: string;
		readonly attempts: readonly string[];
		readonly complete: boolean;
	})[];
}

interface ObservedRequest {
	readonly requestId: string;
	readonly requestedVersion: string;
}

const digest = (value: unknown): value is string =>
	typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const identified = (value: unknown): value is string =>
	typeof value === "string" && value.trim().length > 0;
const valid = (entry: Contract | undefined) =>
	entry != null &&
	digest(entry.digest) &&
	identified(entry.version) &&
	typeof entry.compatibleWithCore01 === "boolean";

function observed(matches: boolean, detail: string): AssertionOutcome {
	const evidence = [
		{
			source: "Independent release receipt and approved contract inventory",
			observation: detail,
		},
	] as const;
	return matches
		? { outcome: "pass", evidence }
		: { outcome: "fail", detail, evidence };
}

function missing(member: string, explanation: string): AssertionOutcome {
	return {
		outcome: "not-run",
		reason: reason.control(
			`reviewReceipts.contractInventory.${member}`,
			explanation,
		),
	};
}

function approvedForRelease(
	receipt: ReleaseContractReceipt | undefined,
): receipt is ReleaseContractReceipt {
	return (
		receipt?.provenance === "independently-observed-release" &&
		digest(receipt.releaseDigest) &&
		identified(receipt.observationId) &&
		receipt.approved?.provenance === "release-owner-approved-inventory" &&
		receipt.approved.releaseDigest === receipt.releaseDigest &&
		identified(receipt.approved.approvalId) &&
		receipt.approved.approvalId !== receipt.observationId &&
		receipt.approved.inventoryComplete === true
	);
}

function approvedContracts(
	receipt: ReleaseContractReceipt,
): Map<string, Contract> | undefined {
	const contracts = receipt.approved.contracts;
	if (
		!Array.isArray(contracts) ||
		contracts.length !== 2 ||
		!contracts.every(valid)
	) {
		return undefined;
	}
	const approved = new Map(contracts.map((row) => [row.digest, row]));
	return approved.size === 2 &&
		new Set(contracts.map(({ version }) => version)).size === 2 &&
		contracts.some(
			({ version, compatibleWithCore01 }) =>
				version === "0.1" && compatibleWithCore01,
		) &&
		contracts.some(({ compatibleWithCore01 }) => !compatibleWithCore01)
		? approved
		: undefined;
}

export function judgeReleaseInventory(
	receipt: ReleaseContractReceipt | undefined,
): AssertionOutcome {
	const approvalGap = () =>
		missing(
			"approved",
			"A separately attributed, complete owner-approved two-contract mapping for the exact release.",
		);
	const servedGap = () =>
		missing(
			"served",
			"A separately attributed, complete served inventory matching both contracts approved for the exact release.",
		);
	if (!approvedForRelease(receipt)) {
		return approvalGap();
	}
	const approved = approvedContracts(receipt);
	if (!approved) {
		return approvalGap();
	}
	if (!Array.isArray(receipt.served) || !receipt.served.every(valid)) {
		return servedGap();
	}
	const versions = new Map<string, string>();
	let duplicate = false;
	for (const row of receipt.served) {
		const expected = approved.get(row.digest);
		const prior = versions.get(row.version);
		if (
			(prior && prior !== row.digest) ||
			(row.version === "0.1" && !row.compatibleWithCore01) ||
			(expected &&
				(expected.version !== row.version ||
					expected.compatibleWithCore01 !== row.compatibleWithCore01)) ||
			(!expected &&
				(receipt.inventoryComplete === true ||
					receipt.approved.contracts.some(
						(contract) => contract.version === row.version,
					)))
		) {
			return observed(
				false,
				"The observed release served a contract under an incompatible, shared, or unapproved mapping.",
			);
		}
		duplicate ||= prior === row.digest;
		versions.set(row.version, row.digest);
	}
	if (
		receipt.inventoryComplete !== true ||
		duplicate ||
		versions.size !== approved.size
	) {
		return servedGap();
	}
	return observed(
		true,
		"Both independently observed served contracts match the approved mappings; the incompatible contract has a distinct identifier.",
	);
}

const routingGap = () =>
	missing(
		"routing",
		"One independently attributable, same-release complete attempt sequence for the exact observed request and approved original contract.",
	);

/** A response header never supplies the attempt list or contract approval. */
export function judgeOriginalRoute(
	receipt: ReleaseContractReceipt | undefined,
	request: ObservedRequest,
): AssertionOutcome {
	if (
		!approvedForRelease(receipt) ||
		judgeReleaseInventory(receipt).outcome !== "pass" ||
		!identified(request.requestId) ||
		!identified(request.requestedVersion) ||
		!Array.isArray(receipt.approved.routes) ||
		!Array.isArray(receipt.routing)
	) {
		return routingGap();
	}
	const captures = receipt.routing.filter(
		(route) => route?.requestId === request.requestId,
	);
	const [actual] = captures;
	if (
		captures.length !== 1 ||
		!actual ||
		!identified(actual.requestAlias) ||
		actual.provenance !== "independent-router-capture" ||
		actual.complete !== true ||
		!identified(actual.observationId) ||
		actual.observationId === receipt.observationId ||
		actual.observationId === receipt.approved.approvalId ||
		actual.releaseDigest !== receipt.releaseDigest ||
		actual.requestedVersion !== request.requestedVersion ||
		!Array.isArray(actual.attempts) ||
		!actual.attempts.every(digest)
	) {
		return routingGap();
	}
	const entries = receipt.approved.routes.filter(
		(route) => route?.requestAlias === actual.requestAlias,
	);
	const [expected] = entries;
	// The complete approved and observed inventory, not the empty log, establishes that a version is unsupported.
	const declared = receipt.approved.contracts.find(
		(contract) => contract.version === request.requestedVersion,
	);
	const original = declared?.digest ?? null;
	if (
		entries.length !== 1 ||
		!expected ||
		expected.requestedVersion !== request.requestedVersion ||
		expected.originalContractDigest !== original ||
		actual.originalContractDigest !== original
	) {
		return routingGap();
	}
	const matches =
		original === null
			? actual.attempts.length === 0
			: actual.attempts.length > 0 &&
				actual.attempts.every((attempt: string) => attempt === original);
	return observed(
		matches,
		matches
			? "The exact request used no substitute contract."
			: "An attempt used a substitute contract or the expected route was absent.",
	);
}

/** Select a single exact existing exchange. Ignore trace rows from unrelated requests. */
export function judgeCapturedOriginalRoute(
	receipt: ReleaseContractReceipt | undefined,
	captured: readonly ObservedRequest[],
): AssertionOutcome {
	if (!Array.isArray(receipt?.routing)) {
		return routingGap();
	}
	const matched = captured.filter((request) =>
		receipt.routing?.some((route) => route?.requestId === request.requestId),
	);
	const [request] = matched;
	if (matched.length !== 1 || !request) {
		return routingGap();
	}
	const outcome = judgeOriginalRoute(receipt, request);
	if (outcome.outcome !== "pass" && outcome.outcome !== "fail") {
		return outcome;
	}
	// Keep a join key for the private wire evidence without emitting the original Request-Id.
	const fingerprint = createHash("sha256")
		.update(request.requestId)
		.digest("hex");
	return {
		...outcome,
		evidence: [
			...outcome.evidence,
			{
				source: "Existing version selection exchange",
				observation: `The independent route receipt matches the captured Request-Id (SHA-256 ${fingerprint}).`,
			},
		],
	};
}
