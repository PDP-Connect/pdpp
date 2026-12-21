// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose owner approves through its own routes, with no page, still gets its grant from the suite: the suite
// starts the request, reads the review the owner would be shown and compares it with the request, takes the owner's
// decision on the product's own decision route, and redeems the code with PKCE.
//
// Protected risk: a wrong product credited by the flow without a page. A deny the product answered with an error read as
// "the owner denied"; a review that adds or widens what the case asked for approved; a kit that leaves out the PKCE
// challenge, the redirect, the state or the client, or runs the decision as another actor, so the suite judges a value
// the kit chose; a grant id taken from a step other than the token reply.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitParameters, KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";

const OWNER_TOKEN = "owner-token";
const SOURCE = "https://fixture.invalid/source";
const SELECTION = [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }];

interface Faults {
  /** The review shows a stream the case did not ask for. */
  reviewAddsStream?: boolean;
  /** The review shows a field the case did not ask for. */
  reviewWidensFields?: boolean;
  /** The review shows no streams the suite can read. */
  reviewNoStreams?: boolean;
  /** The review names another source. */
  reviewOtherSource?: boolean;
  /** The decision route refuses the approval. */
  refuseApproval?: boolean;
  /** HTTP status of the answer to a deny decision. */
  denyStatus?: number;
  /** The answer to a deny decision carries a code, as an approval would. */
  denyIssuesCode?: boolean;
  /** The token reply names no grant; only the decision reply does. */
  tokenOmitsGrantId?: boolean;
  /** The product echoes another state. */
  echoesOtherState?: boolean;
  /** The authorize reply is well formed but names no session under the key the kit maps. */
  authorizeNamesNoSession?: boolean;
  /** No reply hands the suite's state back. */
  dropsState?: boolean;
  /** The token route redeems a code with any verifier: no PKCE. */
  acceptsAnyVerifier?: boolean;
  /** A refused redemption spends the code, so the right verifier is refused after it. */
  spendsCodeOnRefusal?: boolean;
  /** The review names the source by the kit's alias, not by the id the case asked for. */
  reviewNamesAlias?: boolean;
  /** The review lists no fields for a stream whose fields the request narrows. */
  reviewOmitsFields?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { challenge: "", decisions: [] as string[], authorize: [] as string[], token: [] as string[], register: [] as string[], spent: false };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const path = new URL(request.url ?? "/", "http://stand-in").pathname;
      if (path === "/register") {
        seen.register.push(body);
        return send(201, { client_id: "client-1" });
      }
      const owner = request.headers.authorization === `Bearer ${OWNER_TOKEN}`;
      if ((path === "/api/review" || path === "/api/decide") && !owner) return send(401, {});
      if (path === "/api/authorize") {
        seen.authorize.push(body);
        const asked = JSON.parse(body) as { code_challenge: string; state?: string };
        seen.challenge = asked.code_challenge;
        seen.spent = false; // a new request issues a new code
        return send(201, {
          [faults.authorizeNamesNoSession ? "other" : "session"]: "s-1",
          ...(faults.echoesOtherState ? { state: "not-the-suites-state" } : asked.state && !faults.dropsState ? { state: asked.state } : {}),
        });
      }
      if (path === "/api/review") {
        return send(200, {
          digest: "d-1",
          source: faults.reviewOtherSource ? "https://elsewhere.invalid/source" : faults.reviewNamesAlias ? "fixture-alias" : SOURCE,
          ...(faults.reviewNoStreams
            ? {}
            : {
                streams: [
                  {
                    name: "notes",
                    ...(!faults.reviewOmitsFields && { fields: faults.reviewWidensFields ? ["id", "title", "secret"] : ["id", "title"] }),
                    instance_ids: ["inst-a"],
                  },
                  ...(faults.reviewAddsStream ? [{ name: "payments", fields: ["id"] }] : []),
                ],
              }),
        });
      }
      if (path === "/api/decide") {
        const decided = JSON.parse(body) as { decision: string; digest?: string };
        seen.decisions.push(`${decided.decision}:${decided.digest}`);
        if (decided.decision === "deny") {
          if (faults.denyStatus) return send(faults.denyStatus, { error: "server_error" });
          return faults.denyIssuesCode ? send(200, { code: "code-1", grant_id: "grt_1" }) : send(200, { error: "access_denied", error_description: "owner declined" });
        }
        return faults.refuseApproval ? send(403, { error: "not_allowed" }) : send(200, { code: "code-1", grant_id: "grt_1" });
      }
      if (path === "/api/token") {
        seen.token.push(body);
        const form = new URLSearchParams(body);
        const verifier = form.get("code_verifier") ?? "";
        if (seen.spent) return send(400, { error: "invalid_grant" });
        if (!faults.acceptsAnyVerifier && createHash("sha256").update(verifier).digest("base64url") !== seen.challenge) {
          if (faults.spendsCodeOnRefusal) seen.spent = true;
          return send(400, { error: "invalid_grant" });
        }
        return send(200, {
          access_token: "client-token",
          ...(faults.tokenOmitsGrantId ? {} : { grant_id: "grt_1" }),
          authorization_details: [{ streams: [{ name: "notes", instance_ids: ["cin_9"] }], grant: { grant_id: "grt_1" } }],
        });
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
  clientRegister: { method: "POST", url: "{as}/register", as: "none", body: { redirect_uris: ["{peer.client}/callback"] }, returns: { clientId: "$.client_id" } },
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
  reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams", source: "$.source" } },
  reviewDecision: {
    method: "POST",
    url: "{as}/api/decide",
    as: "owner",
    body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" },
    returns: { code: "$.code", grantId: "$.grant_id", error: "$.error" },
  },
  tokenExchange: {
    method: "POST",
    url: "{as}/api/token",
    as: "none",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=authorization_code&code={code}&client_id={clientId}&redirect_uri={redirectUri}&code_verifier={codeVerifier}",
  },
};

interface Edit {
  /** Replace or (with undefined) remove one route. */
  readonly routes?: Readonly<Record<string, RouteTemplate | undefined>>;
  readonly entry?: Partial<NonNullable<KitParameters["authorizationEntry"]>>;
  readonly addresses?: Readonly<Record<string, string>>;
}

function runFor(origin: string, edit: Edit = {}): KitRun {
  const routes: Record<string, RouteTemplate> = { ...ROUTES };
  for (const [name, route] of Object.entries(edit.routes ?? {})) {
    if (route) routes[name] = route;
    else delete routes[name];
  }
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true, ...edit.entry },
      ...(edit.addresses && { addresses: edit.addresses }),
      clients: [{ name: "client", registration: "route" }],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" }, appUser: { credential: "${OWNER_TOKEN}" } },
      routes,
      sourceAliases: { [SOURCE]: "fixture-alias" },
    },
    secrets: { OWNER_TOKEN },
  };
}

/** A route with one placeholder taken out of its body, url and headers. */
const without = (route: RouteTemplate, placeholder: string): RouteTemplate =>
  JSON.parse(JSON.stringify(route).replaceAll(`{${placeholder}}`, "x")) as RouteTemplate;

async function withJourney<T>(faults: Faults, edit: Edit, body: (journey: AuthorizationJourney, live: Awaited<ReturnType<typeof product>>) => Promise<T>): Promise<T> {
  const live = await product(faults);
  let journey: AuthorizationJourney | undefined;
  try {
    journey = await AuthorizationJourney.open(runFor(live.origin, edit));
    return await body(journey, live);
  } finally {
    await journey?.close();
    await live.close();
  }
}

const refusesWith = (match: RegExp) => (error: unknown) => {
  assert.ok(error instanceof ProductAnswer, `a ProductAnswer, got ${String(error)}`);
  assert.match(String(error.member ?? error.message), match);
  return true;
};
const kitFault = (match: RegExp) => (error: unknown) => {
  assert.ok(error instanceof CaseStop, `a stop naming the kit, got ${String(error)}`);
  assert.match(error.message, match);
  return true;
};

describe("a grant for a product whose owner approves by its own routes", () => {
  it("registers the suite's client with the redirect address the journey will use (contract {client.redirectUri})", () =>
    withJourney(
      {},
      { routes: { clientRegister: { method: "POST", url: "{as}/register", as: "none", body: { client_name: "{client.name}", redirect_uris: ["{client.redirectUri}"] }, returns: { clientId: "$.client_id" } } } },
      async (journey, live) => {
        const sent = JSON.parse(live.seen.register[0] ?? "{}") as { client_name?: string; redirect_uris?: string[] };
        assert.deepEqual(sent.redirect_uris, [journey.client().redirectUri]);
        assert.equal(typeof sent.client_name, "string");
      }
    ));

  it("returns the grant the product issued, with the handle it served for the selected instance, redeemed with the PKCE verifier", () =>
    withJourney({}, {}, async (journey, live) => {
      const grant = await journey.grant(SELECTION, { sourceId: SOURCE });
      assert.equal(grant.token, "client-token");
      assert.equal(grant.grantId, "grt_1");
      assert.deepEqual(grant.handles, { "inst-a": "cin_9" });
      assert.deepEqual(live.seen.decisions, ["approve:d-1"]);
    }));

  it("passes the product's refusal of the approval through as its answer, not as a fault of the kit", () =>
    withJourney({ refuseApproval: true }, {}, async (journey) => {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer);
    }));

  describe("a deny decision", () => {
    it("is the owner's decision taking effect only as the product answered it, with its own error and description", () =>
      withJourney({}, {}, async (journey) => {
        assert.deepEqual(await journey.decide(SELECTION, { decision: "deny", sourceId: SOURCE }), {
          kind: "refused",
          error: "access_denied",
          description: "owner declined",
        });
      }));

    it("is the product's answer, not a denial, when the product answers the deny with a server error", () =>
      withJourney({ denyStatus: 500 }, {}, async (journey) => {
        await assert.rejects(journey.decide(SELECTION, { decision: "deny", sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer);
      }));

    it("is the product's answer, not a denial, when the product answers the deny with a redirect", () =>
      withJourney({ denyStatus: 302 }, {}, async (journey) => {
        await assert.rejects(journey.decide(SELECTION, { decision: "deny", sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer);
      }));

    it("is the product's answer, not a denial, when the product issues a code for a deny", () =>
      withJourney({ denyIssuesCode: true }, {}, async (journey) => {
        await assert.rejects(journey.decide(SELECTION, { decision: "deny", sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer);
      }));
  });

  describe("the review the owner is shown", () => {
    it("is not approved when it leaves out a stream the case asked for", () =>
      withJourney({ reviewNoStreams: false }, {}, async (journey, live) => {
        await assert.rejects(journey.grant([...SELECTION, { name: "days", fields: ["id"], instanceIds: [] }], { sourceId: SOURCE }), refusesWith(/reviewMismatch/u));
        assert.deepEqual(live.seen.decisions, [], "no decision was sent for a review that did not match");
      }));

    it("is not approved when it adds a stream the case did not ask for", () =>
      withJourney({ reviewAddsStream: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/reviewMismatch/u));
        assert.deepEqual(live.seen.decisions, []);
      }));

    it("is not approved when it widens the fields the case asked for", () =>
      withJourney({ reviewWidensFields: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/reviewMismatch/u));
        assert.deepEqual(live.seen.decisions, []);
      }));

    it("is not approved when it names another source than the case's", () =>
      withJourney({ reviewOtherSource: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/reviewMismatch/u));
        assert.deepEqual(live.seen.decisions, []);
      }));

    it("is not approved when it names the source by the kit's alias: the alias says what to send, not what the review may show", () =>
      withJourney({ reviewNamesAlias: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/reviewMismatch/u));
        assert.deepEqual(live.seen.decisions, []);
      }));

    it("is not approved, and the case is not run, when it does not show the fields the request narrows", () =>
      withJourney({ reviewOmitsFields: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), kitFault(/fields of notes/u));
        assert.deepEqual(live.seen.decisions, []);
      }));

    it("stops the case as not run, with the reason, when the kit declares no way to read the review", () =>
      withJourney({}, { routes: { reviewRead: undefined } }, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), kitFault(/review/u));
        assert.deepEqual(live.seen.decisions, [], "nothing was approved on a review nobody read");
      }));

    it("stops the case as not run, with the reason, when the review's reply holds no streams the suite can read", () =>
      withJourney({ reviewNoStreams: true }, {}, async (journey, live) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), kitFault(/review/u));
        assert.deepEqual(live.seen.decisions, []);
      }));
  });

  describe("what the kit must send", () => {
    for (const placeholder of ["clientId", "redirectUri", "state", "codeChallenge", "codeChallengeMethod", "responseType", "authorizationDetails"]) {
      it(`refuses a kit whose authorizeRequest leaves out {${placeholder}}, naming it and sending nothing`, async () => {
        const live = await product();
        try {
          await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { authorizeRequest: without(ROUTES.authorizeRequest as RouteTemplate, placeholder) } })), kitFault(new RegExp(placeholder, "u")));
          assert.deepEqual(live.seen.authorize, []);
        } finally {
          await live.close();
        }
      });
    }
    for (const placeholder of ["code", "codeVerifier"]) {
      it(`refuses a kit whose tokenExchange leaves out {${placeholder}}, naming it and sending nothing`, async () => {
        const live = await product();
        try {
          await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { tokenExchange: without(ROUTES.tokenExchange as RouteTemplate, placeholder) } })), kitFault(new RegExp(placeholder, "u")));
          assert.deepEqual(live.seen.token, []);
        } finally {
          await live.close();
        }
      });
    }

    it("refuses a kit that carries a placeholder but sends a governed field with a value of its own, sending nothing", async () => {
      const live = await product();
      try {
        const route = ROUTES.authorizeRequest as RouteTemplate;
        const fixed = { ...route, url: `${route.url}?s={state}`, body: { ...(route.body as Record<string, unknown>), state: "kit-state" } };
        await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { authorizeRequest: fixed } })), kitFault(/"state" without \{state\}/u));
        assert.deepEqual(live.seen.authorize, []);
      } finally {
        await live.close();
      }
    });

    it("refuses entry parameters, which have no browser address to go on, instead of dropping them", async () => {
      const live = await product();
      try {
        await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { entry: { parameters: { ui_locales: "fr" } } })), kitFault(/parameters/u));
      } finally {
        await live.close();
      }
    });
  });

  describe("who acts", () => {
    it("refuses a kit that runs the owner's decision as another actor", async () => {
      const live = await product();
      try {
        const decision = { ...(ROUTES.reviewDecision as RouteTemplate), as: "appUser" as const };
        await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { reviewDecision: decision } })), kitFault(/reviewDecision/u));
      } finally {
        await live.close();
      }
    });

    it("refuses a kit that reads the review as another actor", async () => {
      const live = await product();
      try {
        const read = { ...(ROUTES.reviewRead as RouteTemplate), as: "none" as const };
        await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { reviewRead: read } })), kitFault(/reviewRead/u));
      } finally {
        await live.close();
      }
    });

    it("refuses a kit that sends the owner's credential on the client's authorize or token route", async () => {
      const live = await product();
      try {
        for (const name of ["authorizeRequest", "tokenExchange"]) {
          const route = { ...(ROUTES[name] as RouteTemplate), as: "owner" as const };
          await assert.rejects(AuthorizationJourney.open(runFor(live.origin, { routes: { [name]: route } })), kitFault(new RegExp(name, "u")));
        }
      } finally {
        await live.close();
      }
    });
  });

  describe("the values the suite judges", () => {
    it("come from the token reply: a grant id only the decision reply gave is the product's answer", () =>
      withJourney({ tokenOmitsGrantId: true }, {}, async (journey) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/issueGrant/u));
      }));

    it("include the state the product echoes: another state is the product's answer", () =>
      withJourney({ echoesOtherState: true }, {}, async (journey) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/state/iu));
      }));

    it("include the suite's own state handed back: a product that returns none is the product's answer", () =>
      withJourney({ dropsState: true }, {}, async (journey) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), refusesWith(/state/iu));
      }));

    it("redeem the code once with the right verifier: a product that spends a code on a refused attempt still issues the grant", () =>
      withJourney({ spendsCodeOnRefusal: true }, {}, async (journey, live) => {
        const grant = await journey.grant(SELECTION, { sourceId: SOURCE });
        assert.equal(grant.grantId, "grt_1");
        assert.equal(live.seen.token.length, 1, "no redemption came before the right one");
      }));

    it("are proved to refuse another verifier by the PKCE case alone: one wrong redemption, nothing granted", () =>
      withJourney({ spendsCodeOnRefusal: true }, {}, async (journey, live) => {
        await journey.proveVerifierEnforced(SELECTION, { sourceId: SOURCE });
        assert.equal(live.seen.token.length, 1);
        const second = await journey.grant(SELECTION, { sourceId: SOURCE });
        assert.equal(second.grantId, "grt_1", "a second, fresh code still redeems with the right verifier");
      }));

    it("are proved by the PKCE case: a product that redeems another verifier enforces no PKCE", () =>
      withJourney({ acceptsAnyVerifier: true }, {}, async (journey, live) => {
        await assert.rejects(journey.proveVerifierEnforced(SELECTION, { sourceId: SOURCE }), refusesWith(/pkceVerifier/u));
        assert.equal(live.seen.token.length, 1);
      }));

    it("are not blamed on the product when its well-formed reply is not found where the kit said", () =>
      withJourney({ authorizeNamesNoSession: true }, {}, async (journey) => {
        await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), kitFault(/sessionId/u));
      }));
  });

  describe("the authorization server's address", () => {
    it("derives the metadata address without treating a missing document as an observed endpoint", () =>
      withJourney({}, {}, async (journey, live) => {
        assert.equal(journey.metadataUrl(), `${live.origin}/.well-known/oauth-authorization-server`);
        assert.throws(() => journey.authorizationEndpoint(), (error: unknown) => error instanceof CaseStop);
      }));
  });
});
