// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A co-located product offers a facet that can answer for a revoked bearer but cannot record the resource server's own
// lookups. Its facet must not stop the two introspection cases from taking the co-located route: the records whose Core
// condition is a separated deployment are then not applicable, and the rest are not run, with no call log invented.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { CACHED_INTROSPECTION_RESTORE_CASE, SEPARATED_HANDLE_CASE } from "../src/tests/resource-family-introspection.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;

const SEPARATED_ONLY = {
  "8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection": ["8.L2006c", "8.3-1"],
  // Not applicable only after the server's outbound connections were measured (resource-family-introspection.ts
  // measuredCoLocation); a facet with no trace leaves them not run.
  "8.L2006b/rs-enforces-the-grant-context-from-the-answer": [],
} as const;

for (const [caseId, notApplicable] of Object.entries(SEPARATED_ONLY)) {
  test(`${caseId}: a facet that cannot record calls leaves the separated-only records as the topology and the measurement allow`, async () => {
    const probe = RESOURCE_CASES.find((item) => item.caseId === caseId);
    assert.ok(probe);
    const standIn = await startResourceStandIn();
    try {
      const facet = {
        answer: () => {
          throw stop.control("resources.introspection.answer.inactive", "not revocable");
        },
        calls: () => {
          throw stop.control("resources.introspection.calls", "not recorded");
        },
      };
      const resources = {
        ...standIn,
        introspection: facet,
        openSeparatedResources: undefined,
        resourceTopology: undefined,
      } as unknown as typeof standIn;
      const rows = await runFamilyAssertions(probe, {
        families: { resources },
        applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
      });
      for (const row of rows) {
        const id = row.caseId.slice(caseId.length + 1);
        assert.equal(
          row.outcome,
          notApplicable.includes(id as never) ? "not-applicable" : "not-run",
          `${id}: ${JSON.stringify(row)}`
        );
      }
    } finally {
      await standIn.close();
    }
  });
}

// One process on both listeners is the suite's own reading of a co-located deployment, so the separated-only duties do not
// bind it. The cached-result duty has another condition, which that reading does not show absent.
const ONE_PROCESS = {
  "8.L2006b/rs-enforces-the-grant-context-from-the-answer": "not-applicable",
  "8.3-17a/separated-reads-need-introspected-bindings": "not-applicable",
  "D1a-6/restore-keeps-cached-introspection-limits": "not-run",
} as const;

for (const [caseId, expected] of Object.entries(ONE_PROCESS)) {
  test(`${caseId}: one observed process answers ${expected}, and a separated target is not excused by it`, async () => {
    const probe = [...RESOURCE_CASES, SEPARATED_HANDLE_CASE, CACHED_INTROSPECTION_RESTORE_CASE].find((item) => item.caseId === caseId);
    assert.ok(probe);
    const standIn = await startResourceStandIn();
    const topology = { state: "co-located", evidence: [{ ...MANIFEST, kind: "observed-process" }] } as const;
    const outcomes = async (resourceTopology: "separated" | undefined) => {
      const resources = {
        ...standIn,
        introspection: undefined,
        openSeparatedResources: undefined,
        resourceTopology,
      } as unknown as typeof standIn;
      return (await runFamilyAssertions(probe, { families: { resources }, applicability: { topology } })).map(({ outcome }) => outcome);
    };
    try {
      assert.deepEqual([...new Set(await outcomes(undefined))], [expected]);
      assert.ok(!(await outcomes("separated")).includes("not-applicable"));
    } finally {
      await standIn.close();
    }
  });
}
