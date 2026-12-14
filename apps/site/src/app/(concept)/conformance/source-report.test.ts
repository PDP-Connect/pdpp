// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSourceReport } from "./source-report.ts";

const SUITE = "a".repeat(64);
const SPEC = "b".repeat(64);
const RAW_DATA = /private|fixture-stream|secret record/u;
const RAW_DIAGNOSTIC = /sensitive response/u;
const WRONG_PINS = /different suite or Core/u;
const INVALID_REPORT = /Source report/u;

function emitted() {
  return {
    suite: "source",
    suite_version: "0.1.0",
    suite_sha256: SUITE,
    spec_sha256: SPEC,
    protocol_version: "0.1.0",
    status: "pass",
    deployment_revision: "sandbox revision",
    declaration_sha256: "c".repeat(64),
    target_sha256: "d".repeat(64),
    data: "synthetic",
    declaration: { status: "pass", source_id: "fixture source", declaration_version: "1.0.0" },
    declaration_evidence: [],
    endpoint_inventory: { status: "pass", probes: [{ index: 0, status: "pass", http_status: 200 }] },
    records: {
      status: "pass",
      streams: [{ stream: "fixture-stream", status: "pass", pages_checked: 1, records_checked: 2 }],
    },
    governance: "review-and-registration-external",
  };
}

test("Source import keeps pinned outcome and counts, not raw target metadata", () => {
  const input = emitted();
  const selected = parseSourceReport(
    {
      ...input,
      deployment_revision: "private deployment name",
      declaration: { ...input.declaration, source_id: "https://private.example", body: "secret record body" },
      endpoint_inventory: {
        ...input.endpoint_inventory,
        probes: [
          { ...input.endpoint_inventory.probes[0], diagnostics: "private endpoint", authorization: "private token" },
        ],
      },
    },
    SUITE,
    SPEC
  );
  assert.equal(selected.kind, "source");
  assert.equal(selected.status, "pass");
  assert.deepEqual(selected.pins, {
    suiteSha256: SUITE,
    specSha256: SPEC,
    declarationSha256: "c".repeat(64),
    targetSha256: "d".repeat(64),
  });
  assert.deepEqual(selected.records.streams, [{ index: 0, status: "pass", pagesChecked: 1, recordsChecked: 2 }]);
  assert.equal(selected.governance, "review-and-registration-external");
  assert.doesNotMatch(JSON.stringify(selected), RAW_DATA);
});

test("Source import distinguishes failed, incomplete and already observed checks", () => {
  const input = emitted();
  const selected = parseSourceReport(
    {
      ...input,
      status: "fail",
      endpoint_inventory: {
        status: "not-tested",
        code: "endpoint-inventory-incomplete",
        probes: input.endpoint_inventory.probes,
      },
      records: {
        status: "fail",
        streams: [{ ...input.records.streams[0], status: "fail", code: "sensitive response text" }],
      },
    },
    SUITE,
    SPEC
  );
  assert.equal(selected.status, "fail");
  assert.equal(selected.declaration.status, "pass");
  assert.equal(selected.endpointInventory.status, "not-tested");
  assert.equal(selected.endpointInventory.probes[0]?.status, "pass");
  assert.equal(selected.endpointInventory.inventoryComplete, false);
  assert.equal(selected.endpointInventory.reason, "The manifest does not attest a complete endpoint inventory.");
  assert.equal(selected.records.streams[0]?.status, "fail");
  assert.doesNotMatch(JSON.stringify(selected), RAW_DIAGNOSTIC);
});

test("Source report rejects mismatched pins, unsupported shape, and false summary rollups", () => {
  const input = emitted();
  assert.throws(() => parseSourceReport(input, SPEC, SPEC), WRONG_PINS);
  assert.throws(() => parseSourceReport(input, SUITE, SUITE), WRONG_PINS);
  for (const malformed of [
    { ...input, suite: "core" },
    { ...input, protocol_version: "0.2.0" },
    { ...input, governance: "admitted" },
    { ...input, declaration_sha256: "not a hash" },
    { ...input, status: "not-tested" },
    { ...input, endpoint_inventory: { ...input.endpoint_inventory, probes: [{ index: 3, status: "pass" }] } },
    { ...input, records: { status: "pass", streams: [{ ...input.records.streams[0], pages_checked: -1 }] } },
  ]) {
    assert.throws(() => parseSourceReport(malformed, SUITE, SPEC), INVALID_REPORT);
  }
});

test("Source import requires record observations for a passing verdict", () => {
  const input = emitted();
  assert.throws(
    () => parseSourceReport({ ...input, records: { status: "pass", streams: [] } }, SUITE, SPEC),
    INVALID_REPORT
  );
  const unchecked = parseSourceReport(
    { ...input, status: "not-tested", records: { status: "not-tested", streams: [] } },
    SUITE,
    SPEC
  );
  assert.equal(unchecked.status, "not-tested");
  assert.equal(unchecked.records.status, "not-tested");
});

test("Source import preserves complete empty endpoint inventories and failed declarations", () => {
  const input = emitted();
  const noEndpoints = { ...input, endpoint_inventory: { status: "pass", probes: [] } };
  assert.equal(parseSourceReport(noEndpoints, SUITE, SPEC).status, "pass");

  const rejected = parseSourceReport(
    {
      ...noEndpoints,
      status: "fail",
      declaration: { status: "fail", code: "declaration-digest-mismatch" },
      records: { status: "not-tested", streams: [] },
    },
    SUITE,
    SPEC
  );
  assert.equal(rejected.status, "fail");
  assert.equal(rejected.records.status, "not-tested");
});

test("Source import follows the suite's inventory verdict: public failures fail it, other unanswered probes do not", () => {
  const input = emitted();
  const answered = { index: 0, status: "pass", http_status: 200 };
  const unanswered = { index: 1, status: "not-tested", code: "declared-endpoint-inaccessible", http_status: 401 };
  const missing = { index: 1, status: "fail", code: "declared-public-endpoint-missing", http_status: 404 };

  const passes = parseSourceReport(
    { ...input, endpoint_inventory: { status: "pass", probes: [answered, unanswered] } },
    SUITE,
    SPEC
  );
  assert.equal(passes.endpointInventory.status, "pass");

  const failed = parseSourceReport(
    {
      ...input,
      status: "fail",
      endpoint_inventory: { status: "fail", code: "declared-public-endpoint-missing", probes: [answered, missing] },
    },
    SUITE,
    SPEC
  );
  assert.equal(failed.endpointInventory.status, "fail");
  assert.equal(failed.status, "fail");

  const unverified = parseSourceReport(
    {
      ...input,
      status: "not-tested",
      endpoint_inventory: {
        status: "not-tested",
        code: "public-endpoint-response-unverified",
        probes: [{ index: 0, status: "not-tested", code: "public-endpoint-response-unverified", http_status: 200 }],
      },
    },
    SUITE,
    SPEC
  );
  assert.equal(unverified.endpointInventory.inventoryComplete, true);
  assert.equal(
    unverified.endpointInventory.reason,
    "A declared public endpoint answered 200 without a usable JSON object."
  );
});

test("Source import refuses an inventory verdict its probes contradict", () => {
  const input = emitted();
  const missing = { index: 0, status: "fail", code: "declared-public-endpoint-missing", http_status: 404 };
  for (const inventory of [
    { status: "pass", probes: [missing] },
    { status: "fail", code: "declared-public-endpoint-missing", probes: [{ index: 0, status: "pass" }] },
    { status: "not-tested", probes: [{ index: 0, status: "pass" }] },
    { status: "pass", code: "endpoint-inventory-incomplete", probes: [{ index: 0, status: "pass" }] },
    { status: "not-tested", code: "unknown-code", probes: [{ index: 0, status: "pass" }] },
  ]) {
    assert.throws(
      () => parseSourceReport({ ...input, status: "fail", endpoint_inventory: inventory }, SUITE, SPEC),
      INVALID_REPORT
    );
  }
});
