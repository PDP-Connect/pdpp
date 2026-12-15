// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 4.4-6 (Core 315, 321, 2247): for owner and client sessions, a record overwritten after page 1 is served on page 2 as
// it was at the first page's horizon. A session ended with 410 cursor_expired conforms, but shows no retained state, so
// this case leaves 4.4-6 undecided for it.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { FixtureRecordWrite, RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { LEGACY_RECORD_CASES } from "../src/tests/case-judgements.ts";
import { RECORD_OPERATOR_CASES } from "../src/tests/record-operator.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyOutcome } from "./legacy-view.ts";

const CASE_ID = "RS-20/overwrite-after-first-page-keeps-horizon-or-expires";
const RESUME_NOTE = /owner session, page 2 after the overwrite: .*client session, page 2 after the overwrite: /u;
const headers = { "PDPP-Version": "0.1" };
const STREAM = "fixture-stream";

type PageTwo = "anchored" | "expired" | "overwritten" | "refused" | "stale" | "unavailable";

interface Store {
  horizon?: Map<string, FixtureRecordWrite>;
  readonly instanceId: string;
  readonly pageTwo: PageTwo;
  readonly saved: Map<string, FixtureRecordWrite>;
}

function respond(store: Store, url: URL, instanceId: string): Response {
  const record = (write: FixtureRecordWrite) => ({
    object: "record",
    id: write.key,
    stream: STREAM,
    instance_id: instanceId,
    data: write.data,
    emitted_at: write.emitted_at,
  });
  if (!url.pathname.endsWith("/records")) {
    const entry = store.saved.get(decodeURIComponent(url.pathname.split("/").at(-1) ?? ""));
    assert.ok(entry);
    return Response.json(record(entry), { headers });
  }
  const ordered = (rows: Map<string, FixtureRecordWrite>) =>
    [...rows.values()].sort((left, right) => String(left.key).localeCompare(String(right.key))).map(record);
  const since = url.searchParams.get("changes_since");
  if (since === "c-before") {
    return Response.json({ error: { code: "cursor_expired" } }, { status: 410, headers });
  }
  assert.equal(since, "beginning");
  if (url.searchParams.get("limit") === "100") {
    const view = store.pageTwo === "stale" && store.horizon ? store.horizon : store.saved;
    const checkpoint = store.saved.size === 2 && !store.horizon ? "c-before" : "c-after";
    return Response.json({ data: ordered(view), has_more: false, next_changes_since: checkpoint }, { headers });
  }
  assert.equal(url.searchParams.get("limit"), "1");
  const cursor = url.searchParams.get("cursor");
  if (cursor === null) {
    store.horizon = new Map(store.saved);
    return Response.json(
      { data: ordered(store.horizon).slice(0, 1), has_more: true, next_cursor: "page-2" },
      { headers }
    );
  }
  assert.equal(cursor, "page-2");
  assert.ok(store.horizon);
  switch (store.pageTwo) {
    case "expired":
      return Response.json({ error: { code: "cursor_expired" } }, { status: 410, headers });
    case "refused":
      return Response.json({ error: { code: "invalid_cursor" } }, { status: 400, headers });
    case "unavailable":
      return Response.json({ error: { code: "unavailable" } }, { status: 503, headers });
    default: {
      const rows = ordered(store.pageTwo === "overwritten" ? store.saved : store.horizon).slice(1, 2);
      return Response.json({ data: rows, has_more: false, next_changes_since: "c1" }, { headers });
    }
  }
}

function overwriteRun(t: TestContext, owner: PageTwo, client: PageTwo, offersClientGrant = true) {
  const byToken = new Map<string, { store: Store; instanceId: string }>();
  let made = 0;
  const adapter = new SelfTestAdapter();
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const seen = byToken.get(request.headers.get("authorization")?.replace("Bearer ", "") ?? "");
    assert.ok(seen, "every read names a fixture token");
    // A detail read is the owner's; list reads carry the handle the token sees.
    return Promise.resolve(respond(seen.store, new URL(request.url), seen.instanceId));
  });
  Object.defineProperty(adapter, "recordOperatorFixture", {
    configurable: true,
    value: (requested: string) => {
      if (requested !== "mutable_state") {
        return Promise.resolve(null);
      }
      made += 1;
      const store: Store = { instanceId: `instance-${made}`, saved: new Map(), pageTwo: made === 1 ? owner : client };
      const ownerToken = `owner-${made}`;
      byToken.set(ownerToken, { store, instanceId: store.instanceId });
      const fixture: RecordOperatorFixture = {
        instanceId: store.instanceId,
        ownerToken,
        stream: STREAM,
        write: (write) => {
          store.saved.set(String(write.key), write);
          return Promise.resolve("accepted");
        },
        ...(offersClientGrant && {
          issueTimeBoundGrant: () => {
            // A client token sees its own instance handle, never the owner's.
            byToken.set(`client-${made}`, { store, instanceId: `client-instance-${made}` });
            return Promise.resolve({
              accessToken: `client-${made}`,
              grantId: `grant-${made}`,
              clientInstanceId: `client-instance-${made}`,
              streams: [{ name: STREAM, fields: ["id", "label", "event_at"] }],
            });
          },
        }),
      };
      return Promise.resolve(fixture);
    },
  });
  const probe = RECORD_OPERATOR_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(probe);
  return runCase(probe, makeContext(adapter, []));
}

function recordOutcome(result: CaseResult) {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const [row] = legacyAssertionResults(plan, [result])
    .map(legacyOutcome)
    .filter(({ caseId }) => caseId === `${CASE_ID}@4.4-6`);
  return row?.outcome;
}

test("4.4-6 is bound to the measured overwrite case", () => {
  assert.ok(LEGACY_RECORD_CASES["4.4-6"]?.caseIds.includes(CASE_ID));
});

for (const [owner, client, expected] of [
  // A 410 right after the first page conforms (Core 321 sets no minimum retention) but shows no retained state, so it
  // cannot pass 4.4-6, which asks that the state of every unexpired horizon be kept.
  ["expired", "expired", "not-verified"],
  ["anchored", "expired", "not-verified"],
  ["expired", "anchored", "not-verified"],
  ["anchored", "anchored", "pass"],
  ["anchored", "overwritten", "fail"],
  ["overwritten", "anchored", "fail"],
  ["refused", "anchored", "fail"],
  ["anchored", "unavailable", "not-verified"],
  ["stale", "anchored", "not-verified"],
] as const) {
  test(`owner page 2 ${owner} and client page 2 ${client} after the overwrite is ${expected} for 4.4-6`, async (t) => {
    const result = await overwriteRun(t, owner, client);
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    assert.equal(legacyOutcomeName(result.byRecord?.["4.4-6"]?.outcome), expected);
    assert.equal(recordOutcome(result), expected);
    if (expected === "pass") {
      assert.match(result.observation?.provenanceNote ?? "", RESUME_NOTE);
    }
  });
}

test("an owner pass alone does not decide 4.4-6 when no client grant can be issued", async (t) => {
  const result = await overwriteRun(t, "anchored", "anchored", false);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
