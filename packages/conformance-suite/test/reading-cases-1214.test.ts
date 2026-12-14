// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A judged reading of the product's own words is a person's statement bound to the digest of those exact words, never
// an observation. A reply a test can decide stays a test: D4-10 rests on the product's history read, not on a reading.

import assert from "node:assert/strict";
import test from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { judgeUndetectedRestore } from "../src/tests/owner-lifecycle-restore.ts";
import { deleteNoticeReviewed } from "../src/tests/owner-notice-observation.ts";

type Row = { readonly outcome: string; readonly readings?: readonly { readonly sha256: string; readonly kind: string }[] };
const rowOf = (rows: readonly unknown[], id: string) =>
  (rows as (Row & { caseId: string })[]).find((r) => r.caseId.endsWith(`@${id}`)) ?? (rows.length === 1 ? (rows[0] as Row) : undefined);
const digests = (row: Row | undefined) => (row?.readings ?? []).map(({ sha256 }) => sha256).sort();

const owner = (text: string) => ({ statements: [text, "It must delete covered data within 30 days."] });

test("7.15-12: the owner delete words wait for a statement, and other words carry another digest", async () => {
  const a = await deleteNoticeReviewed(owner("The app stops when your server answers."), "g1");
  const b = await deleteNoticeReviewed(owner("The app stops whenever it happens to notice."), "g1");
  assert.equal(a.outcome, "not-run");
  assert.equal(a.outcome === "not-run" && a.reason.code, "input:statement-list");
  const da = digests(a as Row);
  assert.equal(da.length, 1);
  assert.match(da[0] ?? "", /^[0-9a-f]{64}$/u);
  assert.notDeepEqual(da, digests(b as Row));
});

async function narrowing(id: string, reviewNarrowingDisclosure?: () => Promise<boolean | null>) {
  const standIn = createAuthorizationStandIn();
  const authorization = { ...standIn, ...(reviewNarrowingDisclosure && { reviewNarrowingDisclosure }) };
  const probe = AUTHORIZATION_CASES.find((c) => c.caseId.includes(`${id}/`));
  assert.ok(probe, id);
  // No reading: the stand-in's own supplied review is withdrawn.
  const rows = await runFamilyAssertions(probe, { families: { authorization } });
  return rowOf(rows, id);
}

for (const id of ["7.12-2", "7.12-3"]) {
  test(`${id}: unread narrowing words are a statement pending, with the digest of the words`, async () => {
    const row = await narrowing(id, async () => null);
    assert.equal(row?.outcome, "not-run");
    assert.ok(digests(row).length >= 1);
    // A reading supplied as false still fails: a contradiction is decided, not left for a person.
    assert.equal((await narrowing(id, async () => false))?.outcome, "fail");
  });
}

test("D4-10 is decided from the product's history read and the deployment's declaration, with no reading", () => {
  const current = { current: true, status: 200 };
  const pass = judgeUndetectedRestore(["database-only"], current, "restored");
  assert.equal(pass.outcome, "pass");
  assert.equal("readings" in pass, false);
  // A path the deployment declares detected, or a history read that did not say current, or no declaration: not decided.
  assert.equal(judgeUndetectedRestore(["database-only", "backup"], current, "x").outcome, "not-run");
  assert.equal(judgeUndetectedRestore(["database-only"], { current: false, status: 503 }, "x").outcome, "not-run");
  assert.equal(judgeUndetectedRestore(undefined, current, "x").outcome, "not-run");
});
