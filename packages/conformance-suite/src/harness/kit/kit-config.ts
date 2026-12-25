// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The part of a product's `parameters.json` (adapter contract `pdpp-conformance-controls/3`) that the seed and the
// authorization journey read, with the run's private values resolved. The suite sends every request, reads every
// answer and judges. Nothing here answers a question for the product.

import { randomBytes } from "node:crypto";
import { productBoots } from "../case-channel-client.ts";
import { textClass } from "../published-failure.ts";
import { refreshRunSecrets } from "./run-secrets-refresh.ts";
import { CaseRecoveryError } from "../case-lifecycle-fence.ts";
import { stop } from "../case-stop.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { DisclosureTemplate } from "../selection-fixture.ts";
import type { DisclosureDeclaration } from "../families/flip-auth-disclosure.ts";
import type { PageTask } from "../browser/owner-pages.ts";
import type { OwnerSigner } from "../browser/owner-signer.ts";
import type { OwnerViewDeclaration } from "../owner-view-decoder.ts";
import type { SeedExtra } from "../seed/cast-seed.ts";
import { basicCredentials, type ClientProof } from "./client-proof.ts";
import { checkRouteRules } from "./route-rules.ts";
import { type Actor, callRoute, kitFault, type RouteContext, type RouteTemplate } from "./route-template.ts";

/** Adapter contract /3 section 1.6, with round 5's consent and contract document addresses: the only address names. */
/** `streamRecords`: one stream's records served to a bearer, with {stream}. `reviewEntry`: the owner's review of one pending request in the api-approval flow, with {sessionId} (journey/api-approval-entry.ts). */
export const KIT_ADDRESS_NAMES = ["authorizationServer", "resourceServer", "app", "health", "healthBuildHeader", "signIn", "consentEntry", "contractDocument", "reviewEntry", "streamRecords", "ownerDecision"] as const;
export type KitAddressName = (typeof KIT_ADDRESS_NAMES)[number];
/** The base addresses. On a throwaway instance each is a suite-allocated listener; on a hosted one a fixed https origin. */
const BASE_ADDRESS_NAMES: ReadonlySet<string> = new Set(["authorizationServer", "resourceServer", "app"]);

/**
 * Adapter contract /3 section 6.2's 28 route names, the nine round 5 adds (section 1.10), and five owner routes of section
 * 6.2: `grantConsent` (the retained record of what one grant approved), `ownerClientEnd` (the owner ends every grant of
 * one client), `ownerOffer` and `ownerDecommission` (the owner's review of the disposition choice for one grant, and of
 * the grants a decommission would end) and `introspect` (the product's answer to a token question, asked with the
 * owner's credential). No other name is read.
 */
export const KIT_ROUTE_NAMES = [
  "signIn",
  "revealKey",
  "clientRegister",
  "clientTrust",
  "declarationSubmit",
  "declarationDocumentSubmit",
  "declarationRead",
  "eligibility",
  "ingest",
  "ingestDelete",
  "blobUpload",
  "ownerGrants",
  "grantConsent",
  "grantEnd",
  "grantNarrow",
  "grantErase",
  "grantsEnd",
  "streamWithdraw",
  "tokenDisable",
  "securityEnd",
  "clientEnd",
  "ownerClientEnd",
  "introspect",
  "ownerOffer",
  "ownerNarrowOffer",
  "ownerClientOffer",
  "sourceAcceptance",
  "instanceList",
  "ownerSources",
  "ownerDecommission",
  "ownerRevoke",
  "ownerRevokeNoChoice",
  "decommissionConfirm",
  "accountEnd",
  "lifecycleHistory",
  "lifecycleReestablish",
  "lookupTrace",
  "decommission",
  "appAuthorize",
  "appSync",
  "appRead",
  "appHeld",
  "appDisconnect",
  "appLifecycleQuery",
  "appLifecycleReport",
  "appRevoke",
  "appRecover",
  "declarationWithdraw",
  "authorizeRequest",
  "pushedRequest",
  "reviewRead",
  "deviceAuthorization",
  "reviewDecision",
  "recoveryRequest",
  "recoveryReview",
  "recoveryApprove",
  "tokenExchange",
  "instanceRegister",
  "instanceCreate",
  "ownerTokenMint",
  "viewChange",
  "instanceDisconnect",
  "instanceDelete",
] as const;
export type KitRouteName = (typeof KIT_ROUTE_NAMES)[number];

/** The actors of /3 section 4.2, and round 5's two owner-scope actors (section 1.8). */
export const KIT_ACTOR_NAMES = ["owner", "secondOwner", "grantor", "appUser", "operator", "ownerNarrow", "ownerForeign"] as const;
export type KitActorName = (typeof KIT_ACTOR_NAMES)[number];
/** The actors whose credential the suite may mint through `ownerTokenMint` and probe before use (rule K-e). */
const MINTABLE_ACTORS: ReadonlySet<string> = new Set(["ownerNarrow", "ownerForeign"]);

export type AbsentCapabilityName = "packages" | "device-code" | "token-redelivery" | "introspection-cache" | "signed-blobs" | "lifecycle-replica" | "lifecycle-compaction" | "advance-erasure" | "provider-native-source" | "partial-update" | "browser-cross-origin" | "byte-ranges" | "lifecycle-query-limit";

export interface KitIdentity {
  /** A `${NAME}` reference to a bearer the suite sends, or `"mint"` for an owner-scope actor the suite mints. */
  readonly credential?: string;
  readonly login?: string;
  /** `owner` only: the product's bring-up issues a new bearer on every start, so the suite may spoil the one it holds. */
  readonly renewedAtStart?: boolean;
  /** How the suite sends the credential or session later (/3 section 4.2). */
  readonly presentation?: { readonly kind: "bearer" | "cookie" | "header"; readonly name?: string };
  /** A `${NAME}` reference to the secret a `sign-in` page task or the `signIn` route sends. */
  readonly secret?: string;
  /** A `${NAME}` reference to the actor's internal subject, as the product's introspection names it (`subject_id`). */
  readonly subject?: string;
  /** `signer`: the owner signs in on the product's page with the signer the launcher injects (`KitRun.signer`). */
  readonly signIn?: "route" | "page" | "signer";
}

export interface KitClient {
  readonly clientId?: string;
  readonly name: "client" | "client2" | "confidential" | "expiry";
  readonly redirectUris?: readonly string[];
  readonly registration: "preregistered" | "route" | "metadata-document";
  readonly secret?: string;
  readonly type?: "public" | "confidential";
}

/** A client the product registered in one requester identity state (`identityClients`). */
export interface KitIdentityClient {
  readonly clientId: string;
  readonly names?: { readonly binding?: string; readonly registration?: string; readonly statement?: string };
  /** The redirect address the product holds for it; the suite's own listener address when the product holds none. */
  readonly redirectUri?: string;
  /** The logo address the product registered for this client (`logo_uri`), when it holds one (case AS-7). */
  readonly logoUri?: string;
  /** The origin of the approved local copy the product serves this client's logo from, when it has one. */
  readonly proxiedLogoOrigin?: string;
  readonly sources: readonly ("binding" | "registration" | "statement")[];
  readonly trusted: boolean;
}

/**
 * The part of a `/3` parameters document the seed, the journey and the controls read: a typed view of
 * `schema/adapter-parameters-3.schema.json` with nothing added. Intake validates the whole document; `validateKit`
 * refuses again, before anything is sent, every name outside the contract's closed lists.
 */
/** A connection handle, or the handles of the two connections the suite writes for a source of a multi-instance product. */
export type ConnectionAlias = string | { readonly first: string; readonly second: string; /** The connection of `identities.secondOwner` for this source. */ readonly secondOwner?: string };

/** For each access mode, how the wording of a page that states it can start (the kit's `accessModeWords`). */
export interface AccessModeWords {
  readonly continuous?: readonly string[];
  readonly single_use?: readonly string[];
}

/** For each outcome, the words that stand right before the duration on a page that states a retention limit (the kit's `retentionWords`). */
export interface RetentionWords {
  readonly delete?: readonly string[];
  readonly anonymize?: readonly string[];
}

export interface KitParameters {
  readonly introspectionCaller?: { readonly clientId: string; readonly secret: string };
  readonly addresses?: Readonly<Partial<Record<KitAddressName, string>>>;
  readonly authorizationEntry?: {
    readonly flow: "authorization-code" | "pushed-authorization-request" | "device" | "api-approval";
    readonly parameters?: Readonly<Record<string, string>>;
    readonly pkce?: boolean;
  };
  readonly clients?: readonly KitClient[];
  /** Where the owner's final review states what happens to held data, and which wording states which facet (flip:auth). */
  readonly disclosure?: DisclosureDeclaration;
  /** The format of the review the review route's `artifact` return holds. */
  readonly approvalArtifactFormat?: "digest-data-policy-v1" | "versioned-single-review-envelope-v1" | "synthetic-approval-review";
  /** The exact wording the product's final review uses for each held-data facet, in one language (`selectionFixture.disclosureTemplate`). */
  readonly disclosureTemplate?: DisclosureTemplate;
  /**
   * Whether the synthetic client offers deletion inside the client (`selectionFixture.clientOffersDeletion`), as the
   * operator states it independently of any review. Without it the held-data case cannot tell whether the
   * offered-deletion instruction belongs on the final review, and stops naming it.
   */
  readonly clientOffersDeletion?: { readonly offers: boolean; readonly source: string };
  /**
   * Clients the product registered before the run, each in a requester identity state (which name sources the requester
   * has, and whether the product's registry gives it a positive trust signal). A case asks for the client in a state and
   * runs the ordinary request as it; the suite changes none. `names` are the names the product holds for the client.
   */
  readonly identityClients?: readonly KitIdentityClient[];
  readonly identities?: Readonly<Partial<Record<KitActorName, KitIdentity>>>;
  /** What the run's server is: `throwaway` when the launcher starts it for the run and deletes it afterwards. */
  readonly instance?: { readonly kind?: string };
  /** `"single"`: the product serves exactly one owner per server, so a second owner is a second server the launcher starts. */
  readonly ownerSubjects?: "single";
  /** Decoders for owner lifecycle views that are not the built-in shapes; each `url` starts at {as}, {rs} or {app}. */
  readonly ownerLifecycleView?: readonly OwnerViewDeclaration[];
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  /**
   * What the owner's review says about the identifying envelope (Core 4.3-5, 4.3-6), as the product words it. The kit's `show`
   * task captures `envelopeIdentifiers` (the restricted stream's identifier line) and `envelopeStatement`; each pattern is a regular expression the captured
   * text must match. The suite asks for `controlStream` (always granted) and `restrictedStream` with only `restrictedField`.
   */
  readonly envelopeConsent?: {
    readonly controlStream: string;
    readonly controlField: string;
    readonly identifierPatterns: readonly string[];
    readonly restrictedField: string;
    readonly restrictedStream: string;
    readonly statementPatterns: readonly string[];
  };
  readonly pages?: readonly PageTask[];
  /**
   * Where the product's reply to one submitted record (the `ingest` route) says what the producer decided: `outcome` and
   * `flag` are plain paths into the reply, and `accepted`, `duplicate` and `conflict` the values that mean those decisions.
   */
  readonly producerReceipt?: {
    readonly accepted: string;
    readonly conflict: string;
    readonly duplicate: string;
    readonly flag?: string;
    readonly outcome: string;
  };
  /**
   * The profile token kind of the credential one request with several approved details gives (Core 1333), and a protected
   * read, relative to the query base, that this credential may make. The kit's complete list of non-Core token kinds.
   * `otherResource`: another protected resource accepts the kind; this one refuses it on `path`.
   */
  readonly companionToken?: { readonly kind: string; readonly otherResource?: true; readonly path: string };
  /**
   * The deployment's owner-ending interfaces (Core 1576): each interface the owner ends a grant through, the ones the kit's
   * routes drive (`use`), those the product serves elsewhere that no owner chooses on (`separate`), and what pins the list to
   * the product's code (`evidence`, the unit test that fails when a route that ends grants is in neither list).
   */
  readonly ownerEndings?: {
    readonly evidence: { readonly test: string; readonly name: string };
    readonly interfaces: readonly { readonly id: string; readonly kind: "interactive" | "programmatic"; readonly route: string; readonly source: string; readonly component?: string; readonly use: "builtin-programmatic" | "builtin-interactive" | "revoke" | "decommission" | "account" | "not-driven" }[];
    readonly separate: readonly { readonly route: string; readonly source: string; readonly why: string }[];
  };
  /**
   * What the product's operator states about its own HTTP deployment, which no response under test can show (Core 2494):
   * the cross-origin policy its browser clients meet. The browser origin is the kit's `{app}` base.
   */
  readonly operatorHttp?: { readonly browser?: { readonly credentialed: boolean; readonly policyAllowsAnyOrigin: boolean }; readonly retainedRevision?: Readonly<Record<string, unknown>> };
  /** The prefix the product gives the instance ids the suite's passive records open (flip:passive). */
  readonly passive?: { readonly instanceIdPrefix?: string };
  readonly routes?: Readonly<Partial<Record<KitRouteName, RouteTemplate>>>;
  /** Streams and rows the product needs beside the suite's cast; written through `ingest` and read back, never a verdict. */
  /** `foreign`: one record of another source the owner holds, written with that source's own credential (flip:res). */
  readonly seed?: { readonly extra?: SeedExtra; readonly foreign?: { readonly stream: string; readonly id: string; readonly data: Readonly<Record<string, unknown>> } };
  /** The companion Resource Server's view id when the stream metadata names none (AS-13c). */
  readonly clientView?: string;
  /** The product publishes owner views from a source-level list: the submitted selection document lists the stream views there too. */
  readonly sourceLevelViews?: boolean;
  /** A selector for the owner's refusal notice. It is UI evidence, not a wire response. */
  readonly refusalNotice?: string;
  /** A selector for the owner's failed or declined ending region, required for an open command. */
  readonly endingNotice?: string;
  readonly refusalCodeAttribute?: string;
  readonly refusalStageAttribute?: string;
  readonly refusalKindAttribute?: string;
  readonly refusalStatusAttribute?: string;
  /** The words the owner pages use for the requesting client in place of its name ("the app"). */
  readonly requesterWords?: readonly string[];
  /** How the owner pages' wording for each access mode starts, when it is not "Ongoing access" or "One-time access". */
  readonly accessModeWords?: AccessModeWords;
  /** The words with which the owner's deletion confirmation says that the client has duties, when it does not say "must stop using" or "must delete". */
  readonly clientDutyWords?: readonly string[];
  /** For each outcome, the words that stand before the duration in the owner pages' `retention` region. */
  readonly retentionWords?: RetentionWords;
  /** How the wording of the owner pages' `expiresAt` region starts when the access has no end date. */
  readonly noExpiryWords?: readonly string[];
  /** A pattern for the words of the product's 409 stale_review error description when it refuses the owner's proposed term (the product has no code of its own for it). */
  readonly ownerTermRefusal?: string;
  /**
   * The private identifiers a refused minimum must not name that only the kit knows (AS-30): `source`, another source
   * the deployment holds that the request does not name, and `record`, a seeded record key of the fixture source. The
   * suite adds the fixture instance and the undeclared field it seeded itself. With none declared the case stops.
   */
  readonly minimumRefusal?: { readonly source: string; readonly record: string };
  readonly sourceAliases?: Readonly<Record<string, string>>;
  /**
   * The product's handle for the connection the suite writes for a suite source; `${NAME}` names a launcher value. A
   * source the suite writes two connections for (the fixture source of a multi-instance product) may name both.
   */
  readonly connectionAliases?: Readonly<Record<string, ConnectionAlias>>;
  /** Optional features the product does not offer, each with the product's own statement; see `adapter-parameters-3` `absentCapabilities`. */
  readonly absentCapabilities?: Readonly<Partial<Record<AbsentCapabilityName, { readonly source: string }>>>;
  /**
   * The form fields the product's revocation endpoint reads beyond RFC 7009: the owner's keep or delete choice (`disposition`)
   * and the time the client reported it (`reportedAt`, sent as an ISO 8601 time). A case that revokes with a choice or a
   * time sends them under these names; with none declared the case stops naming the field. See `adapter-parameters-3`
   * `revocationExtension`.
   */
  readonly revocationEndpoint?: { readonly url: string; readonly source: string };
  /** The configurations the launcher can build (section 4.1 `builds`). */
  readonly configurations?: { readonly builds: readonly string[] };
  readonly revocationExtension?: { readonly disposition?: string; readonly reportedAt?: string };
  /**
   * What removing a connection through `instanceDisconnect` does to its handle. `restorable` (the default): registering
   * the same handle again puts the connection back. `retires-handle`: the product never accepts that handle again, so a
   * flow that must put the connection back registers a new one instead, and a flow that can only restore the same handle
   * (the owner ending a connection and the next case reading it) is not offered.
   */
  /** The grant-document versions the product's authorization reader supports; see `adapter-parameters-3` `persistedGrantVersions`. */
  readonly persistedGrantVersions?: readonly string[];
  /** The restore paths the product's mechanism detects (Core 1814); see `adapter-parameters-3` `detectedRestorePaths`. */
  readonly detectedRestorePaths?: readonly ("backup" | "stale-replica" | "history-loss" | "database-only")[];
  /** The product's own statement that it keeps one store and runs no replica; see `adapter-parameters-3` `singleStoreNoReplica`. */
  readonly singleStoreNoReplica?: { readonly source: string };
  /**
   * The product's own published record of its authorization-privacy tests (Core 9, AS item 55): the entry points the
   * deployment supports and, for each, the variants the record says were exercised, its timing method and its limits. The
   * suite checks the record against the comparisons it observed itself; see `adapter-parameters-3` `privacyRecord`.
   */
  readonly privacyRecord?: {
    readonly supportedEntryPoints: readonly string[];
    readonly published: readonly {
      readonly entryPoint: string;
      readonly timingMethod: string;
      readonly observationLimits: string;
      readonly variants: readonly ("declaration-acceptance" | "temporal-capability" | "view-availability")[];
      readonly status: "exercised" | "unverified";
    }[];
  };
  readonly instanceRemoval?: "restorable" | "retires-handle";
  /** The product's own statement, with its source, that its resource server resolves tokens in process (adapter-parameters-3). */
  readonly localResourceResolution?: { readonly source: string };
  /** The product keeps sync history with no clock that prunes it (`syncRetention`, adapter-parameters-3). */
  readonly syncRetention?: "unbounded";
  /**
   * The subject the product holds the owner under, as a `${NAME}` launcher value the launcher computed outside the product (for a
   * product that keys the owner by an address, that address). The suite compares the product's own answers about tokens with it.
   */
  readonly internalSubject?: string;
  /** The id the product names request-carried recipient terms with, and where it comes from (case AS-45). */
  readonly recipientTerms?: { readonly id: string; readonly source: string };
  /** Whose state the acceptance of a source's declaration is: the product's own statement (section 4.4). */
  readonly declarationAcceptance?: { readonly scope: "public" | "owner"; readonly source: string };
  /** Requests in which a declaration could be named by URL (`{declarationUrl}`), so the suite can watch for a fetch. */
  readonly declarationPointerProbe?: { readonly source: string; readonly requests: readonly { readonly carrier: string; readonly route: RouteTemplate }[] };
  /** The product retrieves declarations, and its launcher answers `fault declaration-fetch` with what happened (section 4.13). */
  readonly declarationRetrieval?: { readonly source: string };
  /** The product's inventory of client-visible transaction-status channels, from its route registry. */
  readonly privacyStatusChannels?: {
    readonly source: string;
    readonly channels: readonly {
      readonly name: string;
      readonly missingObservationOwner: "target" | "suite";
      /** Sent once per request before the first read, when the channel needs a handle (`{requestUri}` names the request). */
      readonly register?: RouteTemplate;
      /** The client's read of the request's state; names what `register` returned, `{requestUri}` or `{requestHandle}`. */
      readonly poll?: RouteTemplate;
      /** The shortest time the channel allows between two reads of one request. */
      readonly minimumIntervalMs?: number;
    }[];
  };
  /** Order of registering a seeded connection and minting its credential; default "register-first" (section 6.3). */
  readonly connectionSetup?: "register-first" | "mint-first";
}

/** The parameters, the product's own base addresses, and the private values (`${NAME}` by name) of one run. */
export interface KitRun {
  readonly endingInventoryTest?: import("./ending-evidence.ts").EndingInventoryTestRun;
  /** `as`, `rs`: the product's own discovery bases, as the launcher reported them. `callback`: the suite's own client listener, when the kit names a listener CALLBACK. */
  readonly bases: Readonly<Record<string, string>>;
  /** Whether the product stores more than one instance of a source (declaration item `multi-instance`). */
  readonly multiInstance: boolean;
  readonly parameters: KitParameters;
  readonly secrets: Readonly<Record<string, string>>;
  /** The owner's signer, supplied in process by the launcher like `secrets`; never part of the parameters document. */
  readonly signer?: OwnerSigner;
}

/** The one `${NAME}` reference pattern, shared with intake: a name starts with a letter. */
export const REFERENCE_NAME = "[A-Z][A-Z0-9_]*";
const REFERENCE = new RegExp(`^\\$\\{(${REFERENCE_NAME})\\}$`, "u");

/** The kit's confidential client. Each request takes a proof of its own: a signed one is used once. */
export interface ConfidentialClient {
  readonly authenticate: () => ClientProof;
  readonly clientId: string;
  /** The same kind of proof made with a secret or key the product never registered for this client. */
  readonly misauthenticate: () => ClientProof;
}

/**
 * The signed clients the suite published for a run, by authorization server: a run can have a second server of the same
 * kit, and a proof names the server it is for. Their keys exist in this process only.
 */
const signedClients = new WeakMap<KitParameters, Map<string, ConfidentialClient>>();

/** Hold the client the run published with a signing key (`clients` entry `confidential`, registration `metadata-document`). */
export function holdSignedClient(run: KitRun, client: ConfidentialClient): void {
  const held = signedClients.get(run.parameters) ?? new Map<string, ConfidentialClient>();
  signedClients.set(run.parameters, held.set(run.bases.as ?? "", client));
}

/**
 * The kit's confidential client: one that signs its requests when the run published it by metadata document (RFC 7523), else
 * the one the product registered with a secret, sent as RFC 6749 section 2.3.1 has it, both parts form-urlencoded. Undefined
 * when the kit declares no `confidential` client, or the run holds no secret for it yet (the product that registers it
 * has not started with it).
 */
export function heldConfidentialClient(run: KitRun): ConfidentialClient | undefined {
  const signed = signedClients.get(run.parameters)?.get(run.bases.as ?? "");
  if (signed !== undefined) return signed;
  const client = run.parameters.clients?.find(({ name }) => name === "confidential");
  const secret = secretOf(client?.secret, run.secrets);
  if (client?.clientId === undefined || secret === undefined) {
    return undefined;
  }
  const { clientId } = client;
  return {
    clientId,
    authenticate: () => ({ headers: { authorization: basicCredentials(clientId, secret) } }),
    misauthenticate: () => ({ headers: { authorization: basicCredentials(clientId, randomBytes(24).toString("base64url")) } }),
  };
}

/** Resolve a credential reference against the run's private values. */
export function secretOf(reference: string | undefined, secrets: Readonly<Record<string, string>>): string | undefined {
  const name = reference === undefined ? undefined : REFERENCE.exec(reference)?.[1];
  return name === undefined ? undefined : secrets[name];
}

/**
 * The credential each actor sends on a route, from `identities`, and how the suite renews it. An actor that signs in by
 * route (`signIn: "route"`, presented as a bearer) gets its credential from the product's `signIn` route when it has
 * none, and again when the product answers 401: owner credentials expire, and a run is long. The renewed credential
 * only arranges the request; what the product answers to it is still the product's answer.
 */
export function routeContext(run: KitRun, session?: RouteContext["session"]): RouteContext {
  const credentials: Partial<Record<Actor, string>> = {};
  const identities: Readonly<Partial<Record<string, KitIdentity>>> = run.parameters.identities ?? {};
  for (const [actor, identity] of Object.entries(identities)) {
    // Defined whether or not this boot issued the credential yet: a later boot may issue it first, or drop it.
    // Read from the run's private values each time, until a renewal sets it: a product that started again printed new ones.
    let renewed: { value: string; boot: number } | undefined;
    Object.defineProperty(credentials, actor, {
      configurable: true,
      enumerable: true,
      get: () => renewed?.boot === productBoots() ? renewed.value : secretOf(identity?.credential, run.secrets),
      set: (value: string) => {
        renewed = { value, boot: productBoots() };
      },
    });
  }
  const origins = declaredOrigins(run);
  const signIn = run.parameters.routes?.signIn;
  const renew = async (actor: Actor): Promise<boolean> => {
    const identity = identities[actor];
    if (!(signIn && identity?.signIn === "route" && (identity.presentation?.kind ?? "bearer") === "bearer")) return false;
    const secret = secretOf(identity.secret, run.secrets);
    if (identity.login === undefined || secret === undefined) return false;
    const sent = await callRoute(signIn, { ...baseValues(run), actor: { login: identity.login, secret } }, { credentials: {}, origins, secrets: run.secrets });
    const value = sent.returned.session;
    if (sent.reply.status < 200 || sent.reply.status >= 300 || typeof value !== "string" || value === "") return false;
    credentials[actor] = value;
    return true;
  };
  const mintOwnerToken = ownerTokenMinter(run, credentials, origins);
  // A declared cookie credential (or page session) is presented as that cookie when a route is sent as its actor,
  // so a second owner's decision is that owner's own session, not a bearer the product never issued.
  const cookies: Partial<Record<Actor, { cookie: string; origin: string }>> = {};
  for (const [actor, identity] of Object.entries(identities)) {
    const page = (identity as { pageSession?: { name: string; credential: string; at?: string } } | undefined)?.pageSession;
    const name = identity?.presentation?.kind === "cookie" ? identity.presentation.name : page?.name;
    const reference = identity?.presentation?.kind === "cookie" ? identity.credential : page?.credential;
    const at = (page?.at ?? "{app}").replace(/^\{(as|rs|app)\}/u, (whole, base: string) => (run.bases as Record<string, string | undefined>)[base] ?? whole);
    if (!(name && reference && URL.canParse(at))) continue;
    const origin = new URL(at).origin;
    // Boot-aware like `credentials`, and defined even when this boot has issued no session yet: a held context
    // presents the current boot's cookie, a first-issued one appears, and a dropped one disappears.
    Object.defineProperty(cookies, actor, {
      configurable: true,
      enumerable: true,
      get: () => {
        const value = secretOf(reference, run.secrets);
        return value === undefined ? undefined : { cookie: `${name}=${value}`, origin };
      },
    });
  }
  return { credentials, origins, secrets: run.secrets, renew, cookies, ...(mintOwnerToken && { mintOwnerToken }), ...(session && { session }) };
}

/** The mint route asked for the source alone: the members that name one connection are left out, as the token is for the source. */
export function sourceWideMint(mint: RouteTemplate): RouteTemplate {
  return {
    ...mint,
    ...(mint.body !== null && typeof mint.body === "object" && !Array.isArray(mint.body) && {
      body: Object.fromEntries(Object.entries(mint.body).filter(([, member]) => !(typeof member === "string" && /^\{instance(Id)?\??\}$/u.test(member)))),
    }),
  };
}

/**
 * `{ownerToken}`: the owner's credential for the source the request names, minted by the kit's `ownerTokenMint` route with
 * the owner's own credential. The source is the one the values name (`sourceAlias`), else the suite's default source. The
 * token is for the source, not for one connection, so the connection members of the kit's mint body are left out.
 * Undefined when the kit declares no mint route.
 */
function ownerTokenMinter(run: KitRun, credentials: Partial<Record<Actor, string>>, origins: ReadonlySet<string>): RouteContext["mintOwnerToken"] {
  const mint = run.parameters.routes?.ownerTokenMint;
  if (!mint) return undefined;
  const sourceWide = sourceWideMint(mint);
  const kept = new Map<string, Promise<string>>();
  let bootsSeen = productBoots();
  return (values) => {
    // A token minted before the product booted again is dead with that boot.
    if (bootsSeen !== productBoots()) {
      bootsSeen = productBoots();
      kept.clear();
    }
    const sourceAlias = typeof values.sourceAlias === "string" ? values.sourceAlias : defaultOwnerSourceValues(run).sourceAlias;
    const held = kept.get(sourceAlias);
    if (held) return held;
    const minted = (async () => {
      const ask = () => callRoute(sourceWide, { ...baseValues(run), source: DEFAULT_SOURCE, sourceAlias }, { credentials, origins, secrets: run.secrets });
      let sent = await ask();
      // A product that booted again (a stored-state fault, a restore, a moved clock) holds a new owner credential; the run
      // wrote it to the context file. A 401 with a credential that has since changed is asked once more with the current one.
      if (sent.reply.status === 401 && refreshRunSecrets(run, process.env.PDPP_RUN_CONTEXT).length > 0) sent = await ask();
      if (sent.reply.status < 200 || sent.reply.status >= 300 || typeof sent.returned.token !== "string" || sent.returned.token === "") {
        throw stop.control("kit.ownerTokenMint", `an owner credential for the source ${sourceAlias} (the product answered HTTP ${sent.reply.status}${sent.reply.status >= 400 ? ` with ${textClass("a mint response body", sent.reply.text)}` : ""} to the mint route), to send the review route it names as {ownerToken}`,
          new CaseRecoveryError("owner mint", "invalid response", sent.reply.status >= 200 && sent.reply.status < 300 ? undefined : { status: sent.reply.status })
        );
      }
      return sent.returned.token;
    })();
    kept.set(sourceAlias, minted);
    minted.catch(() => kept.delete(sourceAlias));
    return minted;
  };
}

/** The origins of the addresses the product declared (`as`, `rs`, `app`, `peer.*`). The suite sends nothing anywhere else. */
export function declaredOrigins(run: KitRun): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const [name, base] of Object.entries(run.bases)) {
    // `callback` is the suite's own client listener, not an address the product declared.
    if (name === "callback") continue;
    try {
      origins.add(new URL(base).origin);
    } catch {
      // A base that is not an address declares no origin.
    }
  }
  return origins;
}

const DECLARED_START = /^\{(?:as|rs|app)\}/u;
/** /3 `$defs.base`: a listener the suite allocates, or a fixed https origin, with an optional path. */
const BASE_FORM = /^(?:\{listener\.[A-Z][A-Z0-9_]*\}|https:\/\/[^\s/${}]+)(?:\/[^\s${}]*)?$/u;
const PAGE_START = /^\{(?:as|rs|app|request)\}/u;

/**
 * The only parameters a kit may add to an authorization request, beside what the suite always sends. A list of what is
 * allowed, not of what is refused: a parameter outside it (`request`, `request_uri`, `resource`, `claims`, `audience`,
 * `scope` and every other one a server may honour in place of the suite's own) can change what the owner is asked to
 * approve, so a kit may not set it.
 */
export const ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS: ReadonlySet<string> = new Set([
  "acr_values",
  "display",
  "login_hint",
  "max_age",
  "nonce",
  "prompt",
  "ui_locales",
]);

/**
 * Query members of a Core read, and the suite's own read selectors. A kit's owner-read scope may not name one: it is added
 * to the suite's own reads. Intake (`run/intake-3.ts`) and `validateKit` both refuse from this one list (section 6.3).
 */
export const CORE_QUERY_MEMBERS: ReadonlySet<string> = new Set([
  "changes_since",
  "cursor",
  "expand",
  "expand_limit",
  "fields",
  "filter",
  "instance_id",
  "limit",
  "order",
  "since",
  "sort",
  "source",
  "stream",
  "streams",
  "until",
  "view",
]);

/** The only values a scope member may take: names of what the suite itself seeded. */
const SCOPE_VALUES: ReadonlySet<string> = new Set(["{source}", "{sourceAlias}", "{instance}"]);

/**
 * Refuse, before anything is sent, a kit that tries to steer the suite: a reserved authorization parameter, an
 * address or page that does not start at a declared origin, a scope that is not made from what the suite seeded.
 * Every refusal is a stop that names the kit; the product is not judged.
 */
export function validateKit(run: KitRun): void {
  const caller = run.parameters.introspectionCaller;
  if (caller && !(REFERENCE.test(caller.clientId) && REFERENCE.test(caller.secret))) {
    throw kitFault("introspectionCaller", "The machine caller id and secret must each be a launcher credential reference.");
  }
  const { addresses = {}, authorizationEntry, clients = [], connectionAliases = {}, identities = {}, pages = [], ownerReadScope = {}, routes = {} } =
    run.parameters;
  // The contract's lists are closed: a name outside them is never read, so a kit that writes one meant something the suite
  // would silently not do.
  for (const [where, names, list] of [
    ["addresses", Object.keys(addresses), KIT_ADDRESS_NAMES],
    ["routes", Object.keys(routes), KIT_ROUTE_NAMES],
    ["identities", Object.keys(identities), KIT_ACTOR_NAMES],
  ] as const) {
    const unknown = names.find((name) => !(list as readonly string[]).includes(name));
    if (unknown !== undefined) {
      throw kitFault(where, `${where} name "${unknown.slice(0, 40)}", which the contract does not define (it defines ${list.join(", ")}).`);
    }
  }
  if (run.parameters.endingNotice === undefined && pages.some(({ commands }) => commands.some(([action]) => action === "open"))) {
    throw kitFault("endingNotice", 'A page task uses the "open" command, so the kit must name the page\'s failed or declined region.');
  }
  for (const [actor, identity] of Object.entries(identities)) {
    if (identity?.signIn === "signer" && run.signer === undefined) {
      throw kitFault("identities", `identity "${actor}" signs in with an injected signer, and the run carries none.`);
    }
    if (identity?.presentation?.kind === "cookie") {
      const name = identity.presentation.name;
      if (name === undefined || !/^[\w.-]+$/u.test(name)) {
        throw kitFault("identities", `identity "${actor}" is presented as a cookie with no plain cookie name.`);
      }
      // The cookie's value is a credential reference, or the session the product's own sign-in hands back.
      if (!(REFERENCE.test(identity.credential ?? "") || identity.signIn === "route" || identity.signIn === "page")) {
        throw kitFault("identities", `identity "${actor}" is presented as a cookie whose value is neither a \${NAME} credential reference nor a sign-in's session.`);
      }
      if (identity.signIn === "signer") {
        throw kitFault("identities", `identity "${actor}" is presented as a cookie and also signs in with a signer; the suite takes one input, not two.`);
      }
    }
    if (identity?.credential !== "mint") continue;
    if (!MINTABLE_ACTORS.has(actor)) {
      throw kitFault("identities", `identity "${actor}" is minted; only ${[...MINTABLE_ACTORS].join(" and ")} may be, and the suite probes each before use.`);
    }
    if (!routes.ownerTokenMint) {
      throw kitFault("identities", `identity "${actor}" is minted, but the parameters declare no "ownerTokenMint" route.`);
    }
  }
  // A connection alias is a handle, never a credential: it may name launcher values, but not a value used as an
  // identity credential, password/secret, or client secret, and it may not be empty (section 6.4).
  const credentialNames = new Set<string>();
  if (caller) {
    for (const reference of [caller.clientId, caller.secret]) {
      const name = REFERENCE.exec(reference)?.[1];
      if (name !== undefined) credentialNames.add(name);
    }
  }
  for (const identity of Object.values(identities)) {
    for (const reference of [identity?.credential, identity?.secret]) {
      const name = reference === undefined ? undefined : REFERENCE.exec(reference)?.[1];
      if (name !== undefined) credentialNames.add(name);
    }
  }
  for (const client of clients) {
    const name = client.secret === undefined ? undefined : REFERENCE.exec(client.secret)?.[1];
    if (name !== undefined) credentialNames.add(name);
  }
  for (const [source, entry] of Object.entries(connectionAliases).flatMap(([name, value]) =>
    (typeof value === "string" ? [value] : [value.first, value.second, ...(value.secondOwner === undefined ? [] : [value.secondOwner])]).map((alias) => [name, alias] as const)
  )) {
    const alias = entry;
    if (alias === "") {
      throw kitFault("connectionAliases", `connection alias for "${source.slice(0, 40)}" is empty; give the product's handle or omit it.`);
    }
    for (const match of alias.matchAll(new RegExp(`\\$\\{(${REFERENCE_NAME})\\}`, "gu"))) {
      if (credentialNames.has(match[1] as string)) {
        throw kitFault(
          "connectionAliases",
          `connection alias for "${source.slice(0, 40)}" names \${${match[1]}}, a credential value; an alias may name only non-credential launcher values.`
        );
      }
    }
  }
  // Adapter contract D4: a `${NAME}` credential reference is allowed only in an identity's credential or secret and a
  // client's secret. In a route, an address, a page task or an entry parameter it would send a credential somewhere
  // the suite did not choose (another actor's secret on an owner route, a secret in a URL).
  for (const [where, part] of [["routes", routes], ["addresses", addresses], ["pages", pages], ["authorizationEntry", authorizationEntry]] as const) {
    if (JSON.stringify(part ?? null).includes("${")) {
      throw kitFault("template", `${where} name a \${NAME} credential reference; a credential reference belongs only in an identity or a client secret.`);
    }
  }
  for (const name of Object.keys(authorizationEntry?.parameters ?? {})) {
    if (!ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS.has(name)) {
      throw kitFault(
        "authorizationEntry",
        `authorization entry sets "${name.slice(0, 40)}", which a kit may not add to an authorization request (it may set ${[...ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS].join(", ")}).`
      );
    }
  }
  for (const [name, address] of Object.entries(addresses)) {
    if (name === "healthBuildHeader") {
      if (typeof address !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(address)) {
        throw kitFault("origin", "addresses.healthBuildHeader must be an HTTP field name.");
      }
      continue;
    }
    if (BASE_ADDRESS_NAMES.has(name) ? !BASE_FORM.test(address) : !DECLARED_START.test(address)) {
      throw kitFault(
        "origin",
        BASE_ADDRESS_NAMES.has(name)
          ? `address "${name}" is neither a suite-allocated listener ({listener.NAME}) nor a fixed https origin.`
          : `address "${name}" does not start at {as}, {rs} or {app}.`
      );
    }
  }
  for (const [name, route] of Object.entries(routes)) {
    if (!DECLARED_START.test(route.url)) {
      throw kitFault("origin", `route "${name}" does not start at {as}, {rs} or {app}.`);
    }
  }
  for (const view of run.parameters.ownerLifecycleView ?? []) {
    if (!DECLARED_START.test(view.url) || /[?#]/u.test(view.url)) {
      throw kitFault("origin", "an owner lifecycle view does not start at {as}, {rs} or {app}, or carries a query string.");
    }
  }
  for (const page of pages) {
    if (!PAGE_START.test(page.match)) {
      throw kitFault("origin", `page task "${page.task}" does not match from {as}, {rs}, {app} or {request}.`);
    }
    // An address pattern is compared with the page's address; a secret in it would be filled, then compared and shown.
    if (page.match.includes("${")) {
      throw kitFault("origin", `page task "${page.task}" names a secret in its address pattern.`);
    }
  }
  for (const [name, value] of Object.entries(ownerReadScope)) {
    if (!/^[a-z][a-z0-9_]*$/u.test(name) || CORE_QUERY_MEMBERS.has(name) || !SCOPE_VALUES.has(value)) {
      throw kitFault(
        "ownerReadScope",
        `owner-read scope "${name}" is not allowed: a scope member is a plain name that Core does not use, valued {source}, {sourceAlias} or {instance}.`
      );
    }
  }
  // Who sends each flow route and which case values it must carry are the suite's rules, not the kit's.
  checkRouteRules(run.parameters);
}

/**
 * The kit's owner-read scope filled from what the suite seeded. A name whose value is `{instance}` is sent only when the read
 * is about one connection, which is then `instance`. Run `validateKit` first.
 */
export function ownerReadScopeOf(run: KitRun, source: string, sourceAlias: string, instance?: string): Readonly<Record<string, string>> {
  const filled: Readonly<Record<string, string | undefined>> = { "{source}": source, "{instance}": instance };
  return Object.fromEntries(
    Object.entries(run.parameters.ownerReadScope ?? {}).flatMap(([name, value]) => {
      const sent = value in filled ? filled[value] : sourceAlias;
      return sent === undefined ? [] : [[name, sent]];
    })
  );
}

/**
 * The handle of a connection the suite writes for `source` (its first, or its second where the suite writes two): the
 * kit's `connectionAliases` entry with its `${NAME}` values filled in, else the suite's own handle. A plain entry names
 * the first connection only. Undefined when the entry names a value the launcher did not give.
 */
export function connectionOf(run: KitRun, source: string, suiteHandle: string, which: "first" | "second" | "secondOwner" = "first"): string | undefined {
  const entry = run.parameters.connectionAliases?.[source];
  const alias = typeof entry === "string" ? (which === "first" ? entry : undefined) : entry?.[which];
  if (alias === undefined) return suiteHandle;
  let missing = false;
  const handle = alias.replace(new RegExp(`\\$\\{(${REFERENCE_NAME})\\}`, "gu"), (_whole, name: string) => {
    const value = run.secrets[name];
    if (value === undefined || value === "") missing = true;
    return value ?? "";
  });
  return missing || handle.includes("${") ? undefined : handle;
}

/** Write routes name the seeded connection, which can differ from the handle the product serves in its rows. */
export function writeConnectionHandle(
  run: KitRun,
  source: string,
  instanceId: string,
  storedInstances?: readonly string[]
): string {
  const at = storedInstances?.indexOf(instanceId) ?? -1;
  return (at < 0 ? undefined : connectionOf(run, source, instanceId, at === 0 ? "first" : "second")) ?? instanceId;
}

/** The owner's internal subject the kit names by a launcher value, or undefined when it names none or the run holds no value. */
export function internalSubjectOf(run: KitRun): string | undefined {
  const named = run.parameters.internalSubject;
  const match = named === undefined ? null : REFERENCE.exec(named);
  const value = match?.[1] === undefined ? undefined : run.secrets[match[1]];
  return value === undefined || value === "" ? undefined : value;
}

/** The kit's owner lifecycle view decoders with their addresses on the product's bases. Run `validateKit` first. */
export function ownerLifecycleViewsOf(run: KitRun): readonly OwnerViewDeclaration[] {
  const bases = baseValues(run);
  return (run.parameters.ownerLifecycleView ?? []).map((view) => ({
    ...view,
    url: view.url.replace(/^\{(as|rs|app)\}/u, (whole, name: string) => (bases[name] ?? whole).replace(/\/$/u, "")),
  }));
}

/** The lifecycle suite uses its default source, with the alias declared for this kit. */
export function defaultOwnerSourceValues(run: KitRun): { readonly source: string; readonly sourceAlias: string } {
  return { source: DEFAULT_SOURCE, sourceAlias: run.parameters.sourceAliases?.[DEFAULT_SOURCE] ?? DEFAULT_SOURCE };
}

/** The value of every route placeholder that is not about a case: the product's own base addresses. */
export function baseValues(run: KitRun): Readonly<Record<string, string>> {
  return { ...run.bases };
}
