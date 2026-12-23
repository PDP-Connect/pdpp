// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's reference client, as a product: a small web application with an ordinary HTTP interface, started by a
// launcher (launch.ts) and reached only through the routes in targets/self-test-client.parameters.json. It holds no
// reference to the suite. It learns its peers from the environment the contract names (`PDPP_PEER_<KIND>_URL`), keeps its
// state in its own process (in memory; it listens on `PDPP_LISTEN_APP`), and takes seeded departures from `PDPP_FAULTS` (a comma list), which
// only the launcher's `--faults` flag sets. Its behaviour is the held-data stand-in's reader and issuer-bound
// application (src/harness/standins/client-readers.ts), the same code the in-process self-test runs.
//
// Routes (the first five fill the contract's `app-driver` and `identities.appUser` slots; the last two are its
// `appLifecycleQuery` and `appLifecycleReport` routes):
//   GET  /api/health
//   POST /api/auth/test-sign-in                          { email, code }      -> a session cookie
//   POST /api/v1/connect/sessions                        { source, streams }  -> { connection_id, authorize_url }
//   GET  /api/v1/connections/{id}/records/{stream}                            -> the data the app shows its user
//   POST /api/v1/connections/{id}/disconnect
//   POST /api/v1/connections/{id}/lifecycle-query
//   POST /api/v1/connections/{id}/lifecycle-report

import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { IssuerBoundClient } from "../../harness/client-issuer.ts";
import type { IsolatedRecordReader } from "../../harness/client-record-reader.ts";
import { openIssuerAppWith, openRecordReaderWith } from "../../harness/standins/client-readers.ts";

const env = (name: string) => process.env[name] ?? "";
const defects = new Set(env("PDPP_FAULTS").split(",").filter(Boolean));
const asUrl = env("PDPP_PEER_AUTHORIZATION_SERVER_URL");
const rsUrl = env("PDPP_PEER_RESOURCE_SERVER_URL") || asUrl;
const signInCode = env("APP_TEST_SIGNIN_CODE");
const port = Number(env("PDPP_LISTEN_APP"));

const tokens = new Set<string>();
interface Connection {
  readonly handle: string;
  reader?: IsolatedRecordReader;
}
const connections = new Map<string, Connection>();
let issuerApp: IssuerBoundClient | undefined;

async function issuer(): Promise<IssuerBoundClient> {
  issuerApp ??= await openIssuerAppWith(defects, true)();
  return issuerApp;
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function send(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const { pathname } = new URL(request.url ?? "/", "http://app.invalid");
  const method = request.method ?? "GET";
  if (method === "GET" && pathname === "/api/health") {
    return send(response, 200, { ok: true });
  }
  if (method === "POST" && pathname === "/api/auth/test-sign-in") {
    const { code } = await body(request);
    if (!signInCode || code !== signInCode) {
      return send(response, 401, { error: "sign-in refused" });
    }
    const token = `app-${tokens.size}-${Math.random().toString(36).slice(2)}`;
    tokens.add(token);
    // The session is a cookie, as the contract's worked client example has it: sign-in returns nothing the suite reads.
    response.setHeader("set-cookie", `session=${token}; Path=/; HttpOnly; SameSite=Strict`);
    return send(response, 200, { ok: true });
  }
  const session = /(?:^|; )session=([^;]+)/u.exec(request.headers.cookie ?? "")?.[1] ?? "";
  if (!tokens.has(session)) {
    return send(response, 401, { error: "sign in first" });
  }
  if (method === "POST" && pathname === "/api/v1/connect/sessions") {
    // The suite's authorization server issues the grant at once; there is no owner page to send the user to.
    const { handle } = await (await issuer()).acquire(asUrl);
    connections.set(handle, { handle });
    return send(response, 200, { connection_id: handle, authorize_url: null });
  }
  const match = /^\/api\/v1\/connections\/([^/]+)\/(records\/([^/]+)|disconnect|lifecycle-query|lifecycle-report)$/u.exec(
    pathname
  );
  const connection = match?.[1] ? connections.get(decodeURIComponent(match[1])) : undefined;
  if (!(match && connection)) {
    return send(response, 404, { error: "no such route or connection" });
  }
  const action = match[2] ?? "";
  if (method === "GET" && action.startsWith("records/")) {
    connection.reader ??= await openRecordReaderWith(defects)({ fixtureUrl: rsUrl });
    return send(response, 200, await connection.reader.readPage(decodeURIComponent(match[3] ?? "")));
  }
  if (method !== "POST") {
    return send(response, 405, { error: "method not allowed" });
  }
  if (action === "disconnect") {
    await connection.reader?.close();
    connections.delete(connection.handle);
    return send(response, 200, { ok: true });
  }
  const app = await issuer();
  const act = action === "lifecycle-query" ? app.queryLifecycle : app.reportLifecycle;
  if (!act) {
    return send(response, 501, { error: "not offered" });
  }
  return send(response, 200, (await act(connection.handle)) ?? { ok: true });
}

createServer((request, response) => {
  route(request, response).catch((error: unknown) => send(response, 500, { error: String(error) }));
}).listen(port, "127.0.0.1", () => {
  // Tell the launcher the app is taking requests, so it need not poll the network for the same fact.
  const readyFile = process.env.PDPP_READY_FILE;
  if (readyFile) {
    writeFileSync(readyFile, process.env.PDPP_READY_NONCE ?? "", { mode: 0o600 });
  }
  process.send?.({ referenceClientReady: process.env.PDPP_READY_NONCE });
});
