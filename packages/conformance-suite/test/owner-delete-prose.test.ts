// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeDeleteProse } from "../src/tests/owner-delete-prose.ts";

const outage = (tail: string) =>
  `If your server never answers again before the app receives this request, the app may keep using the data for the approved purpose ${tail}`;
const surface = (tail: string, extra: readonly string[] = []) => [
  "The request covers all data the app received under this grant, and copies held for it.",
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

test("daily named for something else, or a scope that never says what it covers, is missing, not satisfied by a stray word", () => {
  const stray = surface(CEILING).map((line) =>
    line.startsWith("The app learns")
      ? "The app learns of this request only when it gets an answer from your server. Reports are built daily, a try is not a received request, and there is no maximum delivery delay."
      : line
  );
  const verdict = judgeDeleteProse(stray, { retentionCeiling: true });
  assert.equal(verdict.kind, "missing");
  assert.match(verdict.kind === "missing" ? verdict.detail : "", /daily attempts/u);
  const noScope = judgeDeleteProse(
    surface(CEILING).filter((line) => !line.startsWith("The request covers")),
    { retentionCeiling: true }
  );
  assert.equal(noScope.kind, "missing");
  assert.match(noScope.kind === "missing" ? noScope.detail : "", /scope/u);
});

test("the product's own delete sentences satisfy the attempt and answer clauses", () => {
  const product = [
    "The app learns of this request only when it gets an answer from your server. While the app runs, it tries daily to check with your server, but a try is not a received request, and there is no maximum delivery delay.",
  ];
  const rest = surface(CEILING).filter((line) => !line.startsWith("The app learns"));
  assert.equal(judgeDeleteProse([...product, ...rest], { retentionCeiling: true }).kind, "ok");
});

test("the sentence that a request proves no deletion counts in plain words too, and its opposite never does", () => {
  const saying = (line: string) => [...surface(CEILING).filter((shown) => !shown.includes("not proof")), line];
  const verdict = (line: string) => judgeDeleteProse(saying(line), { retentionCeiling: true }).kind;
  for (const line of [
    "Apps that follow the rules must do this. It is not proof that the data is gone.",
    "This is not proof that your data has been deleted.",
    "This is not proof of deletion.",
    "This does not prove that the data is gone.",
    "This is not proof that the app deleted the data.",
    "Your request doesn’t prove that Fixture Reader has deleted your data.",
    "This is not proof that your app deleted the data.",
    "This is not proof that the app deleted the data from its servers.",
    "This is not proof that the app deleted the data from your phone.",
    "This is not proof of deletion from its servers.",
    "This is not proof of remote deletion, because the app learns of the request only from your server.",
    "This is not proof that the data is gone, because the app learns of the request only from your server.",
  ]) assert.equal(verdict(line), "ok", line);
  for (const line of [
    "Apps that follow the rules must do this.",
    "It is proof that the data is gone.",
    "This is not proof that the data is kept.",
    "This is not proof that the app received your request.",
    "This is not proof that the data is gone from our server.",
    "This is not proof that the data was deleted by this server.",
    "This is not proof that we deleted the data.",
    "This is not proof that the app has not deleted the data.",
    "This proves that the data is gone.",
    "This is not proof that the data is gone from our own server.",
    "This is not proof that the data is gone from our records.",
    "This is not proof that the owner deleted the data.",
    "No proof of deletion is needed.",
  ]) assert.equal(verdict(line), "missing", line);
});
