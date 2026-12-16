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
  if (template !== null && typeof template === "object") return Object.entries(template).flatMap(([k, v]) => [...markers(k), ...markers(v)]);
  return [];
}

export function fillSessionRoute(route: string, template: unknown, values: Values): unknown {
  // Check the input, never the filled output: a genuine value may itself
  // contain braces. Error messages name missing bindings, not their values.
  const all = [...new Set(markers(template))];
  // Session routes have no member-dropping semantics, so an optional
  // placeholder cannot be honoured here; refuse it rather than send it literally.
  const optional = all.filter((marker) => marker.endsWith("?}"));
  if (optional.length) throw new Error(`session route ${route} must not use optional placeholder ${optional.join(", ")}`);
  const missing = all.filter((marker) => {
    const name = marker.slice(marker.startsWith("${") ? 2 : 1, -1);
    return !Object.hasOwn(values, name) || values[name] === undefined;
  });
  if (missing.length) throw new Error(`session route ${route} has no case value for ${missing.join(", ")}`);
  return fill(template, values);
}

// The smoke runner has one client per case. Resolve callbacks only against
// the product's already checked listener; never read an origin from a request.
type NamedSessionRegistration = {
  readonly name: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly redirectUris: readonly string[];
};

const SECRET_PLACEHOLDER = /secret|token|password|passwd|credential|private[-_.]?key|api[-_.]?key/iu;

/**
 * A registration field that is echoed (redirect callbacks in error
 * descriptions, name/clientId in invalid_client and session-peers.json) must
 * never be filled from a secret: refuse `${...}` placeholders and
 * secret-named `{...}` placeholders outside the `secret` field itself. The
 * refusal names the field only, never a placeholder value.
 */
function refuseSecretPlaceholder(field: string, template: string): void {
  for (const marker of unresolved(template)) {
    const name = marker.slice(marker.startsWith("${") ? 2 : 1, -1);
    if (marker.startsWith("${") || SECRET_PLACEHOLDER.test(name)) {
      throw new Error(`peers.registrations ${field} must not contain a secret placeholder; secrets belong only in the secret field`);
    }
  }
}

export function sessionRegistrations(
  peers: unknown,
  values: Values,
  requested?: string
): { readonly clients: readonly NamedSessionRegistration[]; readonly selected?: NamedSessionRegistration } {
  const registrations = (peers as { registrations?: unknown } | undefined)?.registrations;
  if (registrations === undefined || (Array.isArray(registrations) && registrations.length === 0)) {
    if (requested !== undefined) throw new Error("session route names a client that is not registered");
    return { clients: [] };
  }
  if (!Array.isArray(registrations)) throw new Error("peers.registrations must be an array");
  const app = values.app;
  if (typeof app !== "string") throw new Error("peers.registrations redirectUris requires the checked app listener");
  const names = new Set<string>();
  const ids = new Set<string>();
  const clients = registrations.map((raw: unknown): NamedSessionRegistration => {
    const entry = raw as { name?: unknown; clientId?: unknown; secret?: unknown; redirectUris?: unknown; tokenEndpointAuthMethod?: unknown } | null;
    const clientId = entry?.clientId;
    if (typeof clientId !== "string" || !clientId.trim()) throw new Error("peers.registrations clientId must be a nonempty string");
    refuseSecretPlaceholder("clientId", clientId);
    const name = entry?.name ?? clientId;
    if (typeof name !== "string" || !name.trim()) throw new Error("peers.registrations name must be a nonempty string");
    refuseSecretPlaceholder("name", name);
    if (names.has(name) || ids.has(clientId)) throw new Error("peers.registrations contains a duplicate client name or ID");
    names.add(name);
    ids.add(clientId);
    const auth = entry?.tokenEndpointAuthMethod ?? "none";
    if (auth !== "none" && auth !== "client_secret_basic") {
      throw new Error("peers.registrations tokenEndpointAuthMethod must be none or client_secret_basic for the session smoke runner");
    }
    if (!Array.isArray(entry?.redirectUris) || !entry.redirectUris.length || !entry.redirectUris.every((value) => typeof value === "string")) {
      throw new Error("peers.registrations redirectUris must be a nonempty list of exact application callbacks");
    }
    const redirectUris = entry.redirectUris.map((value: string) => {
      refuseSecretPlaceholder("redirectUris", value);
      const uri = String(fillSessionRoute("peers.registrations redirectUris", value, values));
      let callback: URL;
      try {
        callback = new URL(uri);
      } catch (cause) {
        throw new Error("peers.registrations redirectUris must be absolute application callbacks", { cause });
      }
      if (callback.origin !== new URL(app).origin || callback.protocol !== "http:" ||
          callback.username || callback.password || uri.includes("#")) {
        throw new Error("peers.registrations redirectUris must point to the checked application listener without credentials or fragments");
      }
      return uri;
    });
    if (auth === "none") return { name, clientId, redirectUris };
    const clientSecret = fillSessionRoute("peers.registrations secret", entry.secret, values);
    if (typeof clientSecret !== "string" || !clientSecret.length) {
      throw new Error("peers.registrations secret must be provided by the kit for client_secret_basic");
    }
    return { name, clientId, clientSecret, redirectUris };
  });
  const selected = requested === undefined ? clients[0] : clients.find(({ name }) => name === requested) ?? clients.find(({ clientId }) => clientId === requested);
  if (!selected) throw new Error("session route names a client that is not registered");
  return { clients, selected };
}

/** Compatibility helper for callers that explicitly want a single public registration. */
export function sessionRegistration(peers: unknown, values: Values):
  { readonly clientId: string; readonly redirectUris: readonly string[] } | undefined {
  const { clients, selected } = sessionRegistrations(peers, values);
  if (!selected) return undefined;
  if (clients.length !== 1) throw new Error("this compatibility helper supports one public registration");
  if (selected.clientSecret !== undefined) throw new Error("this compatibility helper requires tokenEndpointAuthMethod none");
  const { clientId, redirectUris } = selected;
  return { clientId, redirectUris };
}
