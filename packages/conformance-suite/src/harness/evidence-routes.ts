// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const REDACTED_TARGET_ORIGIN = "<target-origin>";

export const FIXTURE_AS_PATHS = {
  metadata: "/.well-known/oauth-authorization-server",
  par: "/par",
  authorization: "/authorize",
  token: "/token",
  revocation: "/revoke",
  lifecycle: "/grant-lifecycle",
};

/** Derive the RFC 8414 address from a strict HTTP(S) issuer, including a path-qualified issuer. */
export function rfc8414MetadataUrl(issuer: unknown): string | null {
  if (typeof issuer !== "string" || !/^https?:\/\/[^/]+/iu.test(issuer)) return null;
  if (issuer.includes("?") || issuer.includes("#") || issuer.includes("\\") || /\s/u.test(issuer)) return null;
  if (Array.from(issuer).some((char) => (char.codePointAt(0) ?? 0) <= 32 || char.codePointAt(0) === 127)) return null;
  const authority = issuer.slice(issuer.indexOf("//") + 2).split("/")[0];
  if (authority?.includes("@")) return null;
  const url = URL.parse(issuer);
  if (!url || url.username || url.password) return null;
  return new URL(FIXTURE_AS_PATHS.metadata + url.pathname.replace(/\/$/u, ""), url).href;
}

/**
 * Bind a successful metadata document to the configured issuer, not to another issuer that happens
 * to derive the same fetch address. RFC 8414 §§3.1–3.3: remove the final slash only for the address.
 */
export function rfc8414Document(
  issuer: string | undefined,
  metadataUrl: string,
  response: { readonly status: number; readonly headers: Headers; readonly body: unknown },
): Readonly<Record<string, unknown>> | undefined {
  const mediaType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (issuer === undefined || rfc8414MetadataUrl(issuer) !== metadataUrl || response.status !== 200 || mediaType !== "application/json") return;
  const body = response.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return;
  const document = body as Readonly<Record<string, unknown>>;
  return document.issuer === issuer ? document : undefined;
}

export const REFERENCE_TOKEN_PATH = "/oauth/token";

export const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
export const CORE_QUERY_BASE = "/v1";
export const CORE_QUERY_ROUTES = { streams: "/streams", records: "/records", blobs: "/blobs" };

// Shared with the resource fixture; widening this vocabulary changes the public evidence grammar.
export const CORE_RESOURCE_QUERY = {
  streams: [],
  stream: [],
  records: ["limit", "cursor", "order", "fields", "changes_since"],
  record: ["instance_id"],
} as const;

export const CORE_EXPAND_QUERY = "expand[]";
const evidenceQueryNames = new Set<string>([
  ...Object.values(CORE_RESOURCE_QUERY).flat(),
  CORE_EXPAND_QUERY,
  // The fixture's standard filter selector; arbitrary bracketed identifiers stay private.
  "filter[status]",
]);

export function isEvidenceQueryName(name: string): boolean {
  return evidenceQueryNames.has(name);
}

const routeSegments = new Set(
  [
    ...Object.values(FIXTURE_AS_PATHS),
    REFERENCE_TOKEN_PATH,
    RESOURCE_METADATA_PATH,
    CORE_QUERY_BASE,
    ...Object.values(CORE_QUERY_ROUTES),
  ]
    .flatMap((path) => path.split("/"))
    .filter(Boolean)
);

export function isEvidenceRouteSegment(segment: string): boolean {
  return routeSegments.has(segment);
}
