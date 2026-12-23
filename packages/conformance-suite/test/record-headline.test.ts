// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { recordHeadline } from "../src/report/record-headline.ts";
import { type Reason, reason } from "../src/report/verdict.ts";

test("the report counts record verdicts before ranking missing kit bindings", () => {
  const selected = (verdict: "pass" | "fail" | "not-run" | "inconclusive" | "error", ...reasons: Reason[]) =>
    ({ state: "selected" as const, verdict, reasons });
  const secondClient = reason.control("otherClient", "An additional synthetic client is needed.");
  const selection = reason.fixture("selectionFixture", "A disposable fixture is needed.");
  const rows = [
    selected("pass"),
    selected("fail", reason.violation("The required surface was absent.")),
    { state: "not-applicable" as const },
    { state: "not-applicable" as const, basis: { code: "role:client" } },
    selected("not-run", secondClient, reason.blockedBy("7-1692-0", "Discovery already failed.")),
    selected("not-run", secondClient, secondClient, selection),
    selected("not-run", secondClient),
    selected("not-run", reason.input("unregistered-binding-marker", "Private free-form marker.")),
    selected("not-run", reason.productAnswered("otherClient", "The product refused setup.")),
    selected("inconclusive", reason.rerun("Run again.")),
    selected("error", reason.suiteError("Suite error.")),
    { state: "uncovered" as const },
  ];
  const before = structuredClone(rows);
  const headline = recordHeadline(rows, (name) => name);
  assert.equal(headline[0], "Core records: 1 pass, 1 fail, 1 not applicable.");
  assert.ok(headline.includes("Not run: 5 total (1 blocked by a fail, 2 need test affordances, 2 other)."));
  assert.deepEqual(headline.slice(-2), ["| 2 | Bind `otherClient` |", "| 1 | Bind `selectionFixture` |"]);
  assert.doesNotMatch(headline.join("\n"), /marker|Private|refused setup/u);
  assert.deepEqual(rows, before);
});
