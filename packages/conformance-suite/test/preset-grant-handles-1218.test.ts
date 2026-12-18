// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A grant issued from a selection preset names its accounts by the handle the owner picked. The client then asks for a
// record under the grant's own handle, not the stored one. Protected risk: a preset grant read answers 404 for every
// record because the suite asked under the stored handle.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantedHandles, pickedSelection } from "../src/harness/journey/authorization-journey.ts";

describe("handles of a preset grant", () => {
  it("map the picked account to the handle the grant names", () => {
    const issued = [{ type: "x", grant: { streams: [{ name: "notes", instance_ids: ["pwi_abc"] }] } }];
    assert.deepEqual(grantedHandles(pickedSelection([{ stream: "notes", instance: "conformance-notes:0x1" }]), issued), {
      "conformance-notes:0x1": "pwi_abc",
    });
  });
  it("name none when nothing was picked", () => {
    assert.equal(grantedHandles(pickedSelection(undefined), [{ grant: { streams: [{ name: "notes", instance_ids: ["pwi_abc"] }] } }]), undefined);
  });
});
