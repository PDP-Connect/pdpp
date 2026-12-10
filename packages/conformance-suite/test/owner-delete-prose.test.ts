// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeDeleteProse } from "../src/tests/owner-delete-prose.ts";

const outage = (tail: string) =>
  `If your server never answers again before the app receives this request, the app may keep using the data for the approved purpose ${tail}`;
const surface = (tail: string, extra: readonly string[] = []) => [
  "The app must stop using covered data as soon as practicable after it receives this request.",
  "It must delete covered data within 30 days, or earlier when a record reaches its retention limit.",
  "The app learns of this request only when it gets an answer from your server. While the app runs, it tries daily, but a try is not a received request, and there is no maximum delivery delay.",
  outage(tail),
  "Data acquired independently under another grant, and legally required copies, may remain.",
  "These are duties of a conforming app, not proof of remote deletion.",
  ...extra,
];
const CEILING = "until its retention limit.";
const NONE = "with no time limit, because it stated none.";

test("a surface that states every Core 1652 term is accepted for a finite and an unlimited grant", () => {
  assert.equal(judgeDeleteProse(surface(CEILING), { retentionCeiling: true }).kind, "ok");
  assert.equal(judgeDeleteProse(surface(NONE), { retentionCeiling: false }).kind, "ok");
});

test("a finite grant shown no ceiling, or an unlimited grant shown one, fails", () => {
  assert.equal(judgeDeleteProse(surface(NONE), { retentionCeiling: true }).kind, "contrary");
  assert.equal(judgeDeleteProse(surface(CEILING), { retentionCeiling: false }).kind, "contrary");
});

test("a statement that denies a required duty fails; a missing statement is reported as missing (the case fails it)", () => {
  assert.equal(judgeDeleteProse(surface(CEILING, ["A try counts as receipt."]), { retentionCeiling: true }).kind, "contrary");
  assert.equal(
    judgeDeleteProse(surface(CEILING).filter((line) => !line.includes("duties")), { retentionCeiling: true }).kind,
    "missing"
  );
  assert.equal(judgeDeleteProse([], { retentionCeiling: true }).kind, "contrary");
});
