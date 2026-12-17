// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The deployment facts the HTTP cases take from outside the responses under test (`operatorHttpFixture`).
//
// Only facts the launcher configured are given, each from where the deployment states it:
//
//   - `resourceId`: the resource identifier the server is configured with, its origin. The launcher starts it with
//     `server.origin` set to this value, so it is known before any response is read.
//   - `browser`: a loopback origin other than the server's own, and the cross-origin policy the server is built with.
//     Its CORS middleware (`middleware/cors.ts`) allows every origin and no credentials, so the policy is "any
//     origin, not credentialed". The origin is Vana Account's, which the launcher already runs beside the server.
//
// Members the deployment has no configured source for are left out; the case that needs one then stops naming it.
// The captures that need a second HTTP contract or an enabled extension are not supplied: this server serves Core
// 0.1 only and enables no extension.

import type { OperatorHttpFixture } from "@pdpp/conformance-suite";

/** The loopback interface by address, and by the name RFC 6761 section 6.3 reserves for it: Account's page runs at `localhost`. */
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

export interface VanaHttpFacts {
  /** The server's own origin, as configured. */
  readonly baseUrl: string;
  /** Vana Account's origin, when the launcher runs it. */
  readonly browserOrigin?: string | undefined;
  /** A grant retained across a declaration revision, made through the server's own routes. Absent when it cannot be. */
  readonly retainedGrant?: () => Promise<OperatorHttpFixture["retainedGrant"] | undefined>;
}

/** `origin` when it is a loopback http(s) origin other than the server's own, else undefined. */
function separateLoopbackOrigin(candidate: string | undefined, own: string): string | undefined {
  const url = candidate ? URL.parse(candidate) : null;
  if (!(url && (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK.has(url.hostname))) {
    return;
  }
  return url.origin === URL.parse(own)?.origin ? undefined : url.origin;
}

export function vanaOperatorHttpFixture(facts: VanaHttpFacts): () => Promise<OperatorHttpFixture | null> {
  const resourceId = facts.baseUrl.replace(/\/$/u, "");
  const origin = separateLoopbackOrigin(facts.browserOrigin, resourceId);
  const fixture: OperatorHttpFixture = {
    resourceId,
    ...(origin ? { browser: { credentialed: false, origin, policyAllowsAnyOrigin: true } } : {}),
  };
  return async () => {
    const retainedGrant = await facts.retainedGrant?.();
    return retainedGrant ? { ...fixture, retainedGrant } : fixture;
  };
}
