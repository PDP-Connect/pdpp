// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product holding several instances of a source asks the owner which to share when a request names none for a stream.
// Protected risk: the suite sending such a request without telling the owner's page task which to pick, so the review never
// opened and every multi-instance case ended "page tasks did not take the owner's decision".

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { unnamedInstancePicks } from "../src/targets/http-target.ts";

const cast = { instances: { first: "i1" } };

describe("unnamedInstancePicks", () => {
  it("picks the cast's first instance for each stream naming none, when several are held", () => {
    const picks = unnamedInstancePicks([{ name: "a", instanceIds: [] }, { name: "b", instanceIds: ["i2"] }], { storedInstances: ["i1", "i2"], cast });
    assert.deepEqual(picks, [{ stream: "a", instance: "i1" }]);
  });
  it("picks nothing when one instance is held or every stream names one", () => {
    assert.equal(unnamedInstancePicks([{ name: "a", instanceIds: [] }], { storedInstances: ["i1"], cast }), undefined);
    assert.equal(unnamedInstancePicks([{ name: "a", instanceIds: ["i1"] }], { storedInstances: ["i1", "i2"], cast }), undefined);
  });
});
