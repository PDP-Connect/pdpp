// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lifecycle recovery as a client asks for it (Core's `grant-lifecycle` detail): the client's authorization request names
// the grants to recover, the owner approves it on the product's own review (the token family's `approve`, by the kit's
// routes or pages), and the client redeems the code at the token endpoint. Every request is the suite's own, sent as the
// grant's client; the token endpoint's reply is returned as it came. Nothing says the recovery was granted.

import { stop } from "../case-stop.ts";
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
  // The client that holds the grants: the family's own client, or its second client held under the id its grants
  // name (for a hosted-document client, the document URL). The recovery is asked as that client, never as another.
  const holder = (clientId: string): TokenLifecycleFamily["client"] => {
    if (clientId === family.client.id) return family.client;
    if (family.otherClient !== undefined && clientId === family.otherClient.id) return family.otherClient;
    const held = family.otherClient === undefined ? "none" : family.otherClient.id;
    if (family.expiryClient !== undefined && clientId === family.expiryClient.id) return family.expiryClient;
    throw stop.control("lifecycleDeployment.open.recover.client", `A recovery by a second separately provisioned client (parameters.clients); asked as ${clientId}, the family's client is ${family.client.id}, its second client is ${held}`);
  };
  const exchange = async (
    details: readonly unknown[],
    client: TokenLifecycleFamily["client"],
    surfacePushedRefusal = false
  ): Promise<PdppResponse> => {
    const flow = await oauth(
      { ...family, capture: new TokenFamilyCapture() },
      client,
      { surfaceRefusedRequest: surfacePushedRefusal }
    );
    return (await flow.exchange(details).catch((error: unknown) => {
      if (surfacePushedRefusal && error instanceof PushedRequestRefused) return error.reply;
      throw error;
    })) as PdppResponse;
  };
  return {
    recover: async (clientId, grants, options) => {
      const client = holder(clientId);
      // This member returns the actual refusal, including at PAR. The separate
      // token-capture member below must still prove the token step took place.
      const reply = await exchange(
        [{ type: LIFECYCLE_RECOVERY, grant_ids: [...grants] }, ...(options?.mixed ? [family.ordinaryDetail] : [])],
        client,
        true
      );
      return { status: reply.status, body: reply.json, ...(reply.evidence?.request && { request: reply.evidence.request }) };
    },
    recoverWithCapture: async (clientId, grants) => {
      const client = holder(clientId);
      return await exchange([{ type: LIFECYCLE_RECOVERY, grant_ids: [...grants] }], client);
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
