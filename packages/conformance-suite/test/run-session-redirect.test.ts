// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A client kit whose authorize route returns an authorizeUrl: the session carries that redirect through before it reads.
// The suite's authorization server stands at the peer origin and approves; its redirect is delivered to the client's own
// registered callback; only then may the read run. The stand-in client here serves its read only after its callback
// received a code, so a read that succeeds shows the redirect was completed. A redirect that never reaches the client
// stops at the step that failed, and a client named through a filled value is refused.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { ExecContext, InstanceView } from "../src/run/executor.ts";
import { clientSelector, Session } from "../src/run/session-executor.ts";

const SIGN_IN_CODE = "redirect-test-sign-in-code";
const servers: Server[] = [];
after(() => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
});

interface Heard {
  readonly cookie: string | undefined;
  readonly url: string;
}

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const heard: Heard[] = [];
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      heard.push({ cookie: request.headers.cookie, url: request.url ?? "/" });
      handler(request, response);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { heard, origin: `http://127.0.0.1:${port}`, port };
}

function json(response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
}

interface Approval {
  readonly location?: string;
  readonly status: number;
}

interface WorldOptions {
  /** What the authorization server answers the authorize request with; by default a redirect to the callback with a code. */
  readonly approve?: (callback: string, state: string) => Approval;
  /** Where the client's authorizeUrl points: the authorization server (default), the client itself, or nowhere (null). */
  readonly authorizeAt?: "peer" | "product" | "none";
}

/** A stand-in client on its own listener, a stand-in authorization server at the peer origin, and a session on both. */
async function world(options: WorldOptions = {}) {
  let codes = 0;
  let app = "";
  let peerOrigin = "";
  const product = await listen((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://app.invalid");
    if (pathname === "/sign-in") {
      json(response, 200, { ok: true }, { "set-cookie": "sid=signed-in; Path=/" });
    } else if (pathname === "/authorize") {
      const at = options.authorizeAt ?? "peer";
      const base = at === "product" ? app : peerOrigin;
      json(response, 200, { authorize_url: at === "none" ? null : `${base}/oauth/authorize?client_id=kit-client&state=s-1` });
    } else if (pathname === "/callback") {
      if (searchParams.get("code") && searchParams.get("state") === "s-1") {
        codes += 1;
      }
      json(response, 200, { ok: true });
    } else if (pathname === "/read") {
      // The client reads only once it holds a grant, which it gets only from a code at its callback.
      json(response, codes > 0 ? 200 : 403, { ok: codes > 0 });
    } else {
      json(response, 404, {});
    }
  });
  const approve = options.approve ?? ((callback: string, state: string): Approval => ({ status: 302, location: `${callback}?code=c-1&state=${state}` }));
  const peer = await listen((request, response) => {
    const state = new URL(request.url ?? "/", "http://as.invalid").searchParams.get("state") ?? "";
    const answer = approve(`${app}/callback`, state);
    response.writeHead(answer.status, answer.location ? { location: answer.location } : {});
    response.end();
  });
  app = product.origin;
  peerOrigin = peer.origin;
  const instance = { env: {}, values: { PDPP_PORT_APP: product.port, app: product.origin } } as unknown as InstanceView;
  const context = {
    instance: () => instance,
    peerEnv: { PDPP_PEER_AUTHORIZATION_SERVER_URL: peer.origin, PDPP_PEER_RESOURCE_SERVER_URL: peer.origin },
    parameters: {
      routes: {
        signIn: { method: "POST", url: "{app}/sign-in", body: { code: "{appUser.secret}" } },
        appAuthorize: { method: "POST", url: "{app}/authorize", returns: { authorizeUrl: "$.authorize_url" } },
        appRead: { method: "GET", url: "{app}/read" },
      },
      identities: { appUser: { login: "reader@example.test", secret: SIGN_IN_CODE } },
      sourceAliases: {},
    },
  } as unknown as ExecContext;
  const session = new Session(context, instance, undefined, {}, [`${product.origin}/callback`]);
  return { session, product, peer, codes: () => codes };
}

const steps = (session: Session) => session.authorizationLog.map((entry) => [entry.step, entry.ok]);

test("the session carries the redirect to the client's callback before it reads, and the read then succeeds", async () => {
  const { session, product, peer, codes } = await world();
  assert.equal(await session.signInAndAuthorize(), undefined);
  assert.deepEqual(steps(session), [["authorize-url", true], ["owner-approval", true], ["callback", true]]);
  assert.equal(peer.heard.length, 1, "the authorization server was asked once");
  assert.match(peer.heard[0]?.url ?? "", /^\/oauth\/authorize\?/u);
  assert.equal(peer.heard[0]?.cookie, undefined, "the client's cookie never goes to the authorization server");
  const callback = product.heard.find((entry) => entry.url.startsWith("/callback"));
  assert.ok(callback, "the client's callback was reached");
  assert.match(callback.url, /code=c-1/u);
  assert.match(callback.url, /state=s-1/u);
  assert.equal(codes(), 1);
  const read = await session.call("appRead");
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, { ok: true });
});

test("with no authorizeUrl the session goes straight to the read as before, and this client then has no grant", async () => {
  const { session, peer, codes } = await world({ authorizeAt: "none" });
  assert.equal(await session.signInAndAuthorize(), undefined);
  assert.deepEqual(session.authorizationLog, []);
  assert.equal(peer.heard.length, 0);
  assert.equal(codes(), 0);
  assert.deepEqual((await session.call("appRead")).body, { ok: false });
});

test("an authorization server that never redirects stops the session at owner approval; the callback is never reached", async () => {
  const { session, product, codes } = await world({ approve: () => ({ status: 200 }) });
  assert.match((await session.signInAndAuthorize()) ?? "", /stopped at owner-approval: .*answered 200 without a redirect/u);
  assert.deepEqual(steps(session), [["authorize-url", true], ["owner-approval", false]]);
  assert.equal(product.heard.some((entry) => entry.url.startsWith("/callback")), false);
  assert.equal(codes(), 0);
});

test("an authorizeUrl that is not on the suite's authorization server is refused before anything is requested", async () => {
  const { session, product, peer } = await world({ authorizeAt: "product" });
  assert.match((await session.signInAndAuthorize()) ?? "", /stopped at authorize-url: .*not the suite's authorization server/u);
  assert.deepEqual(steps(session), [["authorize-url", false]]);
  assert.equal(peer.heard.length, 0, "nothing was requested");
  assert.equal(product.heard.some((entry) => entry.url.startsWith("/callback")), false);
});

test("a redirect to a callback the client never registered stops at the callback and delivers nothing", async () => {
  const { session, product, codes } = await world({ approve: (_callback, state) => ({ status: 302, location: `http://127.0.0.1:9/elsewhere?code=c-1&state=${state}` }) });
  assert.match((await session.signInAndAuthorize()) ?? "", /stopped at callback/u);
  assert.deepEqual(steps(session), [["authorize-url", true], ["owner-approval", true], ["callback", false]]);
  assert.equal(product.heard.some((entry) => entry.url.startsWith("/callback")), false);
  assert.equal(codes(), 0);
});

test("a client named through a filled value is refused as a kit fault; a plain name passes", () => {
  assert.throws(() => clientSelector({ method: "POST", url: "{app}/authorize", client: "{client.name}" } as never), /kit fault/u);
  assert.throws(() => clientSelector({ method: "POST", url: "{app}/authorize", body: { client_id: "{client.id}" } } as never), /kit fault/u);
  assert.equal(clientSelector({ method: "POST", url: "{app}/authorize", body: { clientId: "kit-client" } } as never), "kit-client");
  assert.equal(clientSelector({ method: "POST", url: "{app}/authorize" } as never), undefined);
});
