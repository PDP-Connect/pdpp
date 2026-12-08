// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult, ClientSelection } from "../harness/client-adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import type { ClientFixtureSource } from "../harness/client-selection.ts";
import { DEFAULT_SOURCES } from "../harness/client-selection.ts";
import type { HeldDataClientOptions } from "../harness/families/held-data.ts";
import type {
  AccountAuthorizer,
  AccountAuthorizerInput,
  AuthorizedResult,
  TestCatalogSource,
} from "./uu-api-authorize.ts";
import { createAccountAuthorizer, FIXTURE_CLIENT_ID } from "./uu-api-authorize.ts";
import type { UuApiEnvironment, UuGrantConnection, UuIssuerContext } from "./uu-api-environment.ts";
import { FIXTURE_STREAM } from "./uu-api-environment.ts";

export const NO_READER =
  "An isolated reader for UU API: a grant for the suite's fixture source reaches UU API only through its Account flow, and UU API accepts a source only when its catalog names it. Set UU_PDPP_TEST_CATALOG_SOURCE (docs/targets/uu-api.md) for UU API and for the suite, with PDPP_ALLOW_LOCAL=true for UU API, to name the suite's fixture source.";
const NO_AUTHORIZE =
  "A Vana Account-shaped peer, or a UU API hook that takes an AS directly: UU API starts a flow with a PAR to a Vana Account origin and trusts the callback only through Account's signed handoff, which the suite's PDPP AS peer does not issue.";

/**
 * The sources the stand-in owner can approve: the suite's own sources, with the catalog's declaration of the same source
 * folded in. The suite's fixture source and UU API's test catalog name one source id, and the owner finds a source by id,
 * so a second entry with that id would never be reached and a request for a catalog stream the suite's source lacks
 * would be refused. The suite's own definition of a stream wins; the catalog adds the streams the suite does not define.
 */
export function fixtureSources(declaration: ClientFixtureSource): readonly ClientFixtureSource[] {
  const own = DEFAULT_SOURCES.find(({ id }) => id === declaration.id);
  if (!own) {
    return [...DEFAULT_SOURCES, declaration];
  }
  const named = new Set(own.streams.map(({ name }) => name));
  const merged = { ...own, streams: [...own.streams, ...declaration.streams.filter(({ name }) => !named.has(name))] };
  return [...DEFAULT_SOURCES.filter(({ id }) => id !== declaration.id), merged];
}

/** One case's Account routing, owner approval, and connection provenance. */
export async function openUuAccountCase(
  environment: UuApiEnvironment,
  account: AccountAuthorizer | undefined,
  testSources: readonly TestCatalogSource[],
  peerClock?: HeldDataClientOptions["peerClock"]
) {
  const { accountPeer } = environment;
  const [testSource, secondSource] = testSources;
  // With an Account peer the stand-in registers the OAuth client UU API pushed (its client id and callback, as it
  // sent them), because UU API redeems the code with them, and declares the one catalog source UU API will be asked
  // for, because UU API refuses a grant for any other.
  // A catalog UU API refuses is not fatal here: only `authorize` needs it, and it names the missing input.
  const entry = await account?.catalog().catch(() => undefined);
  const sources = entry && [
    ...fixtureSources(entry.declaration),
    ...testSources.slice(1).map(
      (source): ClientFixtureSource => ({
        id: source.sourceUri,
        kind: "connector",
        streams: source.streams.map(({ name, fields }) => ({
          fields,
          instanceIds: ["instance-a"],
          name,
          requiredFields: ["id"],
        })),
        version: "1",
      })
    ),
  ];
  const realFixture = await startClientFixture(
    undefined,
    entry ? entry.registration : { clientId: FIXTURE_CLIENT_ID },
    undefined,
    undefined,
    { ...(sources && { sources }), ...(peerClock && { clock: peerClock }) }
  );
  const bindingClientId = environment.loadRegistration ? entry?.registration.clientId : undefined;
  const fixture = account
    ? {
        ...realFixture,
        close: async () => {
          accountPeer?.detach(bindingClientId);
          await realFixture.close();
        },
      }
    : realFixture;
  const context: UuIssuerContext = { fixture, issuer: fixture.url };

  if (entry) {
    attach(context.issuer);
  }

  function attach(issuer: string) {
    accountPeer?.attach({
      ...(bindingClientId === undefined ? {} : { clientId: bindingClientId }),
      fixtureUrl: issuer,
    });
  }

  // UU's PAR carries its app identity. Supply the chosen issuer to the peer for that exchange.
  async function atIssuer<T>(issuer: string, exchange: () => Promise<T>): Promise<T> {
    if (issuer === context.issuer) {
      return await exchange();
    }
    attach(issuer);
    try {
      return await exchange();
    } finally {
      attach(context.issuer);
    }
  }

  async function authorizeAt(issuer: string, selection: ClientSelection): Promise<AuthorizedResult> {
    if (!account) {
      throw new PreconditionFailed(NO_AUTHORIZE);
    }
    return await atIssuer(issuer, () => account.authorize(selection));
  }

  async function completeRecovery(
    issuer: string,
    postRecovery: () => Promise<ClientActionResult>
  ): Promise<AuthorizedResult> {
    if (!(account && accountPeer)) {
      throw new PreconditionFailed(NO_AUTHORIZE);
    }
    const first = accountPeer.recoveries().length;
    return await atIssuer(issuer, async () => {
      const posted = await postRecovery();
      const pushed = accountPeer.recoveries().at(first);
      if (!(posted.ok && pushed)) {
        return { ...posted, ok: false };
      }
      return await account.completeRecovery(pushed.requestUri);
    });
  }

  /** Open a real UU connection, then associate it with the grant the AS independently issued. */
  const authorizeGrant = async (
    { fixture: grantFixture, issuer }: UuIssuerContext,
    selection: ClientSelection
  ): Promise<UuGrantConnection | undefined> => {
    const first = grantFixture.issuedAuthorizations().length;
    const result = await authorizeAt(issuer, selection);
    const issued = grantFixture.issuedAuthorizations().slice(first);
    if (!(result.ok && result.connectionId) || issued.length !== 1 || !issued[0]) {
      return;
    }
    return { connectionId: result.connectionId, grantId: issued[0].grant.grant_id };
  };

  const reapproveNarrower = async (
    readThrough: (grant: UuGrantConnection, stream: string) => Promise<ClientActionResult>
  ) => {
    if (!(entry && account && testSource)) {
      throw new PreconditionFailed(NO_READER);
    }
    const keptStream = FIXTURE_STREAM;
    const removedStream = "other_stream";
    const beforeRecordId = "row-before-reapproval";
    const replacementRecordId = "row-after-reapproval";
    fixture.replaceRecords([
      {
        data: { id: beforeRecordId },
        id: beforeRecordId,
        instance_id: "instance-a",
        sourceId: entry.declaration.id,
        stream: removedStream,
      },
      {
        data: { id: replacementRecordId, title: "Record on the retained stream" },
        id: replacementRecordId,
        instance_id: "instance-a",
        sourceId: entry.declaration.id,
        stream: keptStream,
      },
    ]);
    const kept = { name: keptStream, fields: ["id"] };
    const before = await authorizeGrant(context, {
      ...entry.selection,
      streams: [
        { ...kept, fields: ["id", "title"] },
        { name: removedStream, fields: ["id"] },
      ],
    });
    const beforeRead = before && (await readThrough(before, removedStream));
    const first = fixture.issuedAuthorizations().length;
    const replacement = await authorizeGrant(context, { ...entry.selection, streams: [kept] });
    const replacementGrant = fixture.issuedAuthorizations().at(first)?.grant;
    return {
      beforeGrantId: before?.grantId,
      beforeRead,
      beforeRecordId,
      keptStream,
      removedStream,
      removedAfter: before && (await readThrough(before, removedStream)),
      replacementFields: replacementGrant?.streams.find(({ name }) => name === keptStream)?.fields,
      replacementGrantId: replacement?.grantId,
      replacementRead: replacement && (await readThrough(replacement, keptStream)),
      replacementRecordId,
    };
  };
  const authorizationResultSources =
    entry && secondSource
      ? ([
          {
            instanceId: "instance-a",
            selection: { ...entry.selection, streams: [{ fields: ["id", "title"], name: FIXTURE_STREAM }] },
            sourceId: entry.declaration.id,
            stream: FIXTURE_STREAM,
          },
          {
            instanceId: "instance-a",
            selection: {
              ...entry.selection,
              source: { id: secondSource.sourceUri },
              streams: [{ fields: ["id", "title"], name: FIXTURE_STREAM }],
            },
            sourceId: secondSource.sourceUri,
            stream: FIXTURE_STREAM,
          },
        ] as const)
      : undefined;
  const authorizeSeparateGrants = async () => {
    if (!(account && authorizationResultSources)) {
      throw new PreconditionFailed("Two fixture sources in UU's test catalog.");
    }
    const [first, second] = authorizationResultSources;
    return await account.authorizeMany([
      first.selection,
      { ...second.selection, streams: [{ fields: ["id"], name: "second_stream" }] },
    ]);
  };
  const appConnections = new Map<string, string>();
  const authorize = async (selection: ClientSelection): Promise<ClientActionResult> => {
    const first = context.fixture.issuedAuthorizations().length;
    const result = await authorizeAt(context.issuer, selection);
    if (result.ok && result.connectionId) {
      for (const { grant } of context.fixture.issuedAuthorizations().slice(first)) {
        appConnections.set(grant.grant_id, result.connectionId);
      }
    }
    return result;
  };
  async function registerSeparateApp(other: {
    readonly appKey: string;
    readonly loadRegistration?: AccountAuthorizerInput["loadRegistration"];
  }) {
    if (!(accountPeer && entry && sources && other.loadRegistration)) {
      return;
    }
    const registration = await other.loadRegistration();
    if (registration.clientId === entry.registration.clientId) {
      throw new PreconditionFailed("A distinct client metadata identity for the second UU app.");
    }
    const isolated = await startClientFixture(undefined, registration, undefined, undefined, { sources });
    accountPeer.attach({ clientId: registration.clientId, fixtureUrl: isolated.url });
    try {
      const authorizer = createAccountAuthorizer({
        appKey: other.appKey,
        baseUrl: environment.baseUrl,
        loadRegistration: () => Promise.resolve(registration),
        peer: accountPeer,
        ...(environment.sharedCatalog ? { shared: environment.sharedCatalog } : {}),
        testSources,
      });
      const result = await authorizer.authorize(entry.selection);
      if (!(result.ok && isolated.issuedAuthorizations().length === 1)) {
        throw new PreconditionFailed("A successful grant approval through the second UU app's own client identity.");
      }
    } finally {
      accountPeer.detach(registration.clientId);
      await isolated.close();
    }
  }
  return {
    authorizationResultSources,
    authorize,
    authorizeAt,
    authorizeGrant,
    authorizeSeparateGrants,
    completeRecovery,
    connectionForGrant: (grantId: string) => appConnections.get(grantId),
    context,
    entry,
    reapproveNarrower: entry && testSource ? reapproveNarrower : undefined,
    registerSeparateApp,
    sources,
  };
}

export type UuAccountCase = Awaited<ReturnType<typeof openUuAccountCase>>;
