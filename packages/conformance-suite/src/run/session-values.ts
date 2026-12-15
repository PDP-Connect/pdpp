// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fill, unresolved, type Values } from "./fill.ts";

interface Selection {
  readonly source: string;
  readonly sourceAlias: string;
  readonly stream: string;
  readonly instance: string;
}

export function sessionCaseValues(peers: Readonly<Record<string, string>>, selection: Selection): Values {
  const rs = peers.PDPP_PEER_RESOURCE_SERVER_URL;
  // The session smoke cases read the RS peer, whose own protected-resource
  // metadata advertises the AS cohosted at that origin.
  return {
    issuer: rs,
    "peer.resource-server": rs,
    "peer.authorization-server": peers.PDPP_PEER_AUTHORIZATION_SERVER_URL,
    source: selection.source,
    sourceAlias: selection.sourceAlias,
    stream: selection.stream,
    streams: [selection.stream],
    instance: selection.instance,
    instanceId: selection.instance,
  };
}

function markers(template: unknown): string[] {
  if (typeof template === "string") return unresolved(template);
  if (Array.isArray(template)) return template.flatMap(markers);
  if (template !== null && typeof template === "object") return Object.values(template).flatMap(markers);
  return [];
}

export function fillSessionRoute(route: string, template: unknown, values: Values): unknown {
  // Check the input, never the filled output: a genuine value may itself
  // contain braces. Error messages name missing bindings, not their values.
  const missing = [...new Set(markers(template))].filter((marker) => {
    const name = marker.slice(marker.startsWith("${") ? 2 : 1, -1);
    return !Object.hasOwn(values, name) || values[name] === undefined;
  });
  if (missing.length) throw new Error(`session route ${route} has no case value for ${missing.join(", ")}`);
  return fill(template, values);
}

// The smoke runner has one client per case. Resolve callbacks only against
// the product's already checked listener; never read an origin from a request.
export function sessionRegistration(
  peers: unknown,
  values: Values
): { readonly clientId: string; readonly redirectUris: readonly string[] } | undefined {
  const registrations = (peers as { registrations?: unknown } | undefined)?.registrations;
  if (registrations === undefined || (Array.isArray(registrations) && registrations.length === 0)) return undefined;
  if (!Array.isArray(registrations) || registrations.length !== 1) {
    throw new Error("the /3 session smoke runner supports one public registration in peers.registrations");
  }
  const entry = registrations[0] as { clientId?: unknown; redirectUris?: unknown; tokenEndpointAuthMethod?: unknown } | null;
  if (typeof entry?.clientId !== "string" || !entry.clientId.trim()) {
    throw new Error("peers.registrations clientId must be a nonempty string");
  }
  if (entry.tokenEndpointAuthMethod !== undefined && entry.tokenEndpointAuthMethod !== "none") {
    throw new Error("peers.registrations tokenEndpointAuthMethod must be none for the session smoke runner");
  }
  const app = values.app;
  if (typeof app !== "string") throw new Error("peers.registrations redirectUris requires the checked app listener");
  if (!Array.isArray(entry.redirectUris) || !entry.redirectUris.length || !entry.redirectUris.every((value) => typeof value === "string")) {
    throw new Error("peers.registrations redirectUris must be a nonempty list of exact application callbacks");
  }
  const redirectUris = entry.redirectUris.map((value: string) => {
    const uri = String(fillSessionRoute("peers.registrations redirectUris", value, values));
    let callback: URL;
    try {
      callback = new URL(uri);
    } catch {
      throw new Error("peers.registrations redirectUris must be absolute application callbacks");
    }
    if (callback.origin !== new URL(app).origin || callback.protocol !== "http:" || callback.username || callback.password || uri.includes("#")) {
      throw new Error("peers.registrations redirectUris must point to the checked application listener without credentials or fragments");
    }
    return uri;
  });
  return { clientId: entry.clientId, redirectUris };
}
