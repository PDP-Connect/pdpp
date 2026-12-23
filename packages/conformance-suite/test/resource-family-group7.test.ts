// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Records of the record-list, paging, sync and projection transcripts. Each record a case newly judges is
// shown failing under a seeded fault that breaks the behavior it judges, and the clean stand-in passes it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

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
    return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? "", result.outcome]));
  } finally {
    await peer.close();
  }
}

const CLEAN = "pass";

const cases: readonly {
  readonly prefix: string;
  readonly fault: ResourceFault;
  readonly failing: readonly string[];
  readonly passing: readonly string[];
}[] = [
  {
    prefix: "RS-33a/",
    fault: "RS-33a",
    failing: ["RS-33a", "8.L2245d", "8.L2220a"],
    passing: ["8.L2245b"],
  },
  {
    prefix: "RS-33a/",
    fault: "8.L2245b",
    failing: ["8.L2245b"],
    passing: ["RS-33a", "8.L2245d", "8.L2220a"],
  },
  {
    prefix: "RS-26a/",
    fault: "RS-26a",
    failing: ["RS-26a", "4.3-3", "4.7-20"],
    passing: [],
  },
  {
    prefix: "RS-30c/",
    fault: "RS-30c",
    failing: ["RS-30c", "8.L2223b", "4.3-1"],
    passing: [],
  },
  {
    prefix: "RS-31a/",
    fault: "RS-31a",
    failing: ["RS-31a", "8.L2223a", "4.7-16", "4.7-17a", "4.7-17b"],
    passing: [],
  },
  {
    prefix: "RS-32a/",
    fault: "RS-32a",
    failing: ["RS-32a", "4.7-18"],
    passing: [],
  },
  {
    prefix: "RS-7b/",
    fault: "RS-7b",
    failing: ["RS-7b", "8.L2251d", "8.L2226b"],
    passing: [],
  },
  {
    prefix: "RS-8/",
    fault: "RS-8",
    failing: ["RS-8", "4.4-15"],
    passing: ["4.4-14", "8.12-19"],
  },
  {
    prefix: "RS-8/",
    fault: "4.4-14",
    failing: ["RS-8", "4.4-14", "8.12-19"],
    passing: ["4.4-15"],
  },
  {
    prefix: "RS-21b/",
    fault: "RS-21a",
    failing: ["RS-21b", "8.12-27", "4.4-1", "4.4-3"],
    passing: [],
  },
];

test("the clean stand-in passes every record the new judgements cite", async () => {
  const prefixes = ["RS-33a/", "RS-26a/", "RS-30c/", "RS-31a/", "RS-32a/", "RS-7b/", "RS-8/", "RS-21b/"];
  const runs = await Promise.all(
    prefixes.map((prefix) => outcomesOf(prefix).then((outcomes) => [prefix, outcomes] as const))
  );
  for (const [prefix, outcomes] of runs) {
    for (const [record, outcome] of Object.entries(outcomes)) {
      assert.equal(outcome, CLEAN, `${prefix} ${record}`);
    }
  }
});

for (const { prefix, fault, failing, passing } of cases) {
  test(`the ${fault} fault fails ${failing.join(", ")} in ${prefix.slice(0, -1)}`, async () => {
    const outcomes = await outcomesOf(prefix, fault);
    for (const record of failing) {
      assert.equal(outcomes[record], "fail", `${record}: ${JSON.stringify(outcomes)}`);
    }
    for (const record of passing) {
      assert.equal(outcomes[record], CLEAN, `${record}: ${JSON.stringify(outcomes)}`);
    }
  });
}
