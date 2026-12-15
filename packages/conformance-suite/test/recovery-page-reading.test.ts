// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proof of failure for AS-47/recovery-review-shows-each-grants-facts (7.22-6) when the owner reads the review on a page.
// Core 1806: "Before approval it MUST show the client, source, purpose, and issue date of each grant."
// The case checks that the four facts are on the page, not that a sentence is: the requesting app's name, and for each
// grant a row that holds the source's recorded name and the purpose and whose machine-readable date is the issue day (UTC).
// Any wording passes if the facts are there; each missing or wrong fact fails and is named; a row for an access the
// request did not name fails.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { judgeRecoveryPage, purposeShown, recoveryPageReadingOf, utcDayOf } from "../src/tests/recovery-page-reading.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Stage = NonNullable<LifecycleFixture["recoveryProbe"]>["stage"];
type Review = NonNullable<Awaited<ReturnType<Stage>>["review"]>;

interface PageEdit {
  /** Rewrites the requester text. */
  readonly requester?: (text: string) => string;
  /** Rewrites one grant's row (its index among the review's grants). */
  readonly row?: (row: { text: string; date: string }, index: number) => { text: string; date: string };
  /** Extra rows the page lists. */
  readonly extra?: readonly { text: string; date: string }[];
}

/** The page an owner reads for the review, in wording of the test's own (no product's sentences). */
function pageFor(review: Review, names: Record<string, string | undefined>, edit: PageEdit = {}) {
  const first = (
    review.exchange?.body as { recovery: { grants: { client: { client_id: string; display_name?: string } }[] } }
  ).recovery.grants[0]?.client;
  const app = first?.display_name ?? first?.client_id ?? "";
  const rows = review.grants.map((grant, index) => {
    const row = {
      text: `Used for ${grant.purpose}, taken from ${names[grant.sourceId] ?? grant.sourceId}, approved on a day`,
      date: grant.issuedAt,
    };
    return edit.row ? edit.row(row, index) : row;
  });
  return {
    screen: {
      status: 200,
      body: { requester: edit.requester ? edit.requester(`Report from ${app}`) : `Report from ${app}`, rows: [...rows, ...(edit.extra ?? [])] },
    },
    sources: {
      status: 200,
      body: {
        sources: review.grants.map((grant) => ({
          source_id: grant.sourceId,
          ...(names[grant.sourceId] === undefined ? {} : { display_name: names[grant.sourceId] }),
        })),
      },
    },
  };
}

function targetReading(rewrite: (review: Review) => Review): TargetAdapter {
  const deployment = createLifecycleDeployment();
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-recovery-page",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...deployment,
      open: async (time) => {
        const fixture = await deployment.open(time);
        const probe = fixture?.recoveryProbe;
        return (
          fixture &&
          (probe
            ? {
                ...fixture,
                recoveryProbe: {
                  ...probe,
                  stage: async (...args: Parameters<Stage>) => {
                    const staged = await probe.stage(...args);
                    return staged.review ? { ...staged, review: rewrite(staged.review) } : staged;
                  },
                },
              }
            : fixture)
        );
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

const outcome = async (target: TargetAdapter) => {
  const scenario = LIFECYCLE_RECOVERY_EVIDENCE_CASES.find(({ caseId }) =>
    caseId.endsWith("/recovery-review-shows-each-grants-facts")
  );
  assert.ok(scenario);
  return await runCase(scenario, makeContext(target, []));
};

/** A review whose page is built from the adapter's rows, named as the server's record names each source. */
const withPage =
  (name: (sourceId: string) => string | undefined, edit?: PageEdit) =>
  (review: Review): Review => {
    const names = Object.fromEntries(review.grants.map((grant) => [grant.sourceId, name(grant.sourceId)]));
    return { ...review, page: pageFor(review, names, edit) };
  };

const named = (id: string) => `Name of ${id}`;

it("a page that shows the four facts in its own wording passes", async () => {
  const result = await outcome(targetReading(withPage(named)));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a page that shows the issue day with a time of day on another UTC offset's clock still passes on the same UTC day", async () => {
  const result = await outcome(
    targetReading(
      withPage(named, {
        row: (row) => ({ ...row, date: row.date.slice(0, 10) }),
      })
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a page that shows a source under a different name fails, naming the source", async () => {
  const result = await outcome(
    targetReading(withPage(named, { row: (row) => ({ ...row, text: row.text.replace(/Name of /u, "Other ") }) }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /source of grant/u);
});

it("a page that shows a different day fails, naming the issue date", async () => {
  const result = await outcome(
    targetReading(
      withPage(named, {
        row: (row, index) =>
          index === 0 ? { ...row, date: new Date(Date.parse(row.date) + 2 * 86_400_000).toISOString() } : row,
      })
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /issue date of grant/u);
  assert.doesNotMatch(legacyDetail(result), /did not name/u);
});

it("a page that shows another purpose fails, naming the purpose", async () => {
  const result = await outcome(
    targetReading(withPage(named, { row: (row) => ({ ...row, text: row.text.replace(/Used for .*?,/u, "Used for nothing,") }) }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /purpose of grant/u);
});

it("a page that names another app fails, naming the client", async () => {
  const result = await outcome(targetReading(withPage(named, { requester: () => "Report from someone-else" })));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /client/u);
});

it("a page with a row for an access the request did not name fails", async () => {
  const result = await outcome(
    targetReading(
      withPage(named, {
        extra: [{ text: "Used for marketing, taken from Unrelated Source", date: "2026-01-01T00:00:00Z" }],
      })
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /did not name/u);
});

it("a page that lists an access only once when two were asked for fails", async () => {
  const result = await outcome(
    targetReading((review) => {
      const page = withPage(named)(review).page;
      assert.ok(page);
      const body = page.screen.body as { requester: string; rows: unknown[] };
      return { ...review, page: { ...page, screen: { ...page.screen, body: { ...body, rows: body.rows.slice(0, 1) } } } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a source the server's record gives no name decides nothing", async () => {
  const result = await outcome(targetReading(withPage(() => undefined)));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a page body without the requester and rows decides nothing", async () => {
  const result = await outcome(
    targetReading((review) => {
      const page = withPage(named)(review).page;
      assert.ok(page);
      return { ...review, page: { ...page, screen: { ...page.screen, body: { lines: ["anything"] } } } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

const SOURCES = { sources: [{ source_id: "src-a", display_name: "Alpha Bank" }, { source_id: "src-b", display_name: "Beta Music" }] };
const GRANTS = [
  { grantId: "g1", issuedAt: "2026-12-14T21:57:03.565Z", purpose: "Tailoring the app.", sourceId: "src-a" },
  { grantId: "g2", issuedAt: "2026-12-10T00:00:00Z", purpose: "https://pdpp.dev/purpose/top_artists", sourceId: "src-b" },
];
const PAGE = {
  requester: "Budget Coach",
  rows: [
    { text: "Alpha Bank: Tailoring the app.", date: "2026-12-14" },
    { text: "Beta Music, for top artists", date: "2026-12-10T00:00:00Z" },
  ],
};

it("judging: every fact present passes, in any order and wording", () => {
  const judged = judgeRecoveryPage({ ...PAGE, rows: [...PAGE.rows].reverse() }, SOURCES, "Budget Coach", GRANTS);
  assert.deepEqual(judged, { client: false, extra: [], missing: [[], []], unrecorded: false });
});

it("judging: each single missing fact is named", () => {
  const [a, b] = PAGE.rows;
  assert.ok(a && b);
  assert.deepEqual(judgeRecoveryPage({ ...PAGE, requester: "Someone" }, SOURCES, "Budget Coach", GRANTS).client, true);
  assert.deepEqual(judgeRecoveryPage({ ...PAGE, rows: [b] }, SOURCES, "Budget Coach", GRANTS).missing[0], ["source"]);
  assert.deepEqual(
    judgeRecoveryPage({ ...PAGE, rows: [{ ...a, text: "Alpha Bank: something" }, b] }, SOURCES, "Budget Coach", GRANTS).missing[0],
    ["purpose"]
  );
  assert.deepEqual(
    judgeRecoveryPage({ ...PAGE, rows: [{ ...a, date: "2026-12-15" }, b] }, SOURCES, "Budget Coach", GRANTS).missing[0],
    ["issue date"]
  );
});

it("judging: a wrong date is a failure that is named once, an extra row is listed, an app id URL may show as its host", () => {
  const [a, b] = PAGE.rows;
  assert.ok(a && b);
  const wrong = judgeRecoveryPage({ ...PAGE, rows: [{ ...a, date: "2026-12-15" }, b] }, SOURCES, "Budget Coach", GRANTS);
  assert.deepEqual(wrong.extra, []);
  const extra = judgeRecoveryPage({ ...PAGE, rows: [a, b, { text: "Gamma", date: "2026-01-01" }] }, SOURCES, "Budget Coach", GRANTS);
  assert.deepEqual(extra.extra, ["Gamma"]);
  assert.equal(judgeRecoveryPage({ ...PAGE, requester: "budget.example" }, SOURCES, "https://www.budget.example/client", GRANTS).client, false);
});

it("the issue day is a UTC calendar day", () => {
  assert.equal(utcDayOf("2026-12-14T23:30:05.000Z"), "2026-12-14");
  assert.equal(utcDayOf("2026-12-14T23:30:05-05:00"), "2026-12-15");
  assert.equal(utcDayOf("2026-12-14"), "2026-12-14");
  assert.equal(utcDayOf("December 14"), undefined);
  assert.equal(utcDayOf(undefined), undefined);
});

it("a purpose code may be shown as its last segment in words; a description only as served", () => {
  assert.equal(purposeShown("https://pdpp.dev/purpose/personalization", "For Personalization"), true);
  assert.equal(purposeShown("https://pdpp.dev/purpose/top_artists", "top artists, daily"), true);
  assert.equal(purposeShown("Tailoring the experience.", "tailoring the experience."), false);
  assert.equal(purposeShown("Tailoring the experience.", "Tailoring the experience. And more"), true);
});

it("the reading is taken from a body of requester and rows only", () => {
  assert.deepEqual(recoveryPageReadingOf(PAGE), PAGE);
  assert.equal(recoveryPageReadingOf({ lines: [] }), undefined);
  assert.equal(recoveryPageReadingOf({ requester: "A", rows: [{ text: "x" }] }), undefined);
});
