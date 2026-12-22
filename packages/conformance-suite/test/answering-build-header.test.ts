// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { headerBuildOf, isBuildHeaderName, measureAnsweringBuild } from "../src/harness/answering-build.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "a".repeat(40);
const HEADER = "PDPP-Reference-Revision";
const declared = { commit: COMMIT, dirty: false };
const fixture = (header: string | undefined, body: unknown = {}) =>
  (async () => new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...(header === undefined ? {} : { [HEADER]: header }) },
  })) as typeof fetch;
const measure = (header: string | undefined, body?: unknown, name: string | undefined = HEADER) =>
  measureAnsweringBuild("https://example.invalid/health", declared, fixture(header, body), name);

test("build header accepts exact full lower-case commits, version prefix and dirty suffix", () => {
  assert.deepEqual(headerBuildOf(COMMIT), { ...declared, source: "header" });
  assert.deepEqual(headerBuildOf("product@1.2.0+" + COMMIT + "-dirty"), { commit: COMMIT, dirty: true, source: "header" });
  assert.equal(headerBuildOf(" " + "b".repeat(64) + "+dirty ")?.dirty, true);
  assert.equal(headerBuildOf("product@1.2.0+" + COMMIT + ".dirty")?.dirty, true);
  assert.equal(isBuildHeaderName(HEADER), true);
  assert.equal(isBuildHeaderName("Bad:Name"), false);
});

test("build header comparison treats differing and dirty commits as different", async () => {
  assert.equal((await measure(COMMIT)).comparison.kind, "equal");
  assert.equal((await measure(OTHER)).comparison.kind, "different");
  assert.equal((await measure(COMMIT + "+dirty")).comparison.kind, "different");
  assert.ok((await measure(COMMIT)).evidence);
});

test("invalid, missing, and combined build headers are absent", async () => {
  for (const value of [undefined, COMMIT.slice(0, 12), COMMIT + ", " + COMMIT]) {
    const result = (await measure(value)).comparison;
    assert.equal(result.kind, "absent");
    if (result.kind === "absent") assert.match(result.why, /PDPP-Reference-Revision/);
  }
});

test("body and header disagreement cannot establish equality", async () => {
  const result = (await measure(COMMIT, { build: { commit: OTHER, dirty: false, source: "embedded" } })).comparison;
  assert.equal(result.kind, "absent");
  if (result.kind === "absent") assert.match(result.why, /disagrees/);
});

test("omitting header parameter preserves body-only comparison", async () => {
  const result = await measureAnsweringBuild("https://example.invalid/health", declared, fixture(OTHER, { build: { ...declared, source: "embedded" } }));
  assert.equal(result.comparison.kind, "equal");
});
