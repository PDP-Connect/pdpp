// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { FIXTURE_AS_PATHS, RESOURCE_METADATA_PATH } from "./evidence-routes.ts";

/**
 * Issuer-bound authorization endpoint origins of one instance, from its own resource metadata naming its
 * authorization servers and each server's metadata bound to that issuer (the same reading
 * `authorizationEndpointOrigins` makes of the first instance). The paired AS-52 flows run on two instances;
 * the ineligible flow's redirect comes from the second, whose origin the first instance's metadata never names.
 */
export async function authorizationOriginsOf(bases: Readonly<Record<string, string>>): Promise<string[]> {
  const json = async (url: string) => {
    const reply = await fetch(url).catch(() => undefined);
    return reply?.status === 200 ? ((await reply.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
  };
  const named: unknown[] = [];
  for (const base of new Set([bases.rs, bases.as].filter((b): b is string => b !== undefined))) {
    const servers = (await json(new URL(RESOURCE_METADATA_PATH, base).href))?.authorization_servers;
    if (Array.isArray(servers)) named.push(...servers);
  }
  const origins = new Set<string>();
  for (const issuer of named.filter((e): e is string => typeof e === "string")) {
    const at = URL.parse(issuer);
    if (!at) continue;
    const doc = await json(`${at.origin}${FIXTURE_AS_PATHS.metadata}${at.pathname.replace(/\/$/u, "")}`);
    if (doc?.issuer !== issuer) continue;
    for (const key of ["authorization_endpoint", "pushed_authorization_request_endpoint"]) {
      const endpoint = typeof doc[key] === "string" ? URL.parse(doc[key]) : null;
      if (endpoint) origins.add(endpoint.origin);
    }
  }
  return [...origins];
}

/** The origins a recorded redirect may come from: the first instance's, unioned with every paired instance's. */
export const withFixtureOrigins = (servers: ReadonlySet<string>, origins: readonly string[] | undefined) =>
  new Set([...servers, ...(origins ?? [])]);
