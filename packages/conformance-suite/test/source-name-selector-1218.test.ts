// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's apps page names a source "<name>:<owner address>". Protected risk: ending or erasing on that page stopped
// with "The page offers nothing matching pdpp-grants-list-<alias>" because the task named the whole alias address.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fillSelector } from "../src/harness/browser/owner-pages.ts";

describe("the source name a page selector may use", () => {
  it("fills {sourceName} as the last part of the alias and leaves the owner's address to a prefix match", () => {
    assert.equal(fillSelector('[data-testid^="pdpp-grants-list-{sourceName}:"]', { sourceName: "conformance-notes" }), '[data-testid^="pdpp-grants-list-conformance-notes:"]');
  });
  it("refuses a name that would change the selector", () => {
    assert.throws(() => fillSelector("[x={sourceName}]", { sourceName: 'a"]' }));
  });
});
