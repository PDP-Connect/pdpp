// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionEvidence, Evidence } from "../../report/result.ts";
import type { EvidenceProfileFixture, TargetEvidenceProfileFixture } from "../evidence-profile-fixture.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { PdppResponse } from "../http.ts";
import { requestUrlOnWire } from "../http.ts";
import type { CapturedRequest } from "../http-evidence-shape.ts";
import type { OpenProviderAction } from "../provider-action.ts";
import type { FixtureRecordWrite } from "../record-operator-fixture.ts";
import type { ResourceCollectionTimeline } from "../resource-collection.ts";
import type { ProvenanceClass, ResourceProvenanceProbe } from "../resource-provenance.ts";
import type { ResourceReviewReceipts } from "../resource-review-receipts.ts";
import type { WholeStoreBackup } from "../whole-store-backup.ts";
import type { IntrospectedIssuance } from "../separated-introspection.ts";

/** Selects a fixture exchange without changing its Core query parameters. */
export const RESOURCE_PROBE_HEADER = "x-pdpp-conformance-control";
/** Fixture key whose encoded spelling is itself a different canonical key. */
export const ENCODED_KEY_PROBE = "change-probe/%?# é";
const METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);

const METADATA_ROUTE = /\/\.well-known\/oauth-protected-resource(?:\/|$)/u;
const RECORD_ROUTE = /\/streams\/[^/]+\/records\/[^/]+$/u;
const RECORDS_ROUTE = /\/streams\/[^/]+\/records$/u;
const STREAM_ROUTE = /\/streams\/[^/]+$/u;
const BLOB_ROUTE = /\/blobs\/[^/]+$/u;

function routeShape(path: string): string {
  if (METADATA_ROUTE.test(path)) {
    return "/.well-known/oauth-protected-resource";
  }
  if (RECORD_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)/records/(record)";
  }
  if (RECORDS_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)/records";
  }
  if (STREAM_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)";
  }
  if (path.endsWith("/streams")) {
    return "/(query-base)/streams";
  }
  return BLOB_ROUTE.test(path) ? "/(query-base)/blobs/(blob)" : "/(resource)";
}

/** Project the received exchange onto fields safe to carry in a conformance report. */
export function describeResourceExchange(response: PdppResponse): string {
  const { request: sent } = response.evidence;
  const url = URL.parse(requestUrlOnWire(response.evidence) ?? sent.url);
  const method = METHODS.has(sent.method) ? sent.method : "(other method)";
  const bearer = Object.hasOwn(sent.headers, "authorization");
  const location = response.headers.has("location");
  const body =
    typeof response.json === "object" && response.json !== null && !Array.isArray(response.json) ? response.json : {};
  return `${method} ${routeShape(url?.pathname ?? "")} → HTTP ${response.status}; authorization present: ${bearer}; redirect location present: ${location}; instance selector present: ${url?.searchParams.has("instance_id") ?? false}; explicit fields present: ${url?.searchParams.has("fields") ?? false}; cursor present: ${url?.searchParams.has("cursor") ?? false}; sync token parameter present: ${url?.searchParams.has("changes_since") ?? false}; next cursor present: ${Object.hasOwn(body, "next_cursor")}; next sync token present: ${Object.hasOwn(body, "next_changes_since")}`;
}

/** One stream of an ordinary client selection. The adapter arranges it through normal OAuth review. */
export interface ResourceStreamSelection {
  readonly fields: readonly string[];
  /** Instance handles the owner grants. A grant with `resources` names one. */
  readonly instanceIds: readonly string[];
  readonly name: string;
  /** Whether the request treats the stream as one the owner may decline (`optional`) or must accept whole (`required`). */
  readonly necessity?: "optional" | "required";
  readonly resources?: readonly string[];
  readonly timeRange?: { readonly since?: string; readonly until?: string };
  /** A named view of the stream the AS defines (Core section 5): the request names it instead of listing fields. */
  readonly view?: string;
}

export interface ResourceGrant {
  readonly grantId: string;
  /**
   * The instance handle this grant's client is served for each cast instance the grant covers, when it is
   * not the cast's own handle. Core makes a client's handles pairwise (Core 1429) and serves a client read
   * the grant's handle (Core 439, 2183), while the cast names an instance by the owner's handle. An adapter
   * fills this only from the target's own record of which stored instance each handle names (for example,
   * matching `rs_instance` in the RS-side `pdpp_instance_bindings`, Core 2002), never by position.
   */
  readonly handles?: Readonly<Record<string, string>>;
  /** Captured OAuth token response for this grant, used locally to bind credential exchanges. */
  readonly issuanceCapture?: PdppResponse;
  /** Frozen grant from the target's own issuance response when it exposes one. */
  readonly issuedGrant?: unknown;
  /** What the suite did on the product's own pages to get this grant: tasks run, the pages as shown, where the browser ended. */
  readonly ownerPages?: {
    readonly captures: readonly import("../browser/owner-pages.ts").PageCapture[];
    readonly finalOrigin: string;
    readonly ran: readonly import("../browser/owner-pages.ts").RanTask[];
  };
  /** Bearer for exactly this grant. */
  readonly token: string;
}

/** One synthetic stream the adapter serves, so a case can name records it knows exist. */
export interface ResourceStreamFixture {
  /** Time field and format the stream declares for consent. */
  readonly consentTime?: { readonly field: string; readonly type: "date" | "date-time" };
  /** Current capabilities arranged independently of the owner stream-metadata reply under test. */
  readonly expectedOwnerMetadata?: {
    readonly query: Readonly<Record<string, unknown>>;
    readonly views: readonly unknown[];
    readonly relationships: readonly unknown[];
  };
  readonly fields: readonly string[];
  readonly instanceIds: readonly string[];
  readonly name: string;
  /** Fields whose values are Core `resource_ref` objects, with the stream they point at. */
  readonly references?: Readonly<Record<string, string>>;
  readonly requiredFields: readonly string[];
}

/** A write the adapter performs on its own store, as its operator would. */
export type ResourceWrite =
  | {
      readonly kind: "upsert";
      readonly stream: string;
      readonly instanceId: string;
      readonly id: string;
      readonly data: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "patch";
      readonly stream: string;
      readonly instanceId: string;
      readonly id: string;
      readonly data: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "remove"; readonly stream: string; readonly instanceId: string; readonly id: string };

/** A time-bounded read of one stream: the grant's range and the record ids it must disclose. */
export interface ResourceTimeProbe {
  readonly expected: readonly string[];
  readonly field: string;
  readonly label: string;
  readonly range: { readonly since: string; readonly until: string };
  readonly stream: string;
}

/** A stream under a wide time range: records with a valid time read; each invalid one must read as not found. */
export interface ResourceTimeConstraint {
  readonly field: string;
  readonly invalid: readonly { readonly id: string; readonly why: string }[];
  readonly range: { readonly since: string; readonly until: string };
  readonly stream: string;
  /** Ids an incremental sync under the range must return, when the case checks sync for this stream. */
  readonly synced?: readonly string[];
  readonly valid: string;
}

/**
 * The names the cases use for what the store holds. The adapter declares its own; the cases
 * read every stream, instance, record id and expected order from here, never from a literal.
 * The primary stream has fields `id`, `title`, `body`, `created_at`, `blob_ref` and `folder`,
 * where `created_at` is its consent time and sort field and `folder` references the related stream.
 */
export interface ResourceCast {
  readonly instances: {
    /** An instance no test grant covers. */
    readonly absent: string;
    readonly first: string;
    readonly second: string;
  };
  /** Expected list order of the primary stream across both instances, as `instance/id` handles. */
  readonly orders: {
    /** Descending key order, used when the cursor field is not granted. */
    readonly key: readonly string[];
    /** Descending by `created_at`, invalid and absent values last. */
    readonly time: readonly string[];
  };
  readonly records: {
    /** A key no instance holds. */
    readonly absent: string;
    /** A primary-stream key the writes may add to the first instance. */
    readonly added: string;
    /** In the first instance only; its `blob_ref` points at the fixture blob. */
    readonly blobbed: string;
    /** In the first instance only; the cases delete it. */
    readonly deletable: string;
    /** In the first instance only; `created_at` is a string that is no date-time. */
    readonly invalidTime: string;
    /** In the first instance only; `created_at` is null. */
    readonly nullTime: string;
    /** In the second instance only. */
    readonly secondOnly: string;
    /** Held by both instances under the same key, with different titles (see `titles`). */
    readonly shared: string;
  };
  readonly streams: {
    /** Has two instances, the fields listed above and a consent time. */
    readonly primary: string;
    readonly related: string;
    /** A stream the narrow test grants leave out. */
    readonly unrelated: string;
  };
  readonly time: {
    readonly constrained: readonly ResourceTimeConstraint[];
    readonly probes: readonly ResourceTimeProbe[];
  };
  readonly titles: {
    /** Title of the shared record in the first instance. */
    readonly sharedFirst: string;
    /** Title of the shared record in the second instance. */
    readonly sharedSecond: string;
  };
}

export interface ResourceControls extends FamilyControls {
  /** Change the stored records. Absent means the adapter cannot arrange writes. */
  write: (change: ResourceWrite) => Promise<void>;
}

/**
 * What a cooperating authorization server changes in its introspection answers for one bearer, so a
 * case can see what the resource server does with an answer it cannot arrange through ordinary OAuth.
 */
/** The stored values a co-located facet's change replaced and wrote, each read back from the store. */
export interface StoredChange {
  readonly before: unknown;
  readonly after: unknown;
}

export type IntrospectionAnswerChange =
  /** `active: false` and nothing else. */
  | "inactive"
  /** An absolute-URI `pdpp_token_kind` no Core profile defines. */
  | "kind-unknown"
  /** `pdpp_token_kind` "Client", which is not "client". */
  | "kind-case"
  | "kind-absent"
  | "kind-client"
  /** Replace the subject in an owner answer with the independently provisioned subject in selector. */
  | "owner-subject"
  /** Active and of kind client, without `authorization_details`. */
  | "grant-absent"
  /** The grant without the named stream. */
  | "stream-dropped"
  /** A second binding for the first handle with a different `rs_instance`. */
  | "binding-conflict"
  /** A second binding for the first handle under a different `source_id`. */
  | "binding-cross-source"
  /** No binding for the first handle. */
  | "binding-missing"
  /** Every binding names a storage instance the store does not hold. */
  | "binding-unstored"
  /** Exchange the storage targets of the first two bindings without changing their handles. */
  | "binding-swap"
  | "source-kind"
  | "grant-major"
  | "declaration-revision"
  /** Each stream's `required_fields` is a string, not an array. */
  | "floor-not-array"
  /** Each stream's `required_fields` names a field the stream does not grant. */
  | "floor-not-granted"
  /** No stream's `required_fields` member, or only the named stream's when a selector is given. */
  | "floor-absent"
  /** Each stream's `required_fields` is an empty list: a valid frozen floor that the current declaration does not match. */
  | "floor-emptied"
  | "floor-non-string"
  | "floor-duplicate"
  | "exp-absent"
  /** `exp` five seconds after the answer, on the resource server's clock. */
  | "exp-soon";

/** One call the resource server made to the authorization server's introspection endpoint. Report only its shape. */
export interface ResourceIntrospectionCall {
  readonly active: boolean;
  /** Resource-server clock, in seconds, when the call was made. */
  readonly at: number;
  /** Whether the AS authenticated the RS for this lookup. */
  readonly authenticated?: boolean;
  /** Fixture handle IDs from the decoded answer for local comparisons. Never include values in report evidence. */
  readonly bindingHandles?: readonly string[];
  /** Shape of the decoded answer (captureBodyShape): no body text but closed enums. */
  readonly body: string;
  /** Decoded fixture facts for local comparisons only. Never include their values in reports. */
  readonly context?: {
    readonly grantVersion?: string;
    readonly sourceKind?: string;
    /** Local digest of the authenticated grant with source.kind removed, for a one-input comparison. */
    readonly grantWithoutSourceKindSha256?: string;
    readonly hasGrant: boolean;
    /** Whether all Core client-grant members are absent, as observed on the authenticated reply. */
    readonly grantMembersAbsent?: boolean;
    readonly subject?: string;
    /** Deployment-defined operation vocabulary from the authenticated answer. */
    readonly ownerOperations?: readonly string[];
    /** Exact frozen stream members from the authenticated response, for local comparison only. */
    readonly streamGrants?: readonly unknown[];
    readonly streamNames?: readonly string[];
    readonly declarationVersion?: string;
    /** Canonical digest of the received grant with extensions removed, for local comparison only. */
    readonly coreGrantDigest?: string;
    readonly grantId?: string;
    readonly selectionPreset?: string;
    readonly streamFields?: readonly { readonly name: string; readonly fields: readonly string[] }[];
    /** Fixture extension values for in-process comparison only. Never put them in report evidence. */
    readonly extensions?: Readonly<Record<string, unknown>>;
    readonly bindings: readonly {
      readonly source_id: string;
      readonly stream?: string;
      readonly instance_id: string;
      readonly rs_instance: string;
    }[];
  };
  /** Whole seconds from the call to the answer's `exp`, when it has one. */
  readonly expiresIn?: number;
  /** Local, shape-only observations of the AS's received required_fields arrays. */
  readonly floorProblems?: readonly { readonly stream: string; readonly kind: "non-string" | "duplicate" }[];
  /** Identity of a single held AS answer delivered to multiple correlated requests, compared locally. */
  readonly heldAnswer?: string;
  /** The protected request this call served. */
  readonly inbound: number;
  /** `pdpp_token_kind`, compared exactly: anything other than "client" or "owner" is "other". */
  readonly kind: "client" | "owner" | "other" | "absent";
  /** RS clock when the complete reply arrived. */
  readonly receivedAt?: number;
  /** Method, configured endpoint (never its query) and header names; never a header value. */
  readonly request: CapturedRequest;
  /** Public media type of the request body, when it sent one. */
  readonly requestMedia?: string;
  readonly status: number;
  /** Whether the looked-up token is the bearer from the correlated protected request. */
  readonly tokenMatched?: boolean;
}

/** One protected request the resource server answered. */
export interface ResourceProtectedRequest {
  /** Resource clock in seconds at the protected request. */
  readonly at: number;
  readonly inbound: number;
  /** Local resolution of the bearer on this exact request, observed independently of its HTTP response. */
  readonly localAuthorization?: { readonly active: boolean; readonly expiresIn?: number };
  /** An actual authorization-path trace for an owner request, including grant synthesis if performed. */
  readonly ownerAuthorization?: { readonly clientGrantConstructed: boolean };
  readonly path: string;
  readonly provenance?: ProvenanceClass;
  readonly requestId?: string;
  readonly status: number;
}

/**
 * The resource server's calls to its authorization server, captured at that boundary, with the
 * controls a cooperating deployment offers. Absent means the target cannot supply the capture.
 */
/** Observation of actual local validation and resource-server use, not a deployment topology declaration. */
export interface CapturedLocalTokenValidation {
  readonly kinds?: readonly {
    readonly independentlyCorrelated: boolean;
    readonly returnedKind: "client" | "owner" | "other";
    readonly dispatchedAs: "client" | "owner" | "refused";
    readonly source: "local-validation" | "token-syntax" | "another-source";
    readonly status: number;
  }[];
  readonly lifetime?: {
    readonly independentlyCorrelated: boolean;
    readonly validationStartedAt: number;
    readonly decisionAt: number;
    /** Milliseconds on the same clock; null means the absence of expiry was verified. */
    readonly expiresAt: number | null;
    readonly withinWindowControl: boolean;
    readonly use: "used-original-result" | "refused-expired-result" | "not-established";
    readonly status: number;
  };
}

/** The internal subject id a product answer bound to one grant. */
export interface SubjectBinding {
  /** The request and the shape of the answer, never the id itself. For a store query, the query text too. */
  readonly evidence: string;
  /** The grant id the answer named beside the subject id. */
  readonly grantId: string;
  readonly id: string;
  /** Which product answer supplied it. */
  readonly source: "introspection" | "owner-grant-listing" | "store-query";
}

export interface ResourceIntrospectionFacet {
  /** Move the resource server's clock forward, so cached introspection results age. */
  advance: (seconds: number) => void | Promise<void>;
  /** Change later answers for this bearer. The optional selector names a stream, instance binding, source kind, or replacement grant major. */
  answer: (
    token: string,
    change: IntrospectionAnswerChange,
    selector?: string
  ) => void | StoredChange | Promise<void | StoredChange>;
  /**
   * Point this resource server at the suite-run peer authorization server at `address`, so it asks that server (found by
   * its RFC 8414 metadata) for every introspection answer. Returns the step that undoes the binding. Absent means the target cannot be bound to an external AS.
   */
  readonly bindPeer?: (address: string) => Promise<() => void>;
  calls: () => readonly ResourceIntrospectionCall[];
  /**
   * The product's own answer to the question "what do you say of this token?", asked with the owner's credential. A
   * co-located facet offers it so a case can judge the resolved context (Core AS-9, 8.15-10) without a separated capture.
   */
  readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /**
   * The product's own answers for the owner's token of each source the owner holds (one answer per source), asked as
   * `introspect` asks. Absent when the product serves the owner one source only.
   */
  readonly ownerContexts?: () => Promise<readonly { readonly source: string; readonly status: number; readonly body: unknown }[]>;
  /**
   * The four ordinary grants AS-29 judges, taken through the local-equivalent route on a co-located target: the
   * suite's client twice and the kit's second client (another pairwise sector) on the fixture source, and the
   * suite's client on the kit's second source. Each capture pairs the token response the client received with the
   * product's own answer for that token (`introspect`) and the approval facts the suite arranged. A member is
   * absent when the kit gives no second client, no second source, or no issuance capture for that grant.
   */
  readonly pairwiseCaptures?: () => Promise<{
    readonly client?: IntrospectedIssuance;
    readonly repeatedClient?: IntrospectedIssuance;
    readonly otherClient?: IntrospectedIssuance;
    readonly otherSource?: IntrospectedIssuance;
  }>;
  /**
   * Declared by a co-located facet whose `answer` changes the stored state the resource server resolves in its own
   * process (Core 1957, 2006: "a local equivalent"), so no RS-to-AS call exists to capture. A case then judges the read
   * from the product's HTTP answer alone and does not require a captured call; the facet's `answer` must itself confirm
   * the changed state, and still stops with a typed reason for a change it cannot make.
   */
  readonly localEquivalent?: true;
  /**
   * The outbound internet connections the resource server's process opened, taken from outside that process (a host
   * trace of its connect calls), so a case can observe that no request left the server while it decided client reads.
   * Absent means the target offers no such measurement.
   */
  readonly outbound?: {
    readonly mark: () => Promise<number>;
    readonly since: (mark: number) => Promise<readonly { readonly family: string; readonly address: string; readonly port: number }[]>;
    /** On the traced instance: the two listener ports the suite saw one process hold, with that observation. Undefined otherwise. */
    /** The outbound connections the server's process holds open now, those to the client document host set aside; undefined when the launcher does not say. */
    readonly open?: () => Promise<readonly { readonly family: string; readonly address: string; readonly port: number }[] | undefined>;
    readonly ownListeners?: () => Promise<{ readonly ports: readonly number[]; readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]] } | undefined>;
  };
  readonly clientTokenFormat?: "opaque" | "self-contained-jwt";
  /** Stall the next answer after validation starts, then change later answers to inactive. */
  delayNext?: (token: string, seconds: number) => void | Promise<void>;
  /** Issue an ordinary grant by selecting a preset from the published declaration. */
  readonly grantFromPreset?: (name: string) => Promise<ResourceGrant>;
  /** Hold one computed active AS result for two concurrent requests until the case releases it. */
  holdPositivePair?: (token: string) => Promise<{
    readonly ready: Promise<string | null>;
    readonly release: () => Promise<void>;
  }>;
  /** Capture the issuer's RFC 8414 metadata to bind token and revocation exchanges. */
  issuerMetadata?: () => Promise<PdppResponse>;
  /**
   * A bearer for the primary owner scope authorized for record detail and denied record listing.
   * A fixture may call this operation "record-detail"; Core does not prescribe that label.
   */
  readonly ownerDetailOnlyToken?: string;

  /** Declare false when this deployment omits owner self-export through client query endpoints. */
  readonly ownerSelfExport?: boolean;
  /**
   * Have the cooperating AS attach the supplied unrecognized URI and value to the resolved grant
   * in introspection responses until restored. Capture the decoded value received by the RS.
   */
  readonly presentUnknownExtension?: (token: string, uri: string, value: unknown) => Promise<void> | void;
  /** Publish a revision that replaces the named preset in the real source declaration. */
  readonly publishPreset?: (name: string, streams: readonly ResourceStreamSelection[]) => Promise<void>;
  requests: () => readonly ResourceProtectedRequest[];
  /** Restore the original answer after a case changes a reusable fixture bearer. */
  restore?: (token: string) => void | Promise<void>;
  /** Start the product again so that the access tokens it issues from now on end within about two minutes. */
  readonly shortenTokens?: () => Promise<void>;
  /** Revoke the issued grant at the AS while its signed token is still valid by signature and exp. */
  revoke?: (grant: ResourceGrant) => Promise<void>;
  /** A captured successful revocation exchange for the previously issued grant. */
  revokeWithReceipt?: (grant: ResourceGrant) => Promise<PdppResponse>;
  /** Identity the fixture operator reserved but did not provision in RS storage, used by binding-unstored. */
  readonly unstoredInstance?: string;

  /** Excluded versions from the deployment's supported grant-schema and HTTP-contract sets. */
  readonly unsupportedVersions?: { readonly grantSchema: string; readonly httpContract: string };
  /** Enable the deployment's normal signed blob delivery path in the disposable resource fixture. */
  useSignedBlobDelivery?: () => Promise<void>;
}

/** Witnesses in a disposable owner-query store. Each scoped bearer is supplied by the adapter. */
/** Independent storage identity for a disposable owner-scope witness, never included in evidence. */
export interface OwnerScopeWitness {
  readonly connection: string;
  readonly source: string;
  readonly subject: string;
}

export interface OwnerBlobScopeFixture {
  /** Synthetic owner subject, source, storage connection and permitted operations, independent of the RS reply. */
  readonly authorized: { readonly identity: OwnerScopeWitness; readonly operations: readonly string[] };
  readonly restrictions: readonly {
    readonly dimension: "subject" | "source" | "connection" | "operation";
    readonly token: string;
    readonly identity: OwnerScopeWitness;
    readonly operations: readonly string[];
    /** A record this credential reads, and its connection when that is not the blob's: a connection or source scope reads only its own. */
    readonly control?: { readonly stream: string; readonly id: string; readonly instanceId?: string };
  }[];
}

export interface OwnerQueryFixture {
  /**
   * Make one more owner-credential request through the product's own owner route, so its exchange is recorded in the
   * case. A product that mints an owner credential for a source alone, with no way to name a second subject, supplies
   * it; the case then cites that exchange for a second-subject leg that does not apply.
   */
  readonly ownerSubjectExchange?: () => Promise<unknown>;
  /** The independently read-back related row in the second connection of this source. */
  readonly connectionExpansionId?: string;
  readonly blobScope?: OwnerBlobScopeFixture;
  /**
   * An owner credential holding one instance of the stream only, and the instance it leaves out: the narrower owner session
   * the session-comparison observer reads beside the client's grant. A product that mints an owner credential per connection
   * supplies it; `pageCursor.narrowerScope` is the same thing when the page-cursor matrix is supplied whole.
   */
  readonly sessionScope?: { readonly token: string; readonly excludedInstance: string };
  readonly changeView?: (fields: readonly string[]) => Promise<void>;
  readonly crossSourceReference?: {
    readonly ownerToken: string;
    readonly source: string;
    readonly stream: string;
    readonly id: string;
    readonly instanceId: string;
    readonly localTarget: { readonly stream: string; readonly id: string };
  };
  readonly expansion?: {
    readonly stream: string;
    readonly parent: string;
    readonly many: string;
    readonly one: string;
    readonly structuralOnly: string;
    readonly undeclared: string;
    readonly sameInstance: readonly string[];
    readonly otherInstance: string;
    readonly outsideScope: readonly string[];
  };
  readonly order?: {
    readonly stream: string;
    readonly field: string;
    readonly ascending: readonly string[];
    readonly descending: readonly string[];
    readonly keyOnly?: { readonly stream: string; readonly descending: readonly string[] };
  };
  readonly pageCursor?: {
    /** Two names resolving to the same explicit field set. */
    readonly equivalentView: string;
    /** These owner bearers vary exactly one dimension from the fixture's main owner. */
    readonly otherSubject?: { readonly token: string; readonly visibleId: string };
    readonly narrowerScope: { readonly token: string; readonly excludedInstance: string };
  };
  readonly scope?: {
    readonly stream: string;
    readonly inside: string;
    readonly insideIdentity?: OwnerScopeWitness;
    /** An owner credential holding exactly the inside scope, when the family's owner bearer spans more than it. */
    readonly insideToken?: string;
    readonly outside: readonly {
      readonly boundary: "subject" | "source" | "connection";
      readonly id: string;
      readonly token: string;
      /** The stream this scope's record is read from, when it is not the inside stream (another source has its own). */
      readonly stream?: string;
      readonly identity?: OwnerScopeWitness;
      /** Related record with exactly this scope in the owner expansion fixture. */
      readonly expansionId?: string;
    }[];
  };
  readonly view?: string;
}

export const OWNER_QUERY_FAULTS = [
  "8.L2222b",
  "8.L2235a",
  "8.L2236a",
  "8.L2236b",
  "8.L2241a",
  "8.L2241b",
  "8.L2243a",
  "8.L2243b",
  "8.L2243c",
  "8.L2245a",
  "8.L2251c",
  "8.L2253b",
  "8.L2257a",
  "8.L2259b",
  "8.L2259c",
  "8.L2415a",
  "RS-22d",
] as const;

export type OwnerQueryFault = (typeof OWNER_QUERY_FAULTS)[number];

/** A later revision of the same fixture source, with a different time field on its primary stream. */
export interface ResourceTimeRevision {
  readonly field: string;
  readonly version: string;
}

/** Open only when the fixture can exercise the target's storage redirect with independent verification. */
export type SignedBlobIntrospectionFacet = ResourceIntrospectionFacet & {
  readonly signedBlobStorage?: import("../signed-resource-storage.ts").SignedResourceStorage;
};

export interface ResourceSyncHistory {
  readonly advance: (seconds: number) => void | Promise<void>;
  /** Complete owner-accessible stream and row inventory, read independently of the sync endpoint. */
  readonly inventory: readonly {
    readonly stream: string;
    readonly records: readonly { readonly id: string; readonly instanceId: string }[];
    readonly disposable: {
      readonly id: string;
      readonly instanceId: string;
      readonly data: Readonly<Record<string, unknown>>;
    };
  }[];
  /** Prune the baseline it names, leaving the checkpoint's identity and context checks intact. */
  readonly loseHistory: (checkpoint: string) => void | Promise<void>;
  readonly now: () => number;
  readonly retentionSeconds: number;
  /**
   * The operator's whole-store backup and restore of a throwaway deployment. When present, a case loses history by
   * restoring a copy taken before the checkpoints it later presents (Core 315, 2599) instead of pruning one baseline.
   */
  readonly wholeStore?: WholeStoreBackup;
}

export type ResourceFailureKind =
  | "legacy-authorization"
  | "field-lookup"
  | "unsafe-projection"
  | "expired-checkpoint"
  | "internal-fault"
  | "invalid-stored-time";

export type ResourceFailureTrace =
  | { readonly kind: "legacy-authorization"; readonly unsupportedShape: boolean }
  | { readonly kind: "field-lookup"; readonly schemaLookups: number; readonly recordLookups: number }
  | { readonly kind: "unsafe-projection"; readonly withheldRequiredContext: boolean }
  | { readonly kind: "expired-checkpoint"; readonly expired: boolean }
  | { readonly kind: "internal-fault"; readonly storageFault: boolean }
  | {
      readonly kind: "invalid-stored-time";
      /** Only fixture identifiers; compare locally and omit values from report evidence. */
      readonly reports: readonly { readonly stream: string; readonly id: string; readonly field: string }[];
    };

export const MIXED_EXISTING_FIELD = "body";
export const MIXED_INVENTED_FIELD = "outside_fixture_field";

export type ResourceFailureFault =
  | "8.L2419a"
  | "8.L2420b"
  | "RS-32b"
  | "8.L2427a"
  | "8.L2430a"
  | "8.L2431a"
  | "8.L2431b"
  | "8.L2432a"
  | "7.10-3";

/** A disposable target with a trace keyed by the ordinary read's HTTP Request-Id. */
export interface ResourceFailureProbe extends ResourcesFamily {
  readonly close: () => Promise<void>;
  /** Retire an issued sync horizon while keeping enough information to recognize its expiry. */
  readonly expireCheckpoint?: (checkpoint: string) => Promise<boolean>;
  /** Arrange a failure of the next real record-store read. */
  readonly failNextRecordLookup?: () => Promise<void>;
  /** Install an unsupported persisted state for the issued bearer, without changing the request. */
  readonly installLegacyAuthorization?: (grant: ResourceGrant) => Promise<void>;
  readonly projectionMeaning?: { readonly value: string; readonly context: string };
  /** Independent fixture declaration of fields that must be served together to preserve meaning. */
  /** Change only whether the probe field exists in the live declaration, preserving issued grants. */
  readonly setLookupField?: (present: boolean) => Promise<void>;
  readonly traceFor: (requestId: string) => Promise<ResourceFailureTrace | null>;
}

export type ResourceProcessingRequest = (
  streams: readonly ResourceStreamSelection[],
  permission: string
) => Promise<PdppResponse>;

/**
 * A second server run by a different owner, for a deployment that serves exactly one owner per server. It is a separate
 * throwaway server with its own owner credential and its own records; the first server's owner has no part in it.
 */
export interface OtherOwnerServer {
  /** Absolute URL the other server's Core endpoint paths extend (no trailing slash). */
  readonly queryBase: string;
  /** An owner bearer the other server issued to its own owner. */
  readonly ownerToken: string;
  /** A stream in which the other owner's own read lists records. */
  readonly stream: string;
  /** Stops the second server. The case that opened it calls this when it is done. */
  readonly close?: () => Promise<void>;
}

/**
 * One throwaway server that serves two owners, for a deployment whose servers hold several people's stores. Each owner has
 * an own credential and one record, in the same stream, that only that owner wrote.
 */
export interface SharedOwnerServer {
  /** Absolute URL the server's Core endpoint paths extend (no trailing slash). */
  readonly queryBase: string;
  readonly stream: string;
  /** For each owner, the bearer the server issued to them and the record that only they wrote. */
  readonly owners: readonly [SharedServerOwner, SharedServerOwner];
  /** Stops the server. The case that opened it calls this when it is done. */
  readonly close?: () => Promise<void>;
}

export interface SharedServerOwner {
  readonly ownerToken: string;
  readonly recordId: string;
}

export interface ResourcesFamily extends ConformanceFamily<"resources", ResourceControls> {
  /** Independently configured issuer inventory, or an explicit dynamic issuer policy. */
  readonly authorizationServerInventory?: readonly string[] | "not-enumerable";
  /**
   * Restore the seeded fixture and refresh expiring owner credentials before a case runs. A case that abandons
   * an expired attempt can use this boundary before starting a new one.
   */
  readonly beforeCase?: () => Promise<void>;
  /**
   * What the case that just ended still owes the store, when it changed something every other family depends on (an owner's
   * connection it ended). Undefined when nothing is owed. The runner does the work before any other case starts.
   */
  readonly afterCase?: () => (() => Promise<void>) | undefined;
  /** Read completed, redacted local-validation observations. It never makes a request or uses a credential. */
  readonly capturedLocalTokenValidation?: () => Promise<CapturedLocalTokenValidation | null>;
  /** What the store holds, as the adapter declares it. */
  readonly fixture: {
    readonly blobs: readonly {
      /** The exact bytes the store holds for this blob: the witness a blob fetch is compared with. */
      readonly bytes?: Uint8Array;
      readonly id: string;
      readonly instanceId: string;
      /** Seeded record that references this blob. */
      readonly recordId: string;
      readonly contentType: string;
    }[];
    readonly cast: ResourceCast;
    /** Positive detail-read control that independently declares its evidence type. */
    readonly evidenceProfile?: { readonly type: string };
    /** Complete implemented evidence-type inventory, read independently of any sampled resource response. */
    readonly evidenceTypeInventory?: {
      readonly types: readonly string[];
      readonly source: string;
      readonly sha256: string;
    };
    /** Synthetic private subject identifier independently configured at the introspection issuer. */
    readonly internalSubjectId?: string;
    /** The subject the owner bearer's records belong to at this store, which the peer authorization server's owner answers name. */
    readonly ownerSubjectId?: string;
    readonly sourceId: string;
    /** The product's own name for `sourceId` when the kit maps it (`sourceAliases`); the id the product's own answers carry. */
    readonly productSourceId?: string;
    /** The name the kit gives the first cast instance (`connectionAliases`), when the rows carry another handle for it. */
    readonly firstInstanceAlias?: string;
    readonly ownerQuery?: OwnerQueryFixture;
    /** Independently seeded record keys that the owner bearer may export from each stream. */
    readonly ownerExportRecords?: Readonly<Record<string, readonly string[]>>;
    /** Complete, independently arranged owner-authorized instance handles for each sampled stream. */
    readonly ownerAuthorizedInstances?: Readonly<Record<string, readonly string[]>>;
    /** Complete set of stream names in the owner bearer’s fixture store, when arranged independently. */
    readonly ownerStreams?: readonly string[];
    /** Streams declared but empty at seed time that a later fixture may write to, so the owner listing may also name them. */
    readonly ownerStreamsWrittenLater?: readonly string[];
    /**
     * The instances this store really holds, when it holds fewer than the cast names (a server with one
     * instance per source holds only `cast.instances.first`). Absent means every instance in the cast.
     */
    readonly storedInstances?: readonly string[];
    readonly streams: readonly ResourceStreamFixture[];
  };
  /** Issue a client grant through ordinary OAuth review and return its bearer. */
  grant: (streams: readonly ResourceStreamSelection[]) => Promise<ResourceGrant>;
  /** The RS-to-AS introspection capture, when the deployment can record it. */
  readonly introspection?: ResourceIntrospectionFacet;
  /** Use the profile's normal producer path and independently read the disposable fixture's owner surface.
   * Return null unless that path accepted the initial insert and received a valid same-key write with different data.
   * Bind both owner reads to that fixture identity; never return text, keys, or credentials.
   */
  readonly observeAppendOnlyConflict?: () => Promise<{
    readonly producerReportedConflict: boolean;
    readonly ownerBefore: boolean | null;
    readonly ownerAfter: boolean | null;
    /** Redacted exchanges from the producer write and the independent owner surface. */
    readonly exchanges?: {
      readonly producer?: Evidence;
      readonly ownerBefore?: Evidence;
      readonly ownerAfter?: Evidence;
    };
  } | null>;
  /** Open an isolated collection producer and clock against the target's ordinary resource URLs. */
  readonly openCollectionTimeline?: () => Promise<{
    readonly family: ResourcesFamily;
    readonly timeline: ResourceCollectionTimeline;
    readonly close: () => Promise<void>;
  }>;
  /** Open the same deployment immediately before and after enabling a second HTTP contract. */
  readonly openContractChange?: () => Promise<{
    readonly family: ResourcesFamily;
    readonly secondContract: string;
    readonly enable: () => Promise<void>;
    readonly close: () => Promise<void>;
  }>;
  /**
   * Provision the target's evidence profile or the pinned conformance profile
   * through a deployed producer, ordinary grants and independent key setup.
   * A family without this hook is sampled for ordinary no-evidence delivery.
   */
  readonly openEvidenceProfile?: () => Promise<EvidenceProfileFixture | TargetEvidenceProfileFixture>;
  /**
   * The kit's declaration answers that this deployment implements extensions of its own, so the measured deployment is
   * one with extensions active. Its published metadata, not this answer, names them.
   */
  readonly implementsExtensions?: true;
  /**
   * Provision the requested disposable configuration through normal deployment controls.
   * The complete installed profile set comes from the operator's inventory, independent of resource metadata.
   */
  readonly openExtensionDeployment?: (configuration: "core-only" | "registered-evidence") => Promise<{
    readonly family: ResourcesFamily;
    readonly installedProfiles: readonly string[];
    /** Exercise the actual authorization request with a separately named processing permission. */
    readonly requestProcessingPermission?: ResourceProcessingRequest;
    readonly close: () => Promise<void>;
  }>;
  /**
   * A real target must provide a disposable operator control for the requested failure kind and
   * a trace correlated with an ordinary read. Lookup probes
   * capture actual current-schema and record-store accesses. The invalid-time probe observes
   * the operator's diagnostic sink; a present trace with reported=false records a complete capture.
   */
  readonly openFailureProbe?: (kind: ResourceFailureKind) => Promise<ResourceFailureProbe>;
  /**
   * Publish a current declaration without the named stream (`true`), or the full declaration again (`false`), through
   * the deployment's ordinary declaration route, preserving issued grants and stored records. Return the stream names
   * the product reports as retained for the source, or null when it did not accept the change. With it a case can
   * show from exchanges that an outside-field refusal comes before the source-schema lookup.
   */
  readonly withdrawStream?: (stream: string, withdrawn: boolean) => Promise<readonly string[] | null>;
  /**
   * End one of the owner's connections through the deployment's own owner route and return its answer. Offer it only
   * on a disposable deployment, with an `afterCase` that puts the connection back.
   */
  readonly disconnectOwnerInstance?: (instanceId: string) => Promise<PdppResponse>;
  /**
   * Called by a case just before the owner deletes a record the shared cast needs: the target may take a copy of its
   * store, which its `afterCase` puts back. A product may never take an owner-deleted record again.
   */
  readonly beforeOwnerDelete?: () => Promise<void>;
  /** True when `disconnectOwnerInstance` leaves no stored connection. Otherwise it may only stop the connection and keep its records. */
  readonly ownerRemovalDeletes?: boolean;
  /**
   * The sources this deployment serves, each with a path under `queryBase` that names that source and that a client
   * must authenticate to read. Read through the deployment's ordinary routes; nothing here is a control. The case asks
   * for each path without a token and reads the challenge, so it decides from what the product serves: a deployment
   * with one resource identifier answers every source with the same metadata document.
   */
  readonly servedSourceProbes?: () => Promise<
    readonly { readonly sourceId: string; readonly path: string; readonly query?: Readonly<Record<string, string>> }[]
  >;
  /** Open the complete configured inventory of independently reachable protected sources in one deployment. */
  readonly openProtectedSources?: () => Promise<{
    readonly sources: readonly ResourcesFamily[];
    readonly close: () => Promise<void>;
  }>;
  /**
   * Submit a declaration document as given to the operator's admission route and report the AS's decision with the
   * request it sent. Used to show that the AS refuses an unrecognized semantics or source kind (Core 278, 1112).
   */
  readonly submitDeclarationDocument?: (
    document: Readonly<Record<string, unknown>>
  ) => Promise<import("../adapter.ts").DeclarationOutcome | null>;
  /** Provision independently configured source classification and producer stream semantics. */
  readonly openProvenanceProbe?: () => Promise<ResourceProvenanceProbe>;
  /** A provider profile binding with independent data and action authorization. */
  readonly openProviderAction?: OpenProviderAction;
  /** Open isolated records, credentials and query state for one case that may change them. */
  readonly openRecordReads?: () => Promise<{ readonly family: ResourcesFamily; close: () => Promise<void> }>;
  /**
   * Open controls for an isolated, separated deployment. The ordinary resource URLs and bearers on
   * this family must exercise the configured issuer over HTTP and support client detail reads. Owner
   * probes additionally need owner self-export and a seeded body that the client grant does not allow.
   * Provision tokens that remain active across the 61-second cache-aging steps, and use comparable AS
   * and RS clocks for the expiry probes. Capture every AS lookup attributable
   * to each protected request, with the actual AS authentication and presented-token match, RS
   * send/receive times, decoded context, and protected response. Mutate only the cooperating AS's
   * replies, and keep the resource store available for independent controls.
   */
  readonly openSeparatedResources?: (options?: {
    readonly signedBlobRedirect?: true;
  }) => Promise<SignedBlobIntrospectionFacet>;
  /**
   * The operator's whole-store backup and restore of a throwaway deployment, from the run's own stop, copy and start. A case
   * that needs to lose history (an expired checkpoint, Core 315 and 2599) restores a copy taken before the checkpoint when the
   * target offers no isolated horizon clock (`openSyncHistory`).
   */
  readonly wholeStoreBackup?: WholeStoreBackup;
  /** Open independently inventoried resources with an isolated horizon-retention clock and loss control. */
  readonly openSyncHistory?: () => Promise<ResourceSyncHistory>;
  /**
   * Declared by a deployment that serves one subject per server: its owner is the one subject, and no route adds a
   * second to a running server. With `openOtherOwnerServer` it lets the suite judge owner isolation across two servers.
   */
  readonly ownerSubjects?: "single";
  /**
   * For a co-located single-subject deployment: a second throwaway server run by a different owner, offered only when
   * the product's own introspection shows that owner's credential is unknown here and names a different subject.
   * Null when no such server can be offered.
   */
  readonly openOtherOwnerServer?: () => Promise<OtherOwnerServer | null>;
  /**
   * For a deployment that serves several owners on one server: a throwaway server with two of them, each with an own
   * record. It lets the suite judge owner isolation inside one server. Null when no such server can be offered.
   */
  readonly openSharedOwnerServer?: () => Promise<SharedOwnerServer | null>;
  /** Owner bearer for this store, when the adapter issues one. */
  readonly ownerToken?: string;
  /**
   * The owner bearer in use now, for a product that issues a new one on every start: a case may change its stored kind for
   * good, since the start that follows the change replaces it. The case asks again to see that it was replaced.
   */
  readonly renewedOwnerToken?: () => string | undefined;
  /**
   * Query members the product needs on every owner-token read, such as the connector the owner's records belong to.
   * Added to a request that carries the owner token; a member the case sets itself wins.
   */
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  /**
   * The owner's own list of the client grants held for this store (the deployment's ordinary owner route), read with
   * `ownerToken`. `idsOf` reads the grant identifiers from that route's JSON body and returns undefined for a body that
   * is not the list. A case that must show an owner read made no grant compares the list before and after the read.
   */
  readonly ownerGrantList?: {
    readonly idsOf: (body: unknown) => readonly string[] | undefined;
    readonly url: string;
  };
  /**
   * Complete inventory of profile token kinds implemented by this resource, independently of its advertised metadata.
   * An empty array states that the resource has only Core token kinds. Each profile probe uses a valid, authorized
   * fixture bearer and a protected, read-only path relative to queryBase.
   */
  readonly profileTokenKindProbes?: readonly {
    readonly kind: string;
    /** Another protected resource of the deployment accepts the kind; this resource refuses the valid credential (403). */
    readonly otherResource?: true;
    readonly path: string;
    /** The bearer, or how the run obtains one; undefined when this deployment gave none. */
    readonly token: string | (() => Promise<string | undefined>);
  }[];
  /** An ordinary protected endpoint for testing the authentication challenge. */
  readonly protectedUrl: string;
  /**
   * For a co-located deployment, which has no separated fixture: issue an ordinary grant by selecting a preset from the
   * published declaration. Same duty as the introspection facet's `grantFromPreset`; the facet's is used when present.
   */
  readonly grantFromPreset?: (name: string) => Promise<ResourceGrant>;
  /**
   * For a co-located deployment: publish a revision that replaces the named preset in the real source declaration,
   * through the operator's normal registration path. Same duty as the facet's `publishPreset`.
   */
  readonly publishPreset?: (name: string, streams: readonly ResourceStreamSelection[]) => Promise<void>;
  /**
   * Publish a current declaration, through the operator's normal registration path and preserving the source identity and
   * its records, under which the primary stream declares one relationship to the related stream and lists it under
   * `query.expand`. Returns the relation's name, or null when the product did not accept the declaration. The family
   * restores the boot declaration before each later case.
   */
  readonly declareExpansion?: () => Promise<{ readonly relation: string } | null>;
  /** Publish a new declaration through the operator's normal registration path, preserving the source identity and its records. */
  readonly publishTimeRevision?: (revision: ResourceTimeRevision) => Promise<void>;
  /** Absolute URL the Core endpoint paths extend, as the adapter declares it (no trailing slash). */
  readonly queryBase: string;
  /** Select and confirm Core HTTP 0.1 for ordinary probes on a server that also serves another contract. */
  readonly requireCoreVersion?: true;
  /** Resource identifier, used to derive the RFC 9728 metadata location. */
  readonly resource: string;
  /** Explicit topology evidence for Core-conditioned rows when the separated probe is unavailable. */
  readonly resourceTopology?: "separated" | "co-located";
  /**
   * Independently observed advertised continuation lifetime for this sync fixture, in milliseconds.
   * Omit when it is not advertised or independently configured. A 410 alone is not a lifetime observation.
   */
  readonly resumedSyncCursorLifetimeMs?: number;
  /** Independent, already captured scoped controls. This cannot initiate a request. */
  readonly reviewReceipts?: ResourceReviewReceipts;
  /**
   * The internal subject id the product bound to this issued grant, read from a product answer: the owner-authenticated
   * introspection of the grant's token first, then the owner grant listing, and only last a read-only query of the
   * product's own store (the query and its result go in `evidence`; nothing is written). It returns the id together
   * with the grant it was read for, so the suite can check the binding before it counts the id's absence from client
   * reads. Undefined when no source yields the id.
   */
  readonly subjectIdForGrant?: (grant: ResourceGrant) => Promise<SubjectBinding | undefined>;
  /**
   * Submit one exact RECORD envelope through the target's producer interface. Return the
   * captured response, including refusals. In particular, do not derive key from data or
   * use the fixture's storage write control to bypass producer admission.
   */
  readonly submitRecord?: (instanceId: string, record: FixtureRecordWrite) => Promise<PdppResponse>;
}

/**
 * Values only the error-table probes send (Core 8.L2418a, 8.L2429a, 8.L2422a). A stand-in fault matches these, so it
 * changes that one refusal and leaves every other case's request as the stand-in served it.
 */
export const UNHELD_RECORD_PROBE_ID = "pdpp-unheld-probe";
export const UNISSUED_TOKEN_PROBE = "pdpp-not-issued-token";
export const SYNC_LATE_INSERT_TITLE = "synthetic write after page one";

export const RESOURCE_SCOPE_PROBE_LIMITS = { perStream: "96", fanIn: "97", unrestricted: "98" } as const;

export const FIELD_ORDER_PROBE_LIMIT = "93";
export const SPARSE_LIST_PROBE_LIMIT = "94";

export type ResourceFault =
  | "8.L2212a"
  | "4.7-14a"
  | "4.7-14b"
  | "4.7-14c"
  | "8.L2416a"
  | "8.L2416b"
  | "8.L2420a"
  | "7-1398-6"
  | "7-1398-7"
  | "7-1403-6"
  | "owner-filters-not-offered"
  | "owner-range-filters-advertised-not-served"
  | "owner-expansions-not-offered"
  | OwnerQueryFault
  | "8.L1957a"
  | "8.3-1"
  | "8.L2006b"
  | "8.L2006c"
  | "8.L1957b"
  | "8.L2018a"
  | "8.1-4"
  | "8.L1959a"
  | "8.3-19"
  | "8.L1958a-owner"
  | "8.L1958a-list"
  | "8.L1961a"
  | "8.L2016e"
  | "8.L2002d"
  | "8.3-7"
  | "8.3-17b"
  | "8.L2014b"
  | "8.3-12"
  | "8.3-13"
  | "8.3-14"
  | "8.3-15"
  | "8.L2255a"
  | "leak-insert-on-extra-sync-page"
  | "omit-insert-from-next-sync"
  | "8.L2255d"
  | "8.L2255e"
  | "8.L2255f"
  | "8.L2249a"
  | "8.L2245e"
  | "sync-sorts-by-key-before-instance"
  | "8.L2255b"
  | "RS-1"
  | "RS-2a"
  | "RS-5b"
  | "RS-6"
  | "RS-9a"
  | "RS-10"
  | "RS-11a"
  | "8.L2384a"
  | "8.L2414a"
  | "8.L2418a"
  | "8.L2422a"
  | "8.L2429a"
  | "8.L2434b"
  | "8.L2500a"
  | "8.L2482a"
  | "8.L2482c"
  | "8.L2482e"
  | "8.L2498c"
  | "8.L2417a"
  | "8.L2417b"
  | "8.L2417c"
  | "8.L2442e"
  | "8.L2484c"
  | "8.L2367a"
  | "8.L2369a"
  | "8.L2380a"
  | "8.L2384b"
  | "RS-14"
  | "RS-15a"
  | "RS-16a"
  | "RS-22a"
  | "8.L2071a"
  | "8.L2107a"
  | "RS-23a"
  | "RS-23e"
  | "RS-26a"
  | "RS-30c"
  | "RS-31a"
  | "RS-32a"
  | "RS-33a"
  | "RS-7b"
  | "RS-8"
  | "RS-20c"
  | "RS-21a"
  | "8.16-8"
  | "RS-12b"
  | "RS-13"
  | "RS-18a"
  | "4.4-14"
  | "8.L2245b"
  | "8.L2245h"
  | "8.L2251a"
  | "8.L2336a"
  | "8.13-6"
  | "RS-20a"
  | "8.L2036a"
  | "8.L2036b"
  | "8.L2036c"
  | "8.L2038a"
  | "8.L2044a"
  | "8.L2045a"
  | "advertise-unimplemented-profile-kind"
  | "8.L2046a"
  | "4.6-5b"
  | "8.L2047a"
  | "8.L2052a"
  | "8.L2054a"
  | "8.L2107b"
  | "8.3-2b"
  | "8.L2224a"
  | "8.L2225a"
  | "8.L2223c"
  | "RS-31b"
  | "RS-22b"
  | "8.L2218a"
  | "8.L2218b"
  | "8.10-1"
  | "8.L2179a"
  | "empty-client-freshness"
  | "8.L2179b"
  | "8.L2179c"
  | "8.L2179d"
  | "8.L2183a"
  | "8.L2185a"
  | "8.L2193a"
  | "8.10-10"
  | "8.L2195a"
  | "8.10-5"
  | "8.10-6"
  | "8.L2195d"
  | "8.L2195e"
  | "8.L2048a"
  | "RS-16b"
  | "8.L2187a"
  | "8.L2197a"
  | "RS-25b"
  | "RS-25c"
  | "8.2-1"
  | "RS-27a"
  | "RS-27b"
  | "8.L2038b"
  | "metadata-lists-every-source"
  | "8.L2056a"
  | "8.L2060c"
  | "8.L2060d"
  | "S12-extensions-2"
  | "8.17-8"
  | "RS-11b"
  | "S12-extensions-1"
  | "RS-17"
  | "serves-unknown-kind-labelled-unknown"
  | "serves-unknown-kind-without-decision-record"
  | "RS-25e"
  | "8.L2197b"
  | "8.L2232c"
  | "8.L2334a"
  | "8.L2334b"
  | "8.L2345c"
  | "owner-delete-success-without-removal"
  | "single-instance-delete-success-without-removal"
  | "8.L2356b"
  | "8.L2359a"
  | "8.L2368a"
  | "7-1402-8";
export type ResourceStandIn = StandInFamily<ResourcesFamily, ResourceControls, ResourceFault> & {
  close: () => Promise<void>;
};
export const RESOURCE_FAULTS = [
  "8.L2212a",
  "4.7-14a",
  "4.7-14b",
  "4.7-14c",
  "8.L2416a",
  "8.L2416b",
  "8.L2420a",
  "7-1398-6",
  "7-1398-7",
  "7-1403-6",
  ...OWNER_QUERY_FAULTS,
  "owner-filters-not-offered",
  "owner-range-filters-advertised-not-served",
  "owner-expansions-not-offered",
  "8.L1957a",
  "8.3-1",
  "8.L2006b",
  "8.L2006c",
  "8.L1957b",
  "8.L2018a",
  "8.1-4",
  "8.L1959a",
  "8.3-19",
  "8.L1958a-owner",
  "8.L1958a-list",
  "8.L1961a",
  "8.L2016e",
  "8.L2002d",
  "8.3-7",
  "8.3-17b",
  "8.L2014b",
  "8.3-12",
  "8.3-13",
  "8.3-14",
  "8.3-15",
  "8.L2255a",
  "leak-insert-on-extra-sync-page",
  "omit-insert-from-next-sync",
  "8.L2255d",
  "8.L2255e",
  "8.L2255f",
  "8.L2249a",
  "8.L2245e",
  "sync-sorts-by-key-before-instance",
  "8.L2255b",
  "RS-1",
  "RS-2a",
  "RS-5b",
  "RS-6",
  "RS-9a",
  "RS-10",
  "RS-11a",
  "8.L2384a",
  "8.L2414a",
  "8.L2418a",
  "8.L2422a",
  "8.L2429a",
  "8.L2434b",
  "8.L2500a",
  "8.L2482a",
  "8.L2482c",
  "8.L2482e",
  "8.L2498c",
  "8.L2417a",
  "8.L2417b",
  "8.L2417c",
  "8.L2442e",
  "8.L2484c",
  "8.L2367a",
  "8.L2369a",
  "8.L2380a",
  "8.L2384b",
  "RS-14",
  "RS-15a",
  "RS-16a",
  "8.L2071a",
  "8.L2107a",
  "RS-22a",
  "RS-23a",
  "RS-23e",
  "RS-26a",
  "RS-30c",
  "RS-31a",
  "RS-32a",
  "RS-33a",
  "RS-7b",
  "RS-8",
  "RS-20c",
  "RS-21a",
  "8.16-8",
  "RS-12b",
  "RS-13",
  "RS-18a",
  "4.4-14",
  "8.L2245b",
  "8.L2245h",
  "8.L2251a",
  "8.L2336a",
  "8.13-6",
  "RS-20a",
  "8.L2036a",
  "8.L2036b",
  "8.L2036c",
  "8.L2038a",
  "8.L2044a",
  "8.L2045a",
  "advertise-unimplemented-profile-kind",
  "8.L2046a",
  "4.6-5b",
  "8.L2047a",
  "8.L2052a",
  "8.L2054a",
  "8.L2107b",
  "8.3-2b",
  "8.L2224a",
  "8.L2225a",
  "8.L2223c",
  "RS-31b",
  "RS-22b",
  "8.L2218a",
  "8.L2218b",
  "8.10-1",
  "8.L2179a",
  "empty-client-freshness",
  "8.L2179b",
  "8.L2179c",
  "8.L2179d",
  "8.L2183a",
  "8.L2185a",
  "8.L2193a",
  "8.10-10",
  "8.L2195a",
  "8.10-5",
  "8.10-6",
  "8.L2195d",
  "8.L2195e",
  "8.L2048a",
  "RS-16b",
  "8.L2187a",
  "8.L2197a",
  "RS-25b",
  "RS-25c",
  "8.2-1",
  "RS-27a",
  "RS-27b",
  "8.L2038b",
  "metadata-lists-every-source",
  "8.L2056a",
  "8.L2060c",
  "8.L2060d",
  "S12-extensions-2",
  "8.17-8",
  "RS-11b",
  "S12-extensions-1",
  "RS-17",
  "serves-unknown-kind-labelled-unknown",
  "serves-unknown-kind-without-decision-record",
  "RS-25e",
  "8.L2197b",
  "8.L2232c",
  "8.L2334a",
  "8.L2334b",
  "8.L2345c",
  "owner-delete-success-without-removal",
  "single-instance-delete-success-without-removal",
  "8.L2356b",
  "8.L2359a",
  "8.L2368a",
  "7-1402-8",
] as const satisfies readonly ResourceFault[];
