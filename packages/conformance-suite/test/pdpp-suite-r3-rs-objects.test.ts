// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource-server records of the error table and PDPP-Version selection. Each case judges its cited records one by
// one; the clean stand-in passes every one, and each seeded fault fails exactly the records its refusal decides.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const byPrefix = (prefix: string): FamilyCase<"resources"> => {
  const found = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(found, prefix);
  return found;
};

/** Each cited record's outcome for one case, run against the clean stand-in or one seeded fault. */
async function outcomesOf(prefix: string, fault?: ResourceFault): Promise<Readonly<Record<string, string>>> {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const families: { readonly resources: ResourcesFamily } = { resources: peer };
    const results = await runFamilyAssertions(byPrefix(prefix), { families });
    // A multi-record case names each assertion `<case>@<record>`.
    return Object.fromEntries(
      results.map((result) => [
        result.caseId.split("@").at(-1) ?? "",
        legacyOutcomeName(result.outcome) ?? result.outcome,
      ])
    );
  } finally {
    await peer.close();
  }
}

const ERRORS = "RS-6/";
const VERSIONS = "RS-11a/";
const BLOBS = "RS-18a/";
/** The records the blob case judges beside the blob headers and HEAD, which every blob fault must leave passing. */
const BLOB_OTHERS = ["RS-18a", "8.15-4", "RS-18b", "8.L2364a", "8.L2358a", "8.L2360a", "8.L2364b", "8.L2428a"];
const BLOB_HEADERS = ["8.L2367a", "8.L2369a", "8.L2380a", "8.L2384b"] as const;

const blobCase = (fault: (typeof BLOB_HEADERS)[number]) => ({
  prefix: BLOBS,
  fault,
  failing: [fault],
  passing: [...BLOB_OTHERS, ...BLOB_HEADERS.filter((record) => record !== fault)],
});

const cases: readonly {
  readonly prefix: string;
  readonly fault: ResourceFault;
  readonly failing: readonly string[];
  readonly passing: readonly string[];
}[] = [
  {
    prefix: ERRORS,
    fault: "8.L2384a",
    failing: ["8.L2384a", "RS-6", "8.L2429a"],
    passing: ["8.L2414a", "8.L2418a", "8.L2434b", "8.L2422a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2414a",
    failing: ["8.L2414a", "8.L2384a", "RS-6"],
    passing: ["8.L2418a", "8.L2434b", "8.L2422a", "8.L2429a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2418a",
    failing: ["8.L2418a", "8.L2434b", "8.L2384a", "RS-6"],
    passing: ["8.L2414a", "8.L2422a", "8.L2429a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2434b",
    failing: ["8.L2434b", "8.L2418a", "8.L2384a", "RS-6"],
    passing: ["8.L2414a", "8.L2422a", "8.L2429a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2422a",
    failing: ["8.L2422a", "8.L2384a", "RS-6"],
    passing: ["8.L2414a", "8.L2418a", "8.L2434b", "8.L2429a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2429a",
    failing: ["8.L2429a", "8.L2384a", "RS-6"],
    passing: ["8.L2414a", "8.L2418a", "8.L2434b", "8.L2422a", "8.L2500a"],
  },
  {
    prefix: ERRORS,
    fault: "8.L2500a",
    failing: ["8.L2500a"],
    passing: ["8.L2384a", "8.L2414a", "8.L2418a", "8.L2434b", "8.L2422a", "8.L2429a", "RS-6"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2482a",
    failing: ["8.L2482a", "RS-11a"],
    passing: ["8.L2482c", "8.L2482e", "8.L2417a", "8.L2417b", "8.L2417c", "8.L2442e", "8.L2484c"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2482c",
    failing: ["8.L2482c", "RS-11a"],
    passing: ["8.L2482a", "8.L2482e", "8.L2417a", "8.L2417b", "8.L2417c", "8.L2442e", "8.L2484c"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2482e",
    failing: ["8.L2482e", "8.L2417c", "8.L2417a", "8.L2417b", "8.L2482c", "8.L2484c", "RS-11a"],
    passing: ["8.L2482a", "8.L2442e"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2417a",
    failing: ["8.L2417a", "8.L2482c", "RS-11a"],
    passing: ["8.L2482a", "8.L2482e", "8.L2417b", "8.L2417c", "8.L2442e", "8.L2484c"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2417b",
    failing: ["8.L2417b", "RS-11a"],
    passing: ["8.L2482a", "8.L2482c", "8.L2482e", "8.L2417a", "8.L2417c", "8.L2442e", "8.L2484c"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2442e",
    failing: ["8.L2442e", "8.L2484c", "RS-11a"],
    passing: ["8.L2482a", "8.L2482c", "8.L2482e", "8.L2417a", "8.L2417b", "8.L2417c"],
  },
  {
    prefix: VERSIONS,
    fault: "8.L2484c",
    failing: ["8.L2484c", "RS-11a"],
    passing: ["8.L2482a", "8.L2482c", "8.L2482e", "8.L2417a", "8.L2417b", "8.L2417c", "8.L2442e"],
  },
  ...BLOB_HEADERS.map(blobCase),
];

const UNJUDGED = new Set(["8.17-18", "8.L2498c"]);

test("the clean stand-in passes the observed error, version and blob records", async () => {
  const runs = await Promise.all(
    [ERRORS, VERSIONS, BLOBS].map((prefix) => outcomesOf(prefix).then((outcomes) => [prefix, outcomes] as const))
  );
  for (const [prefix, outcomes] of runs) {
    for (const [record, outcome] of Object.entries(outcomes)) {
      // 8.L2498c stays Not run: the alias probes pass, and the whole-contract part is the implementer's statement.
      assert.equal(outcome, UNJUDGED.has(record) ? "not-verified" : "pass", `${prefix} ${record}`);
    }
  }
});

for (const { prefix, fault, failing, passing } of cases) {
  test(`the ${fault} fault fails ${failing.join(", ")} in ${prefix.slice(0, -1)}`, async () => {
    const outcomes = await outcomesOf(prefix, fault);
    for (const record of failing) {
      assert.equal(outcomes[record], "fail", `${fault} must fail ${record}: ${JSON.stringify(outcomes)}`);
    }
    for (const record of passing) {
      assert.equal(outcomes[record], "pass", `${fault} must leave ${record} passing: ${JSON.stringify(outcomes)}`);
    }
  });
}
