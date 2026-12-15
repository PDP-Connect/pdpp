// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the client self-test hands the cases as observations. The suite plays the authorization server for the client
// under test (the OpenID Foundation's relying-party shape: the suite is the provider, the module drives the client and
// reads what it sent). The lifecycle trace below is read from the suite's own issuer for one session and nothing else:
//
// - the client id, the grants and the registered authentication method are what that issuer registered and issued;
// - every request, with its method, form and answer, is what that issuer logged;
// - sessions at different issuers are never joined, a claim URL is never restated and a digest is never recomputed.
//
// A case that needs a session this module does not run (a public client's, say) finds that facet unobserved and does
// not pass; the record it decides is then not yet tested.

import { type IssuerFixture, type OpenIssuerBoundClient, startIssuerFixture } from "../harness/client-issuer.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { LifecycleWireTrace } from "../harness/lifecycle-wire-trace.ts";
import { peerLifecycleTrace } from "../harness/peer-lifecycle-trace.ts";

/** How the client under test opens its issuer-bound application; the confidential one authenticates as a registered client. */
export type OpenApp = (confidential: boolean) => OpenIssuerBoundClient | undefined;

/** The lifecycle trace of one session, read from what the suite's own issuer registered, issued and received. */
export function lifecycleTraceOf(
  issuer: Pick<IssuerFixture, "issuance" | "lifecyclePath" | "requestLog" | "url">,
  label: string
): LifecycleWireTrace | undefined {
  const requests = issuer.requestLog();
  const issued = requests.find(
    ({ method, path, responseStatus }) =>
      method === "POST" && path === FIXTURE_AS_PATHS.token && responseStatus === 200
  );
  if (issued?.receivedAtMs === undefined) {
    return;
  }
  const { clientId, grantIds, registeredAuthMethod } = issuer.issuance();
  return peerLifecycleTrace({
    clientId,
    clientType: registeredAuthMethod === undefined ? "public" : "confidential",
    grantIds,
    issuedAtMs: issued.receivedAtMs,
    issuer: issuer.url,
    label,
    lifecyclePath: issuer.lifecyclePath,
    requests,
    ...(registeredAuthMethod === undefined ? {} : { registeredAuthMethod }),
  });
}

/**
 * One confidential client session against a suite-run issuer: the application is driven through its ordinary lifecycle
 * action, and the trace is what that issuer logged. Sends nothing a client would not.
 */
export async function peerObservedLifecycleTrace(openApp: OpenApp): Promise<LifecycleWireTrace | null> {
  const label = "confidential";
  const openIssuerBoundClient = openApp(true);
  if (!openIssuerBoundClient) {
    return null;
  }
  const issuer = await startIssuerFixture(label, { erasureReportTrial: true });
  try {
    const app = await openIssuerBoundClient();
    try {
      const { handle } = await app.acquire(issuer.url);
      try {
        await app.reportLifecycle?.(handle);
      } catch {
        // An application that fails its lifecycle action has still sent what its peer received.
      }
    } finally {
      await app.close();
    }
    return lifecycleTraceOf(issuer, label) ?? null;
  } finally {
    await issuer.close();
  }
}
