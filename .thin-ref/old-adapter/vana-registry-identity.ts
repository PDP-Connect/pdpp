// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Registered clients in each requester identity state.
//
// Vana's Personal Server reads its client registry once, at boot (packages/core/src/schemas/server-config.ts, `pdpp.clients`):
// a client entry may carry client_name, client_uri, logo_uri and app_approved, and the owner review reads them
// (packages/server/src/pdpp/registered-client-identity.ts). Nothing writes them while it runs. So the launcher
// (scripts/vana-target.sh) boots the server with one client per identity state the cases need, and this member lets a case ask
// for "the client in state X". It changes nothing in the product.
//
// States the registry can hold: no registry identity (the main client), a registered name, and a registered name with
// app_approved. A name that comes from a fetched client metadata document (binding) or a signed statement does not exist
// here, so those states have no client and the cases do not judge them.

export interface VanaIdentityClients {
  /** Registered with client_name only. */
  readonly named: { readonly clientId: string; readonly registration: string };
  /** Registered with the same client_name and app_approved: true. */
  readonly approved: { readonly clientId: string; readonly registration: string };
}

export interface IdentityStateAsked {
  readonly sources: readonly ("binding" | "registration" | "statement")[];
  readonly trusted: boolean;
}

export interface RegisteredIdentityClient {
  readonly id: string;
  readonly names: { readonly registration?: string };
  readonly redirectUri: string;
}

/** The client the server registered at boot in this state, or null when its registry holds none. */
export function vanaIdentityClientFor(
  config: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly identityClients?: VanaIdentityClients | undefined;
  },
  state: IdentityStateAsked
): RegisteredIdentityClient | null {
  const { sources, trusted } = state;
  if (sources.length === 0 && !trusted) {
    // The main client's registry entry names no identity.
    return { id: config.clientId, names: {}, redirectUri: config.redirectUri };
  }
  const registered = sources.length === 1 && sources[0] === "registration" ? config.identityClients : undefined;
  const entry = registered && (trusted ? registered.approved : registered.named);
  return entry
    ? { id: entry.clientId, names: { registration: entry.registration }, redirectUri: config.redirectUri }
    : null;
}
