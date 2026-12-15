// biome-ignore-all lint/suspicious/noTemplateCurlyInString: {name} is the contract's own placeholder syntax, written as text on purpose.
// What the session executor may send and may read. A reply is read up to a fixed size and then stopped; a cookie goes back
// only to the origin that set it; and a credential is sent only to the product's own listeners, never to a suite peer.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { ExecContext, InstanceView } from "../src/run/executor.ts";
import { Session } from "../src/run/session-executor.ts";

const SECRET = "app-user-secret-zzz-1234";
const servers: Server[] = [];
after(() => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
});

interface Seen {
  readonly cookie: string | undefined;
  readonly body: string;
  readonly url: string;
}

async function listen(handler: (request: IncomingMessage, seen: Seen, respond: (status: number, headers?: Record<string, string>, body?: string) => void) => void) {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const entry = { cookie: request.headers.cookie, body: Buffer.concat(chunks).toString("utf8"), url: request.url ?? "" };
      seen.push(entry);
      handler(request, entry, (status, headers = {}, body = "{}") => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(body);
      });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, port: (server.address() as AddressInfo).port, seen, server };
}

/** A session on two servers: the product's own listener, and a suite peer standing at another origin. */
async function session(routes: Record<string, unknown>, product: Parameters<typeof listen>[0], peer: Parameters<typeof listen>[0] = (_r, _s, respond) => respond(200)) {
  const own = await listen(product);
  const other = await listen(peer);
  const instance = {
    env: {},
    values: { PDPP_PORT_APP: own.port, app: own.origin, peer: other.origin },
  } as unknown as InstanceView;
  const context = {
    instance: () => instance,
    peerEnv: { PDPP_PEER_RESOURCE_SERVER_URL: other.origin },
    parameters: { routes, identities: { appUser: { login: "reference@example.test", secret: SECRET } }, sourceAliases: {} },
  } as unknown as ExecContext;
  return { session: new Session(context, instance), own, other };
}

test("a cookie the product sets goes back to the product and to no other origin", async () => {
  const { session: s, own, other } = await session(
    {
      setCookie: { method: "GET", url: "{app}/cookie" },
      toProduct: { method: "GET", url: "{app}/echo" },
      toPeer: { method: "GET", url: "{peer}/echo" },
    },
    (request, _seen, respond) => respond(200, request.url === "/cookie" ? { "set-cookie": "sid=session-cookie-value; Path=/" } : {})
  );
  await s.call("setCookie");
  await s.call("toPeer");
  await s.call("toProduct");
  assert.deepEqual(other.seen.map((entry) => entry.cookie), [undefined], "the peer is sent no cookie");
  assert.equal(own.seen.at(-1)?.cookie, "sid=session-cookie-value", "the product gets its own back");
});

test("a route that would send the app user's secret to a peer is refused before anything is sent; the same body to the product goes", async () => {
  const { session: s, own, other } = await session(
    {
      toPeer: { method: "POST", url: "{peer}/collect", body: { code: "{appUser.secret}" } },
      toProduct: { method: "POST", url: "{app}/sign-in", body: { code: "{appUser.secret}" } },
    },
    (_request, _seen, respond) => respond(200)
  );
  await assert.rejects(() => s.call("toPeer"), /would send a credential to .* not one of the product's own listeners/u);
  assert.equal(other.seen.length, 0, "nothing reached the peer");
  await s.call("toProduct");
  assert.equal(own.seen.length, 1);
  assert.match(own.seen[0]?.body ?? "", new RegExp(SECRET, "u"));
});

test("a reply longer than the limit is stopped, not buffered", async () => {
  const { session: s } = await session({ big: { method: "GET", url: "{app}/big" } }, (_request, _seen, respond) => respond(200, {}, JSON.stringify({ filler: "x".repeat(3 * 1024 * 1024) })));
  await assert.rejects(() => s.call("big"), /longer than \d+ bytes and was stopped/u);
});
