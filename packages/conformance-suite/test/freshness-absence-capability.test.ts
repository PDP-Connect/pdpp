// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { freshnessAbsenceIsObserved, whenFreshnessAbsent } from "../src/tests/resource-family-freshness.ts";

test("observed absence excuses the freshness capability, not a general list duty", () => {
  const { byRecord } = whenFreshnessAbsent(["8.L2195a", "8.L2218a"], {
    outcome: "not-applicable",
    condition: { coreLine: 2175, condition: "Freshness was not attached to these responses" },
    evidence: [{ source: "Client read archive", observation: "Decoded client responses omitted freshness." }],
  });
  assert.equal(byRecord["8.L2195a"]?.outcome, "not-applicable");
  assert.equal(byRecord["8.L2218a"]?.outcome, "not-run");
});

test("a record whose own Core condition is attaching freshness is excused by observed absence", () => {
  const { byRecord } = whenFreshnessAbsent(["8.L2048a", "RS-16b"], {
    outcome: "not-applicable",
    condition: { coreLine: 2175, condition: "" },
    evidence: [{ source: "Client read archive", observation: "Decoded client responses omitted freshness." }],
  });
  assert.equal(byRecord["8.L2048a"]?.outcome, "not-applicable");
  assert.equal(byRecord["RS-16b"]?.outcome, "not-applicable");
});

test("a 200 with an undecodable body does not establish absent freshness", () => {
  const listing = ["streams", { status: 200, json: { data: [{ name: "playlists" }] } }] as const;
  const metadata = ["stream", { status: 200, json: { name: "playlists" } }] as const;
  const valid = ["records", { status: 200, json: { data: [] } }] as const;
  const undecoded = ["records", { status: 200, json: null }] as const;
  assert.equal(freshnessAbsenceIsObserved("playlists", [listing, metadata, valid]), true);
  assert.equal(freshnessAbsenceIsObserved("playlists", [listing, metadata, undecoded]), false);
  assert.equal(freshnessAbsenceIsObserved("other", [listing, metadata, valid]), false);
});
