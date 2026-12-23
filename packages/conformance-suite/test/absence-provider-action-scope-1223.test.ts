// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decideAbsence } from "../src/run/absence-3.ts";

test("a generic resource write cannot decide that provider-permissioned actions are absent", async () => {
  const got = await decideAbsence({
    roles: ["resource-server"],
    items: { "provider-actions": { answer: false, source: "repo:src/provider.ts#L1" } },
  }, {
    readRepoFile: () => "product inventory",
    world: { addresses: {}, async send() { throw new Error("no generic read/write probe should run"); } },
  });
  assert.equal(got.inapplicable.length, 0);
  assert.equal(got.contradictions.length, 0);
  assert.match(got.notRun[0] ?? "", /provider-actions.*probe is not written/u);
});
