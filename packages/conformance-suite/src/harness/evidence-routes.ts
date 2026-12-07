// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const FIXTURE_AS_PATHS = {
  metadata: "/.well-known/oauth-authorization-server",
  par: "/par",
  authorization: "/authorize",
  token: "/token",
  revocation: "/revoke",
  lifecycle: "/grant-lifecycle",
};

export const REFERENCE_TOKEN_PATH = "/oauth/token";

export const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
export const CORE_QUERY_BASE = "/v1";
export const CORE_QUERY_ROUTES = { streams: "/streams", records: "/records", blobs: "/blobs" };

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
