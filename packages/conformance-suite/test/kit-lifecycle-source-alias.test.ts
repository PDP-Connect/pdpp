// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SOURCE } from "../src/harness/client-selection.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ownerEndingsFromKit } from "../src/harness/seed/owner-ending-routes.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

function aliasedRun(): KitRun {
  const base = runFor("https://fixture.invalid");
  return {
    ...base,
    parameters: {
      ...base.parameters,
      sourceAliases: { [DEFAULT_SOURCE]: "synthetic-source" },
      routes: {
        ...base.parameters.routes,
        ownerClientEnd: { method: "POST", url: "{as}/sources/{sourceAlias}/clients/{client.id}/end", as: "owner" },
        ownerGrants: { method: "GET", url: "{as}/sources/{sourceAlias}/grants", as: "owner", returns: { grantIds: "$.data[*].id" } },
        grantErase: { method: "POST", url: "{as}/sources/{sourceAlias}/grants/{grantId}/erase", as: "owner", body: { timing: "{timing}", advance: "{advance}" } },
      },
    },
  };
}

test("programmatic owner ending and its grant inventory bind the declared source alias", async t => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const sent = input instanceof Request ? input : new Request(input);
    paths.push(new URL(sent.url).pathname);
    return Response.json({ data: [{ id: "fixture-grant" }] });
  });
  const members = ownerEndingsFromKit(aliasedRun());
  assert.equal((await members.programmatic?.submit({ clientId: "fixture-client" }, {}))?.status, 200);
  assert.deepEqual(await members.grantIds?.(), ["fixture-grant"]);
  assert.deepEqual(paths, ["/sources/synthetic-source/clients/fixture-client/end", "/sources/synthetic-source/grants"]);
});

test("owner erasure sends its declared source and preserves the requested disposition", async t => {
  const seen: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const sent = new Request(input, init);
    seen.push(new URL(sent.url).pathname, await sent.json());
    return Response.json({});
  });
  const members = lifecycleMembersFromRoutes({ run: aliasedRun(), issueGrant: async () => null });
  assert.equal((await members.ownerErase?.("fixture-grant", "at-end"))?.acknowledged, true);
  assert.deepEqual(seen, ["/sources/synthetic-source/grants/fixture-grant/erase", { timing: "at-end", advance: true }]);
});
