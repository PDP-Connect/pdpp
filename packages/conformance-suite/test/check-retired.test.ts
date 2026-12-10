// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Runs scripts/check-retired.ts on retired.json. A retirement claim must pass: its replacements cover every Core
// record the old case covered. An entry kept out of the retirement must still fail, for exactly the reasons its
// status declares, so the exclude list cannot quietly claim coverage the registry does not show.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { checkRetired, type RetiredEntry } from "../scripts/check-retired.ts";

const ENTRIES = JSON.parse(
  readFileSync(new URL("../retired.json", import.meta.url), "utf8")
) as readonly RetiredEntry[];

it("every retirement claim in retired.json is covered by its replacements", () => {
  const verdicts = checkRetired(ENTRIES);
  const claims = verdicts.filter((_, index) => !ENTRIES[index]?.status?.startsWith("not retired"));
  for (const verdict of claims) {
    assert.equal(verdict.verdict, "PASS", `${verdict.retired}: ${verdict.problems.join("; ")}`);
  }
});

it("every kept entry fails for the reasons its status names and no others", () => {
  const verdicts = checkRetired(ENTRIES);
  ENTRIES.forEach((entry, index) => {
    if (!entry.status?.startsWith("not retired")) return;
    const verdict = verdicts[index];
    assert.ok(verdict, `no verdict for ${entry.retired}`);
    assert.equal(verdict.verdict, "FAIL", `${entry.retired} is kept but its check passes`);
    for (const problem of verdict.problems) {
      assert.doesNotMatch(problem, /differs from the registry|status names/, `${entry.retired}: ${problem}`);
    }
  });
});

it("a replacement that leaves a record uncovered fails and names that record", () => {
  const [verdict] = checkRetired([
    {
      retired: "legacy:AS-16/declaration-equivocation-refused-and-prior-content-retained",
      replacedBy: ["family:AS-34a/authorization-family-localized-display-binding"],
      reason: "synthetic: the replacement does not cover 5.10-4",
      records: ["5.10-4"],
    },
  ]);
  assert.ok(verdict);
  assert.equal(verdict.verdict, "FAIL");
  assert.deepEqual(verdict.uncovered, ["5.10-4"]);
});

it("an entry that names a replacement that does not exist fails", () => {
  const [verdict] = checkRetired([
    {
      retired: "legacy:AS-16/declaration-equivocation-refused-and-prior-content-retained",
      replacedBy: ["family:no-such-case"],
      reason: "synthetic: unknown replacement",
      records: ["5.10-4"],
    },
  ]);
  assert.ok(verdict);
  assert.equal(verdict.verdict, "FAIL");
  assert.ok(verdict.problems.some((problem) => problem.includes("no case family:no-such-case")));
});
