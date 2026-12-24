// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The token family, built by the suite from a product's `parameters.json`, beside the authorization family
// (authorization-from-kit.ts). The suite is the client app: it asks for a grant the way any client does, plays the owner
// in its own browser on the product's pages, and redeems the code itself. The product supplies addresses, the client's
// registration and page tasks. A member the parameters cannot support is left out, so the cases that need it stop with
// the member's name and never reach a verdict.

import type { RevocationInterruption } from "./revocation-interruption.ts";
import { openRecovering } from "../kit/history-recovery.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import { CORE_HTTP_VERSION, PDPP_VERSION_HEADER, request } from "../http.ts";
import type { AuthorizationJourney, OwnerCallbackExpectation } from "../journey/authorization-journey.ts";
import { enterByApi, sessionOfLocation } from "../journey/api-approval-entry.ts";
import { reviewBySession } from "../journey/api-approval-review.ts";
import { productSourceId } from "../journey/api-approval.ts";
import { baseValues, heldConfidentialClient, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, declaredEndpoint } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { OwnerPageRefusal } from "../owner-page-notice.ts";
import type { CompanionAuthorization } from "./authorization.ts";
import { reviewsByRoutes } from "./authorization-from-kit.ts";
import { carries } from "./flip-life-members.ts";
import { ownerErasureConfirmationFromKit, ownerReceiptViewFromKit } from "./flip-owner-evidence.ts";
import { inspectStoredCredentials } from "./token-storage.ts";
import type { TokenLifecycleFamily, TokenOwnerChoice } from "./tokens.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";
const REQUEST_TIMEOUT_MS = 30_000;

export interface KitTokensParts {
  readonly journey: AuthorizationJourney;
  readonly metadataUrl: string;
  readonly entryFlow?: "authorization-code" | "pushed-authorization-request" | "device";
  /** The source and the stream, with the fields, the suite seeded and may ask a grant for. */
  /**
   * `instanceId`: the one instance the grant asks for, named when the product holds more than one. A request that names
   * none leaves the owner to pick among the connected instances, a page the token cases have no task for.
   */
  readonly fixture: {
    readonly fields: readonly string[];
    readonly sourceId: string;
    readonly stream: string;
    readonly instanceId?: string;
    /** A second instance, and one record of the stream that each of the two holds (the first instance's first). */
    readonly other?: { readonly instanceId: string; readonly records: readonly [string, string] };
  };
  readonly queryBase: string;
  /** One request with several details (several-grants-from-kit.ts), when the kit's owner page takes it. */
  readonly companionAuthorization?: CompanionAuthorization;
  /** The owner's ending of one grant, when the product declares a route for it. */
  readonly endGrant?: (grantId: string, disposition: "keep" | "delete") => Promise<void>;
  /** The product's answer to a token question under the owner's credential, when the kit declares an `introspect` route. */
  readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /** The run, when its owner approves by the product's own routes (see authorization-from-kit.ts `reviewsByRoutes`). */
  readonly run?: KitRun;
  /** Makes the product hold the kit's `confidential` client (a start with the `confidentialClient` configuration), once per run. */
  readonly confidentialClient?: () => Promise<void>;
  /** The run's read-only search of the product's state folder (case channel `search-state`), when the run offers a channel. */
  readonly searchState?: Parameters<typeof inspectStoredCredentials>[1];
  /** The run's interruption of a revocation, its restart and its clock, when the run can crash and start the product again. */
  readonly interruption?: RevocationInterruption;
  /** The owner lifecycle fixture, when the run offers a lifecycle deployment (flip-owner-lifecycle.ts). */
  readonly openOwnerLifecycle?: TokenLifecycleFamily["openOwnerLifecycle"];
  /** The same fixture where the run moves the product's clock (http-target ownerLifecycleOpener); dropped here, the movable-clock case stops even on a kit with a clock verb. */
  readonly openOwnerLifecycleMovableClock?: TokenLifecycleFamily["openOwnerLifecycleMovableClock"];
  /** The owner-side controls the kit's routes support (tokens-owner-controls.ts). */
  readonly ownerControls?: Pick<TokenLifecycleFamily, "observeOwnerErasureConfirmation" | "observeOwnerReceiptView" | "ownerIntrospectionScope"> & {
    readonly ownerGrantIds?: (() => Promise<readonly string[] | undefined>) | undefined;
    readonly controls?: Pick<NonNullable<TokenLifecycleFamily["controls"]>, "disableLifecycleToken" | "endGrants"> | undefined;
  };
}

/** The per-family switch: the tokens family comes from the suite, not the kit, when the run says so. */
export function suiteBuildsTokensFamily(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_TOKENS === "suite";
}

const optional = <N extends string, V>(name: N, value: V | undefined) => (value === undefined ? {} : ({ [name]: value } as { [K in N]: V }));

export function tokensFamilyFromKit(parts: KitTokensParts): TokenLifecycleFamily {
  const { journey, fixture, queryBase } = parts;
  const client = journey.client();
  const approve = async (authorizationUrl: string, choice?: TokenOwnerChoice, callback?: OwnerCallbackExpectation): Promise<string | null> => {
    const run = parts.run;
    // An end date the owner's page has no control for is the owner's call on the product's own review route, when that route takes it.
    const endsOnRoute = choice?.expiresAt !== undefined && ownerSetsExpiry(run) && run?.parameters.addresses?.reviewEntry !== undefined;
    if (choice?.expiresAt !== undefined && !reviewsByRoutes(run) && !endsOnRoute) {
      throw stop.control("owner-review.set-expiry", "A page task that sets the grant's expiry on the owner's review");
    }
    if (choice?.approveProcessing !== undefined) {
      throw stop.control("owner-review.approve", "A page task that approves the separate processing detail");
    }
    if (run !== undefined && (endsOnRoute || reviewsByRoutes(run))) return approveByRoutes(run, authorizationUrl, choice?.expiresAt);
    const open = () => journey.openReview(authorizationUrl, undefined, callback);
    const opened = parts.run === undefined ? await open() : await openRecovering(parts.run, open);
    if (opened.outcome.kind === "returned") {
      return opened.arrivalUrl ?? null;
    }
    if (opened.outcome.kind === "stuck") {
      const refusal = await journey.shownRefusal();
      if (refusal !== undefined) {
        throw new OwnerPageRefusal("authorization.review", refusal);
      }
      throw stop.control("owner-review", `The product's own pages did not open the owner's review: ${opened.outcome.reason}`);
    }
    const decided = await journey.decideOpenReview("approve", opened);
    return decided.arrivalUrl ?? null;
  };
  /**
   * The owner's approval on the product's own routes: the client's request is sent (or played) by the shared entry, the
   * review read from the routes and approved with its own revision. The callback is the product's own redirect.
   */
  const approveByRoutes = async (run: KitRun, authorizationUrl: string, expiresAt: string | undefined): Promise<string | null> => {
    const session = await journey.signedInOwner();
    const entered = await enterByApi({
      run,
      request: new Request(authorizationUrl),
      session,
      // The owner's browser opens this address, so the owner's session goes with it, to the session's own origin only.
      direct: (outbound) =>
        fetch(
          new Request(outbound, {
            headers: { accept: "text/html", ...(session !== undefined && new URL(outbound.url).origin === new URL(session.origin).origin && { cookie: session.cookie }) },
            redirect: "manual",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        ),
    });
    const location = entered.response.headers.get("location");
    const sessionId = location === null ? undefined : sessionOfLocation(run, location, authorizationUrl);
    if (sessionId === undefined) {
      if (location !== null && location.startsWith(client.redirectUri)) return new URL(location, authorizationUrl).href;
      const body = await entered.response.json().catch(() => undefined);
      throw new ProductAnswer("authorization.review", { status: entered.response.status, body, request: { method: "GET", url: authorizationUrl } });
    }
    const review = await reviewBySession({ run, sessionId, session, ...(expiresAt !== undefined && { choice: { expiresAt } }) });
    const finished = await review.finish("approve", review.revision);
    if (finished.status >= 300 && finished.status < 400) return finished.headers.get("location");
    if (finished.status >= 200 && finished.status < 300) {
      throw stop.control(
        "routes.reviewDecision.returns.redirectUri",
        "The callback the owner's approval redirects to, in the product's decision answer (parameters.routes.reviewDecision.returns.redirectUri)"
      );
    }
    // No callback came back: the decision route's own answer is the product's, not a missing fixture.
    // Surface it (status and decoded body) so the case is judged on that answer, never on a null callback.
    const body = await finished.clone().json().catch(() => undefined);
    throw new ProductAnswer("authorization.review", {
      status: finished.status,
      body,
      request: { method: "POST", url: authorizationUrl },
    });
  };
  /**
   * The device flow up to the owner's approval on the product's pages; the exchange is left to the case. The grant is
   * named only when the owner's grant list shows exactly one more grant after the approval than before it; otherwise
   * `unnamed` says why.
   */
  const deviceGrant = async (run: KitRun, details: readonly unknown[], clientId: string, choice?: TokenOwnerChoice) => {
    const route = run.parameters.routes?.deviceAuthorization;
    if (!route) return undefined;
    const { returned } = await callRoute(
      route,
      { ...baseValues(run), clientId, authorizationDetails: JSON.stringify(details) },
      routeContext(run)
    );
    const { deviceCode, verificationUri } = returned;
    if (typeof deviceCode !== "string" || typeof verificationUri !== "string") return undefined;
    const listed = () => parts.ownerControls?.ownerGrantIds?.().catch(() => undefined) ?? Promise.resolve(undefined);
    const before = await listed();
    // An end date is the owner's to set on the review route; the device flow has no callback to come back to.
    if (choice?.expiresAt === undefined) await approve(verificationUri);
    else {
      const sessionId = sessionOfLocation(run, verificationUri, verificationUri);
      if (sessionId === undefined) return undefined;
      const review = await reviewBySession({ run, sessionId, session: await journey.signedInOwner(), choice: { expiresAt: choice.expiresAt } });
      await review.finish("approve", review.revision);
    }
    const metadata = await request(run.bases.as ?? "", "/.well-known/oauth-authorization-server");
    const endpoint = (metadata.json as { token_endpoint?: unknown } | undefined)?.token_endpoint;
    if (typeof endpoint !== "string") return undefined;
    const redeem = async () => {
      const reply = await request(endpoint, "", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: clientId, device_code: deviceCode }).toString(),
      });
      return { status: reply.status, body: reply.json };
    };
    const added = before && (await listed())?.filter((id) => !before.includes(id));
    const [grantId] = added?.length === 1 ? added : [];
    if (grantId !== undefined) return { redeem, grantId };
    let unnamed = "the flow names no grant before the exchange, and the owner's grant list could not be read whole";
    if (added) {
      unnamed =
        added.length === 0
          ? "the product creates the grant only at the exchange (the owner's grant list shows no new grant after the approval), so it cannot be ended before the code's first exchange"
          : "the flow names no grant before the exchange, and the owner's grant list showed more than one new grant";
    }
    return { redeem, unnamed };
  };
  const detailOf = (stream: Readonly<Record<string, unknown>>) => ({
    type: DATA_ACCESS,
    // The grant names the source as the product knows it (the kit's `sourceAliases`), as the authorization journey does.
    source: { id: parts.run ? productSourceId(parts.run, fixture.sourceId) : fixture.sourceId },
    purpose_code: PURPOSE_EXPORT,
    access_mode: "continuous",
    streams: [stream],
  });
  return {
    kind: "tokens",
    ...(parts.companionAuthorization && { companionAuthorization: parts.companionAuthorization }),
    limits: [
      "The suite was the client and the owner's approval was played in its own browser on the product's pages; every token request and read is the suite's own.",
    ],
    ...(parts.entryFlow === "authorization-code" && { authorizationEntry: "direct" as const }),
    ...(parts.run?.parameters.routes?.deviceAuthorization && { deviceGrant: (details: readonly unknown[], clientId: string, choice?: TokenOwnerChoice) => deviceGrant(parts.run as KitRun, details, clientId, choice) }),
    ...((parts.endGrant || parts.interruption) && {
      controls: {
        ...(parts.endGrant && { endGrant: parts.endGrant }),
        ...parts.ownerControls?.controls,
        ...(parts.interruption && {
          advanceBriefly: parts.interruption.advanceTo,
          crash: parts.interruption.crash,
          crashAfterNextRevocation: parts.interruption.crashAfterNextRevocation,
          restart: parts.interruption.restart,
        }),
      },
    }),
    ...(parts.interruption && { aroundRevocation: parts.interruption.around }),
    ...(parts.ownerControls?.observeOwnerErasureConfirmation && { observeOwnerErasureConfirmation: parts.ownerControls.observeOwnerErasureConfirmation }),
    ...(parts.ownerControls?.observeOwnerReceiptView && { observeOwnerReceiptView: parts.ownerControls.observeOwnerReceiptView }),
    ...(parts.ownerControls?.ownerIntrospectionScope && { ownerIntrospectionScope: parts.ownerControls.ownerIntrospectionScope }),
    ...(parts.openOwnerLifecycle && { openOwnerLifecycle: parts.openOwnerLifecycle }),
    ...(parts.openOwnerLifecycleMovableClock && { openOwnerLifecycleMovableClock: parts.openOwnerLifecycleMovableClock }),
    // The owner's receipt stage and erasure statements, read from the grant list the kit's decoder describes.
    ...(parts.run && { ...optional("observeOwnerReceiptView", ownerReceiptViewFromKit(parts.run)), ...optional("observeOwnerErasureConfirmation", ownerErasureConfirmationFromKit(parts.run)) }),
    approve,
    ...(parts.run && parts.confidentialClient && confidentialDeclared(parts.run) && { confidentialClient: confidentialClientOf(parts.run, client.redirectUri, parts.confidentialClient) }),
    ...(parts.searchState && { inspectCredentialStorage: (credentials: readonly string[]) => inspectStoredCredentials(credentials, parts.searchState as NonNullable<KitTokensParts["searchState"]>) }),
    client: { id: client.id, redirectUri: client.redirectUri, authentication: "public" },
    // The kit's registered client whose grants end a few real seconds after issuance (parameters.clients[expiry]); the
    // owner's browser returns to the same listener as for every client of the kit.
    ...optional("expiryClient", expiryClientOf(parts.run, client.redirectUri)),
    ...(ownerSetsExpiry(parts.run) && { expiryClientChoice: () => ({ expiresAt: shortGrantEnding() }) }),
    // The kit's second client, held by the hosted client-document URL its grants name as its client id, with the
    // redirect its document lists, so a recovery of its grants can be asked as that client.
    ...optional("otherClient", otherClientOf(journey)),
    introspect:
      parts.introspect ??
      (() => {
        throw stop.control("introspection", "A route that asks the product to introspect a token with the resource server's credential (parameters.routes.introspect)");
      }),
    introspectAsClient: (token) => introspectAsClient(parts, client.id, token),
    // Setup only: the product's own token reply names the grant at the top level; the cases that judge where Core puts it read the reply themselves.
    legacyGrantIdForSetup: ({ grant_id }) => (typeof grant_id === "string" && grant_id !== "" ? grant_id : undefined),
    metadataUrl: parts.metadataUrl,
    ordinaryDetail: detailOf({ name: fixture.stream, fields: [...fixture.fields], ...(fixture.instanceId !== undefined && { instance_ids: [fixture.instanceId] }) }),
    ...(fixture.instanceId !== undefined && fixture.other && {
      detailsApart: [
        detailOf({ name: fixture.stream, fields: [...fixture.fields], instance_ids: [fixture.instanceId], resources: [fixture.other.records[0]] }),
        detailOf({ name: fixture.stream, fields: fixture.fields.slice(0, 2), instance_ids: [fixture.other.instanceId], resources: [fixture.other.records[1]] }),
      ] as const,
    }),
    read: (token) =>
      fetch(`${queryBase}/streams/${encodeURIComponent(fixture.stream)}/records?limit=1`, {
        headers: { authorization: `Bearer ${token}`, [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION },
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
  };
}

/** About 45 s from now, in whole seconds: time to redeem and read once, and a short wait for the ending. */
export const shortGrantEnding = (): string => `${new Date(Date.now() + 45_000).toISOString().slice(0, 19)}Z`;

/** Whether the owner's review of this kit takes the grant's end (`{ownerExpiresAt}`). */
export function ownerSetsExpiry(run: KitRun | undefined): boolean {
  const routes = run?.parameters.routes;
  return [routes?.reviewRead, routes?.reviewDecision].some((route) => route !== undefined && carries(route, "ownerExpiresAt"));
}

function expiryClientOf(run: KitRun | undefined, redirectUri: string): TokenLifecycleFamily["client"] | undefined {
  const registered = run?.parameters.clients?.find((entry) => entry.name === "expiry" && entry.registration === "preregistered");
  return registered?.clientId === undefined ? undefined : { id: registered.clientId, redirectUri, authentication: "public" };
}

/** The second client the journey registered by metadata document (`client2`), as a public client of the family. */
export function otherClientOf(journey: Pick<AuthorizationJourney, "otherClient">): TokenLifecycleFamily["client"] | undefined {
  const other = journey.otherClient();
  return other === undefined ? undefined : { id: other.id, redirectUri: other.redirectUri, authentication: "public" };
}


/**
 * The client's own question: the suite, as the client, posts its token and its client id to the introspection endpoint
 * the product's metadata names. A public client has no secret to send. A refusal is the product's answer.
 */
async function introspectAsClient(
  parts: KitTokensParts,
  clientId: string,
  token: string
): Promise<{ readonly status: number; readonly body: unknown }> {
  const run = parts.run;
  const metadata = parts.journey.issuerBoundMetadata?.();
  if (!run || parts.journey.metadataUrl() !== parts.metadataUrl || !metadata) {
    throw stop.input("issuer-bound-metadata", "An RFC 8414 JSON document for the exact configured issuer.");
  }
  if (typeof metadata.introspection_endpoint !== "string") {
    throw stop.control("introspection_endpoint", "An introspection_endpoint in the authorization server's metadata, for the client's own question");
  }
  const endpoint = declaredEndpoint(metadata.introspection_endpoint, routeContext(run).origins, "introspection_endpoint");
  const reply = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION },
    body: new URLSearchParams({ token, client_id: clientId }).toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: reply.status, body: await reply.json().catch(() => undefined) };
}

const confidentialDeclared = (run: KitRun): boolean => run.parameters.clients?.some(({ name }) => name === "confidential") === true;

/** The kit's confidential client, presented with a proof of its own on each request, once the product holds it. */
function confidentialClientOf(run: KitRun, redirectUri: string, hold: () => Promise<void>): () => Promise<TokenLifecycleFamily["client"]> {
  return async () => {
    await hold();
    const held = heldConfidentialClient(run);
    if (held === undefined) {
      throw stop.control("clients.confidential", "The kit's confidential client and its secret (parameters.clients[confidential]), which the product registers when it starts with the confidentialClient configuration");
    }
    return { id: held.clientId, redirectUri, authentication: "confidential", authenticate: held.authenticate, misauthenticate: held.misauthenticate };
  };
}
