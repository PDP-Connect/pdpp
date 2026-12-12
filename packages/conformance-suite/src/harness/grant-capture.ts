// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { callbackDigest, type GrantCapture } from "../report/grant-journey.ts";

const digest = (value: unknown) =>
  typeof value === "string" && value.length > 0 ? createHash("sha256").update(value).digest("hex") : undefined;

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

const endpoint = ({ origin, pathname }: URL) => origin + pathname;
const endpointOf = (value: unknown) => typeof value === "string" && URL.parse(value)
  ? endpoint(new URL(value))
  : undefined;

function tokenEndpointDigest(value: unknown): string | undefined {
  const url = typeof value === "string" ? URL.parse(value) : null;
  return url && ["http:", "https:"].includes(url.protocol) && !url.hash && !url.username && !url.password
    ? digest(url.href)
    : undefined;
}

function basicClient(authorization: string): string | undefined {
  const value = /^Basic\s+([A-Za-z0-9+/=]+)$/iu.exec(authorization)?.[1];
  if (!value) return;
  const credentials = Buffer.from(value, "base64").toString("utf8");
  const separator = credentials.indexOf(":");
  if (separator < 0) return;
  return new URLSearchParams(`id=${credentials.slice(0, separator)}`).get("id") ?? undefined;
}

function json(body: unknown): Record<string, unknown> {
  if (typeof body !== "string") return {};
  try {
    return object(JSON.parse(body));
  } catch {
    return {};
  }
}

let sequence = 0;

/** Join wire values while the raw exchange is in hand. Never retain tokens, codes or request handles. */
export function captureGrantFacts(
  exchange: {
    readonly method: string;
    readonly url: string;
    readonly status: number;
    readonly requestBody?: string;
    readonly requestHeaders?: Headers | Readonly<Record<string, string>>;
    readonly headers?: Headers | Readonly<Record<string, string>>;
    readonly body?: unknown;
  }
): GrantCapture | undefined {
  const url = URL.parse(exchange.url);
  if (!url || !["http:", "https:"].includes(url.protocol)) return;
  const response = json(exchange.body);
  const form = new URLSearchParams(exchange.requestBody);
  const request = json(exchange.requestBody);
  const ok = exchange.status >= 200 && exchange.status < 300;
  const authorization = new Headers(exchange.requestHeaders).get("authorization") ?? "";
  const bearer = digest(/^(?:Bearer|DPoP)\s+([^\s]+)$/iu.exec(authorization)?.[1] ?? form.get("token"));
  const grant = digest(response.grant_id ?? response.grantId ?? object(response.grant).grant_id);
  const issuedGrants = [...new Set([
    grant,
    ...(Array.isArray(response.authorization_details) ? response.authorization_details.map((detail) =>
      digest(object(object(detail).grant).grant_id)
    ) : []),
  ].filter((id) => id !== undefined))];
  const requestedGrants = [...new Set([
    ...form.getAll("grant_id"), ...url.searchParams.getAll("grant_id"), request.grant_id ?? request.grantId,
  ].map(digest).filter((id) => id !== undefined))];
  const accessToken = ok ? digest(response.access_token) : undefined;
  const grantType = exchange.method === "POST" && form.get("grant_type");
  const redeemedCode = grantType === "authorization_code" ? digest(form.get("code")) : undefined;
  const redeemedRefreshToken = grantType === "refresh_token" ? digest(form.get("refresh_token")) : undefined;
  const refreshToken = ok ? digest(response.refresh_token) : undefined;
  const tokenRequest = accessToken && tokenEndpointDigest(exchange.url);
  const clientInForm = form.get("client_id");
  const clientInHeader = basicClient(authorization);
  const tokenClient = redeemedCode && (!clientInForm || !clientInHeader || clientInForm === clientInHeader)
    ? clientInForm ?? clientInHeader : undefined;
  const suppliedCallback = form.get("redirect_uri");
  const tokenCallback = suppliedCallback === null ? undefined : callbackDigest(suppliedCallback) ?? "invalid";
  const location = new Headers(exchange.headers).get("location");
  const redirect = exchange.status >= 300 && exchange.status < 400 && location
    ? URL.parse(location, url)
    : undefined;
  const returnedCode = digest(redirect?.searchParams.get("code"));
  const redirectDestination = redirect && callbackDigest(redirect.href, true);
  const requestState = digest(url.searchParams.get("state") ?? form.get("state"));
  const redirectState = digest(redirect?.searchParams.get("state"));
  const requestUri = digest(url.searchParams.get("request_uri") ?? form.get("request_uri"));
  const pushedRequest = ok ? digest(response.request_uri) : undefined;
  const metadata = ok && exchange.method === "GET" &&
    /\/\.well-known\/oauth-authorization-server(?:\/|$)/u.test(url.pathname) &&
    typeof response.issuer === "string" && URL.parse(response.issuer)?.origin === url.origin;
  const entries = [response.authorization_endpoint, response.pushed_authorization_request_endpoint]
    .map(endpointOf).filter((value) => value !== undefined);
  const tokenEndpoint = tokenEndpointDigest(response.token_endpoint);
  return {
    sequence: ++sequence,
    endpoint: endpoint(url),
    ...(metadata && { advertised: { entries, ...(tokenEndpoint && { tokenEndpoint }) } }),
    ...(bearer && { bearer }),
    ...(requestedGrants.length && { requestedGrants }),
    ...(accessToken && { accessToken }),
    ...(refreshToken && { refreshToken }),
    ...(redeemedRefreshToken && { redeemedRefreshToken }),
    ...(accessToken && issuedGrants.length ? { issuedGrants } : grant && { returnedGrant: grant }),
    ...(redeemedCode && { redeemedCode }),
    ...(tokenRequest && { tokenRequest }),
    ...(tokenClient && { tokenClient }),
    ...(tokenCallback && { tokenCallback }),
    ...(redirectDestination && { redirectDestination }),
    ...(returnedCode && { returnedCode }),
    ...(requestState && { requestState }),
    ...(redirectState && { redirectState }),
    ...(requestUri && { requestUri }),
    ...(pushedRequest && { pushedRequest }),
  };
}
