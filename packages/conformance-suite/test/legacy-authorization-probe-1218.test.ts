// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit whose launcher can change the stored record of a grant gives the family the `legacy-authorization` failure probe, so
// 8.L2419a runs: the stored change is made on the issued grant, and the probe states no per-request trace.
//
// Protected risk: 8.L2419a ending "control:resources.openFailureProbe" on a kit that offers `fault --change`.

import assert from "node:assert/strict";
import { test } from "node:test";
import { resourceFamilyFromReads } from "../src/harness/resource-family-reads.ts";

const parts = (installLegacyAuthorization?: (grantId: string) => Promise<void>) => ({
  ...(installLegacyAuthorization && { installLegacyAuthorization }),
  fixture: () => {
    throw new Error("not read");
  },
  grant: () => {
    throw new Error("not read");
  },
});
const routes = { resource: "https://p.example", queryBase: "https://p.example/v1" };

test("the probe stores the floor-absent change on the issued grant and states no trace", async () => {
  const changed: string[] = [];
  const family = await resourceFamilyFromReads(routes, undefined, parts(async (id) => void changed.push(id)));
  const probe = await family.openFailureProbe?.("legacy-authorization");
  assert.ok(probe?.installLegacyAuthorization);
  await probe.installLegacyAuthorization({ grantId: "g1" } as never);
  assert.deepEqual(changed, ["g1"]);
  assert.equal(await probe.traceFor("r1"), null);
  assert.equal(probe.resource, "https://p.example");
});

test("broken twin: another kind is not offered, and a kit with no stored change gives no probe", async () => {
  const family = await resourceFamilyFromReads(routes, undefined, parts(async () => {}));
  await assert.rejects(
    () => family.openFailureProbe?.("internal-fault") as Promise<unknown>,
    /no declared fault\/operator-receipt hook/u
  );
  assert.equal((await resourceFamilyFromReads(routes, undefined, parts())).openFailureProbe, undefined);
});
