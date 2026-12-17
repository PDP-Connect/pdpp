// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The apps the cases act as, identified the way real Vana apps are: by a client ID metadata document served from
// their own HTTPS address (Core Section 6), not by an entry in the server's own configuration.
//
// Production registers no app (the desktop's derived configuration sets no `pdpp.clients`; see
// unity-surfaces apps/desktop/personal-server/derived-config.mjs, pdppSection). A pre-registered app is configured by
// the operator with settings no real app gets: a grant lifetime (`grantLifetimeSeconds`), an approved-app flag, a name.
// A case that passed with such an app measured the server as an operator configured it for the test, not as it runs.
// So under Account entry, the cases' ordinary apps are published here as documents on the machine's shared document
// host (vana-ps-doc-host.ts) and the server fetches them exactly as it does in production.
//
// What this module does not do: it does not give these apps a grant lifetime, and it does not mark them approved. A
// case that needs either reads the server's real answer for an app without it, and that answer is the result. (Since the
// product's `pdpp.defaultGrantLifetimeSeconds`, that answer for a grant lifetime is the default, 180 days.)
// The one exception is the pair of dedicated expiry clients (`expiryFixture`, `lifecycle_expiry`): they stay registered
// with a short lifetime, because a case whose subject is a grant's expiry cannot be made with an app that never has
// one. Those cases say so in the report; they are not a statement about what a hosted app is given.
// The same holds for the registered `CLIENT_ID` (kept, with its lifetime): it is offered to the cases whose subject is the
// expiry the product assigns when the ordinary app shows none (`lifetimeClientId` in vana-ps-families.ts); with the
// product's default lifetime the ordinary app shows one, so those cases no longer reach for it.

import type { DocumentHost } from "./vana-ps-hosted-identity.ts";
import { openSharedDocumentHostNow } from "./vana-ps-doc-host.ts";

export interface HostedApps {
  /** The app the cases ordinarily act as. */
  readonly clientId: string;
  /** A second, independent app (its own document and its own sector), when the target names one. */
  readonly otherClientId?: string;
  readonly close: () => Promise<void>;
}

export interface HostedAppsWanted {
  readonly redirectUri: string;
  readonly otherRedirectUri?: string;
}

/**
 * Whether the run's apps are hosted documents. They are under Account entry, where a real app's request reaches the
 * server through Account, and only when the launch gave the machine's document host; PDPP_VANA_APPS=registered keeps
 * the pre-registered apps. The direct setup (entry `personal-server`) is never changed.
 */
export function hostedAppsWanted(env: NodeJS.ProcessEnv, account: boolean): boolean {
  return account && Boolean(env.PDPP_VANA_CLIENT_DOCUMENT_TUNNEL) && env.PDPP_VANA_APPS !== "registered";
}

// The ordinary app's document names no identity (no client_name): a request's own client_display is what the owner's
// review shows for it, and the identity cases (AS-7, 5.10-8, 6.1-7) ask for "the client whose registry entry names no
// identity". A document name would be a name from the fetched document and so outrank the request's.
const document = (clientId: string, redirectUris: readonly string[], name?: string) =>
  JSON.stringify({ client_id: clientId, redirect_uris: [...redirectUris], ...(name === undefined ? {} : { client_name: name }) });

/** Publish this run's app documents on the shared host and name their addresses. */
export function publishHostedApps(host: DocumentHost, wanted: HostedAppsWanted): HostedApps {
  const main = host.publish("");
  const mainUrl = `${host.publicOrigin}${main.path}`;
  main.set(document(mainUrl, [wanted.redirectUri]));
  let otherUrl: string | undefined;
  if (wanted.otherRedirectUri) {
    const other = host.publish("");
    otherUrl = `${host.publicOrigin}${other.path}`;
    other.set(document(otherUrl, [wanted.redirectUri, wanted.otherRedirectUri], "Conformance second app"));
  }
  return { clientId: mainUrl, ...(otherUrl ? { otherClientId: otherUrl } : {}), close: () => host.close() };
}

/**
 * The run's hosted apps, or undefined when the run keeps its registered apps. A run that asks for hosted apps and finds
 * no document host answering stops here: it must not measure the registered apps under the hosted name.
 */
export function openHostedApps(env: NodeJS.ProcessEnv, account: boolean, wanted: HostedAppsWanted): HostedApps | undefined {
  if (!hostedAppsWanted(env, account)) return undefined;
  const stateFile = env.PDPP_VANA_CLIENT_DOCUMENT_HOST;
  // No state file named at all: this process was not launched on a machine with a document host, so it runs no case (a
  // tool that only reads the target's declared facts, such as the admissions check, loads it so, with a stand-in tunnel
  // address). A launch that names the state file and finds no host answering still stops below.
  if (!stateFile) return undefined;
  const host = openSharedDocumentHostNow(stateFile);
  if (!host) {
    throw new Error(
      "The run asks for apps identified by a hosted client document, and the machine's document host is not answering. Set PDPP_VANA_APPS=registered to use the registered apps."
    );
  }
  return publishHostedApps(host, wanted);
}
