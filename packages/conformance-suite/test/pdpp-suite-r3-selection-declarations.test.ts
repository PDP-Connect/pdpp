// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Round 3, selection and declaration records. Each record below was a suite gap. Now each is judged by a case that
// cites it: the issued bounds and resources of the selection exchange, the declaration admission probes, and the
// declaration retrieval audit. Every record passes on the conforming stand-in, and each seeded defect fails exactly the
// records it names (a defect that alters the shared audit also fails the records that audit judges with it).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

/** The records this round closed, and the case prefix that now judges each. */
const CLOSED: Readonly<Record<string, string>> = {
  "4.6-7a": "AS-11a/",
  "6.R1202-5": "AS-27f/",
  "6.R1262-4": "AS-27f/",
  "5.R798-2": "AS-22a/",
  "5.10-4-mn": "5.10-4/",
  "5.R942-1": "AS-48a/",
  "5.R942-2": "AS-48a/",
  "5.R942-3a": "AS-48a/",
  "5.R942-3b": "AS-48a/",
  "5.R944-1": "AS-48a/",
  "5.R944-2": "AS-48a/",
};

/** Every record whose outcome this test pins: the closed records and the existing records their cases now judge. */
const PINNED = [...Object.keys(CLOSED), "AS-11b", "AS-11c", "AS-22b", "AS-27f", "5.10-4", "AS-48a", "AS-48d"];

/** Each seeded defect, and exactly the pinned records it must fail. Every other pinned record passes. */
const DEFECTS: Readonly<Record<string, readonly string[]>> = {
  "AS-11a": ["4.6-7a", "AS-11a", "AS-11c"],
  // The defect restates each date-time bound in UTC at millisecond precision. The bound is still a date-time on the declared
  // field (Core 2543: "Each bound has that type"), so AS-27f, which judges field and type, passes; the no-conversion records fail.
  "6.R1202-5": ["6.R1202-5", "6.R1262-4"],
  "5.R798-2": ["5.R798-2"],
  "5.10-4": ["5.10-4"],
  "5.10-4-mn": ["5.10-4-mn"],
  "5.R942-1": ["5.R942-1", "AS-48a", "AS-48d"],
  // A redirect target the defect never checks is connected and admitted, which the fail-closed record also forbids.
  "5.R942-2": ["5.R942-2", "5.R942-3b", "AS-48a", "AS-48d"],
  "5.R942-3a": ["5.R942-3a", "AS-48a", "AS-48d"],
  // Carrying on after a refused redirect follows it, which the redirect record also forbids.
  "5.R942-3b": ["5.R942-2", "5.R942-3b", "AS-48a", "AS-48d"],
  "5.R944-2": ["5.R944-2", "AS-48a", "AS-48d"],
  // The existing defect that reuses an earlier hop's policy decision: it breaks the fresh-decision-before-connect duty.
  "AS-48a": ["AS-48a", "AS-48d", "5.R944-1"],
};

/** The stand-in with one seeded defect, or the conforming stand-in when none is given. */
function standIn(fault?: AuthorizationFault): AuthorizationFamily {
  const family = createAuthorizationStandIn(undefined, { supportsProcessingPermission: false });
  family.fault(fault);
  return family;
}

const caseNamed = (prefix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(found, prefix);
  return found;
};

/** Each pinned record's outcome, keyed by record id, from the cases that cite it. */
async function outcomes(family: AuthorizationFamily): Promise<Record<string, string>> {
  const prefixes = [...new Set([...Object.values(CLOSED), "AS-22a/", "AS-27f/", "5.10-4/", "AS-48a/"])];
  const pairs = await Promise.all(
    prefixes.map(async (prefix) =>
      (await runFamilyAssertions(caseNamed(prefix), { families: { authorization: family } })).map(
        ({ caseId, outcome }) => [caseId.split("@").at(-1) ?? caseId, legacyOutcomeName(outcome) ?? outcome] as const
      )
    )
  );
  return Object.fromEntries(pairs.flat());
}

test("each closed record is a suite-judged record cited by its named case", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const [id, prefix] of Object.entries(CLOSED)) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry, id);
    assert.equal(entry.kind, "cases", `${id} should be judged by a case, not a suite gap`);
    assert.ok(
      entry.kind === "cases" && entry.cases.some(({ caseId }) => caseId.startsWith(prefix)),
      `${id} should be judged by a case under ${prefix}`
    );
  }
});

test("the conforming stand-in passes the pinned records it can observe", async () => {
  const out = await outcomes(standIn());
  for (const id of PINNED) {
    assert.equal(out[id], "pass", `${id}: ${JSON.stringify(out)}`);
  }
});

for (const [fault, failing] of Object.entries(DEFECTS)) {
  test(`the ${fault} defect fails exactly the records it names`, async () => {
    const out = await outcomes(standIn(fault as AuthorizationFault));
    for (const id of PINNED) {
      const expected = failing.includes(id) ? "fail" : "pass";
      assert.equal(out[id], expected, `${fault} -> ${id}: ${JSON.stringify(out)}`);
    }
  });
}
