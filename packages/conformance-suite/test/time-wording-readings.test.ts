// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// An owner review whose time wording the suite cannot recognise waits for a person's reading of the exact captured
// words. A recognised misstatement still fails, and a missing meaning still fails.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

function withExplanation(explanation: (original: string) => string, page?: null): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location: string, choice?: Parameters<NonNullable<AuthorizationFamily["review"]>>[1]) => {
      const observed: AuthorizationReview | null = await review(location, choice);
      const text = observed?.shown?.timeExplanation;
      if (!(observed && text && observed.shown && observed.artifact)) {
        return observed;
      }
      const changed = explanation(text);
      const { renderedHtml: _page, ...rest } = observed;
      return {
        ...(page === null ? rest : observed),
        shown: { ...observed.shown, timeExplanation: changed },
        artifact: { ...observed.artifact, timeExplanation: changed },
      };
    },
  };
}

async function byRecord(family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-28a/authorization-family-"));
  assert.ok(testCase);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));
}

const MEANING = "The statement's posted day.";

test("AS-28a: bounds in words the suite cannot read wait for a reading of the captured words", async () => {
  const words = `statement_day: ${MEANING} Counted from the opening morning of the quarter and stopping as its final day begins.`;
  // No bound at all in a form the suite can read is a reading on purpose: only a person can say what the words mean.
  const out = await byRecord(withExplanation(() => words));
  const item = out["AS-28a"];
  assert.ok(item && item.outcome === "not-run", JSON.stringify(item));
  assert.ok("readings" in item && item.readings?.length === 1);
  assert.equal(item.readings?.[0]?.kind, "owner review time bounds");
  assert.equal(item.readings?.[0]?.text, words);
  assert.ok(item.readings?.[0]?.asks.includes("2026-01-01") && item.readings?.[0]?.asks.includes("2026-02-01"));
  assert.ok("observedPass" in item && item.observedPass === true);
});

test("AS-28a: a different bound still fails and a missing meaning still fails, with no reading", async () => {
  const shifted = await byRecord(withExplanation((text) => text.replace("2026-01-01", "2026-01-02")));
  assert.equal(shifted["AS-28a"]?.outcome, "fail");
  assert.equal("readings" in (shifted["AS-28a"] ?? {}), false);
  const unnamed = await byRecord(withExplanation((text) => text.replace(MEANING, "The day.")));
  assert.equal(unnamed["AS-28a"]?.outcome, "fail");
  assert.equal("readings" in (unnamed["AS-28a"] ?? {}), false);
});

test("AS-28c and AS-28d: disclosures in words the suite cannot read wait for a reading", async () => {
  const words = `statement_day: ${MEANING} Since 2026-01-01 (inclusive). Until 2026-02-01 (exclusive). Entries beyond the shown dates may appear. Some entries get removed from view later.`;
  const out = await byRecord(withExplanation(() => words, null));
  for (const id of ["AS-28c", "AS-28d"]) {
    const item = out[id];
    assert.ok(item && item.outcome === "not-run", `${id}: ${JSON.stringify(item)}`);
    assert.ok("readings" in item && item.readings?.length === 1, id);
    assert.ok(item.readings?.[0]?.kind.startsWith("owner review time disclosure"), id);
    assert.equal(
      item.readings?.[0]?.text,
      id === "AS-28c" ? "Entries beyond the shown dates may appear." : "Some entries get removed from view later.",
      id
    );
  }
});

test("AS-28c: a sentence that denies the disclosure fails with no reading", async () => {
  const out = await byRecord(
    withExplanation((text) => text.replace("can contain data from outside", "never contain data from outside"))
  );
  assert.equal(out["AS-28c"]?.outcome, "fail", JSON.stringify(out["AS-28c"]));
  assert.equal("readings" in (out["AS-28c"] ?? {}), false);
});

test("the words a person signs keep the instants and dates, and lose only per-run handles", async () => {
  const { maskedWording } = await import("../src/tests/reading-statement.ts");
  assert.equal(
    maskedWording("Since 2026-01-01T00:00:00Z for grt_abc123 via 0x0123456789abcdef."),
    "Since 2026-01-01T00:00:00Z for {grant} via {handle}."
  );
});

test("the question asked is part of the digest a signature binds to", async () => {
  const { readingOf } = await import("../src/report/readings.ts");
  const first = readingOf("kind", "same words", "Is the first thing stated?");
  assert.notEqual(first.sha256, readingOf("kind", "same words", "Is the second thing stated?").sha256);
  assert.equal(first.sha256, readingOf("kind", "same words", "Is the first thing stated?").sha256);
});
