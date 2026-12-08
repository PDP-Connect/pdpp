// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API (vana-com/uu-api) assessed in the PDPP client role, against the suite's own controlled peer.
//
// UU API is a stateless pass-through: it keeps grants and tokens, never records. The adapter drives the
// running service through its app-facing HTTP route and points a seeded grant at the suite's AS/RS peer
// (docs/targets/uu-api.md). A control UU API cannot supply is a named missing input, never a guess.

import type { TargetAdapter } from "../harness/adapter.ts";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { PeerOutcomeMapping } from "../harness/client-adapter.ts";
import type { HeldDataClient, HeldDataFamily } from "../harness/families/held-data.ts";
import type { LifecycleWireTrace } from "../harness/lifecycle-wire-trace.ts";
import { openUuAccountCase } from "./uu-api-account-authorizer.ts";
import { createUuAppClient } from "./uu-api-app-client.ts";
import type { AccountAuthorizer } from "./uu-api-authorize.ts";
import { createAccountAuthorizer } from "./uu-api-authorize.ts";
import { uuApiDeclarations } from "./uu-api-declarations.ts";
import type { UuApiEnvironment } from "./uu-api-environment.ts";
import { createUuIssuerClient } from "./uu-api-issuer-client.ts";
import { createUuPassThrough } from "./uu-api-pass-through.ts";
import { parseTestCatalog } from "./uu-api-test-catalog.ts";
import { captureUuLifecycleWireTrace } from "./uu-api-wire-driver.ts";

export { fixtureSources } from "./uu-api-account-authorizer.ts";
export { sourceClaimsOf } from "./uu-api-app-client.ts";
export type { UuApiEnvironment, UuApiGrantSeed } from "./uu-api-environment.ts";
export type { PeerIssuedGrant } from "./uu-api-pass-through.ts";
export { decryptUuApiToken, encryptUuApiToken, issueGrantAtPeer } from "./uu-api-pass-through.ts";

const missing = (input: string) => new PreconditionFailed(input);

/**
 * What UU API's record routes answer when the peer answered `peerStatus` (src/server/connect/read-failure.ts,
 * `pdppReadError`): a 4xx that is not a token or grant-ending signal keeps its status. A 401 is settled through the grant
 * lifecycle first, and a 5xx or an ended grant is mapped by what UU API then learns, so no status is claimed for them.
 */
const KEPT_PEER_STATUSES: ReadonlySet<number> = new Set([400, 403, 404, 410, 429]);
const UU_PEER_OUTCOME: PeerOutcomeMapping = {
  status: (peerStatus) => (KEPT_PEER_STATUSES.has(peerStatus) ? peerStatus : undefined),
};

const NO_SYNC =
  "A Stream Sync client: UU API has no sync session (it forwards cursor and changes_since verbatim and stores no copy). The held-data manager is the Vana SDK's, a separate product.";
const NO_COPY =
  "A read-back of what UU API holds per stream: UU API stores no record payload, so no copy exists to read.";
const ACCOUNT_LIMIT =
  "Authorization runs through the suite's Vana Account-shaped peer: UU API pushes its request to the peer, the peer relays the owner's decision from the suite's AS stand-in and signs the handoff UU API verifies, and UU API then discovers and redeems at the stand-in. The authorization request the cases read is the stand-in's copy of what UU API pushed, unchanged. UU API can name only a catalog source, so the cases are handed one catalog source and stream chosen at run time (the stand-in declares it), and explicitly requested fields and supported session terms are passed through to UU API.";

const HELD_DATA_LIMIT =
  "UU API is driven through its app-facing record route against a grant seeded into its disposable database. Status and error code are UU API's own, not the peer's. UU API keeps no record copy, runs no sync session and exposes no clock, so rows that need those controls are Not verified.";

export function createUuApiAdapter(
  environment: UuApiEnvironment
): TargetAdapter & { readonly accountAuthorizer?: AccountAuthorizer } {
  const { accountPeer } = environment;
  const testSources = parseTestCatalog(environment.testCatalogSource);
  const [testSource] = testSources;
  // One authorizer per run: the catalog source it names and the session budget outlive any one client.
  const account = accountPeer
    ? createAccountAuthorizer({
        appKey: environment.appKey,
        baseUrl: environment.baseUrl,
        ...(environment.diagnose ? { diagnose: environment.diagnose } : {}),
        peer: accountPeer,
        ...(environment.loadRegistration ? { loadRegistration: environment.loadRegistration } : {}),
        ...(environment.sharedCatalog ? { shared: environment.sharedCatalog } : {}),
        testSources,
      })
    : undefined;
  const heldData: HeldDataFamily = {
    kind: "heldData",
    limits: account ? [HELD_DATA_LIMIT, ACCOUNT_LIMIT] : [HELD_DATA_LIMIT],
    controls: {},
    async openClient(caseOptions): Promise<HeldDataClient> {
      const accountCase = await openUuAccountCase(environment, account, testSources, caseOptions?.peerClock);
      const { authorizationResultSources, context, entry } = accountCase;
      const app = createUuAppClient(environment);
      const passThrough = createUuPassThrough(environment, app, context, accountCase);
      const readers = createUuIssuerClient(environment.makeTokenDue, app, accountCase, passThrough);
      const { otherApp } = environment;
      return {
        appFacingOutput: app.output,
        authorize: accountCase.authorize,
        ...(accountPeer && account
          ? {
              authorizationBroker: {
                name: "Vana Account",
                exchanges: accountPeer.authorizationExchanges,
                model: accountPeer.model,
              },
            }
          : {}),
        ...(authorizationResultSources && account
          ? {
              authorizationResultSources,
              authorizeSeparateGrants: accountCase.authorizeSeparateGrants,
              openIssuerBoundClient: readers.openIssuerBoundClient,
            }
          : {}),
        coreOperations: passThrough.coreOperations,
        disconnectAtApi: passThrough.disconnectAtApi,
        fixture: context.fixture,
        heldDataPassThrough: passThrough.heldDataPassThrough,
        lifecycleWireTrace: () => captureUuLifecycleWireTrace(environment, context, accountCase, passThrough),
        ...(account && testSource
          ? { openDiscoveredReader: readers.openDiscoveredReader, openRecordReader: readers.openRecordReader }
          : {}),
        ...(account && testSource && entry ? { readerFixture: readers.readerFixture } : {}),
        ...(otherApp
          ? {
              openUngrantedCaller: async () => {
                const other = await otherApp();
                await accountCase.registerSeparateApp(other);
                return passThrough.openCaller(other.appKey);
              },
            }
          : {}),
        ordinaryCopy: () => Promise.reject(missing(NO_COPY)),
        ...(entry ? { selection: entry.selection } : {}),
        ordinaryRead: () => Promise.reject(missing(NO_COPY)),
        readPage: passThrough.readPage,
        readPageInContext: passThrough.readPageInContext,
        ...(account ? { requestLifecycleRecovery: passThrough.requestLifecycleRecovery } : {}),
        // UU API answers its callers with its own envelope. It keeps the peer's status for the errors it passes
        // through, and settles a 401 or a 5xx through the grant lifecycle first.
        surfacesPeerOutcome: UU_PEER_OUTCOME,
        syncAgain: () => Promise.reject(missing(NO_SYNC)),
        syncOnce: () => Promise.reject(missing(NO_SYNC)),
      };
    },
  };
  // The wire groups on this adapter judge the same trace. Reopening for every row spends the app's session limit.
  let lifecycleCapture: Promise<LifecycleWireTrace | null> | undefined;
  async function captureLifecycle(): Promise<LifecycleWireTrace | null> {
    const client = await heldData.openClient();
    try {
      return (await client.lifecycleWireTrace?.()) ?? null;
    } finally {
      await client.fixture.close();
    }
  }
  const declarations = uuApiDeclarations(environment.commit);
  return {
    ...(account ? { accountAuthorizer: account } : {}),
    baseUrl: environment.baseUrl,
    capabilities: {
      incrementalSync: false,
      ownerTokens: false,
      selfExport: false,
      separatedDeployment: false,
      // The live client path can request a single-use grant from its issuer.
      singleUseGrants: account !== undefined,
      views: false,
    },
    ...(declarations && { declarations }),
    families: { heldData },
    issueGrant: () =>
      Promise.reject(missing("Role: UU API is a client; grant issuance is an AS duty out of scope here.")),
    lifecycleWireTrace: () => {
      lifecycleCapture ??= captureLifecycle().then(
        (trace) => {
          if (trace === null) {
            lifecycleCapture = undefined;
          }
          return trace;
        },
        (error: unknown) => {
          lifecycleCapture = undefined;
          throw error;
        }
      );
      return lifecycleCapture;
    },
    ownerToken: () => Promise.reject(missing("Role: UU API is a client; owner tokens are out of scope here.")),
    revokeGrant: () => Promise.reject(missing("Role: UU API is a client; revocation by the AS is out of scope here.")),
    roles: ["client"],
    setup: () => Promise.resolve({ streams: [] }),
    targetId: "vana-uu-api",
    targetVersion: environment.commit,
    teardown: async () => {
      await accountPeer?.close();
    },
  };
}
