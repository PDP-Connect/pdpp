// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runClientFilterCandidate } from "../../src/candidates/client-filters.ts";
import { ALL_CASES } from "../../src/suite.ts";
import type { FilterFixtureDefect } from "../fixtures/client-filters-candidate.ts";
import { startClientFilterFixture } from "../fixtures/client-filters-candidate.ts";

test("the unadopted 0.2.0 grant candidate passes its loopback controls without entering Core scoring", async (t) => {
  const fixture = await startClientFilterFixture();
  t.after(fixture.close);
  const result = await runClientFilterCandidate(fixture.target);
  assert.deepEqual(result.candidate, {
    status: "UNADOPTED",
    proposal: "PDP-Connect/pdpp#478",
    grantVersion: "0.2.0",
    httpVersion: "0.1",
  });
  assert.equal(result.cases.length, 9);
  assert.deepEqual(
    result.cases.filter(({ outcome }) => outcome !== "pass").map(({ id, detail }) => ({ id, detail })),
    []
  );
  const coreIds = new Set(ALL_CASES.map(({ caseId }) => caseId));
  for (const { id } of result.cases) {
    assert.ok(!coreIds.has(id), `Candidate case entered Core scoring: ${id}`);
  }
  assert.ok(!JSON.stringify(result).includes("synthetic-"), "Candidate evidence must redact bearer tokens");
});

const defects: readonly [FilterFixtureDefect, string][] = [
  ["reject-all-filters", "rs/typed-intersection-and-projection"],
  ["ignore-filters", "rs/typed-intersection-and-projection"],
  ["legacy-filters", "as/default-legacy"],
  ["upgrade-unasked", "as/default-legacy"],
  ["ignore-legacy-rs", "as/fallback-with-legacy-rs"],
  ["round-numbers", "rs/typed-intersection-and-projection"],
  ["current-declaration", "rs/frozen-after-declaration-change"],
  ["reveal-unknown-field", "rs/frozen-after-declaration-change"],
  ["order-sensitive-cursor", "rs/cursor-context"],
  ["ascending-by-default", "rs/change-feed-context-and-membership"],
  ["drop-tombstone", "rs/change-feed-context-and-membership"],
];

for (const [defect, expected] of defects) {
  test(`the client-filter candidate detects ${defect}`, async (t) => {
    const fixture = await startClientFilterFixture(new Set([defect]));
    t.after(fixture.close);
    const { cases } = await runClientFilterCandidate(fixture.target);
    assert.equal(cases.find(({ id }) => id === expected)?.outcome, "fail", expected);
  });
}

test("missing candidate grant evidence cannot pass the RS candidate cases", async (t) => {
  const fixture = await startClientFilterFixture();
  t.after(fixture.close);
  const { issueGrant } = fixture.target;
  fixture.target.issueGrant = (version) =>
    version === "0.2.0" ? Promise.reject(new Error("Candidate grant unavailable")) : issueGrant(version);
  const { cases } = await runClientFilterCandidate(fixture.target);
  assert.equal(cases.find(({ id }) => id === "as/opt-in-and-freeze")?.outcome, "fail");
  assert.equal(cases.filter(({ outcome }) => outcome === "skip").length, 5);
});
