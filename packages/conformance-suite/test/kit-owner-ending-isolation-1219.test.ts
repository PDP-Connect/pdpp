// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { extraGrantsSetupError, freshEndingClientLabel } from "../src/tests/owner-ending-scope.ts";

test("each run gets a distinct dedicated client label", () => {
  const labels = [freshEndingClientLabel(), freshEndingClientLabel(), freshEndingClientLabel()];
  assert.equal(new Set(labels).size, 3);
  assert.ok(labels.every((label) => label.startsWith("dedicated-")));
});

test("a fake target's earlier-case grant is out of scope on a fresh client, in scope on the shared one", () => {
  const grantsByClient = new Map<string, { grantId: string; readState: string; effect: string }[]>([
    ["dedicated-app-ending", [{ grantId: "stray", readState: "active", effect: "end-grant" }]],
  ]);
  const issuePair = (client: string) => {
    const own = [`${client}-a`, `${client}-b`];
    grantsByClient.set(client, [...(grantsByClient.get(client) ?? []), ...own.map((grantId) => ({ grantId, readState: "active", effect: "end-grant" }))]);
    return own;
  };
  assert.match(extraGrantsSetupError(grantsByClient.get("dedicated-app-ending") ?? [], issuePair("dedicated-app-ending")) ?? "", /stray/);
  const fresh = freshEndingClientLabel();
  assert.equal(extraGrantsSetupError(grantsByClient.get(fresh) ?? [], issuePair(fresh)), undefined);
  const again = freshEndingClientLabel();
  assert.equal(extraGrantsSetupError(grantsByClient.get(again) ?? [], issuePair(again)), undefined);
});

test("the setup error names the extra grant and its issuing step", () => {
  const error = extraGrantsSetupError(
    [{ grantId: "own-1", readState: "active", effect: "end-grant" }, { grantId: "stray", readState: "active", effect: "end-grant" }],
    ["own-1"],
    (grantId) => (grantId === "stray" ? "fixture issue (client label dedicated-app-ending, fixture 3)" : undefined)
  );
  assert.match(error ?? "", /stray \(active\/end-grant\) issued by fixture issue/);
  assert.match(error ?? "", /setup error, not a product verdict/);
  assert.equal(extraGrantsSetupError([{ grantId: "own-1" }], ["own-1"]), undefined);
});
