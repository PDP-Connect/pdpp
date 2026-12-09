// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A restore case passes only on a refusal the server decided, not an outage.
// An empty 500, a structured 503 outage, a blank 200 or an undecodable
// introspection decides nothing about the revoked grant, so the case is left not verified.
// An affirmative issuance observed in the same case always wins over missing evidence.

import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import type { Patch, Reply } from "./fixtures/lifecycle-decided.ts";
import { expectOutcomes, targetWith } from "./fixtures/lifecycle-decided.ts";

const issuance = (suffix: string) => LIFECYCLE_ISSUANCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));

const undecidedReplies: readonly Reply[] = [
  { status: 500, body: {} },
  { status: 500, body: "Internal Server Error" },
  { status: 200, body: {} },
  { status: 503, body: {} },
  { status: 503, body: { error: "server_error" } },
  { status: 302, body: {} },
];
const decidedRefusals: readonly Reply[] = [{ status: 400, body: { error: "invalid_grant" } }];
// A restored store that cannot show its history is current fails closed with a decoded 503 and no credential (Core 1820,
// 1825). That credits a refusal only from a captured, request-bound exchange beside a control that succeeds afterwards.
const failClosed: Reply = { status: 503, body: { error: "temporarily_unavailable" } };
const captured: Reply = { ...failClosed, request: { method: "POST", url: "https://fixture.invalid/token" } } as Reply;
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

/** Only the first staged exchange (the grant that is revoked and restored) answers `reply`; the control after the restore is real. */
const TOKEN_REQUEST = { method: "POST", url: "https://fixture.invalid/token" };
type ControlKind = boolean | "other-route" | "empty-token";
const controlReply = (control: ControlKind): Reply =>
  control === false
    ? { status: 503, body: {} }
    : ({
        status: 200,
        body: { access_token: control === "empty-token" ? "" : "fresh" },
        request: control === "other-route" ? { method: "POST", url: "https://fixture.invalid/other" } : TOKEN_REQUEST,
      } as Reply);
const victimOnlyAfterRestore =
  (reply: Reply, controlAnswers: ControlKind): Patch =>
  (fixture, afterRestore) => {
    let staged = 0;
    let stagedCodes = 0;
    return {
      stageIssuance: async (path, grant) => {
        const attempt = await fixture.stageIssuance?.(path, grant);
        staged += 1;
        const victim = staged === 2;
        const answer = victim ? reply : controlReply(controlAnswers);
        return attempt ? () => (afterRestore() ? Promise.resolve(answer) : attempt()) : null;
      },
      stageSingleUseCode: async () => {
        const attempt = await fixture.stageSingleUseCode?.();
        stagedCodes += 1;
        const answer = stagedCodes === 1 ? reply : controlReply(controlAnswers);
        return attempt ? () => (afterRestore() ? Promise.resolve(answer) : attempt()) : null;
      },
    };
  };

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

it("a coded 503 without a captured request is not verified", () =>
  expectOutcomes(
    exchangeCases.map(
      (suffix) =>
        [suffix, issuance(suffix), targetWith(victimOnlyAfterRestore(failClosed, true)), "not-verified"] as const
    )
  ));

it("a captured coded 503 with a successful control after the restore passes", () =>
  expectOutcomes(
    exchangeCases.map(
      (suffix) => [suffix, issuance(suffix), targetWith(victimOnlyAfterRestore(captured, true)), "pass"] as const
    )
  ));

it("a captured coded 503 whose control is another route or an empty token is not verified", () =>
  expectOutcomes(
    (["other-route", "empty-token"] as const).flatMap((control) =>
      exchangeCases.map(
        (suffix) =>
          [
            `${suffix} ${control}`,
            issuance(suffix),
            targetWith(victimOnlyAfterRestore(captured, control)),
            "not-verified",
          ] as const
      )
    )
  ));

it("a captured coded 503 with no control that succeeds is not verified", () =>
  expectOutcomes(
    exchangeCases.map(
      (suffix) =>
        [suffix, issuance(suffix), targetWith(victimOnlyAfterRestore(captured, false)), "not-verified"] as const
    )
  ));

it("a credential in any reply after the restore fails even beside a 5xx status", () =>
  expectOutcomes(exchangeRows(issuedReplies, "fail")));

const REFRESH = "D1a-refresh-cannot-revive-revoked-grant";
interface Refresh {
  request?: { method: string; url: string };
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
    [{ status: 500 }, { status: 400 }, { status: 200 }, { status: 500, tokenResponseBody: {} }, { status: 503 }].map(
      (refresh) => refreshRow(refresh, { active: false }, "not-verified")
    )
  ));

it("a refresh case passes on a decided refusal and decoded inactive or unavailable introspection", () =>
  expectOutcomes(
    [{ active: false }, { error: "temporarily_unavailable" }].map((introspection) =>
      refreshRow(refusedRefresh, introspection, "pass")
    )
  ));

it("a coded 503 refresh answer is not verified without its captured request and a control refresh", () =>
  expectOutcomes(
    [{ active: false }, { error: "temporarily_unavailable" }].flatMap((introspection) => [
      // No captured request, and no recorded introspection exchange: the replies are adapter claims only.
      refreshRow(
        { status: 503, tokenResponseBody: { error: "temporarily_unavailable" } },
        introspection,
        "not-verified"
      ),
      refreshRow(
        {
          status: 503,
          tokenResponseBody: { error: "temporarily_unavailable" },
          request: { method: "POST", url: "https://fixture.invalid/token" },
        },
        introspection,
        "not-verified"
      ),
    ])
  ));

const SEEN = { method: "POST", url: "https://fixture.invalid/token" };
const INTROSPECTION_REQUEST = { method: "POST", url: "https://fixture.invalid/oauth/introspect" };
const closedRefresh = { status: 503, tokenResponseBody: { error: "temporarily_unavailable" }, request: SEEN };
/** After the restore the first refresh is the 503; later refreshes (the control) answer `control`. */
const closedRefreshPatch =
  (control: Refresh, introspection: unknown, exchanged: readonly object[]): Patch =>
  (fixture, afterRestore) => {
    let refreshes = 0;
    const nextRefresh = () => {
      refreshes += 1;
      return refreshes;
    };
    let introspected = false;
    return {
      exchangeRefresh: (token) =>
        afterRestore()
          ? Promise.resolve(nextRefresh() === 1 ? closedRefresh : control)
          : (fixture.exchangeRefresh?.(token) as never),
      introspect: (token) => {
        introspected = afterRestore();
        return introspected ? Promise.resolve(introspection) : (fixture.introspect?.(token) as never);
      },
      // The log grows by `exchanged` once the introspection has been asked, as the real fixture's log does.
      exchanges: () => [...(fixture.exchanges?.() ?? []), ...(introspected ? (exchanged as never[]) : [])],
    };
  };
const goodControl: Refresh = { status: 200, accessToken: "fresh", request: SEEN };
const inactiveAnswer = {
  operation: "introspect",
  request: INTROSPECTION_REQUEST,
  status: 200,
  body: { active: false },
};
const closedRow = (name: string, control: Refresh, exchanged: readonly object[], expected: string) =>
  [name, issuance(REFRESH), targetWith(closedRefreshPatch(control, { active: false }, exchanged)), expected] as const;

it("a coded 503 refresh needs its own captured introspection answer and a nonempty, same-route control refresh", () =>
  expectOutcomes([
    closedRow("both captured", goodControl, [inactiveAnswer], "pass"),
    // Any capture does not do: its own answer must be the decision (here an active token, or a capture with no request).
    closedRow("unrelated capture", goodControl, [{ ...inactiveAnswer, body: { active: true } }], "not-verified"),
    closedRow(
      "capture without request",
      goodControl,
      [{ operation: "introspect", status: 200, body: { active: false } }],
      "not-verified"
    ),
    closedRow(
      "capture from another origin",
      goodControl,
      [{ ...inactiveAnswer, request: { method: "POST", url: "https://elsewhere.invalid/oauth/introspect" } }],
      "not-verified"
    ),
    closedRow("empty access token", { ...goodControl, accessToken: "" }, [inactiveAnswer], "not-verified"),
    closedRow(
      "control on another route",
      { ...goodControl, request: { method: "POST", url: "https://fixture.invalid/other" } },
      [inactiveAnswer],
      "not-verified"
    ),
  ]));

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
