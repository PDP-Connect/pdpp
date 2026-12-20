// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { erasureOnPage, listedEnding, withOwnerPages } from "../src/harness/families/flip-pages-owner-members.ts";

const pages = (ran: string[]) =>
  ({
    task: (name: string) => ({ commands: [["click", "css", `{decision.grantId}`], ["click", "css", name === "erase" ? "{decision.timing}" : "{decision.disposition}"]] }),
    regions: () => undefined,
    run: async (name: string) => {
      ran.push(name);
      return { kind: "ran", writes: [{ status: 200, method: "POST", url: "http://x/end", body: null }], ran: {}, finalUrl: "http://x", html: "" };
    },
  }) as never;

const members = (review: unknown, ran: string[], routed: string[]) =>
  withOwnerPages(
    {
      ownerReview: review,
      ownerEnd: async () => {
        routed.push("end");
        return { acknowledged: true, status: 202 };
      },
      ownerErase: async () => {
        routed.push("erase");
        return { acknowledged: true, status: 202 };
      },
    } as never,
    { pages: pages(ran), scope: async () => ({}) }
  );

test("an ending the owner's review does not list stays on the route", async () => {
  const ran: string[] = [];
  const routed: string[] = [];
  const product = members(async () => ({ grants: [] }), ran, routed);
  assert.deepEqual(await product.ownerEnd?.(["g1"], { g1: "delete" }), { acknowledged: true, status: 202 });
  assert.deepEqual(ran, []);
  assert.deepEqual(routed, ["end"]);
});

test("an ending whose review does not answer stays on the route", async () => {
  const ran: string[] = [];
  const routed: string[] = [];
  const product = members(
    async () => {
      throw new Error("answered 503");
    },
    ran,
    routed
  );
  assert.equal((await product.ownerEnd?.(["g1"], { g1: "keep" }))?.status, 202);
  assert.deepEqual(ran, []);
  assert.deepEqual(routed, ["end"]);
});

test("a listed ending is pressed on the page", async () => {
  const ran: string[] = [];
  const routed: string[] = [];
  const product = members(async () => ({ grants: [{ grantId: "g1", choices: ["keep", "delete"], effect: "end" }] }), ran, routed);
  assert.deepEqual(await product.ownerEnd?.(["g1"], { g1: "delete" }), { acknowledged: true, status: 200 });
  assert.deepEqual(ran, ["end"]);
  assert.deepEqual(routed, []);
});

test("erasing an active grant now has no page control and stays on the route; at-end is pressed", async () => {
  const ran: string[] = [];
  const routed: string[] = [];
  const product = members(async () => ({ grants: [{ grantId: "g1", choices: [], effect: "end" }] }), ran, routed);
  assert.equal(((await product.ownerErase?.("g1", "now")) as { status?: number } | undefined)?.status, 202);
  assert.equal(((await product.ownerErase?.("g1", "at-end")) as { status?: number } | undefined)?.status, 200);
  assert.deepEqual(ran, ["erase"]);
  assert.deepEqual(routed, ["erase"]);
  assert.equal(erasureOnPage("record", "now"), true);
  assert.equal(erasureOnPage("record", "at-end"), false);
  assert.equal(erasureOnPage(undefined, "now"), true);
});

test("with no review member the page task runs as before", async () => {
  assert.deepEqual(await listedEnding({}, "g1"), {});
});
