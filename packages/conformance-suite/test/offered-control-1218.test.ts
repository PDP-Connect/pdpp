// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A page may not offer an owner action for a grant in its present state (the owner's apps page offers erasure only for
// an ended grant). Protected risk: the erase task stopped the case with "The page offers nothing matching ..." where the
// product gives the owner that action by its route.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PageTaskNotOffered, runCommands } from "../src/harness/browser/owner-pages.ts";

const pageWith = (present: boolean) => ({ evaluate: async () => present, url: async () => "http://app.test/apps", pressing: () => undefined, loadedSincePress: () => false, waitForLoadAfterPress: async () => undefined, waitForLoad: async () => undefined }) as never;

describe("the offered command", () => {
  it("ends the task as not offered when the page has no such control", async () => {
    await assert.rejects(runCommands(pageWith(false), [["offered", "css", '[data-testid="erase-{decision.grantId}"]']], new Set(["http://app.test"]), {}, { "decision.grantId": "g1" }, {}), PageTaskNotOffered);
  });
  it("goes on when the page has the control", async () => {
    await runCommands(pageWith(true), [["offered", "css", '[data-testid="erase-{decision.grantId}"]']], new Set(["http://app.test"]), {}, { "decision.grantId": "g1" }, {});
  });
});
