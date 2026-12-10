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

// The complete walk crosses the deployment's own checkpoint retention in real time. The stand-in's horizons run on its
// fixture clock, so a product that expires a checkpoint after the retention is a front that answers 410 once the
// declared four seconds have passed. Each mode owns its stand-in, so the modes run side by side and add one wait.
const RETENTION_SECONDS = 4;
const RS_7A = "RS-7a/complete-sync-walk-and-expiry-on-every-stream";
type RetentionMode =
  | "normal-expiry"
  | "retains-beyond-window"
  | "no-finite-window"
  | "early-expiry"
  | "no-lifetime"
  | "tombstone-without-removal"
  | "tombstone-without-emitted-at";

async function runRetentionMode(mode: RetentionMode) {
  const selected = FAMILY_CASES.resources?.find(({ caseId }) => caseId === RS_7A);
  assert.ok(selected);
  let firstResumed: number | undefined;
  let outcome: Awaited<ReturnType<typeof runFamilyAssertions>>[number] | undefined;
  await behind(
    {
      edit: ({ url }, answer) => {
        const since = url.searchParams.get("changes_since");
        if (!since || since === "beginning") {
          return answer;
        }
        firstResumed ??= Date.now();
        if (mode === "early-expiry" || (mode === "normal-expiry" && Date.now() - firstResumed >= 1000 * RETENTION_SECONDS)) {
          return json({ ...answer, status: 410 }, error(EXPIRED));
        }
        if (mode === "tombstone-without-removal" || mode === "tombstone-without-emitted-at") {
          const body = JSON.parse(answer.body) as { data?: Record<string, unknown>[] };
          const drop = mode === "tombstone-without-removal" ? "removal" : "emitted_at";
          return json(answer, {
            ...body,
            data: body.data?.map(({ [drop]: _dropped, ...row }) => row),
          });
        }
        return answer;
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
          return {
            ...fixture,
            retentionSeconds: RETENTION_SECONDS + 1,
            ...(mode !== "no-lifetime" && { lifetimes: { checkpointRetentionSeconds: RETENTION_SECONDS } }),
          };
        },
      };
      [outcome] = await runFamilyAssertions(selected, {
        families: {
          resources: {
            ...family,
            openRecordReads: async () => ({ family: controlled, close: async () => undefined }),
          },
        },
      });
    }
  );
  return outcome;
}

test("RS-7a waits out a real checkpoint retention and decides from the product's own lists and tombstones", async () => {
  const expectations: readonly (readonly [RetentionMode, string])[] = [
    ["normal-expiry", "pass"],
    ["retains-beyond-window", "pass"],
    ["no-finite-window", "pass"],
    ["early-expiry", "fail"],
    ["no-lifetime", "not-verified"],
    ["tombstone-without-removal", "fail"],
    ["tombstone-without-emitted-at", "fail"],
  ];
  const results = await Promise.all(expectations.map(([mode]) => runRetentionMode(mode)));
  for (const [index, [mode, expected]] of expectations.entries()) {
    assert.equal(legacyOutcomeName(results[index]?.outcome), expected, `${mode}: ${JSON.stringify(results[index])}`);
  }
});
