// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Verified metadata for the topology a kit declares. A kit says whether its authorization server and resource server are
// one service (`topology` in its declaration). A flag alone never removes a duty (requirements/applicability.ts), so the
// suite reads the two discovery documents of the running product, decides from what they say whether the two servers are
// one service or two, and offers that as `verified-metadata` evidence, with the digest of the documents it read. The kit
// states no evidence of its own: it supplies nothing the suite cannot read from the product.
//
// A product may serve both roles from one process on two ports. Its documents then show two origins, but Core line 90 calls
// it one deployment. Where the suite runs on the product's machine it reads for itself which process listens on both, and
// offers that as `observed-process` evidence.
//
// Nothing here widens what the kit may claim. Evidence is offered only when the documents show the state the kit declared;
// a disagreement offers none, so the duties keep the reason they have.

import { processListeningOnAll } from "../../run/fence.ts";
import { rfc8414Document } from "../evidence-routes.ts";
import { createHash } from "node:crypto";
import type { TopologyDeclaration } from "../../requirements/applicability.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, member) =>
    member && typeof member === "object" && !Array.isArray(member)
      ? Object.fromEntries(Object.entries(member as Json).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : member
  );

/**
 * One service or two, from the documents alone. Co-located: the resource server names no authorization server but the one
 * whose issuer the authorization server's metadata states, and that issuer is on the origin the resource server states for
 * itself. Separated: the resource server names none that is that issuer, or the issuer is on another origin. Anything
 * between (a mix, or a document that says too little) shows neither.
 */
export function observedState(authorizationServer: unknown, resourceServer: unknown, resourceUrl: string): "co-located" | "separated" | undefined {
  const issuer = obj(authorizationServer).issuer;
  const servers = list(obj(resourceServer).authorization_servers);
  if (typeof issuer !== "string" || servers.length === 0 || !servers.every((entry) => typeof entry === "string")) return undefined;
  const named = servers as string[];
  const resource = obj(resourceServer).resource;
  const resourceOrigin = URL.parse(typeof resource === "string" ? resource : resourceUrl)?.origin;
  const issuerOrigin = URL.parse(issuer)?.origin;
  if (resourceOrigin === undefined || issuerOrigin === undefined || resourceOrigin === "null" || issuerOrigin === "null") return undefined;
  const own = named.filter((entry) => entry === issuer).length;
  if (own === named.length && issuerOrigin === resourceOrigin) return "co-located";
  if (own === 0 || issuerOrigin !== resourceOrigin) return "separated";
  return undefined;
}

export interface TopologyRead {
  readonly authorizationServer: unknown;
  readonly authorizationServerUrl: string;
  readonly resourceServer: unknown;
  readonly resourceServerUrl: string;
}

/**
 * The topology declaration to hand the applicability rules: the state the kit declared, with the documents the suite read
 * as its evidence, or undefined when the documents do not show that state.
 */
export function topologyEvidenceFor(declared: unknown, read: TopologyRead): Extract<TopologyDeclaration, { state: "separated" | "co-located" }> | undefined {
  if (declared !== "co-located" && declared !== "separated") return undefined;
  const state = observedState(read.authorizationServer, read.resourceServer, read.resourceServerUrl);
  if (state !== declared) return undefined;
  const sha256 = createHash("sha256").update(canonical({ "authorization-server": read.authorizationServer, "resource-server": read.resourceServer })).digest("hex");
  return {
    state,
    evidence: [
      {
        kind: "verified-metadata",
        source: `discovery documents read from the running product: ${read.resourceServerUrl} and ${read.authorizationServerUrl}`,
        observedState: state,
        sha256,
      },
    ],
  };
}

/** Read one discovery document; undefined unless it answers 200 with a JSON object. */
async function readDocument(url: string, issuer?: string): Promise<unknown> {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (response.status !== 200) return undefined;
    const body: unknown = await response.json();
    if (issuer !== undefined) return rfc8414Document(issuer, url, { status: response.status, headers: response.headers, body });
    return Object.keys(obj(body)).length > 0 ? body : undefined;
  } catch {
    return undefined;
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The process that listens on both addresses of this machine, read twice. Undefined for any address elsewhere. */
function oneProcess(issuer: string, resource: URL): { readonly pid: number; readonly start: number } | undefined {
  const addresses = [URL.parse(issuer), resource];
  const ports = addresses.map((url) => (url && LOOPBACK.has(url.hostname) && url.port !== "" ? Number(url.port) : undefined));
  if (!ports.every((port) => port !== undefined)) return undefined;
  const first = processListeningOnAll(ports);
  const second = first && processListeningOnAll(ports);
  return second && second.pid === first.pid && second.start === first.start ? first : undefined;
}

/** A checked discovery pair, independent of a kit's declared boolean. A mismatched pair shows nothing. */
export async function observeBoundTopology(input: {
  readonly authorizationServerUrl: string;
  readonly authorizationServerIssuer: string;
  readonly resourceServerUrl: string;
}): Promise<ReturnType<typeof topologyEvidenceFor>> {
  const [authorizationServer, resourceServer] = await Promise.all([
    readDocument(input.authorizationServerUrl, input.authorizationServerIssuer),
    readDocument(input.resourceServerUrl),
  ]);
  if (authorizationServer === undefined || resourceServer === undefined) return undefined;
  const rs = obj(resourceServer);
  const resource = typeof rs.resource === "string" ? URL.parse(rs.resource) : null;
  const rsDocument = URL.parse(input.resourceServerUrl);
  const issuer = obj(authorizationServer).issuer;
  const named = list(rs.authorization_servers);
  if (!resource || !rsDocument || resource.origin !== rsDocument.origin ||
      typeof issuer !== "string" || !named.includes(issuer)) return undefined;
  const state = observedState(authorizationServer, resourceServer, input.resourceServerUrl);
  const process = named.every((entry) => entry === issuer) && state === "separated" ? oneProcess(issuer, resource) : undefined;
  if (process) {
    const seen = { "authorization-server": authorizationServer, "resource-server": resourceServer, process };
    return {
      state: "co-located",
      evidence: [
        {
          kind: "observed-process",
          source: `one process listens on both ${URL.parse(issuer)?.origin} and ${resource.origin}, and the resource server names no other authorization server (${input.resourceServerUrl} and ${input.authorizationServerUrl})`,
          observedState: "co-located",
          sha256: createHash("sha256").update(canonical(seen)).digest("hex"),
        },
      ],
    };
  }
  return topologyEvidenceFor(state, { ...input, authorizationServer, resourceServer });
}

/** Read the product's two discovery documents and offer the evidence they give for the declared topology, if any. */
export async function readTopologyEvidence(input: {
  readonly declared: unknown;
  readonly authorizationServerUrl: string;
  readonly authorizationServerIssuer?: string;
  readonly resourceServerUrl: string;
}): Promise<ReturnType<typeof topologyEvidenceFor>> {
  if (input.declared !== "co-located" && input.declared !== "separated") return undefined;
  const [authorizationServer, resourceServer] = await Promise.all([readDocument(input.authorizationServerUrl, input.authorizationServerIssuer), readDocument(input.resourceServerUrl)]);
  if (authorizationServer === undefined || resourceServer === undefined) return undefined;
  return topologyEvidenceFor(input.declared, { authorizationServer, authorizationServerUrl: input.authorizationServerUrl, resourceServer, resourceServerUrl: input.resourceServerUrl });
}
