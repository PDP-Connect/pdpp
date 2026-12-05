// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";

/** spec-core.md Section 7's normative grant example; each test breaks one rule of it. */
function grant(): Record<string, unknown> {
  return {
    version: "0.1.0",
    grant_id: "grt_8f72a1b3",
    issued_at: "2026-04-06T15:00:00Z",
    subject: { id: "user_abc123" },
    client: { client_id: "music_recommendations" },
    source: { kind: "connector", id: "https://registry.pdpp.dev/connectors/spotify" },
    source_declaration: { version: "2026-08-11" },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    access_mode: "single_use",
    streams: [
      {
        name: "top_artists",
        instance_ids: ["spotify-account-a"],
        fields: ["id", "source_updated_at"],
        required_fields: ["id"],
        time_constraint: { field: "source_updated_at", type: "date-time", since: "2025-09-28T00:00:00Z" },
      },
    ],
    retention: { max_duration: "P365D", on_expiry: "delete" },
  };
}

const stream = (g: Record<string, unknown>) => (g.streams as Record<string, unknown>[])[0] as Record<string, unknown>;
const paths = (g: unknown) => grantSchemaViolations(g).map(({ path }) => path);

describe("grant-schema closes the frozen time_constraint and retention objects", () => {
  it("accepts the baseline", () => {
    assert.deepEqual(grantSchemaViolations(grant()), []);
  });

  it("rejects a member of time_constraint outside { field, type, since?, until? }", () => {
    const g = grant();
    stream(g).time_constraint = { field: "x", type: "date", since: "2026-01-01", resources: ["r"] };
    assert.ok(paths(g).includes("streams[0].time_constraint.resources"), JSON.stringify(paths(g)));
  });

  it("rejects a member of retention outside { max_duration, on_expiry }", () => {
    const g = grant();
    g.retention = { max_duration: "P365D", on_expiry: "delete", archive_after: "P30D" };
    assert.ok(paths(g).includes("retention.archive_after"), JSON.stringify(paths(g)));
  });
});

describe("grant-schema rejects a time_constraint whose since is not before its until (Core 2543)", () => {
  const cases: readonly [string, string, string, string, boolean][] = [
    ["date, since after until", "date", "2026-02-01", "2026-01-01", true],
    ["date, since equal until", "date", "2026-01-01", "2026-01-01", true],
    ["date, since before until", "date", "2026-01-01", "2026-02-01", false],
    ["date-time, since after until", "date-time", "2026-01-01T00:00:01Z", "2026-01-01T00:00:00Z", true],
    ["date-time across offsets, same instant", "date-time", "2026-01-01T01:00:00+01:00", "2026-01-01T00:00:00Z", true],
    [
      "date-time across offsets, since before until",
      "date-time",
      "2026-01-01T00:30:00+01:00",
      "2026-01-01T00:00:00Z",
      false,
    ],
    [
      "date-time, fraction decides",
      "date-time",
      "2026-01-01T00:00:00.123456790Z",
      "2026-01-01T00:00:00.123456789Z",
      true,
    ],
    ["date-time, lowercase t and z", "date-time", "2026-01-01t00:00:01z", "2026-01-01T00:00:00Z", true],
    ["unparseable bounds stay a documented gap", "date-time", "not-a-date", "also-not", false],
  ];
  for (const [label, type, since, until, bad] of cases) {
    it(label, () => {
      const g = grant();
      stream(g).time_constraint = { field: "source_updated_at", type, since, until };
      assert.equal(paths(g).includes("streams[0].time_constraint"), bad, JSON.stringify(grantSchemaViolations(g)));
    });
  }
});

describe("grant-schema URI rows", () => {
  // RFC 3986 absolute-URI = scheme ":" hier-part, and hier-part may be empty, so a bare scheme is
  // syntactically valid. Core 1090 asks only for a syntactically valid absolute URI.
  it("keeps accepting a scheme-only absolute URI, which RFC 3986 allows", () => {
    const g = grant();
    g.purpose_code = "x:";
    g.purpose_description = "described";
    assert.deepEqual(paths(g), []);
  });

  it("requires a parseable expiry for the AI-training permission", () => {
    const g = grant();
    g.processing_permissions = ["https://pdpp.dev/processing/ai_training"];
    g.expires_at = "never";
    assert.ok(paths(g).includes("expires_at"));
  });
});
