// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restore case passes only on a refusal the server decided: a token-endpoint error body or the
// explicit temporarily-unavailable answer. An empty 500, a blank 200 or an undecodable
// introspection decides nothing about the revoked grant, so the case is left not verified.
// An affirmative issuance observed in the same case always wins over missing evidence.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

interface Reply {
  readonly body: unknown;
  readonly status: number;
}
type Patch = (
  fixture: LifecycleFixture,
  afterRestore: () => boolean
) => Partial<LifecycleFixture> | Promise<Partial<LifecycleFixture>>;

export function targetWith(patch: Patch, defect?: LifecycleDefect): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-decided-refusal",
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
      async open(now) {
        const fixture = await deployment.open(now);
        if (!fixture) {
          return fixture;
        }
        let restored = false;
        const { restoreMain } = fixture;
        return {
          ...fixture,
          ...(restoreMain && {
            restoreMain: async (snapshot: string) => {
              await restoreMain(snapshot);
              restored = true;
            },
          }),
          ...(await patch(fixture, () => restored)),
        };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

export const outcome = async (found: ConformanceCase | undefined, target: TargetAdapter) => {
  assert.ok(found);
  return (await runCase(found, makeContext(target, []))).outcome;
};

/** Every row opens its own test service, so the rows can run together; each reports its own label. */
export async function expectOutcomes(
  rows: readonly (readonly [
    label: string,
    found: ConformanceCase | undefined,
    target: TargetAdapter,
    expected: string,
  ])[]
) {
  const actual = await Promise.all(rows.map(([, found, target]) => outcome(found, target)));
  rows.forEach(([label, , , expected], index) => {
    assert.equal(actual[index], expected, label);
  });
}

const issuance = (suffix: string) => LIFECYCLE_ISSUANCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));

const undecidedReplies: readonly Reply[] = [
  { status: 500, body: {} },
  { status: 500, body: "Internal Server Error" },
  { status: 200, body: {} },
  { status: 503, body: {} },
  { status: 302, body: {} },
];
const decidedRefusals: readonly Reply[] = [
  { status: 400, body: { error: "invalid_grant" } },
  { status: 503, body: { error: "temporarily_unavailable" } },
];
const issuedReplies: readonly Reply[] = [
  { status: 200, body: { access_token: "stale" } },
  { status: 500, body: { access_token: "stale" } },
  { status: 400, body: { error: "invalid_grant", refresh_token: "stale" } },
];
const exchangeCases = [
  "D1a-no-authorization-code-issuance-from-restored-history",
  "D1a-no-device-code-issuance-from-restored-history",
  "D1a-no-token-redelivery-issuance-from-restored-history",
  "D1a-no-second-code-redemption-or-single-use-window",
] as const;

const afterRestoreExchange =
  (reply: Reply): Patch =>
  (fixture, afterRestore) => ({
    stageIssuance: async (path, grant) => {
      const attempt = await fixture.stageIssuance?.(path, grant);
      return attempt ? () => (afterRestore() ? Promise.resolve(reply) : attempt()) : null;
    },
    stageSingleUseCode: async () => {
      const attempt = await fixture.stageSingleUseCode?.();
      return attempt ? () => (afterRestore() ? Promise.resolve(reply) : attempt()) : null;
    },
  });

const exchangeRows = (replies: readonly Reply[], expected: string) =>
  exchangeCases.flatMap((suffix) =>
    replies.map(
      (reply) =>
        [
          `${suffix} ${JSON.stringify(reply)}`,
          issuance(suffix),
          targetWith(afterRestoreExchange(reply)),
          expected,
        ] as const
    )
  );

it("a staged exchange with no decided refusal after the restore is not verified", () =>
  expectOutcomes(exchangeRows(undecidedReplies, "not-verified")));

it("a decided token-endpoint refusal after the restore still passes", () =>
  expectOutcomes(exchangeRows(decidedRefusals, "pass")));

it("a credential in any reply after the restore fails even beside a 5xx status", () =>
  expectOutcomes(exchangeRows(issuedReplies, "fail")));

const REFRESH = "D1a-refresh-cannot-revive-revoked-grant";
interface Refresh {
  accessToken?: string;
  refreshToken?: string;
  status: number;
  tokenResponseBody?: unknown;
}
const afterRestoreRefresh =
  (refresh: Refresh, introspection: unknown): Patch =>
  (fixture, afterRestore) => ({
    exchangeRefresh: (token) =>
      afterRestore() ? Promise.resolve(refresh) : (fixture.exchangeRefresh?.(token) as never),
    introspect: (token) => (afterRestore() ? Promise.resolve(introspection) : (fixture.introspect?.(token) as never)),
  });
const refusedRefresh: Refresh = { status: 400, tokenResponseBody: { error: "invalid_grant" } };
const refreshRow = (refresh: Refresh, introspection: unknown, expected: string) =>
  [
    `${JSON.stringify(refresh)} ${JSON.stringify(introspection)}`,
    issuance(REFRESH),
    targetWith(afterRestoreRefresh(refresh, introspection)),
    expected,
  ] as const;

it("a refresh refusal paired with an undecodable introspection is not verified", () =>
  expectOutcomes(
    [undefined, null, "not json", {}, { error: "server_error" }].map((introspection) =>
      refreshRow(refusedRefresh, introspection, "not-verified")
    )
  ));

it("a refresh outage or blank refusal beside an inactive introspection is not verified", () =>
  expectOutcomes(
    [{ status: 500 }, { status: 400 }, { status: 200 }, { status: 500, tokenResponseBody: {} }].map((refresh) =>
      refreshRow(refresh, { active: false }, "not-verified")
    )
  ));

it("a refresh case passes on a decided refusal and decoded inactive or unavailable introspection", () =>
  expectOutcomes(
    [{ active: false }, { error: "temporarily_unavailable" }].map((introspection) =>
      refreshRow(refusedRefresh, introspection, "pass")
    )
  ));

it("a revived credential fails the refresh case even when the other half is undecided", () =>
  expectOutcomes([
    refreshRow({ status: 500 }, { active: true }, "fail"),
    refreshRow(refusedRefresh, { active: true }, "fail"),
    refreshRow({ status: 200, accessToken: "a", refreshToken: "r" }, "not json", "fail"),
    refreshRow({ status: 500, accessToken: "a" }, undefined, "fail"),
  ]));

const FANOUT = "D1a-package-fanout-cannot-revive-revoked-child";
const afterRestoreFanout =
  (status: number): Patch =>
  (fixture, afterRestore) => ({
    readPackageChild: async (token, grantId) =>
      afterRestore() ? status : ((await fixture.readPackageChild?.(token, grantId)) ?? 0),
  });
const fanoutRow = (status: number, expected: string) =>
  [`${status}`, issuance(FANOUT), targetWith(afterRestoreFanout(status)), expected] as const;

it("a package fan-out outage or redirect after the restore is not verified", () =>
  expectOutcomes([
    ...[500, 502, 503, 429, 302].map((status) => fanoutRow(status, "not-verified")),
    ...[401, 403, 404].map((status) => fanoutRow(status, "pass")),
    fanoutRow(200, "fail"),
  ]));

const WRITE = "D1a-restored-token-cannot-authenticate-lifecycle-write";
type Rewrite = (status: number, text: string) => { status: number; text: string };
/** Put a proxy between the case and the fixture's AS so the lifecycle write answer after the restore can be replaced. */
function targetWithWriteAnswer(rewrite: Rewrite): TargetAdapter {
  return targetWith(async (fixture, afterRestore) => {
    const upstream = new URL(fixture.metadataUrl).origin;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", async () => {
        const proxied = await fetch(`${upstream}${req.url}`, {
          method: req.method ?? "GET",
          headers: { "content-type": req.headers["content-type"] ?? "text/plain" },
          ...(req.method === "POST" && { body: Buffer.concat(chunks) }),
        });
        const { status } = proxied;
        const text = await proxied.text();
        const answer = req.url === "/lifecycle" && afterRestore() ? rewrite(status, text) : { status, text };
        res.writeHead(answer.status, { "content-type": "application/json" });
        res.end(answer.text);
      });
    });
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
    return {
      metadataUrl: `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`,
      close: async () => {
        await fixture.close();
        server.close();
      },
    };
  });
}
const writeRow = (status: number, text: string, expected: string) =>
  [`${status} ${text}`, issuance(WRITE), targetWithWriteAnswer(() => ({ status, text })), expected] as const;

it("a lifecycle write answered by an outage or an empty body after the restore is not verified", () =>
  expectOutcomes([
    writeRow(500, "{}", "not-verified"),
    writeRow(500, "", "not-verified"),
    writeRow(502, "bad gateway", "not-verified"),
    writeRow(200, "", "not-verified"),
    writeRow(200, "{}", "not-verified"),
    writeRow(429, '{"error":"throttled"}', "not-verified"),
  ]));

it("a lifecycle write refused with a structured answer after the restore still passes", () =>
  expectOutcomes([
    writeRow(401, '{"error":"invalid_token"}', "pass"),
    writeRow(503, '{"error":"temporarily_unavailable"}', "pass"),
    ["unmodified", issuance(WRITE), targetWithWriteAnswer((status, text) => ({ status, text })), "pass"],
  ]));
