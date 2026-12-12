// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 4.7-18 is decided by the same request under two current schemas, never by two differently named requests.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MIXED_INVENTED_FIELD } from "../src/harness/families/resources.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { behind, byId, json, parsed } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

type Edit = Parameters<typeof startEditProxy>[1];

/** The failure probe is its own target; route it through the same edit as the ordinary reads. */
const outcomes = async (edit: Edit) => {
  let found: Record<string, string> = {};
  await behind(edit, async (family) => {
    const open = family.openFailureProbe;
    assert.ok(open);
    const proxied: typeof family = {
      ...family,
      openFailureProbe: async (kind) => {
        const probe = await open(kind);
        const front = await startEditProxy(probe.queryBase, edit);
        return {
          ...probe,
          queryBase: `${front.origin}/v1`,
          resource: front.origin,
          close: async () => {
            await front.close();
            await probe.close();
          },
        };
      },
    };
    const results = await runLegacyFamilyAssertions(byId("RS-32a"), { families: { resources: proxied } });
    found = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@")[1] ?? caseId, outcome]));
  });
  return found;
};

test("the clean stand-in passes 4.7-18 on the same request under two current schemas", async () => {
  const found = await outcomes({ edit: (_exchange, response) => response });
  assert.equal(found["4.7-18"], "pass");
  assert.equal(found["RS-32a"], "pass");
});

test("a refusal that changes once the denied field is declared fails 4.7-18 only", async () => {
  let seen = 0;
  const found = await outcomes({
    edit: (exchange, response) => {
      if (response.status !== 403 || !exchange.url.searchParams.get("fields")?.includes(MIXED_INVENTED_FIELD)) {
        return response;
      }
      seen += 1;
      return seen === 1 ? response : json(response, { ...parsed(response), schema_hint: "declared" });
    },
  });
  assert.equal(found["4.7-18"], "fail");
  assert.equal(found["RS-32a"], "pass");
});
