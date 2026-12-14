// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proof of failure for AS-47/recovery-review-shows-each-grants-facts (7.22-6, Core 1806) when the owner reads the review
// on a page: the case reads the page's own words. The source is shown by name and must be the name the server's own record
// gives for the id; the date is shown in a long form and must be the same instant as the server's value.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../src/tests/lifecycle-recovery.ts";
import { purposeShown, readRecoveryPage, sameInstantAsShown } from "../src/tests/recovery-page-reading.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Stage = NonNullable<LifecycleFixture["recoveryProbe"]>["stage"];
type Review = NonNullable<Awaited<ReturnType<Stage>>["review"]>;

const longDate = (iso: string, timeZone = "UTC") =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", timeZone, year: "numeric" });

/** The page an owner reads for the review: Account's layout (title line, then "purpose · Granted date"). */
function pageFor(review: Review, names: Record<string, string | undefined>, edit?: (line: string) => string) {
  const first = (
    review.exchange?.body as { recovery: { grants: { client: { client_id: string; display_name?: string } }[] } }
  ).recovery.grants[0]?.client;
  const app = first?.display_name ?? first?.client_id;
  const lines = [
    "Report on ended access",
    `${app} asks to report on data it already holds.`,
    ...review.grants.flatMap((grant) => [
      names[grant.sourceId] ?? grant.sourceId,
      `${grant.purpose} · Granted ${longDate(grant.issuedAt)}`,
    ]),
    "Recovery permits lifecycle queries.",
  ].map((line) => (edit ? edit(line) : line));
  return {
    screen: { status: 200, body: { lines } },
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
  (name: (sourceId: string) => string | undefined, edit?: (line: string) => string) =>
  (review: Review): Review => {
    const names = Object.fromEntries(review.grants.map((grant) => [grant.sourceId, name(grant.sourceId)]));
    return { ...review, page: pageFor(review, names, edit) };
  };

it("a page that shows each source by its recorded name and each date as served passes", async () => {
  const result = await outcome(targetReading(withPage((id) => `Name of ${id}`)));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a page that shows a source under a different name fails", async () => {
  // The record names the source one thing; the page shows another.
  const result = await outcome(
    targetReading((review) => {
      const named = withPage((id) => `Name of ${id}`)(review);
      const page = named.page;
      assert.ok(page);
      const lines = (page.screen.body as { lines: string[] }).lines.map((line) => line.replace(/^Name of /u, "Other "));
      return { ...named, page: { ...page, screen: { ...page.screen, body: { lines } } } };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /source of grant/u);
});

it("a page that shows a different day fails", async () => {
  const result = await outcome(
    targetReading(
      withPage(
        (id) => `Name of ${id}`,
        (line) =>
          line.replace(
            /Granted (\w+) (\d+),/u,
            (_all, month, day) => `Granted ${month} ${Number(day) === 28 ? 1 : Number(day) + 1},`
          )
      )
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.match(legacyDetail(result), /issue date of grant/u);
});

it("a page that shows another purpose or another app fails", async () => {
  const purpose = await outcome(
    targetReading(
      withPage(
        (id) => `Name of ${id}`,
        (line) => line.replace(/^(.*) · Granted/u, "Something else · Granted")
      )
    )
  );
  assert.equal(legacyOutcomeName(purpose.outcome), "fail", legacyDetail(purpose));
  assert.match(legacyDetail(purpose), /purpose of grant/u);
  const client = await outcome(
    targetReading(
      withPage(
        (id) => `Name of ${id}`,
        (line) => line.replace(/^.* asks/u, "someone-else asks")
      )
    )
  );
  assert.equal(legacyOutcomeName(client.outcome), "fail", legacyDetail(client));
  assert.match(legacyDetail(client), /client of grant/u);
});

it("a source the server's record gives no name decides nothing", async () => {
  const result = await outcome(targetReading(withPage(() => undefined)));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("the page's long-form date is read in UTC, to the minute when it shows a time", () => {
  const issued = "2026-12-14T23:30:05.000Z";
  assert.equal(sameInstantAsShown("December 14, 2026", issued), true);
  assert.equal(sameInstantAsShown("December 15, 2026", issued), false);
  assert.equal(sameInstantAsShown("December 14, 2026 at 11:30 PM", issued), true);
  assert.equal(sameInstantAsShown("December 14, 2026, 23:31", issued), false);
  assert.equal(sameInstantAsShown("December 14, 2026 11:30:06 PM", issued), false);
  assert.equal(sameInstantAsShown("14/12/2026", issued), false);
  assert.equal(sameInstantAsShown("December 14, 2026", undefined), false);
});

it("a purpose code may be shown as its last segment in words; a description only as served", () => {
  assert.equal(purposeShown("https://pdpp.dev/purpose/personalization", "Personalization"), true);
  assert.equal(purposeShown("https://pdpp.dev/purpose/top_artists", "top artists"), true);
  assert.equal(purposeShown("Tailoring the experience.", "tailoring the experience."), false);
  assert.equal(purposeShown("Tailoring the experience.", "Tailoring the experience."), true);
});

it("the page reads as a requester and one row per title line", () => {
  const reading = readRecoveryPage([
    "Spotify",
    "Tailoring · Granted December 14, 2026",
    "A asks to report on data it already holds.",
  ]);
  assert.deepEqual(reading.rows, [{ source: "Spotify", purpose: "Tailoring", granted: "December 14, 2026" }]);
  assert.equal(reading.requester, "A");
});
