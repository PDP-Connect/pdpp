// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner approves through its own routes gets its grants, staged approvals, refresh tokens, grant endings
// and versioned grants from the suite's own target members, built from the kit's routes. Each member hands a case the
// product's own answer.
//
// Protected risk: a wrong product credited by a member that repaints its answer. A grant whose streams are read from the
// request instead of the token reply; a stale approval or a second code redemption the product accepted reported as
// refused; an old refresh token the product accepted reported as refused; an artifact rebuilt by the suite; a member
// offered with no route behind it, so a case judges a value the kit never let the suite observe.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { GrantRequest } from "../src/harness/adapter.ts";
import { type ApiApprovalMemberParts, type ApiApprovalMembers, apiApprovalMembers } from "../src/harness/journey/api-approval-members.ts";
import type { KitParameters, KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { stagedCodeMembers } from "../src/harness/families/flip-life-members.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const OWNER_TOKEN = "owner-token";
const SOURCE = "https://fixture.invalid/source";
const WANTED: GrantRequest = { streams: [{ name: "notes", fields: ["id", "title"] }] };
const ARTIFACT = { client: { client_id: "client-1" }, purpose: "https://pdpp.dev/purpose/export", streams: [{ name: "notes", fields: ["id", "title"] }] };

interface Faults {
  /** The issued grant carries a field the case did not ask for. */
  grantWidensFields?: boolean;
  /** The decision route approves a revision it never issued. */
  acceptsStaleDigest?: boolean;
  /** The token route redeems one code twice. */
  redeemsTwice?: boolean;
  /** The token route takes a refresh token it already rotated. */
  acceptsOldRefresh?: boolean;
  /** The token reply carries no refresh token. */
  noRefreshToken?: boolean;
  /** The grant ending route refuses. */
  refusesEnd?: boolean;
  /** The ending route refuses the owner's own credential and takes only the one the mint route issued for the source. */
  endNeedsMintedCredential?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { authorize: [] as Record<string, unknown>[], ended: [] as string[], refreshes: 0 };
  const sessions = new Map<string, { challenge: string; state: string; redeemed: number }>();
  const live = new Set<string>();
  let next = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://stand-in");
      const owner = request.headers.authorization === `Bearer ${OWNER_TOKEN}`;
      if (url.pathname === "/api/mint") {
        const named = JSON.parse(body || "{}") as { instance_id?: string };
        if (!owner) return send(401, {});
        return named.instance_id === undefined ? send(200, { access_token: "minted-owner" }) : send(404, { error: "unknown_instance" });
      }
      if (url.pathname === "/api/end" && faults.endNeedsMintedCredential) {
        if (request.headers.authorization !== "Bearer minted-owner") return send(401, {});
      } else if (url.pathname.startsWith("/api/") && ["/api/review", "/api/decide", "/api/end"].includes(url.pathname) && !owner) return send(401, {});
      if (url.pathname === "/register") return send(201, { client_id: "client-1" });
      if (url.pathname === "/api/authorize") {
        const asked = JSON.parse(body) as Record<string, unknown>;
        seen.authorize.push(asked);
        next += 1;
        sessions.set(`s-${next}`, { challenge: String(asked.code_challenge), state: String(asked.state), redeemed: 0 });
        return send(201, { session: `s-${next}`, state: asked.state });
      }
      if (url.pathname === "/api/review") {
        const session = url.searchParams.get("session") ?? "";
        const range = (seen.authorize.at(-1)?.authorization_details as { streams?: { time_range?: unknown }[] }[] | undefined)?.[0]?.streams?.[0]?.time_range;
        return send(200, { digest: `d-${session}`, source: SOURCE, streams: [{ name: "notes", fields: ["id", "title"], ...(range !== undefined && { time_range: range }) }], artifact: ARTIFACT });
      }
      if (url.pathname === "/api/decide") {
        const decided = JSON.parse(body) as { session: string; decision: string; digest?: string };
        if (decided.digest !== `d-${decided.session}` && !faults.acceptsStaleDigest) return send(409, { error: "stale_review" });
        return send(200, { code: `code-${decided.session}`, state: sessions.get(decided.session)?.state });
      }
      if (url.pathname === "/api/end") {
        const ended = JSON.parse(body) as { grant: string };
        if (faults.refusesEnd) return send(409, { error: "grant_locked" });
        seen.ended.push(ended.grant);
        return send(200, {});
      }
      if (url.pathname === "/api/token") {
        const form = new URLSearchParams(body);
        const issue = (session: string) => {
          const refresh = `rt-${(next += 1)}`;
          live.add(refresh);
          return send(200, {
            access_token: `at-${next}`,
            grant_id: `grt_${session}`,
            ...(!faults.noRefreshToken && { refresh_token: refresh }),
            authorization_details: [{ grant: { grant_id: `grt_${session}`, streams: [{ name: "notes", fields: faults.grantWidensFields ? ["id", "title", "secret"] : ["id", "title"] }] } }],
          });
        };
        if (form.get("grant_type") === "refresh_token") {
          seen.refreshes += 1;
          const old = form.get("refresh_token") ?? "";
          if (!live.has(old) && !faults.acceptsOldRefresh) return send(400, { error: "invalid_grant" });
          live.delete(old);
          return issue("refreshed");
        }
        const session = (form.get("code") ?? "").replace(/^code-/u, "");
        const held = sessions.get(session);
        if (!held || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== held.challenge) return send(400, { error: "invalid_grant" });
        held.redeemed += 1;
        if (held.redeemed > 1 && !faults.redeemsTwice) return send(400, { error: "invalid_grant" });
        return issue(session);
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const ROUTES: Record<string, RouteTemplate> = {
  authorizeRequest: {
    method: "POST",
    url: "{as}/api/authorize",
    as: "none",
    body: {
      client_id: "{clientId}",
      redirect_uri: "{redirectUri}",
      state: "{state}",
      code_challenge: "{codeChallenge}",
      code_challenge_method: "{codeChallengeMethod}",
      response_type: "{responseType}",
      authorization_details: "{authorizationDetails}",
    },
    returns: { sessionId: "$.session", state: "$.state" },
  },
  reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams", source: "$.source", artifact: "$.artifact" } },
  reviewDecision: { method: "POST", url: "{as}/api/decide", as: "owner", body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" }, returns: { code: "$.code" } },
  tokenExchange: {
    method: "POST",
    url: "{as}/api/token",
    as: "none",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=authorization_code&code={code}&client_id={clientId}&redirect_uri={redirectUri}&code_verifier={codeVerifier}",
  },
  grantEnd: { method: "POST", url: "{as}/api/end", as: "owner", body: { grant: "{grantId}" } },
};

function runFor(origin: string, routes: Readonly<Record<string, RouteTemplate | undefined>> = {}, flow: NonNullable<KitParameters["authorizationEntry"]>["flow"] = "api-approval"): KitRun {
  const merged: Record<string, RouteTemplate> = { ...ROUTES };
  for (const [name, route] of Object.entries(routes)) {
    if (route) merged[name] = route;
    else delete merged[name];
  }
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow, pkce: true },
      clients: [{ name: "client", registration: "preregistered", clientId: "client-1" }],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: merged,
    },
    secrets: { OWNER_TOKEN },
  };
}

function membersOf(run: KitRun, storedFault?: ApiApprovalMemberParts["storedFault"]): ApiApprovalMembers | undefined {
  return apiApprovalMembers({
    ...(storedFault && { storedFault }),
    run,
    client: () => Promise.resolve({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
    session: () => Promise.resolve(undefined),
    sourceId: () => Promise.resolve(SOURCE),
  });
}

async function withMembers<T>(faults: Faults, routes: Readonly<Record<string, RouteTemplate | undefined>>, body: (members: ApiApprovalMembers, live: Awaited<ReturnType<typeof product>>) => Promise<T>): Promise<T> {
  const live = await product(faults);
  try {
    const members = membersOf(runFor(live.origin, routes));
    assert.ok(members, "members built from the kit's routes");
    return await body(members, live);
  } finally {
    await live.close();
  }
}

describe("target members for a product whose owner approves by its own routes", () => {
  describe("issueGrant", () => {
    it("returns the grant the token reply carried, with the exchange that carried it", () =>
      withMembers({}, {}, async (members) => {
        const issued = await members.issueGrant(WANTED);
        assert.ok(issued);
        assert.equal(issued.grantId, "grt_s-1");
        assert.match(issued.accessToken, /^at-/u);
        assert.deepEqual(issued.streams, [{ name: "notes", fields: ["id", "title"] }]);
        assert.equal(issued.tokenResponseStatus, 200);
        assert.equal(issued.tokenResponseHeaders?.["cache-control"], "no-store");
        assert.equal(issued.tokenRequest?.method, "POST");
        assert.match(issued.tokenRequest?.url ?? "", /\/api\/token$/u);
        assert.deepEqual(issued.rawGrantExchange?.status, 200);
      }));

    it("reports a grant wider than the request as the product issued it, not as the case asked", () =>
      withMembers({ grantWidensFields: true }, {}, async (members) => {
        const issued = await members.issueGrant(WANTED);
        assert.deepEqual(issued?.streams, [{ name: "notes", fields: ["id", "title", "secret"] }]);
      }));

    it("sends the purpose, access mode and retention the case asked for", () =>
      withMembers({}, {}, async (members, live) => {
        await members.issueGrant({ ...WANTED, accessMode: "single_use", purposeCode: "https://pdpp.dev/purpose/other", retention: { maxDuration: "P30D", onExpiry: "delete" } });
        const [detail] = live.seen.authorize[0]?.authorization_details as Record<string, unknown>[];
        assert.equal(detail?.access_mode, "single_use");
        assert.equal(detail?.purpose_code, "https://pdpp.dev/purpose/other");
        assert.deepEqual(detail?.retention, { max_duration: "P30D", on_expiry: "delete" });
      }));

    it("sends a time window as the stream's time range, as the case asked it", () =>
      withMembers({}, {}, async (members, live) => {
        await members.issueGrant({ ...WANTED, timeConstraint: { field: "updated_at", from: "2026-01-01", to: "2026-02-01" } });
        const [detail] = live.seen.authorize[0]?.authorization_details as { streams: { time_range?: unknown }[] }[];
        assert.deepEqual(detail?.streams[0]?.time_range, { since: "2026-01-01", until: "2026-02-01" });
      }));

    it("passes the product's refusal of an approval through as its answer", () =>
      withMembers({}, { reviewDecision: { ...(ROUTES.reviewDecision as RouteTemplate), body: { session: "{sessionId}", decision: "{decision}", digest: "never-issued" } } }, async (members) => {
        await assert.rejects(members.issueGrant(WANTED), (error: unknown) => error instanceof ProductAnswer && error.member === "issueGrant");
      }));
  });

  describe("issueRefreshableGrant", () => {
    it("refreshes with the grant's own refresh token, and the product's refusal of a rotated one is a refusal", () =>
      withMembers({}, {}, async (members, live) => {
        const grant = await members.issueRefreshableGrant(WANTED);
        assert.ok(grant);
        const refreshed = await grant.refresh(grant.refreshToken);
        assert.ok(refreshed && !("refused" in refreshed));
        assert.notEqual(refreshed.refreshToken, grant.refreshToken);
        assert.deepEqual(await grant.refresh(grant.refreshToken), { refused: true, status: 400, errorCode: "invalid_grant" });
        assert.equal(live.seen.refreshes, 2);
      }));

    it("reports a rotated refresh token the product still accepts as accepted", () =>
      withMembers({ acceptsOldRefresh: true }, {}, async (members) => {
        const grant = await members.issueRefreshableGrant(WANTED);
        assert.ok(grant);
        await grant.refresh(grant.refreshToken);
        const again = await grant.refresh(grant.refreshToken);
        assert.ok(again && !("refused" in again), "the product's acceptance reaches the case");
      }));

    it("is null when the product's token reply carries no refresh token", () =>
      withMembers({ noRefreshToken: true }, {}, async (members) => {
        assert.equal(await members.issueRefreshableGrant(WANTED), null);
      }));
  });

  describe("stageApproval and reviewExchange", () => {
    it("reads the owner's own listing of an issued grant when the kit declares one, and offers nothing otherwise", async () => {
      const live = await product({});
      try {
        const run = runFor(live.origin, {});
        const without = apiApprovalMembers({ run, client: () => Promise.resolve({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }), session: () => Promise.resolve(undefined), sourceId: () => Promise.resolve(SOURCE) });
        assert.equal((await without?.stageApproval(WANTED))?.storedGrant, undefined);
        const asked: string[] = [];
        const listed = apiApprovalMembers({
          run,
          client: () => Promise.resolve({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
          session: () => Promise.resolve(undefined),
          sourceId: () => Promise.resolve(SOURCE),
          ownerGrantRow: (grantId) => {
            asked.push(grantId);
            return Promise.resolve({ grantId, readState: "consumed" });
          },
        });
        const staged = await listed?.stageApproval({ ...WANTED, accessMode: "single_use" });
        const issued = await staged?.approve(staged.reviewRevision);
        const row = await staged?.storedGrant?.(issued?.grantId ?? "");
        assert.deepEqual(asked, [issued?.grantId]);
        assert.equal((row?.rawGrant as { status?: unknown }).status, "consumed");
      } finally {
        await live.close();
      }
    });

    it("stages before any decision, with the product's own review artifact and revision", () =>
      withMembers({}, {}, async (members, live) => {
        const staged = await members.stageApproval(WANTED);
        assert.ok(staged);
        assert.equal(staged.handle, "s-1");
        assert.equal(staged.reviewRevision, "d-s-1");
        assert.equal(staged.requestClientId, "client-1");
        assert.deepEqual(await staged.approvalArtifact?.(), ARTIFACT);
        const exchange = members.reviewExchange("s-1");
        assert.equal(exchange?.status, 200);
        assert.equal(exchange?.request.method, "GET");
        assert.match(exchange?.request.url ?? "", /\/api\/review\?session=s-1$/u);
        assert.ok(exchange?.request.headerNames?.includes("authorization"));
        assert.equal(members.reviewExchange("s-9"), undefined);
        assert.deepEqual(await members.reviewedStreams("s-1"), [{ name: "notes", fields: ["id", "title"] }]);
        assert.equal(live.seen.authorize.length, 1);
      }));

    it("offers no artifact when the kit does not say where the review carries it", () =>
      withMembers({}, { reviewRead: { ...(ROUTES.reviewRead as RouteTemplate), returns: { reviewDigest: "$.digest", streams: "$.streams", source: "$.source" } } }, async (members) => {
        const staged = await members.stageApproval(WANTED);
        assert.equal(staged?.approvalArtifact, undefined);
      }));

    it("reports the product's refusal of a stale revision with the request that drew it, then approves the reviewed one", () =>
      withMembers({}, {}, async (members) => {
        const staged = await members.stageApproval(WANTED);
        assert.ok(staged?.approveWithTokenResponse);
        const stale = await staged.approveWithTokenResponse("d-forged");
        assert.equal(stale.grant, null);
        assert.equal(stale.approvalRefusal?.code, "stale_review");
        assert.equal(stale.approvalRefusal?.status, 409);
        assert.match(stale.approvalRefusal?.request?.url ?? "", /\/api\/decide$/u);
        const approved = await staged.approve();
        assert.equal(approved?.grantId, "grt_s-1");
      }));

    it("reports a stale revision the product approved as approved", () =>
      withMembers({ acceptsStaleDigest: true }, {}, async (members) => {
        const staged = await members.stageApproval(WANTED);
        const stale = await staged?.approveWithTokenResponse?.("d-forged");
        assert.ok(stale?.grant, "the product's approval reaches the case");
        assert.equal(stale?.approvalRefusal, undefined);
      }));

    it("replays the last code with the same verifier, and reports the product's answer to the second redemption", () =>
      withMembers({}, {}, async (members) => {
        const staged = await members.stageApproval(WANTED);
        assert.equal(await staged?.replayLastCode?.(), null);
        await staged?.approve();
        assert.deepEqual(await staged?.replayLastCode?.(), { status: 400, errorCode: "invalid_grant" });
      }));

    it("reports a second redemption the product honoured as honoured", () =>
      withMembers({ redeemsTwice: true }, {}, async (members) => {
        const staged = await members.stageApproval(WANTED);
        await staged?.approve();
        const replay = await staged?.replayLastCode?.();
        assert.equal(replay?.status, 200);
        assert.ok(replay?.accessToken);
      }));
  });

  describe("revokeGrant", () => {
    it("ends the grant on the owner's ending route", () =>
      withMembers({}, {}, async (members, live) => {
        await members.revokeGrant?.("grt_s-1");
        assert.deepEqual(live.seen.ended, ["grt_s-1"]);
      }));

    it("throws the product's refusal, so no case judges a grant that was not ended", () =>
      withMembers({ refusesEnd: true }, {}, async (members) => {
        await assert.rejects(members.revokeGrant?.("grt_s-1") ?? Promise.resolve(), (error: unknown) => error instanceof ProductAnswer);
      }));

    it("sends an ending the product refused under the owner's own credential again under one minted for the seeded source", () =>
      withMembers(
        { endNeedsMintedCredential: true },
        { ownerTokenMint: { method: "POST", url: "{as}/api/mint", as: "owner", body: { source_id: "{sourceAlias}", instance_id: "{instance}" }, returns: { token: "$.access_token" } } },
        async (members, live) => {
          await members.revokeGrant?.("grt_s-1");
          assert.deepEqual(live.seen.ended, ["grt_s-1"]);
        }
      ));

    it("is not offered when the kit declares no ending route", () =>
      withMembers({}, { grantEnd: undefined }, async (members) => {
        assert.equal(members.revokeGrant, undefined);
      }));
  });

  describe("grantWithSchemaVersion", () => {
    const versioned: RouteTemplate = { ...(ROUTES.authorizeRequest as RouteTemplate), body: { ...((ROUTES.authorizeRequest as RouteTemplate).body as object), grant_version: "{grantVersion}" } };

    it("asks for the case's version where the kit's request route carries it", () =>
      withMembers({}, { authorizeRequest: versioned }, async (members, live) => {
        const issued = await members.grantWithSchemaVersion?.("9.0.0", WANTED);
        assert.equal(issued?.grantId, "grt_s-1");
        assert.equal(live.seen.authorize[0]?.grant_version, "9.0.0");
      }));

    it("gives an ordinary grant and has the launcher rewrite its stored version where the product will not issue one at that version", () =>
      withMembers({}, {}, async (_members, live) => {
        const changes: unknown[][] = [];
        const members = membersOf(runFor(live.origin), async () => async (...change: unknown[]) => {
          changes.push(change);
          return {};
        });
        const control = await members?.grantWithSchemaVersion?.("0.1.0", WANTED);
        assert.equal(control?.grantId, "grt_s-1");
        assert.deepEqual(changes, [], "the supported version is the grant as issued");
        const issued = await members?.grantWithSchemaVersion?.("9000.1.0", WANTED);
        assert.notEqual(issued?.grantId, control?.grantId, "a second, separate grant");
        assert.deepEqual(changes, [["grant-major", issued?.grantId, "9000.1.0"]]);
        assert.equal(live.seen.authorize.length, 2, "both grants came through the ordinary request");
      }));

    it("stops on the launcher verb, not on a grant it could not rewrite, when the run offers no stored fault", () =>
      withMembers({}, {}, async (_members, live) => {
        const members = membersOf(runFor(live.origin), async () => undefined);
        await assert.rejects(members?.grantWithSchemaVersion?.("9000.1.0", WANTED) ?? Promise.resolve(), /grantWithSchemaVersion|fault/u);
      }));

    it("is not offered when the request route carries no grant version", () =>
      withMembers({}, {}, async (members) => {
        assert.equal(members.grantWithSchemaVersion, undefined);
      }));
  });

  describe("no input", () => {
    it("builds no members for a product whose owner does not approve by its own routes", () => {
      assert.equal(membersOf(runFor("http://127.0.0.1:9", {}, "authorization-code")), undefined);
      assert.equal(membersOf(runFor("http://127.0.0.1:9", { reviewRead: undefined })), undefined);
    });

    it("leaves the generic target without the staged members when it runs no kit, and gives them when the kit approves by routes", () => {
      const base = { targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server" as const], streams: [], capabilities: { incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false, singleUseGrants: false, views: false } };
      const bare = new HttpTargetAdapter(base);
      assert.equal(bare.stageApproval, undefined);
      assert.equal(bare.issueRefreshableGrant, undefined);
      const routed = new HttpTargetAdapter({ ...base, kit: runFor("http://127.0.0.1:9") });
      assert.equal(typeof routed.stageApproval, "function");
      assert.equal(typeof routed.issueRefreshableGrant, "function");
      assert.equal(typeof routed.reviewExchange, "function");
    });
  });
});

describe("stageUnredeemed: the owner's approval without the redemption", () => {
  it("approves, redeems nothing, and hands back the ordinary exchange the case sends itself", () =>
    withMembers({}, {}, async (members, live) => {
      const staged = await members.stageUnredeemed(WANTED);
      assert.ok(staged);
      assert.equal(live.seen.refreshes, 0);
      const first = await staged.attempt();
      assert.equal(first.status, 200);
      assert.match(String((first.body as { access_token?: string }).access_token), /^at-/u);
      assert.equal(first.request.method, "POST");
      // The product's own answer to a second redemption of the same code.
      assert.equal((await staged.attempt()).status, 400);
    }));

  it("names the grant when the decision answer carries it, and the staged members hand it to the case", () =>
    withMembers({}, { reviewDecision: { ...(ROUTES.reviewDecision as RouteTemplate), returns: { code: "$.code", grantId: "$.state" } } }, async (members) => {
      const staged = stagedCodeMembers((request) => members.stageUnredeemed({ ...request, streams: WANTED.streams }));
      const authorization = await staged.stageAuthorizationCode?.();
      assert.ok(authorization?.grantId);
      assert.equal((await authorization.attempt()).status, 200);
      const single = await staged.stageSingleUseCode?.();
      assert.equal((await single?.())?.status, 200);
    }));

  it("stops naming the route value when the decision answer names no grant, instead of guessing one", () =>
    withMembers({}, {}, async (members) => {
      const staged = stagedCodeMembers((request) => members.stageUnredeemed({ ...request, streams: WANTED.streams }));
      await assert.rejects(() => staged.stageAuthorizationCode?.() ?? Promise.reject(new Error("no member")), /decision answer/u);
    }));

  it("is not offered without a product that approves by routes", () => {
    assert.deepEqual(stagedCodeMembers(undefined), {});
  });
});


describe("a grant asked by view", () => {
  it("names the view and lists no fields in the request, as Core section 5 has it", async () => {
    const { requestDetails } = await import("../src/harness/journey/api-approval.ts");
    const [details] = requestDetails([{ name: "notes", fields: ["title"], instanceIds: [], view: "titles" }], "src-1");
    assert.deepEqual(details?.streams, [{ name: "notes", view: "titles" }]);
    // A stream with no view is still asked by its fields.
    const [plain] = requestDetails([{ name: "notes", fields: ["title"], instanceIds: [] }], "src-1");
    assert.deepEqual(plain?.streams, [{ name: "notes", fields: ["title"] }]);
  });
});

describe("a grant asked with client claims", () => {
  it("carries the commitments in the request's authorization details, as Core section 5 has it, and omits them otherwise", async () => {
    const { requestDetails } = await import("../src/harness/journey/api-approval.ts");
    const stream = [{ name: "notes", fields: ["title"], instanceIds: [] }];
    const [claimed] = requestDetails(stream, "src-1", { clientClaims: { commitments: ["no resale"] } });
    assert.deepEqual((claimed as Record<string, unknown>).client_claims, { commitments: ["no resale"] });
    const [plain] = requestDetails(stream, "src-1", {});
    assert.equal("client_claims" in (plain as Record<string, unknown>), false);
  });
});
