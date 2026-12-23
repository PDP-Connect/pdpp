// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { FIXTURE_AS_PATHS, RESOURCE_METADATA_PATH } from "./evidence-routes.ts";

const ENDPOINTS = ["authorization_endpoint", "pushed_authorization_request_endpoint"] as const;

const json = async (url: string) => {
  const reply = await fetch(url).catch(() => undefined);
  return reply?.status === 200 ? ((await reply.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
};

/** The issuers one instance's own resource metadata names. */
export async function issuersOf(bases: Readonly<Record<string, string>>): Promise<string[]> {
  const named: unknown[] = [];
  for (const base of new Set([bases.rs, bases.as].filter((b): b is string => b !== undefined))) {
    const servers = (await json(new URL(RESOURCE_METADATA_PATH, base).href))?.authorization_servers;
    if (Array.isArray(servers)) named.push(...servers);
  }
  return [...new Set(named.filter((e): e is string => typeof e === "string"))];
}

/** The endpoints a client starts at, from one instance's own resource metadata and each server's metadata bound to that issuer. */
async function entryEndpointsOf(bases: Readonly<Record<string, string>>): Promise<{ readonly name: (typeof ENDPOINTS)[number]; readonly url: URL }[]> {
  const found: { readonly name: (typeof ENDPOINTS)[number]; readonly url: URL }[] = [];
  for (const issuer of await issuersOf(bases)) {
    const at = URL.parse(issuer);
    if (!at) continue;
    const doc = await json(`${at.origin}${FIXTURE_AS_PATHS.metadata}${at.pathname.replace(/\/$/u, "")}`);
    if (doc?.issuer !== issuer) continue;
    for (const name of ENDPOINTS) {
      const url = typeof doc[name] === "string" ? URL.parse(doc[name]) : null;
      if (url) found.push({ name, url });
    }
  }
  return found;
}

/**
 * Issuer-bound authorization endpoint origins of one instance (the same reading `authorizationEndpointOrigins` makes of the
 * first instance). The paired AS-52 flows run on two instances; the ineligible flow's redirect comes from the second, whose
 * origin the first instance's metadata never names.
 */
export const authorizationOriginsOf = async (bases: Readonly<Record<string, string>>): Promise<string[]> => [
  ...new Set((await entryEndpointsOf(bases)).map(({ url }) => url.origin)),
];

/** The pushed authorization request endpoint the instance's own metadata publishes. */
export const pushedEndpointOf = async (bases: Readonly<Record<string, string>>): Promise<string | undefined> =>
  (await entryEndpointsOf(bases)).find(({ name }) => name === "pushed_authorization_request_endpoint")?.url.href;

/** The protected-resource identifier the instance's own resource metadata states; null when it publishes none. */
export async function servedResourceOf(bases: Readonly<Record<string, string>>): Promise<string | null> {
  if (bases.rs === undefined) return null;
  const reply = await fetch(new URL(RESOURCE_METADATA_PATH, bases.rs).href).catch(() => undefined);
  const document = reply?.status === 200 ? ((await reply.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
  return typeof document?.resource === "string" ? document.resource : null;
}

/** The origins a recorded redirect may come from: the first instance's, unioned with every paired instance's. */
export const withFixtureOrigins = (servers: ReadonlySet<string>, origins: readonly string[] | undefined) =>
  new Set([...servers, ...(origins ?? [])]);
