// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const BUNDLED_TARGET_IMPORT = /^import .* from "\.\/targets\/(?<file>[^"]+)";$/gmu;

// A product keeps its target in its own repository (docs/targets/README.md). The suite bundles only its
// self-test (its server side, and its reference client with the seeded-fault twin) and the generic HTTP target (with
// kit-target.ts, which builds it from a version 3 kit);
// anything else here is a product target that has not moved out.
test("the CLI registers only the bundled self-test and the generic HTTP target", () => {
  const cli = readFileSync(new URL("../src/cli.ts", import.meta.url), "utf8");
  const bundled = [...new Set([...cli.matchAll(BUNDLED_TARGET_IMPORT)].map((match) => match.groups?.file ?? ""))].sort(
    (a, b) => a.localeCompare(b)
  );
  assert.deepEqual(bundled, ["http-target.ts", "self-test-adapter.ts"]);
});

test("the bundled target modules and inputs are the generic ones", () => {
  const names = (folder: string) => readdirSync(new URL(folder, import.meta.url)).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(names("../src/targets/"), [
    "http-target.ts",
    // The generic HTTP target built from a version 3 kit when the run is given no --target; it names no product.
    "kit-target.ts",
    "reference-client",
    "self-test-adapter.ts",
    "self-test-client-fault-table.ts",
    "self-test-client-faults.ts",
    "self-test-client-measure.ts",
    "self-test-client-observations.ts",
    "self-test-client-readback.ts",
    "self-test-client-results.ts",
    "self-test-client-statements.ts",
    "self-test-client-verify.ts",
    "self-test-client.ts",
    "self-test-families.ts",
    "self-test-server.ts",
    "self-test-waits.ts",
  ]);
  assert.deepEqual(names("../targets/"), [
    "http-target.example.json",
    "publisher-reference.fault-coverage.tsv",
    "publisher-reference.faults.tsv",
    "publisher-reference.results.tsv",
    "self-test-client-faulty.parameters.json",
    "self-test-client-ungranted.parameters.json",
    "self-test-client.declaration.json",
    "self-test-client.fault-coverage.tsv",
    "self-test-client.faults.tsv",
    "self-test-client.parameters.json",
    "self-test-client.results.tsv",
    "self-test.expected.json",
    "site-sandbox.json",
  ]);
});
