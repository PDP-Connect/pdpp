// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's own list of client grants comes from the kit's `ownerGrants` route, so the case that must show an owner read
// made no grant (Core 1960) reads the product's own list before and after the read, and stays Not run for a kit with none.
//
// Protected risk: 8.L1960b ending "resources.ownerGrantList" Not run on every kit run, though the kit binds `ownerGrants`.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ownerGrantListOfKit, resourceFamilyFromReads } from "../src/harness/resource-family-reads.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const withRoute = (route?: Record<string, unknown>): KitRun => {
  const run = runFor("http://127.0.0.1:9");
  const { ownerGrants: _drop, ...routes } = (run.parameters.routes ?? {}) as Record<string, unknown>;
  return { ...run, parameters: { ...run.parameters, routes: { ...routes, ...(route && { ownerGrants: route }) } } } as unknown as KitRun;
};

test("the list is the address the route names and the ids its returns path reads", () => {
  const { ownerGrantList } = ownerGrantListOfKit(
    withRoute({ method: "GET", url: "{as}/grants", as: "owner", returns: { grantIds: "$.grants[*].grant_id" } })
  );
  assert.ok(ownerGrantList);
  assert.equal(ownerGrantList.url, "http://127.0.0.1:9/grants");
  assert.deepEqual(ownerGrantList.idsOf({ grants: [{ grant_id: "g1" }, { grant_id: "g2" }] }), ["g1", "g2"]);
  assert.deepEqual(ownerGrantList.idsOf({ grants: [] }), []);
});

test("broken twin: a body that is not the list reads as no list, never as an empty one", () => {
  const { ownerGrantList } = ownerGrantListOfKit(
    withRoute({ method: "GET", url: "{as}/grants", as: "owner", returns: { grantIds: "$.grants[*].grant_id" } })
  );
  assert.equal(ownerGrantList?.idsOf({ error: "forbidden" }), undefined);
  assert.equal(ownerGrantList?.idsOf({ grants: [{ grant_id: 3 }] }), undefined);
});

test("no route, or a route that maps no grantIds, states no list", () => {
  assert.deepEqual(ownerGrantListOfKit(withRoute()), {});
  assert.deepEqual(ownerGrantListOfKit(withRoute({ method: "GET", url: "{as}/grants", as: "owner" })), {});
});

test("the list reaches the family the case reads", async () => {
  const family = await resourceFamilyFromReads({ resource: "https://p.example", queryBase: "https://p.example/v1" }, undefined, {
    ...ownerGrantListOfKit(withRoute({ method: "GET", url: "{as}/grants", as: "owner", returns: { grantIds: "$.grants[*].grant_id" } })),
    fixture: () => {
      throw new Error("not read");
    },
    grant: () => {
      throw new Error("not read");
    },
  });
  assert.equal(family.ownerGrantList?.url, "http://127.0.0.1:9/grants");
});
