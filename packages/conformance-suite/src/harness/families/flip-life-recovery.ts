// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lifecycle recovery as a client asks for it (Core's `grant-lifecycle` detail): the client's authorization request names
// the grants to recover, the owner approves it on the product's own review (the token family's `approve`, by the kit's
// routes or pages), and the client redeems the code at the token endpoint. Every request is the suite's own, sent as the
// grant's client; the token endpoint's reply is returned as it came. Nothing says the recovery was granted.

import { stop } from "../case-stop.ts";
import { recoveryClientFor } from "./declared-client.ts";
import { LIFECYCLE_RECOVERY } from "../client-selection.ts";
import type { PdppResponse } from "../http.ts";
import type { LifecycleFixture } from "../lifecycle-deployment.ts";
import { oauth, PushedRequestRefused } from "../../tests/token-family.ts";
import { type TokenLifecycleFamily, TokenFamilyCapture } from "./tokens.ts";

export interface RecoveryMembers {
  readonly recover: NonNullable<LifecycleFixture["recover"]>;
  readonly recoverWithCapture: (clientId: string, grants: readonly string[]) => Promise<PdppResponse | null>;
}

/** `recover` and `recoverWithCapture` over the token family's own owner approval and the AS's discovered endpoints. */
export function recoveryFromFamily(family: TokenLifecycleFamily): RecoveryMembers {
  // The recovery is asked by its holder: the family's client, or the kit's declared second client.
  const holder = (clientId: string) => {
    const client = recoveryClientFor(family.client, family.otherClient, clientId);
    if (client === undefined) {
      throw stop.control("lifecycleDeployment.open.recover.client", "A recovery by a second separately provisioned client the kit does not declare (parameters.clients[client2])");
    }
    return client;
  };
  const exchange = async (client: TokenLifecycleFamily["client"], details: readonly unknown[]): Promise<PdppResponse> => {
    const flow = await oauth({ ...family, capture: new TokenFamilyCapture() }, client);
    return (await flow.exchange(details)) as PdppResponse;
  };
  return {
    recover: async (clientId, grants, options) => {
      const reply = await exchange(holder(clientId), [{ type: LIFECYCLE_RECOVERY, grant_ids: [...grants] }, ...(options?.mixed ? [family.ordinaryDetail] : [])]);
      return { status: reply.status, body: reply.json, ...(reply.evidence?.request && { request: reply.evidence.request }) };
    },
    recoverWithCapture: async (clientId, grants) => {
      return await exchange(holder(clientId), [{ type: LIFECYCLE_RECOVERY, grant_ids: [...grants] }]);
    },
  };
}

/**
 * `authorizeDetails` and `ordinaryDetail`: the token family's own owner approval of one ordinary request with exactly the
 * `authorization_details` the case supplies, answered as the product's authorization-server reply (status, body, request).
 */
export function ordinaryAuthorizationFromFamily(family: TokenLifecycleFamily): Pick<LifecycleFixture, "authorizeDetails" | "ordinaryDetail"> {
  return {
    ordinaryDetail: family.ordinaryDetail,
    authorizeDetails: async (details) => {
      const flow = await oauth({ ...family, capture: new TokenFamilyCapture() }, family.client, { surfaceRefusedRequest: true });
      // A pushed request the product refuses is its answer to the details, not a failed arrangement.
      const reply = (await flow.exchange(details).catch((error: unknown) => {
        if (error instanceof PushedRequestRefused) return error.reply;
        throw error;
      })) as PdppResponse;
      return { status: reply.status, body: reply.json, ...(reply.evidence?.request && { request: reply.evidence.request }) };
    },
  };
}
