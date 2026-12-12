// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located routes in tests/separated-local-sepb.ts judge each read from the product's own HTTP answer after a
// stored change the facet can make. This file runs the cases that take them against the resources stand-in, declared
// co-located, and shows each record decided by the route rather than left not run.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const APPLICABILITY = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;
const VERSIONS = "7-1469-1/separated-grant-declaration-and-http-versions-are-independent";
const KINDS = "8.L1958a/separated-introspection-selects-token-kind";

async function outcomes(caseId: string, separated?: "ignore-grant-version") {
  const probe = SEPARATED_RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(probe, caseId);
  const resources = await startResourceStandIn(undefined, undefined, separated ? { separated } : {});
  try {
    const facet = resources.introspection;
    assert.ok(facet);
    const local = {
      ...resources,
      openSeparatedResources: undefined,
      introspection: { ...facet, localEquivalent: true as const },
    } as unknown as ResourcesFamily;
    const rows = await runFamilyAssertions(probe, { families: { resources: local }, applicability: APPLICABILITY });
    return Object.fromEntries(rows.map((row) => [row.caseId.slice(caseId.length + 1), row.outcome]));
  } finally {
    await resources.close();
  }
}

test("an unsupported grant major and HTTP contract are refused while a new declaration revision is not (7-1469-1)", async () => {
  assert.deepEqual(await outcomes(VERSIONS), { "7-1469-1": "pass", "8.L2417a": "pass", "8.L2417c": "pass" });
});

test("a server that reads an unsupported stored grant major as a supported grant fails Core 2417's grant arms", async () => {
  assert.deepEqual(await outcomes(VERSIONS, "ignore-grant-version"), {
    "7-1469-1": "fail",
    "8.L2417a": "fail",
    "8.L2417c": "fail",
  });
});

test("owner and client bearers, an unknown kind and a case-differing kind are told apart (8.L1958a, RS-4)", async () => {
  const rows = await outcomes(KINDS);
  assert.equal(rows["8.L1958a"], "pass");
  assert.equal(rows["RS-4"], "pass");
});
