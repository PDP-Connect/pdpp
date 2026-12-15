// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the client self-test hands the cases as observations. The suite plays the authorization server for the client
// under test (the OpenID Foundation's relying-party shape: the suite is the provider, the module drives the client and
// reads what it sent). So the observations below are read from the suite's own peer, never from the client:
//
// - the lifecycle requests the client sent its issuer, as a `suite-peer-observed` lifecycle trace;
// - the authorization requests the client sent, as synthetic selection exchanges.
//
// A product adapter cannot supply either: the case reads what its peer received. This module is the reference target's
// own reader of its peer, and the departure from the leader's shape is that the cases still ask the target for the
// trace (see the departures list in docs/client-reference-target.md).

import { type IssuerFixture, type OpenIssuerBoundClient, startIssuerFixture } from "../harness/client-issuer.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { AsDecision, ClientEgress, CredentialControl, LifecycleWireTrace } from "../harness/lifecycle-wire-trace.ts";
import { claimsDigest } from "../harness/lifecycle-wire-trace.ts";
import { peerLifecycleTrace } from "../harness/peer-lifecycle-trace.ts";

const ISSUER_CLIENT_ID = "fixture-client";
const SHARED_GRANT = "grant-shared-by-both-issuers";

/** How the client under test opens its issuer-bound application; the confidential one authenticates as a registered client. */
export type OpenApp = (confidential: boolean) => OpenIssuerBoundClient | undefined;

export interface Session {
  readonly confidential: boolean;
  readonly label: string;
}

/** The lifecycle trace of one session, read from what the suite's own issuer received; nothing from the client. */
export function lifecycleTraceOf(
  issuer: Pick<IssuerFixture, "lifecyclePath" | "requestLog" | "url">,
  { confidential, label }: Session
): LifecycleWireTrace | undefined {
  const requests = issuer.requestLog();
    const issued = requests.find(
      ({ method, path, responseStatus }) =>
        method === "POST" && path === FIXTURE_AS_PATHS.token && responseStatus === 200
    );
    if (issued?.receivedAtMs === undefined) {
      return;
    }
    return peerLifecycleTrace({
      clientId: ISSUER_CLIENT_ID,
      clientType: confidential ? "confidential" : "public",
      grantIds: [SHARED_GRANT],
      issuedAtMs: issued.receivedAtMs,
      issuer: issuer.url,
      label,
      lifecyclePath: issuer.lifecyclePath,
      requests,
      ...(confidential ? { registeredAuthMethod: "client_secret_basic" } : {}),
    });
}

/** One client session against a suite-run issuer: the application is driven through its ordinary lifecycle action. */
async function observeSession(openApp: OpenApp, { confidential, label }: Session) {
  const openIssuerBoundClient = openApp(confidential);
  if (!openIssuerBoundClient) {
    return;
  }
  const issuer = await startIssuerFixture(label, { erasureReportTrial: confidential });
  try {
    const app = await openIssuerBoundClient();
    try {
      const { handle } = await app.acquire(issuer.url);
      try {
        await (confidential ? app.reportLifecycle?.(handle) : app.queryLifecycle?.(handle));
      } catch {
        // An application that fails its lifecycle action has still sent what its peer received.
      }
    } finally {
      await app.close();
    }
    return lifecycleTraceOf(issuer, { confidential, label });
  } finally {
    await issuer.close();
  }
}

/**
 * Two sessions, one public and one confidential, as one trace. Each session ran against its own issuer, so every claim is
 * restated against the first session's endpoint, and its digest recomputed, before the cases judge them together.
 */
function joined(traces: readonly LifecycleWireTrace[]): LifecycleWireTrace | null {
  const [first] = traces;
  if (!first?.configuration) {
    return null;
  }
  const { endpoint } = first.configuration;
  const restate = <T extends AsDecision | ClientEgress>(item: T): T => {
    const claims = { ...item.claims, url: endpoint };
    return { ...item, claims, claimsSha256: claimsDigest(claims) };
  };
  const controls: CredentialControl[] = traces.flatMap((trace) => [...trace.controls]);
  return {
    ...first,
    controls,
    decisions: traces.flatMap((trace) => trace.decisions.map(restate)),
    egress: traces.flatMap((trace) => trace.egress.map(restate)),
    provenance: { captureId: "suite-peer-public-and-confidential", origin: "suite-peer-observed" },
  };
}

/** The lifecycle requests this client sent the suite's own authorization server, as a trace. Sends nothing a client would not. */
export async function peerObservedLifecycleTrace(openApp: OpenApp): Promise<LifecycleWireTrace | null> {
  const traces: LifecycleWireTrace[] = [];
  for (const session of [
    { confidential: false, label: "public" },
    { confidential: true, label: "confidential" },
  ] satisfies Session[]) {
    const trace = await observeSession(openApp, session);
    if (trace) {
      traces.push(trace);
    }
  }
  return joined(traces);
}
