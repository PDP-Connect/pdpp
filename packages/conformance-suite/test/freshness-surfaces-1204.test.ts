// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssuedGrant } from "../src/harness/adapter.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";
import { runWire } from "./fixtures/wire-case.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const stream = "conversations";
const hour = 3_600_000;
const aligned = new Date(Math.floor(Date.now() / hour) * hour - hour).toISOString();
const row = { object: "record", id: "conv_1", instance_id: "inst-a", stream, data: { id: "conv_1" } };
const good = { instance_id: "inst-a", last_success_at: aligned };
const grant: IssuedGrant = {
  accessToken: "test-client",
  grantId: "g1",
  streams: [{ name: stream, fields: ["id"] }],
  rawGrant: { grant_id: "g1", streams: [{ name: stream, fields: ["id"], instance_ids: ["inst-a"] }] },
};

type Surface = "listing" | "metadata" | "records";
const caseOf = (slug: string) => {
  const found = RESOURCE_METADATA_CASES.find(({ caseId }) => caseId === `RS-25/${slug}`);
  assert.ok(found, slug);
  return found;
};

/** Serve freshness on each surface in `entries`; a surface mapped to undefined or absent answers 503. */
function run(slug: string, entries: Partial<Record<Surface, unknown>>, advertised: unknown = 3600) {
  return runWire(
    caseOf(slug),
    (url, _token, reply) => {
      if (url.pathname.startsWith("/.well-known/")) {
        return { pdpp_freshness_granularity_seconds: advertised };
      }
      let surface: Surface = "metadata";
      if (url.pathname.endsWith("/records")) {
        surface = "records";
      } else if (url.pathname.endsWith("/streams")) {
        surface = "listing";
      }
      if (!Object.hasOwn(entries, surface)) {
        reply(503, { error: { code: "unavailable" } });
        return;
      }
      const freshness = entries[surface];
      if (surface === "records") {
        return { object: "list", data: [row], freshness };
      }
      return surface === "listing"
        ? { object: "list", data: [{ name: stream, freshness }] }
        : { object: "stream_metadata", name: stream, freshness };
    },
    { issueGrant: () => Promise.resolve(grant) }
  );
}

describe("RS-25 freshness: an observed defect is judged although a peer surface is unavailable", () => {
  it("fails a disclosed last_failure_at on the listing when the record page is unavailable", async () => {
    const result = await run("client-freshness-omits-failure-time", {
      listing: [{ ...good, last_failure_at: aligned }],
      metadata: [good],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails a misaligned timestamp on the metadata surface when the listing is unavailable", async () => {
    const result = await run("client-freshness-aligns-with-declared-granularity", {
      metadata: [{ ...good, last_success_at: new Date(Date.parse(aligned) + 30_000).toISOString() }],
      records: [good],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails a future interval when the metadata surface is unavailable", async () => {
    const result = await run("client-freshness-uses-closed-intervals", {
      listing: [{ ...good, last_success_at: new Date(Math.floor(Date.now() / hour) * hour + hour).toISOString() }],
      records: [good],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails a wrong frozen membership on the listing when the record page is unavailable", async () => {
    const result = await run("client-freshness-matches-frozen-instance-membership", {
      listing: [{ instance_id: "inst-other", last_success_at: aligned }],
      metadata: [good],
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("leaves clean freshness unverified while a peer surface is unavailable", async () => {
    for (const slug of [
      "client-freshness-omits-failure-time",
      "client-freshness-aligns-with-declared-granularity",
      "client-freshness-matches-frozen-instance-membership",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case owns a loopback server.
      const result = await run(slug, { listing: [good], metadata: [good] });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${slug}: ${legacyDetail(result)}`);
    }
  });
  it("passes when every surface is readable and clean", async () => {
    for (const slug of [
      "client-freshness-omits-failure-time",
      "client-freshness-aligns-with-declared-granularity",
      "client-freshness-matches-frozen-instance-membership",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case owns a loopback server.
      const result = await run(slug, { listing: [good], metadata: [good], records: [good] });
      assert.equal(legacyOutcomeName(result.outcome), "pass", `${slug}: ${legacyDetail(result)}`);
    }
  });
});

describe("RS-25 freshness: a complete capture with no freshness is not applicable", () => {
  const absent = { listing: undefined, metadata: undefined, records: undefined };
  // Each linked case carries its own record's trigger; tests with no linked record carry the RS-25 trigger (Core 2604).
  const linked: readonly (readonly [string, string | undefined])[] = [
    ["client-freshness-granularity-is-advertised", "8.5-4"],
    ["client-freshness-granularity-is-at-least-an-hour", "8.10-5"],
    ["client-freshness-uses-closed-intervals", "8.10-6"],
    ["client-freshness-aligns-with-declared-granularity", undefined],
    ["client-freshness-omits-failure-time", undefined],
    ["client-freshness-matches-frozen-instance-membership", undefined],
  ];

  it("reports not applicable, with the record's own condition, for each client freshness case", async () => {
    for (const [slug, recordId] of linked) {
      // biome-ignore lint/performance/noAwaitInLoops: each case owns a loopback server.
      const result = await run(slug, absent);
      assert.equal(result.outcome, "not-applicable", `${slug}: ${legacyDetail(result)}`);
      const record = recordId === undefined ? undefined : CORE_RECORDS.find(({ id }) => id === recordId);
      const trigger = record?.trigger as { coreLine: number; condition: string } | undefined;
      const expected = trigger
        ? { coreLine: trigger.coreLine, condition: trigger.condition }
        : { coreLine: 2604, condition: "When it attaches `freshness`" };
      assert.deepEqual(result.applicability?.condition, expected, slug);
    }
  });

  it("stays not verified when a peer surface is unavailable", async () => {
    const result = await run("client-freshness-omits-failure-time", { listing: undefined, metadata: undefined });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
