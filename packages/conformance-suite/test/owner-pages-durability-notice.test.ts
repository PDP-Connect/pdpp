// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's durability statement, read from the `history` page task's `durability` region (Core 1828). Protected risk:
// a kit that names the region but gives no erasure record of its own reading as having no statement, so the one-disk
// durability case is left not run on "no durability statement" although the page shows one.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { OwnerPages } from "../src/harness/browser/flip-pages-owner-browser.ts";
import { withOwnerPages } from "../src/harness/families/flip-pages-owner-members.ts";

const pagesShowing = (captured: Record<string, { found: boolean; text?: string }>): OwnerPages =>
  ({
    task: () => undefined,
    regions: (task: string) => (task === "history" ? ["durability", "pending"] : undefined),
    run: async () => ({ kind: "ran", writes: [], ran: { address: "https://app.example/apps", captured } }),
  }) as unknown as OwnerPages;

describe("the owner's durability statement from the history page task", () => {
  it("reads the statement the page shows when the kit gives no erasure record", async () => {
    const members = withOwnerPages({}, { pages: pagesShowing({ durability: { found: true, text: "Kept on one disk." } }), scope: async () => ({}) });
    assert.deepEqual(await members.erasureEvidence?.durabilityNotice?.(), { ownerSurfacesRead: ["https://app.example/apps"], prose: ["Kept on one disk."] });
  });

  it("reports the page as carrying no statement when the region is empty (broken twin)", async () => {
    const members = withOwnerPages({}, { pages: pagesShowing({ durability: { found: false } }), scope: async () => ({}) });
    assert.deepEqual(await members.erasureEvidence?.durabilityNotice?.(), { absent: true, ownerSurfacesRead: ["https://app.example/apps"] });
  });

  it("stops a case that needs the erasure record, naming it, rather than inventing one", async () => {
    const members = withOwnerPages({}, { pages: pagesShowing({}), scope: async () => ({}) });
    await assert.rejects(Promise.resolve(members.erasureEvidence?.instruction("grt_1")), (error) => error instanceof CaseStop && error.outcome.reason.code === "control:lifecycleDeployment.open.erasureEvidence");
  });
});
