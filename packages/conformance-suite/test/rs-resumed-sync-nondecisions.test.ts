// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { QUERY_SURFACE_CASES } from "../src/tests/query-surface.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { behind, json } from "./fixtures/resource-front.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const INVALID = "invalid_cursor";
const EXPIRED = "cursor_expired";
const stream: SeededStream = {
  name: "events",
  semantics: "mutable_state",
  fields: ["id"],
  primaryKey: ["id"],
  recordCount: 1,
};

function error(code: string) {
  return {
    error: {
      code,
      type: code === EXPIRED ? "gone_error" : "invalid_request_error",
      message: "Synthetic outcome",
      request_id: "req-fixture",
    },
  };
}

function adapterAt(baseUrl: string): TargetAdapter {
  return {
    baseUrl,
    targetId: "sync-decision-fixture",
    targetVersion: "1",
    roles: ["resource-server"],
    capabilities: {
      blobs: false,
      incrementalSync: true,
      ownerTokens: false,
      refreshTokens: false,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    setup: async () => ({ streams: [stream] }),
    teardown: async () => undefined,
    ownerToken: async () => null,
    revokeGrant: async () => undefined,
    issueGrant: async () => ({
      accessToken: "synthetic-token",
      grantId: "synthetic-grant",
      streams: [{ name: stream.name, fields: stream.fields }],
    }),
  };
}

const firstPage = { data: [], has_more: true, next_cursor: "fixture-cursor" };

async function runQuery(id: string, reply: (url: URL) => readonly [number, object]) {
  const selected = QUERY_SURFACE_CASES.find(({ caseId }) => caseId === id);
  assert.ok(selected, id);
  const server = createServer((req, res) => {
    const [status, body] = reply(new URL(req.url ?? "/", "http://fixture.invalid"));
    res.writeHead(status, { "Content-Type": "application/json", "PDPP-Version": "0.1", "Request-Id": "req-fixture" });
    res.end(JSON.stringify(body));
  });
  const { port } = await listenLoopback(server);
  try {
    const adapter = adapterAt(`http://127.0.0.1:${port}`);
    return await runCase(selected, makeContext(adapter, [stream]));
  } finally {
    await closeLoopback(server);
  }
}

for (const [status, code, expected] of [
  [410, EXPIRED, "not-verified"],
  [429, "rate_limit_exceeded", "not-verified"],
  [503, "temporarily_unavailable", "not-verified"],
  [400, INVALID, "fail"],
  [410, "other_error", "fail"],
] as const) {
  test(`terminal-checkpoint case judges a valid continuation returning ${status} ${code}`, async () => {
    const result = await runQuery("RS-8/terminal-page-carries-next-changes-since", (url) =>
      url.searchParams.has("cursor") ? [status, error(code)] : [200, firstPage]
    );
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    assert.equal(result.evidence?.at(-1)?.response.status, status);
  });

  test(`resumed horizon case judges a continuation returning ${status} ${code}`, async () => {
    const selected = RESOURCE_CASES.find(
      ({ caseId }) => caseId === "8.L2255b/mid-session-insert-waits-for-terminal-checkpoint"
    );
    assert.ok(selected);
    await behind(
      {
        edit: ({ url }, answer) => (url.searchParams.has("cursor") ? json({ ...answer, status }, error(code)) : answer),
      },
      async (family) => {
        const [result] = await runFamilyAssertions(selected, { families: { resources: family } });
        // This family only decides a protocol-recognized refusal, not an unrecognized error envelope.
        assert.equal(
          result?.outcome,
          code === "other_error" || expected === "not-verified" ? "inconclusive" : expected,
          JSON.stringify(result)
        );
      }
    );
  });
}

for (const [status, accepted, expected] of [
  [400, false, "pass"],
  [429, false, "not-verified"],
  [500, false, "not-verified"],
  [503, false, "not-verified"],
  [429, true, "fail"],
] as const) {
  test(`malformed-limit observations return ${expected} for HTTP ${status}, accepted=${accepted}`, async () => {
    const result = await runQuery("RS-10/malformed-limit-rejected", (url) => {
      if (accepted && url.searchParams.get("limit") === "1.5") {
        return [200, firstPage];
      }
      return [url.searchParams.get("limit") === "abc" ? status : 400, error("invalid_request")];
    });
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    assert.equal(result.evidence?.length, 4);
  });
}

for (const [mode, expected] of [
  ["normal-expiry", "pass"],
  ["retains-beyond-window", "pass"],
  ["no-finite-window", "pass"],
  ["early-expiry", "fail"],
] as const) {
  test(`RS-7a ${mode} yields ${expected}`, async () => {
    const selected = FAMILY_CASES.resources?.find(
      ({ caseId }) => caseId === "RS-7a/complete-sync-walk-and-expiry-on-every-stream"
    );
    assert.ok(selected);
    await behind(
      {
        edit: ({ url }, answer) => {
          const since = url.searchParams.get("changes_since");
          return mode === "early-expiry" && since && since !== "beginning"
            ? json({ ...answer, status: 410 }, error(EXPIRED))
            : answer;
        },
      },
      async (family) => {
        const open = family.openSyncHistory;
        assert.ok(open);
        const controlled = {
          ...family,
          openSyncHistory: async () => {
            const fixture = await open();
            if (mode === "no-finite-window") {
              return { ...fixture, retentionSeconds: Number.POSITIVE_INFINITY };
            }
            if (mode !== "retains-beyond-window") {
              return fixture;
            }
            // Advance the independent clock, keeping the stand-in's historical data available.
            let elapsed = 0;
            return {
              ...fixture,
              advance: (seconds: number) => {
                elapsed += seconds;
              },
              now: () => fixture.now() + elapsed,
            };
          },
        };
        const [result] = await runFamilyAssertions(selected, {
          families: {
            resources: {
              ...family,
              openRecordReads: async () => ({ family: controlled, close: async () => undefined }),
            },
          },
        });
        assert.equal(legacyOutcomeName(result?.outcome), expected, JSON.stringify(result));
      }
    );
  });
}

for (const [status, code, expected] of [
  [410, EXPIRED, "inconclusive"],
  [429, "rate_limit_exceeded", "inconclusive"],
  [400, INVALID, "fail"],
] as const) {
  test(`8.L2245f resumed sync answered ${status} ${code} is ${expected}`, async () => {
    const selected = FAMILY_CASES.resources?.find(({ caseId }) => caseId === "8.L2245f/producer-hidden-edits-do-not-order-sync");
    assert.ok(selected);
    await behind(
      {
        edit: ({ url }, answer) => {
          const since = url.searchParams.get("changes_since");
          return since && since !== "beginning" ? json({ ...answer, status }, error(code)) : answer;
        },
      },
      async (family) => {
        const [result] = await runFamilyAssertions(selected, { families: { resources: family } });
        assert.equal(result?.outcome, expected, JSON.stringify(result));
      }
    );
  });
}
