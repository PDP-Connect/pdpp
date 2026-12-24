// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product holding several instances of a source asks the owner which to share when a request names none for a stream.
// Protected risk: the suite sending such a request without telling the owner's page task which to pick, so the review never
// opened and every multi-instance case ended "page tasks did not take the owner's decision".

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { instancePickLists } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { unnamedInstancePicks } from "../src/targets/http-target.ts";

const cast = { instances: { first: "i1" } };
const sourceId = "https://fixture.invalid/source";
const runWith = (parameters: object, secrets: Record<string, string> = {}) => ({ parameters, secrets }) as unknown as KitRun;
const run = runWith({});

describe("unnamedInstancePicks", () => {
  it("picks the cast's first instance for each stream naming none, when several are held", () => {
    const picks = unnamedInstancePicks(run, [{ name: "a", instanceIds: [] }, { name: "b", instanceIds: ["i2"] }], { storedInstances: ["i1", "i2"], cast, sourceId });
    assert.deepEqual(picks, [{ stream: "a", instance: "i1" }]);
  });
  it("picks nothing when one instance is held or every stream names one", () => {
    assert.equal(unnamedInstancePicks(run, [{ name: "a", instanceIds: [] }], { storedInstances: ["i1"], cast, sourceId }), undefined);
    assert.equal(unnamedInstancePicks(run, [{ name: "a", instanceIds: ["i1"] }], { storedInstances: ["i1", "i2"], cast, sourceId }), undefined);
  });
  // The page offers the product's own connection ids; the rows it serves carry another handle for the same connection.
  it("asks the page for the kit's own name of the connection, and keeps the served handle for the grant's rows", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the kit writes these placeholders literally; the run fills them in.
    const named = runWith({ connectionAliases: { [sourceId]: { first: "${FIRST}", second: "${SECOND}" } } }, { FIRST: "cin_1", SECOND: "cin_2" });
    const picks = unnamedInstancePicks(named, [{ name: "a", instanceIds: [] }], { storedInstances: ["i1", "i2"], cast, sourceId });
    assert.deepEqual(picks, [{ stream: "a", instance: "i1", named: "cin_1" }]);
    assert.deepEqual(instancePickLists(picks)["decision.pickInstances"], [{ stream: "a", instance: "cin_1" }]);
  });
});
