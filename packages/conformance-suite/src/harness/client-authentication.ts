// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, timingSafeEqual } from "node:crypto";

const BASIC = /^Basic (?<credentials>[A-Za-z0-9+/]+={0,2})$/iu;

export interface ClientFixtureRegistration {
  readonly clientId: string;
  /** Register a confidential client using OAuth client_secret_basic. */
  readonly clientSecret?: string;
  readonly redirectUri?: string;
  readonly redirectUris?: readonly string[];
}

function secretDigest(secret: string) {
  return createHash("sha256").update(secret).digest();
}

function decodeFormComponent(value: string) {
  return decodeURIComponent(value.replaceAll("+", " "));
}

export function clientCredentials(registration?: ClientFixtureRegistration) {
  const id = registration?.clientId ?? "fixture-client";
  const secret = registration?.clientSecret;
  if (!id || secret === "") {
    throw new Error("Register a non-empty client ID and, for a confidential client, a non-empty secret.");
  }
  const digest = secret === undefined ? undefined : secretDigest(secret);
  return {
    id,
    confidential: digest !== undefined,
    method: digest === undefined ? "none" : "client_secret_basic",
    authenticate(form: URLSearchParams, header?: string, allowImplicitClientId = false) {
      const statedId = form.get("client_id");
      if (form.has("client_secret") || (statedId !== null && statedId !== id)) {
        return false;
      }
      if (digest === undefined) {
        return header === undefined && (allowImplicitClientId || statedId === id);
      }
      const encoded = BASIC.exec(header ?? "")?.groups?.credentials;
      if (!encoded) {
        return false;
      }
      const raw = Buffer.from(encoded, "base64").toString("utf8");
      const separator = raw.indexOf(":");
      if (separator === -1) {
        return false;
      }
      try {
        return (
          decodeFormComponent(raw.slice(0, separator)) === id &&
          timingSafeEqual(secretDigest(decodeFormComponent(raw.slice(separator + 1))), digest)
        );
      } catch {
        return false;
      }
    },
  };
}

/** Select by stated id: no id routes to primary, an unknown stated id selects nothing (refuse, never primary). */
export function selectRegisteredClient<T>(registered: ReadonlyMap<string, T>, primary: T, statedId: string | null): T | undefined {
  return statedId === null ? primary : registered.get(statedId);
}

/** Route a request to a registered fixture client; its own auth still checks every request. */
export function fixtureRequestClientId(target: URL, body: unknown, authentication?: string): string | null {
  const stated = typeof body === "string" && body.length > 0
    ? new URLSearchParams(body).get("client_id")
    : target.searchParams.get("client_id");
  if (stated !== null) return stated;
  const value = BASIC.exec(authentication ?? "")?.groups?.credentials;
  if (!value) return null;
  const raw = Buffer.from(value, "base64").toString("utf8");
  const separator = raw.indexOf(":");
  if (separator < 0) return null;
  try {
    return decodeFormComponent(raw.slice(0, separator));
  } catch {
    return null;
  }
}
