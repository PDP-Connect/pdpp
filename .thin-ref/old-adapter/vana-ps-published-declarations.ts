// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

type Json = Record<string, unknown>;

/**
 * Every declaration document the kit published and the product acknowledged, by server, source and version: the operator's
 * own copy. The product serves no declaration back (POST /pdpp/declarations has no read), so this is the only source
 * of a published revision's display text; the suite labels it operator input, never a product answer.
 *
 * It is also the one record of which revision is current for a source on a server. More than one kit module publishes
 * the same source (the selection controls, the page render hooks), so a module that kept its own "current" would miss
 * the others' publishes: a render restore left the product stamping grants with a revision the authorization family
 * did not report. Every publisher records here, and every reader asks here.
 */
const published = new Map<string, Json>();
const key = (...parts: readonly string[]) => parts.join("\n");

/**
 * Per server and source: the versions the product holds, and the one it made current last. A server's record ends with
 * its life (`forgetServer`): a later disposable server can be given the same loopback port, and with it a fresh store.
 */
const lives = new Map<string, { readonly held: Set<string>; current?: string }>();
const life = (baseUrl: string, source: string) => {
  const id = key(baseUrl, source);
  let found = lives.get(id);
  if (found === undefined) {
    found = { held: new Set() };
    lives.set(id, found);
  }
  return found;
};

const identity = (document: Json): { source: string; version: string } | undefined => {
  const source = (document.source as { id?: unknown } | undefined)?.id;
  const version = document.declaration_version;
  return typeof source === "string" && typeof version === "string" ? { source, version } : undefined;
};

/**
 * Record a document the product answered 200 with its own version. The route makes a version current only the first
 * time it accepts it: a version it already holds answers 200 and leaves the current one current
 * (packages/server/src/pdpp/declaration-registry.ts), so only a new version moves this server's current revision.
 */
export function rememberPublished(baseUrl: string, document: Json): void {
  const named = identity(document);
  if (named === undefined) {
    return;
  }
  // One version can hold different content on two servers in one process (selection-v2), so the copy is per server.
  published.set(key(baseUrl, named.source, named.version), structuredClone(document));
  const server = life(baseUrl, named.source);
  if (!server.held.has(named.version)) {
    server.held.add(named.version);
    server.current = named.version;
  }
}

/**
 * Record a version the server holds from boot configuration. It is held, so a later submission of the same version does
 * not move the current revision, and it does not itself become current over a revision published since.
 */
export function rememberBoot(baseUrl: string, document: Json): void {
  const named = identity(document);
  if (named !== undefined) {
    life(baseUrl, named.source).held.add(named.version);
  }
}

/** The version the kit last made current for this source on this server; undefined while the boot one is. */
export function currentRevision(baseUrl: string, source: string): string | undefined {
  return lives.get(key(baseUrl, source))?.current;
}

/** The document published on this server for this source and version, or undefined. */
export function publishedDeclaration(baseUrl: string, source: string, version: string): Json | undefined {
  const document = published.get(key(baseUrl, source, version));
  return document === undefined ? undefined : structuredClone(document);
}

/** End a server's record when the server is gone, so a later server at the same address starts from its boot state. */
export function forgetServer(baseUrl: string): void {
  const prefix = key(baseUrl, "");
  for (const map of [published, lives] as const) {
    for (const id of [...map.keys()]) {
      if (id.startsWith(prefix)) {
        map.delete(id);
      }
    }
  }
}
