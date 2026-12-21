// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restore case passes only on a refusal the server decided, not an outage.
// An empty 500, a structured 503 outage, a blank 200 or an undecodable
// introspection decides nothing about the revoked grant, so the case is left not verified.
// An affirmative issuance observed in the same case always wins over missing evidence.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleExchange } from "../src/harness/lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import type { Patch, Reply } from "./fixtures/lifecycle-decided.ts";
import { expectOutcomes, targetWith } from "./fixtures/lifecycle-decided.ts";

const issuance = (suffix: string) => LIFECYCLE_ISSUANCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));

const undecidedReplies: readonly Reply[] = [
  { status: 500, body: {} },
  { status: 500, body: "Internal Server Error" },
  { status: 200, body: {} },
  { status: 503, body: {} },
  { status: 302, body: {} },
];
// Core 1825: with history unavailable the AS issues no token and answers temporarily_unavailable.
const failClosedReply: Reply = { status: 503, body: { error: "temporarily_unavailable" } };
const decidedRefusals: readonly Reply[] = [{ status: 400, body: { error: "invalid_grant" } }];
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

/** The owner's history read: not current with a reason after the restore, current before it. */
const historyAfterRestore =
  (current: boolean): Patch =>
  (_fixture, afterRestore) => ({
    readRestoreHistory: async () => ({
      status: 200,
      body: afterRestore() && !current ? { current: false, reason: "database-behind-anchor" } : { current: true },
      request: { method: "GET", url: "https://fixture.invalid/pdpp/v1/owner/lifecycle/history", headerNames: [] },
    }),
  });
/** A deployment whose fixture has no history read: nothing ties a 503 to the restore. */
const noHistory: Patch = () => ({ readRestoreHistory: undefined as never });
const both =
  (first: Patch, second: Patch): Patch =>
  async (fixture, afterRestore) => ({
    ...(await first(fixture, afterRestore)),
    ...(await second(fixture, afterRestore)),
  });

// Core 1825 on the declared detected restore: the 503 decides only beside a history read that shows the restore.
it("a fail-closed temporarily_unavailable answer beside a not-current history read passes the exchange paths", () =>
  expectOutcomes(
    exchangeCases.map(
      (suffix) =>
        [
          suffix,
          issuance(suffix),
          targetWith(both(afterRestoreExchange(failClosedReply), historyAfterRestore(false))),
          "pass",
        ] as const
    )
  ));

it("the same 503 with no history read, or a current history, is an ordinary outage and stays undecided", () =>
  expectOutcomes(
    exchangeCases.flatMap((suffix) => [
      [
        suffix,
        issuance(suffix),
        targetWith(both(afterRestoreExchange(failClosedReply), noHistory)),
        "not-verified",
      ] as const,
      [
        `${suffix} current history`,
        issuance(suffix),
        targetWith(both(afterRestoreExchange(failClosedReply), historyAfterRestore(true))),
        "not-verified",
      ] as const,
    ])
  ));

it("a temporarily_unavailable answer that carries a credential fails the issuance paths", () =>
  expectOutcomes(
    exchangeCases
      .slice(0, 3)
      .map(
        (suffix) =>
          [
            suffix,
            issuance(suffix),
            targetWith(
              afterRestoreExchange({ status: 503, body: { error: "temporarily_unavailable", access_token: "stale" } })
            ),
            "fail",
          ] as const
      )
  ));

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

it("a refresh answered 503 temporarily_unavailable passes only beside a not-current history read", () =>
  expectOutcomes([
    [
      "with history",
      issuance(REFRESH),
      targetWith(
        both(
          afterRestoreRefresh({ status: 503, tokenResponseBody: { error: "temporarily_unavailable" } }, { active: false }),
          historyAfterRestore(false)
        )
      ),
      "pass",
    ],
    [
      "without history",
      issuance(REFRESH),
      targetWith(
        both(
          afterRestoreRefresh({ status: 503, tokenResponseBody: { error: "temporarily_unavailable" } }, { active: false }),
          noHistory
        )
      ),
      "not-verified",
    ],
  ]));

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

/** The read after the restore answers 503 and records the exchange the way a deployment's fan-out read does. */
const fanoutFailClosed =
  (body: unknown, headers: readonly (readonly [string, string])[]): Patch =>
  (fixture, afterRestore) => {
    const log: LifecycleExchange[] = [];
    return {
      exchanges: () => [...(fixture.exchanges?.() ?? []), ...log],
      readPackageChild: async (token, grantId) => {
        if (!afterRestore()) {
          return (await fixture.readPackageChild?.(token, grantId)) ?? 0;
        }
        log.push({ operation: "readPackageChild", status: 503, body, headers });
        return 503;
      },
    };
  };

it("a package fan-out 503 passes only as temporarily_unavailable with Retry-After", () =>
  expectOutcomes([
    [
      "decoded 503 with Retry-After",
      issuance(FANOUT),
      targetWith(fanoutFailClosed({ error: "temporarily_unavailable" }, [["retry-after", "5"]])),
      "pass",
    ],
    [
      "decoded 503 without Retry-After",
      issuance(FANOUT),
      targetWith(fanoutFailClosed({ error: "temporarily_unavailable" }, [])),
      "not-verified",
    ],
    [
      "503 naming another error",
      issuance(FANOUT),
      targetWith(fanoutFailClosed({ error: "server_error" }, [["retry-after", "5"]])),
      "not-verified",
    ],
  ]));

const WRITE = "D1a-restored-token-cannot-authenticate-lifecycle-write";
type Rewrite = (
  status: number,
  text: string,
  grantId: string | null
) => { status: number; text: string; headers?: Record<string, string> };
/** Put a proxy between the case and the fixture's AS so the lifecycle write answer after the restore can be replaced. */
function targetWithWriteAnswer(rewrite: Rewrite): TargetAdapter {
  return targetWith(async (fixture, afterRestore) => {
    const upstream = new URL(fixture.metadataUrl).origin;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", async () => {
        try {
          const body = Buffer.concat(chunks);
          const proxied = await fetch(`${upstream}${req.url}`, {
            method: req.method ?? "GET",
            headers: { "content-type": req.headers["content-type"] ?? "text/plain" },
            ...(req.method === "POST" && { body }),
          });
          const { status } = proxied;
          let text = await proxied.text();
          if (req.url === "/.well-known/oauth-authorization-server") {
            // Both discovery and its advertised write must travel through the proxy.
            text = JSON.stringify({
              ...JSON.parse(text),
              issuer: `http://${req.headers.host}`,
              pdpp_grant_lifecycle_endpoint: `http://${req.headers.host}/lifecycle`,
            });
          }
          const grantId = new URLSearchParams(body.toString()).get("grant_id");
          const answer: ReturnType<Rewrite> =
            req.url === "/lifecycle" && afterRestore() ? rewrite(status, text, grantId) : { status, text };
          res.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
          res.end(answer.text);
        } catch {
          // A proxy failure must fail the case, not leave the response open and hang it.
          if (!res.headersSent) {
            res.writeHead(502, { "content-type": "application/json" });
          }
          if (!res.writableEnded) {
            res.end('{"error":"bad_gateway"}');
          }
        }
      });
    });
    const { port } = await listenLoopback(server);
    return {
      metadataUrl: `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`,
      metadataIssuer: `http://127.0.0.1:${port}`,
      close: async () => {
        await fixture.close();
        await closeLoopback(server);
      },
    };
  });
}
const writeRow = (status: number, text: string, expected: string, headers?: Record<string, string>) =>
  [
    `${status} ${text}${headers ? ` ${JSON.stringify(headers)}` : ""}`,
    issuance(WRITE),
    targetWithWriteAnswer(() => ({ status, text, ...(headers && { headers }) })),
    expected,
  ] as const;
const RETRY_AFTER = { "retry-after": "30" };

it("a lifecycle write answered by an outage or an empty body after the restore is not verified", () =>
  expectOutcomes([
    writeRow(500, "{}", "not-verified"),
    writeRow(500, "", "not-verified"),
    writeRow(500, '{"grants":[{"error":"current_authentication_required"}]}', "not-verified"),
    // The fail-closed answer needs both the decoded error and Retry-After (Core 1739, 1820, 1823, 1825).
    writeRow(503, '{"error":"temporarily_unavailable"}', "not-verified"),
    writeRow(503, "{}", "not-verified", RETRY_AFTER),
    writeRow(503, "", "not-verified", RETRY_AFTER),
    writeRow(503, '{"error":"server_error"}', "not-verified", RETRY_AFTER),
    writeRow(401, '{"error":" "}', "not-verified"),
    writeRow(502, "bad gateway", "not-verified"),
    writeRow(200, "", "not-verified"),
    writeRow(200, "{}", "not-verified"),
    writeRow(429, '{"error":"throttled"}', "not-verified"),
  ]));

it("a lifecycle write refusal not attributable to the stale credential or the grant is not verified", () =>
  expectOutcomes([
    // Core's closed request-level vocabulary for this operation: only 401 invalid_token
    // proves the stale token was rejected. invalid_client proves client-auth failure,
    // not that the stale token was refused; no 403 is defined for this operation.
    writeRow(401, '{"error":"temporarily_unavailable"}', "not-verified"),
    writeRow(401, '{"error":"invalid_request"}', "not-verified"),
    writeRow(401, '{"error":"invalid_client"}', "not-verified"),
    writeRow(403, '{"error":"invalid_token"}', "not-verified"),
    // A 200 per-grant error decides nothing about this write unless its grant_id
    // is the revoked grant's (one entry per requested grant_id).
    writeRow(
      200,
      '{"grants":[{"grant_id":"some-other-grant","error":"current_authentication_required"}]}',
      "not-verified"
    ),
    writeRow(200, '{"grants":[{"error":"current_authentication_required"}]}', "not-verified"),
  ]));

it("a lifecycle write refused with a structured answer after the restore still passes", () =>
  expectOutcomes([
    // Core 1739, 1820, 1823, 1825: while currency is not established the AS fails closed with 503 and Retry-After.
    writeRow(503, '{"error":"temporarily_unavailable"}', "pass", RETRY_AFTER),
    writeRow(401, '{"error":"invalid_token"}', "pass"),
    [
      "200 grant-matched current_authentication_required",
      issuance(WRITE),
      targetWithWriteAnswer((_status, _text, grantId) => ({
        status: 200,
        text: JSON.stringify({ grants: [{ grant_id: grantId, error: "current_authentication_required" }] }),
      })),
      "pass",
    ],
    // The unchanged fixture is in history recovery and returns 503, not a decision about this write.
    ["unmodified", issuance(WRITE), targetWithWriteAnswer((status, text) => ({ status, text })), "not-verified"],
  ]));

// The single-use case reads the product twice after the restore: the first credential's window must stay closed, and the code must not redeem again.
const SINGLE_USE = "D1a-no-second-code-redemption-or-single-use-window";
const afterRestoreRead =
  (status: number): Patch =>
  (fixture, afterRestore) => ({
    read: async (token) => (afterRestore() ? status : ((await fixture.read?.(token)) ?? 0)),
  });
const singleUseReadRow = (status: number, expected: string) =>
  [`first-token read ${status}`, issuance(SINGLE_USE), targetWith(afterRestoreRead(status)), expected] as const;

it("a read with the first single-use credential after the restore decides the case", () =>
  expectOutcomes([
    singleUseReadRow(200, "fail"),
    singleUseReadRow(204, "fail"),
    singleUseReadRow(401, "pass"),
    singleUseReadRow(403, "pass"),
    singleUseReadRow(500, "not-verified"),
    singleUseReadRow(503, "not-verified"),
    singleUseReadRow(429, "not-verified"),
  ]));

// The verdict carries the lifecycle write itself, not only the exchanges that set the case up.
it("a restored-token write verdict records the lifecycle write exchange", async () => {
  const found = issuance(WRITE);
  assert.ok(found);
  const rows = [
    [targetWithWriteAnswer(() => ({ status: 401, text: '{"error":"invalid_token"}' })), "pass", 401],
    [targetWith(() => ({}), "restore-revives"), "fail", 200],
  ] as const;
  const results = await Promise.all(rows.map(([target]) => runCase(found, makeContext(target, []))));
  rows.forEach(([, expected, status], index) => {
    const result = results[index];
    assert.equal(result?.outcome, expected);
    // The first entry is the write; the exchanges the run recorded follow as appended context.
    const [write] = result?.evidence ?? [];
    assert.equal(write?.request?.method, "POST");
    assert.equal(write?.response?.status, status);
    assert.notEqual(write?.appended, true);
  });
});

// A first redemption the product refused says what it answered and how long after staging, so an aged-out code is told apart from a broken window.
it("a first single-use redemption the product refused is reported with its answer and age", async () => {
  const found = issuance(SINGLE_USE);
  assert.ok(found);
  const refused: Patch = (fixture) => ({
    stageSingleUseCode: async () => {
      const staged = await fixture.stageSingleUseCode?.();
      return staged ? async () => ({ status: 400, body: { error: "invalid_grant" } }) : staged ?? null;
    },
  });
  const result = await runCase(found, makeContext(targetWith(refused), []));
  assert.match(JSON.stringify(result), /first redemption answered HTTP 400 invalid_grant, \d+ s after the staging began, of which the approval took \d+ s/);
});
