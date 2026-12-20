// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which client a case may name: one the kit declares in `parameters.clients` (by the id the product
// holds, or by the kit's name for it). A read carries no client claim -- the token names its client --
// so a read as a declared second client is the same ordinary read; only an undeclared client stops.
// A recovery is asked by its holder, so the holder must be a client the suite can act as: the family's
// own client, or the kit's declared second client.

export interface DeclaredClient {
  readonly name: string;
  readonly clientId?: string;
}

/** True when `clientId` names a client the kit declares (its product id, or its kit name). */
export function isDeclaredClient(clients: readonly DeclaredClient[] | undefined, clientId: string): boolean {
  return (clients ?? []).some((client) => client.clientId === clientId || client.name === clientId);
}

/**
 * True when a read may be made as `clientId`: the kit declares it, or the suite issued the token to it. The product's own
 * grant record can name a declared client by another id (the address of a hosted client document), and a token the suite
 * itself issued to that client is its own.
 */
export function mayReadAs(clients: readonly DeclaredClient[] | undefined, issuedTo: string | undefined, clientId: string): boolean {
  return issuedTo === clientId || isDeclaredClient(clients, clientId);
}

/** The client a recovery is asked as, or undefined when the suite holds no such client. */
export function recoveryClientFor<T extends { readonly id: string }>(
  client: T,
  otherClient: T | undefined,
  clientId: string
): T | undefined {
  if (clientId === client.id) return client;
  if (otherClient !== undefined && clientId === otherClient.id) return otherClient;
  return undefined;
}
