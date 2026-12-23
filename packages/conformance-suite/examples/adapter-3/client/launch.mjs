#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Example /3 client kit launcher: copy this file into your kit and adapt the
// routes to your application. It is a small self-contained client app plus the
// launcher verbs the contract names (docs/adapter-contract.md section 4.1):
//
//   ./launch.mjs <prepare|up|down|release>
//
// `up` runs in the foreground on $PDPP_LISTEN_APP, writes the JSON object of
// values the instance exposes (APP_TEST_SIGNIN_CODE, APP_CLIENT_SECRET) to
// $PDPP_ENV_FILE once it is taking requests, and stays until the suite sends
// SIGTERM to its process group. `prepare`, `down` and `release` have nothing
// to do (state is in memory); an unknown verb exits 3 (not offered). The
// sign-in code and client secret are generated at run time; no fixture token
// or secret is written into this file.
//
// The app fills the routes parameters.json binds: test sign-in, connect
// (discovery, PAR when advertised, PKCE authorization-code flow), the OAuth
// callback, and a records read using the token the callback exchanged. The
// exact source, stream and grant values are the README quickstart's worked
// example; change SOURCE_ID and the stream selection for your own product.

import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const NOT_OFFERED = 3;
const CLIENT_ID = "example-client-app";
// The authorization server peer's source id in the session smoke cases (see
// the README worked example). The resource server's canonical source id is
// https://fixture.invalid/source; the kit-facing alias is "notes".
const SOURCE_ID = "https://fixture.invalid/shared-source";
const PURPOSE_CODE = "https://pdpp.dev/purpose/export";

const verb = process.argv[2] ?? "";
if (verb === "prepare" || verb === "down" || verb === "release") {
  process.exit(0);
}
if (verb !== "up") {
  process.exit(NOT_OFFERED);
}

const envFile = process.env.PDPP_ENV_FILE;
const port = Number(process.env.PDPP_LISTEN_APP);
if (!envFile || !port) {
  console.error("PDPP_ENV_FILE and PDPP_LISTEN_APP are required");
  process.exit(1);
}
const rsUrl = (process.env.PDPP_PEER_RESOURCE_SERVER_URL ?? "").replace(/\/$/, "");
const signInCode = randomBytes(12).toString("hex");
const clientSecret = randomBytes(24).toString("hex");
const sessions = new Set();
const connections = new Map();

const send = (response, status, value, headers = {}) => {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
};

async function body(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}`);
  }
  return response.json();
}

// Discovery: the resource server's protected-resource metadata names its
// authorization server; that issuer's discovery document names the endpoints.
async function discover() {
  const metadata = await getJson(`${rsUrl}/.well-known/oauth-protected-resource`);
  const issuer = metadata.authorization_servers?.[0];
  if (!issuer) {
    throw new Error("protected-resource metadata names no authorization server");
  }
  const discovery = await getJson(`${issuer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
  return { issuer, discovery };
}

async function connect(request, response, appOrigin) {
  const input = await body(request);
  const streams = Array.isArray(input.streams) && input.streams.length ? input.streams : ["fixture_stream"];
  const { discovery } = await discover();
  const connectionId = randomBytes(8).toString("hex");
  const state = randomBytes(12).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const redirectUri = `${appOrigin}/api/connect/callback`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    authorization_details: JSON.stringify([
      {
        type: "https://pdpp.dev/data-access",
        source: { id: SOURCE_ID },
        purpose_code: PURPOSE_CODE,
        access_mode: "continuous",
        streams: streams.map((name) => ({ name, fields: ["id", "title"] })),
      },
    ]),
  });
  connections.set(connectionId, { state, verifier, redirectUri, tokenEndpoint: discovery.token_endpoint });
  let authorizeUrl;
  if (discovery.pushed_authorization_request_endpoint) {
    const pushed = await fetch(discovery.pushed_authorization_request_endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${clientSecret}`).toString("base64")}`,
      },
      body: params,
    });
    if (!pushed.ok) {
      throw new Error(`PAR answered ${pushed.status}: ${await pushed.text()}`);
    }
    const { request_uri: requestUri } = await pushed.json();
    authorizeUrl = `${discovery.authorization_endpoint}?${new URLSearchParams({ client_id: CLIENT_ID, request_uri: requestUri })}`;
  } else {
    authorizeUrl = `${discovery.authorization_endpoint}?${params}`;
  }
  return send(response, 200, { connection_id: connectionId, authorize_url: authorizeUrl });
}

async function callback(response, url) {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const connection = [...connections.values()].find((entry) => entry.state === state);
  if (!code || !connection) {
    return send(response, 400, { error: "unknown callback" });
  }
  const exchanged = await fetch(connection.tokenEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: connection.redirectUri,
      code_verifier: connection.verifier,
    }),
  });
  const token = await exchanged.json().catch(() => ({}));
  if (!exchanged.ok || !token.access_token) {
    return send(response, 502, { error: "token exchange failed", detail: token });
  }
  connection.accessToken = token.access_token;
  return send(response, 200, { ok: true });
}

async function read(response, connectionId, stream) {
  const connection = connections.get(connectionId);
  if (!connection?.accessToken) {
    return send(response, 409, { ok: false, error: "no grant yet; complete the authorization redirect first" });
  }
  const upstream = await fetch(`${rsUrl}/v1/streams/${encodeURIComponent(stream)}/records`, {
    headers: { accept: "application/json", authorization: `Bearer ${connection.accessToken}` },
  });
  const records = await upstream.json().catch(() => ({}));
  return send(response, upstream.ok ? 200 : 502, { ok: upstream.ok, records });
}

async function route(request, response) {
  const url = new URL(request.url ?? "/", "http://app.invalid");
  const { pathname } = url;
  const method = request.method ?? "GET";
  if (method === "GET" && pathname === "/api/health") {
    return send(response, 200, { ok: true });
  }
  if (method === "POST" && pathname === "/api/auth/test-sign-in") {
    const { code } = await body(request);
    if (code !== signInCode) {
      return send(response, 401, { error: "sign-in refused" });
    }
    const session = randomBytes(16).toString("hex");
    sessions.add(session);
    return send(response, 200, { session }, { "set-cookie": `app_session=${session}; Path=/; HttpOnly; SameSite=Strict` });
  }
  if (method === "GET" && pathname === "/api/connect/callback") {
    return callback(response, url);
  }
  const cookie = /(?:^|; )app_session=([^;]+)/u.exec(request.headers.cookie ?? "")?.[1] ?? "";
  if (!sessions.has(cookie)) {
    return send(response, 401, { error: "sign in first" });
  }
  const appOrigin = `http://127.0.0.1:${port}`;
  if (method === "POST" && pathname === "/api/v1/connect/sessions") {
    return connect(request, response, appOrigin);
  }
  const match = /^\/api\/v1\/connections\/([^/]+)\/(records\/([^/]+)|disconnect|lifecycle-query|lifecycle-report)$/u.exec(pathname);
  if (match && method === "GET" && match[2].startsWith("records/")) {
    return read(response, decodeURIComponent(match[1]), decodeURIComponent(match[3]));
  }
  if (match && method === "POST") {
    if (match[2] === "disconnect") {
      connections.delete(decodeURIComponent(match[1]));
    }
    return send(response, 200, { ok: true });
  }
  return send(response, 404, { error: "no such route" });
}

const server = createServer((request, response) => {
  route(request, response).catch((error) => send(response, 500, { error: String(error) }));
});
server.listen(port, "127.0.0.1", () => {
  // Ready (contract 4.1): write the exposed values once; the suite then polls health.
  writeFileSync(envFile, JSON.stringify({ APP_TEST_SIGNIN_CODE: signInCode, APP_CLIENT_SECRET: clientSecret }), {
    mode: 0o600,
  });
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
