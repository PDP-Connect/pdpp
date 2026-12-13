// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
	judgeOriginalRoute,
	judgeReleaseInventory,
	type ReleaseContractReceipt,
} from "../src/harness/release-contract-receipt.ts";

const core = {
	digest: "a".repeat(64),
	version: "0.1",
	compatibleWithCore01: true,
};
const next = {
	digest: "b".repeat(64),
	version: "1.0",
	compatibleWithCore01: false,
};
const release = "c".repeat(64);
const route = {
	requestAlias: "synthetic-a",
	requestedVersion: "0.1",
	originalContractDigest: core.digest,
};
const request = {
	requestId: "synthetic-request",
	requestedVersion: route.requestedVersion,
};
const receipt = {
	provenance: "independently-observed-release",
	releaseDigest: release,
	inventoryComplete: true,
	observationId: "inventory-observer",
	served: [core, next],
	approved: {
		provenance: "release-owner-approved-inventory",
		releaseDigest: release,
		approvalId: "owner-approval",
		inventoryComplete: true,
		contracts: [core, next],
		routes: [route],
	},
} as const satisfies ReleaseContractReceipt;

test("incompatible contracts require separate identifiers on the approved exact release", () => {
	assert.equal(judgeReleaseInventory(receipt).outcome, "pass");
	assert.equal(
		judgeReleaseInventory({
			...receipt,
			served: [core, { ...next, version: "0.1" }],
		}).outcome,
		"fail",
	);
	assert.equal(
		judgeReleaseInventory({ ...receipt, served: [core] }).outcome,
		"not-run",
	);
	assert.equal(
		judgeReleaseInventory({ ...receipt, releaseDigest: "d".repeat(64) })
			.outcome,
		"not-run",
	);
});

test("the observed route must retain the original request identity and exact ordered attempts", () => {
	const sample = {
		...route,
		provenance: "independent-router-capture" as const,
		complete: true,
		releaseDigest: release,
		requestId: request.requestId,
		observationId: "router-observer",
		attempts: [core.digest],
	};
	assert.equal(
		judgeOriginalRoute({ ...receipt, routing: [sample] }, request).outcome,
		"pass",
	);
	assert.equal(
		judgeOriginalRoute(
			{
				...receipt,
				routing: [{ ...sample, attempts: [core.digest, next.digest] }],
			},
			request,
		).outcome,
		"fail",
	);
	assert.equal(
		judgeOriginalRoute(
			{ ...receipt, routing: [{ ...sample, requestAlias: "another" }] },
			request,
		).outcome,
		"not-run",
	);
});

test("the route agreement cannot manufacture a supported or unsupported version binding", () => {
	const capture = {
		...route,
		provenance: "independent-router-capture" as const,
		complete: true,
		releaseDigest: release,
		requestId: request.requestId,
		observationId: "router-observer",
		attempts: [core.digest],
	};
	const noDispatch = { ...route, originalContractDigest: null, attempts: [] };
	const incorrectlyUnbound = {
		...receipt,
		approved: { ...receipt.approved, routes: [noDispatch] },
		routing: [{ ...capture, ...noDispatch }],
	};
	assert.equal(
		judgeOriginalRoute(incorrectlyUnbound, request).outcome,
		"not-run",
	);

	const conflicting = {
		...receipt,
		approved: {
			...receipt.approved,
			contracts: [core, { ...next, version: route.requestedVersion }],
		},
		routing: [capture],
	};
	assert.equal(judgeOriginalRoute(conflicting, request).outcome, "not-run");

	const unsupported = { ...noDispatch, requestedVersion: "2.0" };
	assert.equal(
		judgeOriginalRoute(
			{
				...receipt,
				approved: { ...receipt.approved, routes: [unsupported] },
				routing: [{ ...capture, ...unsupported }],
			},
			{ ...request, requestedVersion: "2.0" },
		).outcome,
		"pass",
	);
	assert.equal(
		judgeOriginalRoute(
			{ ...receipt, routing: [{ ...capture, releaseDigest: "d".repeat(64) }] },
			request,
		).outcome,
		"not-run",
	);
	assert.equal(
		judgeOriginalRoute(
			{ ...receipt, routing: [{ ...capture, complete: false }] },
			request,
		).outcome,
		"not-run",
	);
});

test("a complete observed inventory requires distinct release approval and exactly two coherent contracts", () => {
	assert.equal(
		judgeReleaseInventory({
			...receipt,
			approved: { ...receipt.approved, approvalId: receipt.observationId },
		}).outcome,
		"not-run",
	);
	assert.equal(
		judgeReleaseInventory({
			...receipt,
			approved: { ...receipt.approved, inventoryComplete: false },
		}).outcome,
		"not-run",
	);
	assert.equal(
		judgeReleaseInventory({
			...receipt,
			approved: { ...receipt.approved, contracts: [core] },
			served: [core],
		}).outcome,
		"not-run",
	);
	assert.equal(
		judgeReleaseInventory({ ...receipt, served: [core, core, next] }).outcome,
		"not-run",
	);
	assert.equal(
		judgeReleaseInventory({
			...receipt,
			served: [core, { ...next, digest: "d".repeat(64) }],
		}).outcome,
		"fail",
	);
});

test("the no-substitution decision needs the exact request ID, version and independently identified complete capture", () => {
	const sample = {
		...route,
		provenance: "independent-router-capture" as const,
		complete: true,
		releaseDigest: release,
		requestId: request.requestId,
		observationId: "router-observer",
		attempts: [core.digest],
	};
	assert.equal(
		judgeOriginalRoute(
			{ ...receipt, routing: [sample] },
			{ ...request, requestId: "different-request" },
		).outcome,
		"not-run",
	);
	assert.equal(
		judgeOriginalRoute(
			{ ...receipt, routing: [sample] },
			{ ...request, requestedVersion: "2.0" },
		).outcome,
		"not-run",
	);
	assert.equal(
		judgeOriginalRoute({ ...receipt, routing: [sample, sample] }, request)
			.outcome,
		"not-run",
	);
	assert.equal(
		judgeOriginalRoute(
			{
				...receipt,
				routing: [{ ...sample, observationId: receipt.approved.approvalId }],
			},
			request,
		).outcome,
		"not-run",
	);

	const unserved = {
		...route,
		requestedVersion: "2.0",
		originalContractDigest: null,
	};
	const unsupported = {
		...receipt,
		approved: { ...receipt.approved, routes: [unserved] },
	};
	const refusal = { ...sample, ...unserved, attempts: [] };
	assert.equal(
		judgeOriginalRoute(
			{ ...unsupported, routing: [refusal] },
			{ ...request, requestedVersion: "2.0" },
		).outcome,
		"pass",
	);
	assert.equal(
		judgeOriginalRoute(
			{ ...unsupported, inventoryComplete: false, routing: [refusal] },
			{ ...request, requestedVersion: "2.0" },
		).outcome,
		"not-run",
	);
});
