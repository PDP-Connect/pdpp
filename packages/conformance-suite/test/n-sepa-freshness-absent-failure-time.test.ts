// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2193 forbids a failure time on every client-token response, not only inside the optional freshness array. A
// target that attaches no freshness is therefore judged on what its decoded client responses carry.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { bearer, behind, json, parsed } from "./fixtures/resource-front.ts";

const CASE = "8.10-1/freshness-lists-each-authorized-instance-once";

function withoutFreshness(failure: boolean) {
  return (peer: { readonly ownerToken: string }) => ({
    edit: (exchange: Parameters<typeof bearer>[0], answer: Parameters<typeof parsed>[0]) => {
      if (bearer(exchange) === peer.ownerToken) {
        return answer;
      }
      const { freshness: _dropped, ...body } = parsed(answer);
      const rows = Array.isArray(body.data)
        ? body.data.map((row: Record<string, unknown>) => {
            const { freshness: _row, ...rest } = row;
            return rest;
          })
        : undefined;
      if (rows && typeof rows[0]?.name === "string") {
        body.data = rows;
      }
      const stamped =
        failure && rows && rows.length > 0 && typeof rows[0]?.name === "string"
          ? { ...body, data: [{ ...rows[0], last_failure_at: "2026-01-01T00:00:00Z" }, ...rows.slice(1)] }
          : body;
      return json(answer, stamped);
    },
  });
}

async function outcome(failure: boolean) {
  const probe = RESOURCE_CASES.find((item) => item.caseId === CASE);
  assert.ok(probe);
  let decided: string | undefined;
  await behind(withoutFreshness(failure) as never, async (family) => {
    const rows = await runFamilyAssertions(probe, { families: { resources: family } });
    decided = rows.find(({ caseId }) => caseId.endsWith("@8.L2193a"))?.outcome;
    assert.equal(rows.find(({ caseId }) => caseId.endsWith("@8.L2179a"))?.outcome, "not-applicable");
  });
  return decided;
}

test("8.L2193a passes without freshness when no client response carries a failure time", async () => {
  assert.equal(await outcome(false), "pass");
});

test("8.L2193a fails without freshness when a client response carries last_failure_at", async () => {
  assert.equal(await outcome(true), "fail");
});
