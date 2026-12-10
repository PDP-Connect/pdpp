// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const cache = "8.L1957b/rs-cached-introspection-ages-out";
const grant = "8.L2006b/rs-enforces-the-grant-context-from-the-answer";

for (const [caseId, fault, records] of [
  [cache, "8.L1957b", ["RS-3c", "S10-token-security-4"]],
  // 8.L2018a (a cache that outlives `exp`) is no longer separable here: the case no longer moves a clock to put `exp`
  // inside the cache window, and a short access-token lifetime is a separate deployment input.
  [grant, "8.3-12", ["RS-30a", "RS-30b"]],
  [grant, "8.3-13", ["RS-30a", "RS-30b"]],
  [grant, "8.3-15", ["RS-30a", "RS-30b"]],
  [grant, "8.3-14", ["RS-30b"]],
] as const) {
  test(`${fault} judges ${records.join(", ")} through the deciding exchanges`, async () => {
    const probe = RESOURCE_CASES.find((item) => item.caseId === caseId);
    assert.ok(probe);
    const resources = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 3 });
    try {
      const run = () => runFamilyAssertions(probe, { families: { resources } });
      const clean = await run();
      resources.fault(fault);
      const broken = await run();
      for (const id of records) {
        const good = clean.find((row) => row.caseId === `${caseId}@${id}`);
        assert.equal(good?.outcome, "pass", JSON.stringify(good));
        assert.ok(good.evidence.some(({ observation }) => observation.includes("introspection")));
        assert.equal(broken.find((row) => row.caseId === `${caseId}@${id}`)?.outcome, "fail");
      }
    } finally {
      await resources.close();
    }
  });
}
