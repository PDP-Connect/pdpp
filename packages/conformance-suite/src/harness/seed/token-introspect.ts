// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ask the product what it says about one token, through the kit's `introspect` route. This is the resource server's
// channel (Core 1957): the owner's credential asks, and the answer decides nothing here; the case judges it.
// A product whose owner credential only mints scoped credentials answers an owner token of the wrong scope as inactive,
// so the question is sent under a credential minted for the case's source, when the kit declares the mint route.

import { stop } from "../case-stop.ts";
import { type PdppResponse, request } from "../http.ts";
import { baseValues, type KitRun, routeContext, secretOf } from "../kit/kit-config.ts";
import { machineIntrospectionRoute } from "../kit/route-rules.ts";
import { callRoute, type RouteContext, type TemplateValues } from "../kit/route-template.ts";
import { mintSourceWideCredential } from "./source-connection.ts";

/** Minted again after this long: well inside the shortest owner credential lifetime seen (15 minutes). */
const FRESH_MS = 8 * 60 * 1000;

export interface IntrospectionAnswer {
  readonly status: number;
  readonly body: unknown;
  /** The exchange itself, for a case that cites it. */
  readonly response?: PdppResponse;
}

/**
 * `mintValues`: the source's values (`source`, `sourceAlias`, `instance`) for the kit's `ownerTokenMint` route. Without
 * them, or without the route, the owner's own credential asks. Undefined when the kit declares no `introspect` route.
 */
export function kitIntrospect(
  run: KitRun,
  mintValues?: () => Promise<TemplateValues>,
  now: () => number = Date.now
): ((token: string, asOwner?: string) => Promise<IntrospectionAnswer>) | undefined {
  const route = run.parameters.routes?.introspect;
  if (!route) return undefined;
  if (route.as === "none") {
    return async (token) => {
      const caller = run.parameters.introspectionCaller;
      const as = run.bases.as;
      const base = typeof as === "string" ? URL.parse(as) : null;
      const url = base && machineIntrospectionRoute(route)
        ? URL.parse(`${base.href.replace(/\/$/u, "")}${route.url.slice(4)}`)
        : null;
      if (!base || !url || url.origin !== base.origin || !["http:", "https:"].includes(url.protocol) ||
        url.username || url.password || url.search || url.hash || base.search || base.hash) {
        throw stop.control("routes.introspect", "A machine introspection route on the authorization-server base is required.");
      }
      const id = secretOf(caller?.clientId, run.secrets);
      const secret = secretOf(caller?.secret, run.secrets);
      if (!id || !secret || id.includes(":")) {
        throw stop.control("introspectionCaller", "The launcher must provide the resource-server machine credential for this run.");
      }
      const encoded = Buffer.from(`${id}:${secret}`, "utf8").toString("base64");
      const response = await request(url.href, "", {
        method: "POST",
        headers: {
          accept: "application/json",
          authorization: `Basic ${encoded}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token }).toString(),
        redirect: "manual",
      });
      return { status: response.status, body: response.json, response };
    };
  }
  const mint = run.parameters.routes?.ownerTokenMint;
  let kept: { readonly at: number; readonly value: Promise<string | undefined> } | undefined;
  const minted = (context: RouteContext): Promise<string | undefined> => {
    if (!(mint && mintValues)) return Promise.resolve(undefined);
    if (kept && now() - kept.at < FRESH_MS) return kept.value;
    const value = (async () => {
      const credential = await mintSourceWideCredential(mint, { ...baseValues(run), ...(await mintValues()) }, context);
      // A refused mint leaves the owner's own credential to ask; the product's answer to that stands.
      return "token" in credential ? credential.token : undefined;
    })();
    kept = { at: now(), value };
    value.catch(() => {
      kept = undefined;
    });
    return value;
  };
  // `asOwner` is the credential that asks. An owner token of another source is out of the primary owner's scope (the product
  // answers inactive for it), so its own context is asked with the token itself, as that source's owner would ask.
  return async (token, asOwner) => {
    const context = routeContext(run);
    const owner = asOwner ?? (await minted(context));
    const { renew: _renew, ...unrenewed } = context;
    const asking: RouteContext = owner === undefined ? context : { ...unrenewed, credentials: { ...context.credentials, owner } };
    // The route's own renewal of a refused credential mints for the source the values name: the case's, never the default one.
    const source = asOwner === undefined && mintValues ? await mintValues() : undefined;
    const sent = await callRoute(route, { ...baseValues(run), ...(typeof source?.sourceAlias === "string" && { sourceAlias: source.sourceAlias }), token }, asking);
    return { status: sent.reply.status, body: sent.reply.json, response: sent.reply };
  };
}

/** The product's declared source and seeded instance the grant is actually about. */
export interface KitIntrospectionScope {
  readonly source: string;
  readonly sourceAlias: string;
  readonly instance: string;
}

/** Keep the normal mint/ask flow, but never share a cached source credential across grant scopes. */
export function kitIntrospectByScope(run: KitRun, create = kitIntrospect) {
  const readers = new Map<string, NonNullable<ReturnType<typeof kitIntrospect>>>();
  return async (token: string, scope: KitIntrospectionScope): Promise<IntrospectionAnswer | undefined> => {
    const key = JSON.stringify([scope.source, scope.sourceAlias, scope.instance]);
    let reader = readers.get(key);
    if (!reader) {
      reader = create(run, async () => ({ ...scope, instanceId: scope.instance }));
      if (!reader) return undefined;
      readers.set(key, reader);
    }
    return reader(token);
  };
}
