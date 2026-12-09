// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { PAGE_CONTEXT_CASE } from "../src/tests/resource-family-page-context.ts";
import { behind } from "./fixtures/resource-front.ts";

/** The same target without the optional expansion and published-view fixtures. */
function withoutExpansionAndView(family: ResourcesFamily): ResourcesFamily {
  const { ownerQuery } = family.fixture;
  assert.ok(ownerQuery);
  const { expansion: _expansion, view: _view, ...rest } = ownerQuery;
  return { ...family, fixture: { ...family.fixture, ownerQuery: rest } };
}

const run = async (family: ResourcesFamily) => {
  const [result] = await runFamilyAssertions(PAGE_CONTEXT_CASE, { families: { resources: family } });
  assert.ok(result);
  return result;
};

test("page-cursor context: all inputs present still passes", async () => {
  await behind({}, async (family) => {
    assert.equal((await run(family)).outcome, "pass");
  });
});

test("page-cursor context: without expansion and view fixtures the case is not-run, never pass, and names the input", async () => {
  await behind({}, async (family) => {
    const result = await run(withoutExpansionAndView(family));
    assert.equal(result.outcome, "not-run");
    const text = JSON.stringify(result.outcome === "not-run" ? result.reason : result);
    assert.ok(text.includes("owner-query-view-fixture") || text.includes("owner-query-expansion-fixture"), text);
  });
});

test("page-cursor context: without expansion and view fixtures a cursor accepted under another order still fails the case", async () => {
  await behind(
    {
      forward: (exchange) => {
        const url = new URL(exchange.url);
        if (url.searchParams.has("cursor")) {
          url.searchParams.delete("order");
        }
        return { ...exchange, url };
      },
    },
    async (family) => {
      const result = await run(withoutExpansionAndView(family));
      assert.equal(result.outcome, "fail");
      assert.ok(JSON.stringify(result).includes("order"));
    }
  );
});
