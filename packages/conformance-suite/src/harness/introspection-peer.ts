// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's authorization-server peer for a product run in configuration `introspectionPeer`. The run command starts the
// peer before the product comes up and hands the product its address and an introspection client (PDPP_PEER_AUTHORIZATION_
// SERVER_URL, the client id and the secret), so the product's resource server sends every token question to the suite.
//
// The evidence is a request that arrives at a server the suite runs, made by the product. The peer logs each call (the
// method, the header names, whether the credential was the one it handed out) and the suite logs each read it makes, so the
// call is matched to the ordinary read that caused it, by time, on the suite's own clock. Nothing is read from what the
// product says about itself: a product that answers the read correctly and never asks the peer leaves no call, and the cases
// that need the call stop on that. The shape of each call is the one the stand-in's own boundary produces
// (`introspectionCallShape`), so the same cases judge either wire.

import { randomBytes } from "node:crypto";
import { stop } from "./case-stop.ts";
import type {
  CapturedLocalTokenValidation,
  ResourceGrant,
  ResourceIntrospectionCall,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  ResourcesFamily,
} from "./families/resources.ts";
import type { ObservedRequest } from "./http.ts";
import { observeRequests, request } from "./http.ts";
import type { PeerAs, PeerCall } from "./peer-as.ts";
import { PEER_INTROSPECTION_PATH, PEER_UNSTORED_INSTANCE, startPeerAs, tokenRef } from "./peer-as.ts";
import { introspectionCallShape } from "./standins/resources-introspection.ts";

/** The configuration a product runs in for the peer: its resource server asks the suite's authorization server. */
export const INTROSPECTION_PEER_CONFIGURATION = "introspectionPeer";

/** What the launcher gives the product, beside the other `PDPP_PEER_<KIND>_URL` values. */
export const INTROSPECTION_PEER_ENV = {
  authorizationServerUrl: "PDPP_PEER_AUTHORIZATION_SERVER_URL",
  clientId: "PDPP_PEER_INTROSPECTION_CLIENT_ID",
  clientSecret: "PDPP_PEER_INTROSPECTION_CLIENT_SECRET",
} as const;

export interface StartedIntrospectionPeer {
  readonly close: () => Promise<void>;
  /** The three values the product's launcher needs, by environment name. The secret belongs to this peer and this run only. */
  readonly environment: Readonly<Record<string, string>>;
  readonly peer: PeerAs;
}

/** Start the peer with a fresh introspection client. The run command calls this once, before the product's `up`. */
export async function startIntrospectionPeer(): Promise<StartedIntrospectionPeer> {
  const introspectionClient = {
    id: `rs-${randomBytes(6).toString("hex")}`,
    secret: randomBytes(24).toString("base64url"),
  };
  const peer = await startPeerAs({ introspectionClient });
  return {
    peer,
    close: peer.close,
    environment: {
      [INTROSPECTION_PEER_ENV.authorizationServerUrl]: peer.address,
      [INTROSPECTION_PEER_ENV.clientId]: introspectionClient.id,
      [INTROSPECTION_PEER_ENV.clientSecret]: introspectionClient.secret,
    },
  };
}

/** One of the suite's reads, as the suite saw it. */
interface Read {
  readonly bearer: string | undefined;
  readonly finishedAt: number;
  readonly inbound: number;
  readonly path: string;
  readonly startedAt: number;
  readonly status: number;
}

export interface PeerBackedIntrospection {
  readonly close: () => void;
  readonly facet: ResourceIntrospectionFacet;
  /** Tell the peer how to answer for a bearer the product (or the suite) issued, and which kind of bearer it is. */
  readonly enroll: (token: string, answer: Record<string, unknown>, label: string, kind: "client" | "owner") => void;
  /** The suite's own reads of the product since the facet opened. */
  readonly reads: () => readonly Read[];
  /** Which kind the suite enrolled each bearer as, by the reference the peer logs. */
  readonly kindOf: (token: string) => "client" | "owner" | undefined;
}

/**
 * The introspection facet of a product whose resource server asks `peer`. `calls` and `requests` come from the two logs;
 * `answer`, `restore` and `revoke` change what the peer says next. Members that need the product's own clock or its own
 * authorization server (`advance`, `holdPositivePair`, a receipt of revocation) are left out, so the cases that need them
 * stay Not run and name the member.
 */
export function introspectionFromPeer(options: { readonly peer: PeerAs; readonly queryBase: string }): PeerBackedIntrospection {
  const { peer, queryBase } = options;
  const reads: Read[] = [];
  const kinds = new Map<string, "client" | "owner">();
  const prefix = new URL(queryBase).href.replace(/\/$/u, "");
  const stopWatching = observeRequests((event: ObservedRequest) => {
    if (!event.url.startsWith(prefix) || event.bearer === undefined || !kinds.has(event.bearer)) {
      return;
    }
    reads.push({
      bearer: event.bearer,
      finishedAt: event.finishedAt,
      inbound: reads.length + 1,
      path: new URL(event.url).pathname,
      startedAt: event.startedAt,
      status: event.status,
    });
  });

  /** The read whose time window holds the call, preferring the one made with the bearer the call asked about. */
  function readOf(call: PeerCall): Read | undefined {
    const inside = reads.filter(({ startedAt, finishedAt }) => call.receivedAt >= startedAt && call.receivedAt <= finishedAt);
    return inside.find(({ bearer }) => bearer !== undefined && tokenRef(bearer) === call.tokenRef) ?? inside[0];
  }

  const endpoint = `${peer.address}${PEER_INTROSPECTION_PATH}`;
  const shaped = (call: PeerCall, read: Read): ResourceIntrospectionCall =>
    introspectionCallShape({
      answer: call.served,
      at: call.receivedAt,
      ...(call.authenticated !== undefined && { authenticated: call.authenticated }),
      inbound: read.inbound,
      // The query is never kept: a bearer sent in it is not recorded.
      request: { method: call.method, url: endpoint, headerNames: call.headerNames },
      ...(call.mediaType !== undefined && { requestMedia: call.mediaType }),
      receivedAt: call.answeredAt,
      sampleExtensions: [],
      status: call.status,
      text: JSON.stringify(call.served),
      tokenMatched: read.bearer !== undefined && tokenRef(read.bearer) === call.tokenRef,
    });

  const unknownBearer = (token: string) =>
    stop.fixture("peer-bearer-enrolled", `A bearer the suite's authorization server peer was told how to answer for (${tokenRef(token)} was not)`);

  const facet: ResourceIntrospectionFacet = {
    advance: () => {
      throw stop.control(
        "resources.introspection.advance",
        "A resource server whose clock the suite can move: a product on its own clock cannot be aged without waiting"
      );
    },
    answer: (token, change, selector) => {
      if (!peer.rescript(token, { change, ...(selector !== undefined && { selector }) })) {
        throw unknownBearer(token);
      }
    },
    calls: () =>
      peer.calls().flatMap((call) => {
        const read = readOf(call);
        return read ? [shaped(call, read)] : [];
      }),
    clientTokenFormat: "opaque",
    issuerMetadata: () => request(peer.address, `${peer.address}/.well-known/oauth-authorization-server`),
    requests: (): readonly ResourceProtectedRequest[] =>
      reads.map(({ inbound, path, startedAt, status }) => ({ at: startedAt, inbound, path, status })),
    restore: (token) => {
      peer.rescript(token, { change: undefined, selector: undefined, drop: undefined, set: undefined, expiresInSeconds: undefined, delayMs: undefined });
    },
    revoke: (grant: ResourceGrant) => {
      if (!peer.rescript(grant.token, { change: "inactive" })) {
        throw unknownBearer(grant.token);
      }
      return Promise.resolve();
    },
    unstoredInstance: PEER_UNSTORED_INSTANCE,
  };

  return {
    facet,
    close: stopWatching,
    enroll: (token, answer, label, kind) => {
      kinds.set(token, kind);
      peer.enroll(token, { answer, label });
    },
    kindOf: (token) => kinds.get(token),
    reads: () => reads,
  };
}

/** The family as it is, with the peer in the product's introspection path: every grant it issues is enrolled at the peer. */
export function withIntrospectionPeer(
  family: ResourcesFamily,
  backed: PeerBackedIntrospection,
  answers: {
    readonly client: (family: ResourcesFamily, grant: ResourceGrant) => Record<string, unknown>;
    readonly owner?: (family: ResourcesFamily) => Record<string, unknown>;
  }
): ResourcesFamily {
  let ownerEnrolled = false;
  // Open properties: the runner puts a proxy around the family, which refuses to hide a fixed one.
  const open = { configurable: true, enumerable: true } as const;
  return Object.create(family, {
    grant: {
      ...open,
      value: async (selection: Parameters<ResourcesFamily["grant"]>[0]) => {
        const granted = await family.grant(selection);
        backed.enroll(granted.token, answers.client(family, granted), `grant-${granted.grantId}`, "client");
        return granted;
      },
    },
    introspection: { ...open, value: backed.facet },
    ownerToken: {
      ...open,
      get() {
        const { ownerToken } = family;
        if (ownerToken !== undefined && !ownerEnrolled && answers.owner) {
          ownerEnrolled = true;
          backed.enroll(ownerToken, answers.owner(family), "owner", "owner");
        }
        return ownerToken;
      },
    },
  }) as ResourcesFamily;
}

/**
 * The record of what a resource server did with a bearer it validated itself, judged from the peer's log: a read in which
 * the peer was never asked is a read decided without the authorization server. The suite states, from what it observes of
 * each read, how the read was dispatched (`dispatchedAs`); a read the peer was asked about is the introspection records' to
 * judge and is left out here.
 */
export function localValidationFromPeer(
  peer: PeerAs,
  samples: readonly {
    readonly dispatchedAs: "client" | "owner" | "refused";
    readonly finishedAt: number;
    readonly kind: "client" | "owner";
    readonly startedAt: number;
    readonly status: number;
  }[]
): NonNullable<CapturedLocalTokenValidation["kinds"]> {
  const calls = peer.calls();
  return samples
    .filter(({ startedAt, finishedAt }) => !calls.some(({ receivedAt }) => receivedAt >= startedAt && receivedAt <= finishedAt))
    .map(({ dispatchedAs, kind, status }) => ({
      dispatchedAs,
      independentlyCorrelated: true,
      returnedKind: kind,
      source: "local-validation" as const,
      status,
    }));
}
