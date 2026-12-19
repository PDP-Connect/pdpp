// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `controls.identityClient`: the client the kit declares in the asked requester identity state.

import type { KitIdentityClient } from "../kit/kit-config.ts";
import type { IdentityClient, IdentityState } from "../selection-fixture.ts";
import type { AuthorizationControls } from "./authorization.ts";

const sameSources = (declared: readonly string[], asked: readonly string[]) =>
  declared.length === asked.length && declared.every((source) => asked.includes(source));

/**
 * The state with no name source and no trust is the kit's declared client for it, else the suite's own
 * client, which carries no identity. A state the kit declares no client for answers null.
 *
 * The suite's client returns to the suite's own listener, whichever registered client asks: a declared
 * redirect address is where the product registered the client, not an address the suite can receive the
 * owner's decision at. The signed adapter observed the callback in the browser; this path receives it.
 */
export function identityClientMember(
  declared: readonly KitIdentityClient[] | undefined,
  main: { readonly id: string; readonly redirectUri: string }
): NonNullable<AuthorizationControls["identityClient"]> {
  return (state: IdentityState): Promise<IdentityClient | null> => {
    const entry = declared?.find((client) => client.trusted === state.trusted && sameSources(client.sources, state.sources));
    if (entry === undefined && state.sources.length === 0 && !state.trusted) {
      return Promise.resolve({ id: main.id, names: {}, redirectUri: main.redirectUri });
    }
    return Promise.resolve(
      entry === undefined ? null : { id: entry.clientId, names: entry.names ?? {}, redirectUri: main.redirectUri }
    );
  };
}
