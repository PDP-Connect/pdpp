// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";

export const FIXTURE_SELECTION = {
  type: "https://pdpp.dev/data-access",
  purpose_code: "https://pdpp.dev/purpose/export",
  access_mode: "continuous",
  source: { id: "https://fixture.invalid/source" },
  streams: [{ name: "fixture_stream" }],
};

type Detail = Record<string, unknown>;

export function requestedDetail(params: URLSearchParams): Detail | undefined {
  if (params.getAll("authorization_details").length !== 1) {
    return;
  }
  const details = parseAuthorizationDetails(params.get("authorization_details") ?? "");
  return details?.length === 1 ? details[0] : undefined;
}

export function parseAuthorizationDetails(raw: string): Detail[] | undefined {
  try {
    const details: unknown = JSON.parse(raw);
    if (
      Array.isArray(details) &&
      details.every((value) => value && typeof value === "object" && !Array.isArray(value))
    ) {
      return details;
    }
  } catch {
    // An unreadable selection cannot establish the case precondition.
  }
  return undefined;
}

/** This fixture AS defines whatever view identifier the app was given. It never inspects the string. */
function isOpaqueView(value: unknown): boolean {
  return typeof value === "string" && value !== "";
}

function fixtureAccepts(params: URLSearchParams) {
  const value = requestedDetail(params);
  if (!value) {
    return false;
  }
  const source = value.source as { id?: string } | undefined;
  const { streams } = value;
  const custom =
    value.purpose_code === "urn:fixture:purpose:catalogue" &&
    typeof value.purpose_description === "string" &&
    value.purpose_description.trim().length > 0;
  return (
    value.type === FIXTURE_SELECTION.type &&
    source?.id === FIXTURE_SELECTION.source.id &&
    value.access_mode === FIXTURE_SELECTION.access_mode &&
    (value.purpose_code === FIXTURE_SELECTION.purpose_code || custom) &&
    Array.isArray(streams) &&
    streams.length === 1 &&
    streams[0]?.name === "fixture_stream" &&
    Object.keys(streams[0]).every((k) => k === "name" || (k === "view" && isOpaqueView(streams[0].view))) &&
    Object.keys(source).every((k) => k === "id") &&
    Object.keys(value).every((k) => Object.hasOwn(FIXTURE_SELECTION, k) || (custom && k === "purpose_description"))
  );
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", Pragma: "no-cache" });
  response.end(JSON.stringify(value));
}

/** One public loopback client, one approved fixture selection, authorization code with S256. */
export function createFixtureAuthorization(options?: { clientId: string; redirectUri?: string }) {
  if (options?.redirectUri !== undefined) {
    const callback = new URL(options.redirectUri);
    if (
      callback.protocol !== "http:" ||
      !["127.0.0.1", "[::1]"].includes(callback.hostname) ||
      callback.hash ||
      callback.username ||
      callback.password
    ) {
      throw new Error("Register an HTTP callback on the loopback interface.");
    }
  }
  const clientId = options?.clientId ?? "fixture-client";
  const pushed = new Map<string, { params: URLSearchParams; expiresAt: number }>();
  const codes = new Map<string, URLSearchParams>();
  const issued: { selection: Detail; accessToken: string }[] = [];
  let metadataOverride: { detailTypes?: readonly string[] | null; extra?: Readonly<Record<string, unknown>> } = {};
  function authorize(
    incoming: URLSearchParams,
    redirectUri: string,
    url: URL,
    response: ServerResponse
  ): string | undefined {
    const uri = incoming.get("request_uri");
    const pending = uri ? pushed.get(uri) : undefined;
    const params = uri ? pending?.params : incoming;
    if (pending && pending.expiresAt <= Date.now()) {
      json(response, 400, { error: "invalid_request_uri" });
      return;
    }
    if (
      !params ||
      incoming.get("client_id") !== clientId ||
      params.get("client_id") !== clientId ||
      params.get("redirect_uri") !== redirectUri ||
      params.get("response_type") !== "code" ||
      params.get("code_challenge_method") !== "S256" ||
      !params.get("code_challenge") ||
      !fixtureAccepts(params)
    ) {
      json(response, 400, { error: "invalid_request" });
    } else if (url.pathname === "/par") {
      const requestUri = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
      pushed.set(requestUri, { params, expiresAt: Date.now() + 60_000 });
      json(response, 201, { request_uri: requestUri, expires_in: 60 });
      return requestUri;
    } else {
      if (uri) {
        pushed.delete(uri);
      }
      const code = randomUUID();
      codes.set(code, params);
      const destination = new URL(redirectUri);
      destination.searchParams.set("code", code);
      if (params.has("state")) {
        destination.searchParams.set("state", params.get("state") ?? "");
      }
      response.writeHead(302, { Location: destination.href });
      response.end();
    }
    return undefined;
  }
  function redeem(form: URLSearchParams, redirectUri: string, response: ServerResponse) {
    const code = form.get("code") ?? "";
    const approved = codes.get(code);
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !approved ||
      form.get("client_id") !== clientId ||
      form.get("redirect_uri") !== redirectUri ||
      form.get("grant_type") !== "authorization_code" ||
      approved.get("code_challenge") !== challenge
    ) {
      json(response, 400, { error: "invalid_grant" });
    } else {
      codes.delete(code);
      const detail = requestedDetail(approved);
      if (!detail) {
        json(response, 400, { error: "invalid_grant" });
        return;
      }
      const accessToken = randomUUID();
      issued.push({ selection: detail, accessToken });
      json(response, 200, {
        access_token: accessToken,
        token_type: "Bearer",
        authorization_details: [
          {
            type: FIXTURE_SELECTION.type,
            grant: {
              version: "0.1.0",
              grant_id: randomUUID(),
              issued_at: new Date().toISOString(),
              subject: { id: "fixture-subject" },
              client: { client_id: clientId },
              source: { ...FIXTURE_SELECTION.source, kind: "connector" },
              source_declaration: { version: "1" },
              access_mode: "continuous",
              purpose_code: detail.purpose_code,
              ...(detail.purpose_description ? { purpose_description: detail.purpose_description } : {}),
              streams: [
                {
                  name: "fixture_stream",
                  fields: ["id", "title"],
                  required_fields: ["id"],
                  instance_ids: ["instance-a"],
                },
              ],
            },
          },
        ],
      });
    }
  }
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one routing table for the fixture AS endpoints.
  const handle = (method: string, url: URL, body: unknown, response: ServerResponse) => {
    const redirectUri = options?.redirectUri ?? `${url.origin}/callback`;
    const form = new URLSearchParams(typeof body === "string" ? body : "");
    if (method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
      const types =
        metadataOverride.detailTypes === undefined ? [FIXTURE_SELECTION.type] : metadataOverride.detailTypes;
      json(response, 200, {
        ...metadataOverride.extra,
        issuer: url.origin,
        authorization_endpoint: `${url.origin}/authorize`,
        token_endpoint: `${url.origin}/token`,
        pushed_authorization_request_endpoint: `${url.origin}/par`,
        ...(types === null ? {} : { authorization_details_types_supported: types }),
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        token_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256"],
      });
    } else if (
      (url.pathname === "/authorize" && ["GET", "POST"].includes(method)) ||
      (url.pathname === "/par" && method === "POST")
    ) {
      return { pushedRequestUri: authorize(method === "GET" ? url.searchParams : form, redirectUri, url, response) };
    } else if (method === "POST" && url.pathname === "/token") {
      redeem(form, redirectUri, response);
    } else {
      return;
    }
    return {};
  };
  return {
    configureMetadata: (override: typeof metadataOverride) => {
      metadataOverride = override;
    },
    handle,
    issuedAuthorizations: () => issued.slice(),
  };
}
