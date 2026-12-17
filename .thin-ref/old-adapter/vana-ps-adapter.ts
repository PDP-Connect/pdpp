// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An adapter for the Vana Personal Server's composed PDPP AS + RS.
//
// A second real target with a DIFFERENT authorization shape, which is the point:
// another assessed product stages a selection request with RFC 9126 PAR and
// approves it at a consent endpoint, while this server opens an authorization
// session, reviews it by digest, approves it, and returns a redirect carrying an
// OAuth authorization code that the client exchanges with PKCE.
//
// Core does not pin either shape. Section 6 defines the selection request and
// Section 7 the resolved grant; how a deployment gets from one to the other is
// its own business. So both are conformant ways to reach the same place, and a
// suite that could only drive one of them would be testing a deployment style
// rather than the protocol. The two adapters existing side by side is the
// evidence that the case bodies are genuinely implementation-independent: they
// receive a token and a resolved grant, and never learn which journey produced
// them.

import { accountEntry } from "./vana-ltrp1.ts";
import type { OwnerPage, PageReview } from "./vana-ps-page.ts";
import { refuseKitOwnerSession } from "./vana-account-routes.ts";
import { ownerHeadersFor } from "./vana-w4-acc-b.ts";
import { recordOwnerAction, WHY } from "./vana-owner-action-path.ts";
import { submitDeclarationDocumentTo } from "./vana-s-held6.ts";
import type {
  BlobFixture,
  CapturedRequest,
  DeclarationOutcome,
  GrantRequest,
  IssuedGrant,
  PdppResponse,
  RefreshableGrant,
  RefreshRefusal,
  ReviewEvidence,
  Role,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  SourceDeclarationStream,
  SourceDeclarationSubmission,
  StagedApproval,
  TargetAdapter,
  TargetCapabilities,
} from "@pdpp/conformance-suite";
import { isNonDecision, pdppRequest as request, SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import { mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";
import { VANA_PROCESSING_SUPPORT } from "./vana-ps-processing-inventory.ts";
import { vanaBeginningSyncInventory } from "./vana-ps-seed-fixtures.ts";

/**
 * Request shapes the legacy case hooks of the first Vana adapter were
 * written against. The locked-core harness no longer exports them; they are kept
 * here, unchanged, so the folded adapter keeps its meaning while the families
 * (vana-ps-families.ts) carry the assessment.
 */
interface AuthorizationMinimum {
  readonly fields?: readonly string[];
  readonly timeRange?: { readonly since: string; readonly until: string };
}
export interface OwnerChoices {
  readonly declineStreams?: readonly string[];
  readonly fields?: Readonly<Record<string, readonly string[]>>;
  readonly timeRange?: Readonly<Record<string, { readonly since?: string; readonly until?: string }>>;
}
type LegacyGrantRequest = GrantRequest & {
  readonly ownerChoices?: OwnerChoices;
  readonly specVersion?: "0.1" | "0.2";
};
type LegacySelectionRequest = SelectionRequest & {
  readonly specVersion?: "0.1" | "0.2";
  readonly pdppVersion?: string;
};
interface LegacyStreamExtras {
  readonly minimum?: AuthorizationMinimum;
  readonly necessity?: string;
}
type LegacyDeclarationStream = SourceDeclarationStream & {
  readonly blobFields?: readonly { readonly name: string; readonly mimeType: string }[];
};

export interface VanaPsConfig {
  /** Single base URL: this deployment co-locates the AS and RS. */
  readonly baseUrl: string;
  /**
   * Account in front of THIS server, when it has one: the measured server, or a disposable server Account fronts (then
   * with the server's origin, sent as x-personal-server-origin). Under Account entry the owner's review and approval go
   * to Account only for a server it fronts; a server with no Account in front (the lifecycle fixture's separate
   * server) keeps its own consent routes, as a deployment without Account would.
   */
  readonly account?: { readonly origin: string; readonly sessionCookie: string; readonly personalServerOrigin?: string };
  /**
   * Redeem authorization codes through the suite's own recording request, and keep each token response by its access
   * token (`tokenExchangeOf`), so the owner-lifecycle fixture can hand the suite the real exchange. Off for the main
   * server, whose exchanges stay as they are.
   */
  readonly captureTokenExchanges?: boolean;
  /**
   * A blob this deployment has already persisted, and the stream/field through
   * which a grant can reach it, for RS-1's byte-fetch cases.
   *
   * The ids are minted by the server at seed time, so they cannot be committed
   * and arrive as `${ENV_VAR}` placeholders that `vana-target.sh` exports —
   * the same route the owner token takes, for the same reason.
   *
   * `sha256` is computed by the seeder from the bytes it uploaded, NOT read
   * back from the target: an oracle that asked the server what it stored and
   * then checked the answer against itself would prove nothing about the bytes
   * the fetch returns.
   *
   * `outOfGrantBlobId` names a second, really-persisted blob that no record in
   * `stream` references. Absent means this deployment seeded only one, and the
   * negative case reports `skip` rather than reading a 404 on a fabricated id
   * as proof of enforcement.
   */
  readonly blobFixture?: {
    readonly blobId: string;
    readonly mimeType: string;
    readonly sha256: string;
    /**
     * Length of the stored bytes. Typed to admit a string because it arrives
     * through an `${ENV_VAR}` placeholder like the ids and digest beside it,
     * and placeholder substitution yields strings; the seeder is the only
     * honest source for it, so widening the type here is preferable to
     * committing a constant that silently drifts from the seeded content.
     */
    readonly sizeBytes: number | string;
    /** Stream whose grant carries the `blob_ref` field referencing `blobId`. */
    readonly stream: string;
    readonly fields: readonly string[];
    readonly outOfGrantBlobId?: string;
  };
  readonly capabilities: TargetCapabilities;
  /** Client the server has pre-registered, with an exactly-matching redirect URI. */
  readonly clientId: string;
  /**
   * A SECOND, dedicated client the server has pre-registered with an
   * operator-configured `grantLifetimeSeconds`, for AS-8's expired-grant
   * oracle (`expiredGrantToken`).
   *
   * Deliberately a distinct client from `clientId`, never the same one with a
   * flag: `expiredGrantToken` must not shrink the lifetime of grants the
   * other cases issue to `clientId`, and a short deployment-wide default
   * would silently break the pagination/refresh cases that expect an
   * ordinary, non-expiring grant to still be usable partway through a run.
   * Absent means this deployment has no such client configured, and AS-8's
   * expiry case reports `skip` naming this hook rather than fabricating one.
   */
  readonly expiryFixture?: {
    readonly clientId: string;
    /** Must match a redirect URI this deployment pre-registered for `clientId` above. */
    readonly redirectUri: string;
    /** The lifetime the deployment's config bound to this client, in seconds. */
    readonly grantLifetimeSeconds: number;
    /**
     * Stream the pre-expiry positive control reads. Defaults to `streams[0]`.
     *
     * Nameable because the control pins an EXACT record, and other cases write
     * to seeded records: RS-7's projection cases rewrite a field of the first
     * live record on the first mutable_state stream's sync page, which is a
     * record in `streams[0]`. Whichever of the two ran first decided whether
     * AS-8 passed. Pointing this fixture at a stream nothing mutates removes
     * the ordering dependency rather than hiding it behind a looser match.
     */
    readonly stream?: string;
  };
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string };
  /**
   * The secret of a confidential client this adapter acts as. The code exchange then presents it as
   * client_secret_basic. Absent for a public client, which presents only its client_id.
   */
  readonly clientSecret?: string;
  /**
   * Operator credential for `POST /pdpp/declarations`, the declaration
   * acceptance surface (`submitDeclaration`).
   *
   * Deliberately NOT the owner token and never a client token: the route is
   * mounted only when the deployment configures an operator credential, and
   * gated on it, because a client that can submit its own declaration can
   * declare itself authority over any source. Absent means this deployment
   * exposes no acceptance surface, and the declaration cases report `skip`
   * naming the hook rather than a failure.
   */
  readonly operatorToken?: string;
  /** Owner credential the server accepts at /pdpp/v1/owner/token. */
  readonly ownerBootstrapToken: string;
  readonly ownerReadParams?: Readonly<Record<string, string>>;
  readonly purposeCode?: string;
  readonly redirectUri: string;
  readonly reviewEvidence?: readonly ReviewEvidence[];
  readonly roles: readonly Role[];
  /** Source the seeded streams belong to. */
  readonly sourceId: string;
  readonly streams: readonly SeededStream[];
  /**
   * The value this deployment stamps into `grant.version`, for RS-11's
   * positive control.
   *
   * Not inferable and deliberately not read back from the target: Core fixes
   * no value for `grant.version`, and asking the server which version it
   * issues and then checking its answer against itself would measure nothing.
   * This deployment stamps `0.1.0` on a v0.1 grant and `0.2.0` on a v0.2 one
   * (core `types.ts`, `PDPP_GRANT_VERSION`), and `grantWithSchemaVersion`
   * mints against exactly those two -- see there for why no third value is
   * reachable.
   */
  readonly supportedGrantSchemaVersion?: string;
  readonly targetId: string;
  readonly targetVersion: string;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * PKCE verifier/challenge pair.
 *
 * Fixed rather than random so a failed run can be replayed exactly. These are
 * test credentials for a local target and authorize nothing beyond it.
 */
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";

async function s256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/** The dialect Core Section 5 fixes for an embedded stream schema. */
const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

/**
 * Translate a `SourceDeclarationSubmission` into the normative §5
 * SourceDeclaration document this server parses.
 *
 * The hook's type is deliberately the minimal shape Core's declaration clauses
 * turn on, not a whole declaration: a case must be able to submit a document
 * that carries only the property under test. This fills in the rest of what the
 * published schema requires -- `protocol_version`, `publisher`, `display`, a
 * per-stream `semantics` and `selection` -- with fixed, uninteresting values.
 *
 * Nothing here repairs a case's document. A stream whose `cursor_field` names
 * an undeclared field is emitted naming that field, a schema carrying a remote
 * `$ref` is emitted with it. The only thing synthesized is what no clause under
 * test governs, because a missing required member would make the server refuse
 * for a reason the case is not asking about -- and a refusal that reads as a
 * pass for the wrong reason is worse than a skip.
 */
function normativeDeclarationDocument(declaration: SourceDeclarationSubmission): Record<string, unknown> {
  return {
    protocol_version: "0.1.0",
    source: { kind: declaration.source.kind, id: declaration.source.id },
    declaration_version: declaration.declarationVersion,
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "PDPP conformance suite" },
    streams: (declaration.streams as readonly LegacyDeclarationStream[]).map((stream) => ({
      name: stream.name,
      description: `Candidate declaration stream '${stream.name}' offered by the conformance suite.`,
      display: { label: stream.name },
      semantics: "mutable_state",
      // A case that carries no schema still needs one: this server reads a
      // stream's field list out of `schema.properties`, so a schema-less
      // stream declares no fields and is refused for that rather than for the
      // property under test. The synthesized schema declares exactly the
      // `fields` the submission named, so it adds no field the case did not.
      schema: stream.schema ?? schemaOver(stream.fields),
      primary_key: stream.primaryKey ? [...stream.primaryKey] : defaultPrimaryKey(stream.fields),
      ...(stream.cursorField === undefined ? {} : { cursor_field: stream.cursorField }),
      ...(stream.consentTimeField === undefined ? {} : { consent_time_field: stream.consentTimeField }),
      ...(stream.blobFields === undefined
        ? {}
        : {
            blob_fields: stream.blobFields.map((blob) => ({ name: blob.name, mime_type: blob.mimeType })),
          }),
      selection: { fields: true, resources: false },
    })),
    ...(declaration.selectionPresets === undefined
      ? {}
      : {
          selection_presets: declaration.selectionPresets.map((preset) => ({
            name: preset.name,
            streams: [...preset.streams],
          })),
        }),
    extensions: {},
  };
}

/** A well-formed embedded schema declaring exactly `fields`, in Core's dialect. */
function schemaOver(fields: readonly string[]): Record<string, unknown> {
  return {
    $schema: SCHEMA_DIALECT,
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field, { type: "string" }])),
    additionalProperties: false,
  };
}

/**
 * A primary key for a submission that declares none.
 *
 * This server requires a non-empty `primary_key` on every stream, and no clause
 * under test is about its absence, so a submission that omits one would be
 * refused `invalid_document` for a reason its case never asked about. The first
 * declared field is the least surprising choice and is always one the schema
 * declares, so it cannot itself trip clause 5.2-2.
 */
function defaultPrimaryKey(fields: readonly string[]): string[] {
  const [first] = fields;
  return first === undefined ? [] : [first];
}

/**
 * The RFC 9396 detail type for a revision.
 *
 * v0.2 is a SEPARATE type, not a version member inside the v0.1 one. Batch 28's
 * receipt records why the Personal Server implements it that way: the same
 * request body resolves to a different grant under each revision, because v0.2
 * revokes v0.1's schema-required consent floor. A shared type with a version
 * field would make that ambiguity unresolvable on the wire.
 */
function detailType(version: "0.1" | "0.2" | undefined): string {
  return version === "0.2" ? "https://pdpp.dev/data-access/0.2" : "https://pdpp.dev/data-access";
}

/**
 * The streams and fields the AS actually froze into the grant, read out of a
 * token response's RFC 9396 `authorization_details`.
 *
 * The element's shape differs by revision and both are read here, because the
 * authority is the same either way -- it is what the AS says it granted:
 *   - v0.1: core's `toAuthorizationDetail` projection carries `streams`
 *     directly, each with the resolved `fields`.
 *   - v0.2: the element is `{ type, grant }` and the complete grant carries
 *     them, because v0.2 forbids substituting a lossy summary for the grant.
 *
 * Returns undefined when the response carried no such element, so the caller
 * falls back to the requested shape rather than reporting an empty grant.
 */
function grantedStreams(
  tokenResponseBody: unknown
): readonly { readonly name: string; readonly fields: string[] }[] | undefined {
  const details = (tokenResponseBody as { authorization_details?: unknown } | undefined)?.authorization_details;
  if (!Array.isArray(details)) {
    return undefined;
  }
  const entry = details[0] as { grant?: { streams?: unknown }; streams?: unknown } | undefined;
  const streams = entry?.grant?.streams ?? entry?.streams;
  if (!Array.isArray(streams)) {
    return undefined;
  }
  const granted = (streams as { name?: unknown; fields?: unknown }[]).flatMap((stream) =>
    typeof stream?.name === "string" && Array.isArray(stream.fields)
      ? [{ name: stream.name, fields: stream.fields.map(String) }]
      : []
  );
  return granted.length > 0 ? granted : undefined;
}

/**
 * The selection revision that produces each `grant.version` this AS stamps.
 *
 * Not a range and not a parameter the server takes: `grant.version` is derived
 * from the request's revision, so these two values are the whole of what
 * `grantWithSchemaVersion` can honestly mint.
 */
const GRANT_SCHEMA_VERSIONS: Record<string, "0.1" | "0.2" | undefined> = {
  "0.1.0": "0.1",
  "0.2.0": "0.2",
};

/**
 * The owner's narrowing as this server's query-string vocabulary.
 *
 * Core constrains how the AS must resolve an owner's choices but says nothing
 * about how a choice reaches it, so this vocabulary is the Personal Server's
 * own.
 * Keeping the mapping here rather than in the cases is what lets a second
 * target implement the same cases over a different surface: the case says
 * "the owner keeps only `id`", and each adapter says how that is transmitted.
 *
 * Returns "" for no choices, so the URL is byte-identical to what every v0.1
 * case has always sent.
 */
/**
 * A v0.2 `minimum` on the wire.
 *
 * An empty object is emitted as an empty object rather than omitted: rejecting
 * `minimum: {}` is itself an obligation (`v0.2/6.5-2`), so a case must be able
 * to send one.
 */
function minimumBody(minimum: AuthorizationMinimum): Record<string, unknown> {
  return {
    ...(minimum.fields ? { fields: [...minimum.fields] } : {}),
    ...(minimum.timeRange ? { time_range: { since: minimum.timeRange.since, until: minimum.timeRange.until } } : {}),
  };
}

export function ownerChoiceQuery(choices: OwnerChoices | undefined): string {
  if (!choices) {
    return "";
  }
  const params = new URLSearchParams();
  for (const [stream, fields] of Object.entries(choices.fields ?? {})) {
    for (const field of fields) {
      params.append(`field[${stream}]`, field);
    }
  }
  for (const [stream, window] of Object.entries(choices.timeRange ?? {})) {
    if (window.since !== undefined) {
      params.append(`since[${stream}]`, window.since);
    }
    if (window.until !== undefined) {
      params.append(`until[${stream}]`, window.until);
    }
  }
  for (const stream of choices.declineStreams ?? []) {
    params.append(`decline[${stream}]`, "1");
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * The same owner choices as the body member this server's `/approve` reads.
 *
 * The two surfaces do NOT share a vocabulary, and assuming they did is what
 * made every narrowed v0.2 grant unreachable: `/review` reads the choices from
 * the query string (`field[stream]=`, `since[stream]=`, `decline[stream]=`),
 * while `/approve` reads an `owner_choices` object from the JSON body. Sending
 * the query string to both looks right and fails closed — `/approve` sees NO
 * choices, re-derives the digest of the unnarrowed selection, finds it differs
 * from the digest the owner reviewed, and answers 409 `stale_review`. The
 * refusal is correct; it is the adapter that was speaking the wrong half.
 *
 * Both are emitted from one `OwnerChoices` value so a case cannot express a
 * narrowing on one leg that it does not express on the other, which is the
 * precise condition the digest check exists to reject.
 */
export function ownerChoiceBody(choices: OwnerChoices | undefined): Record<string, unknown> | undefined {
  if (!choices) {
    return undefined;
  }
  const timeRanges = Object.fromEntries(
    Object.entries(choices.timeRange ?? {}).map(([stream, window]) => [
      stream,
      {
        ...(window.since === undefined ? {} : { since: window.since }),
        ...(window.until === undefined ? {} : { until: window.until }),
      },
    ])
  );
  const body: Record<string, unknown> = {
    ...(choices.fields && Object.keys(choices.fields).length > 0 ? { fields: choices.fields } : {}),
    ...(Object.keys(timeRanges).length > 0 ? { time_ranges: timeRanges } : {}),
    ...(choices.declineStreams && choices.declineStreams.length > 0
      ? { declined_streams: [...choices.declineStreams] }
      : {}),
  };
  return Object.keys(body).length > 0 ? body : undefined;
}

/**
 * Why the product refused a selection, for AS item 6, from the product's own error text and nothing else.
 *
 * The server states its purpose rule in `error_description` (`public-validation.ts`: "purpose_code is outside Appendix A
 * and requires a non-empty purpose_description"). That text is the product's decision record for this refusal, so:
 *   - it names the Appendix A rule and the request carried a description: the registry alone caused the refusal
 *     (`registry-membership`);
 *   - it names the Appendix A rule and the request carried none: the missing description caused it (`other`);
 *   - any other refusal: left unset, because the cause is not known.
 */
export function purposeRefusalReason(
  status: number,
  body: unknown,
  carriedDescription: boolean
): "registry-membership" | "other" | undefined {
  if (status < 400 || status >= 500) {
    return undefined;
  }
  const text = (body as { error_description?: unknown } | undefined)?.error_description;
  if (typeof text !== "string" || !text.includes("outside Appendix A")) {
    return undefined;
  }
  return carriedDescription ? "registry-membership" : "other";
}

export class VanaPsAdapter implements TargetAdapter {
  readonly targetId: string;
  readonly targetVersion: string;
  readonly baseUrl: string;
  readonly roles: readonly Role[];
  readonly capabilities: TargetCapabilities;
  readonly reviewEvidence?: readonly ReviewEvidence[];
  /** The processing-profile inventory: none (see vana-ps-processing-inventory.ts). */
  readonly processingSupport = VANA_PROCESSING_SUPPORT;
  /** RS-11's positive control; see `VanaPsConfig.supportedGrantSchemaVersion`. */
  readonly supportedGrantSchemaVersion?: string;
  private readonly config: VanaPsConfig;
  /**
   * Account entry only: the owner's page in a headless browser (vana-ps-page.ts). With it, a grant this adapter issues
   * starts as an app's does: the request is pushed to Account, and Account's own page opens the server session.
   * Without it (the page is off, or a disposable server has none), the session is opened with the owner's token.
   */
  private ownerPage: OwnerPage | undefined;
  /**
   * Headers from the most recent successful token-endpoint redemption, for
   * clause 10.2-4.
   *
   * A field rather than a changed `exchangeCode` return type because several
   * call sites need only the token, and widening all of them to carry headers
   * they ignore would be noise. Set immediately before the token is returned,
   * so a grant and its header map are always from the same exchange.
   */
  private lastTokenResponseHeaders: Record<string, string> | null = null;
  private lastTokenResponseStatus: number | null = null;
  /** The review request last sent for each staged request, and the status that answered it. */
  private readonly reviewExchanges = new Map<string, { readonly request: CapturedRequest; readonly status: number }>();
  /** Token responses kept by access token when `captureTokenExchanges` is on. */
  private readonly tokenExchanges = new Map<string, PdppResponse>();

  /** The recorded token-endpoint exchange that issued this access token, when the adapter captured it. */
  tokenExchangeOf(accessToken: string): PdppResponse | undefined {
    return this.tokenExchanges.get(accessToken);
  }

  /** Body of the most recent successful token-endpoint redemption (RFC 9396 §7). */
  private lastTokenResponseBody: unknown = undefined;

  /**
   * The headers and body of the exchange that produced the current token, as
   * the `IssuedGrant` fields clause 10.2-4 and RFC 9396 Section 7 read.
   *
   * One helper rather than two inline spreads at the call site: both come from
   * the same exchange and are always reported together, and keeping them here
   * leaves `approve` reading as the consent journey it is.
   */
  private lastTokenExchange(): Partial<IssuedGrant> {
    return {
      ...(this.lastTokenResponseHeaders === null ? {} : { tokenResponseHeaders: this.lastTokenResponseHeaders }),
      ...(this.lastTokenResponseBody === undefined ? {} : { tokenResponseBody: this.lastTokenResponseBody }),
      ...(this.lastTokenResponseStatus === null
        ? {}
        : {
            tokenResponseStatus: this.lastTokenResponseStatus,
            tokenRequest: {
              method: "POST",
              url: `${this.config.baseUrl}/pdpp/v1/token`,
              headerNames: ["content-type"],
            },
          }),
    };
  }

  constructor(config: VanaPsConfig) {
    this.config = config;
    this.targetId = config.targetId;
    this.targetVersion = config.targetVersion;
    this.baseUrl = config.baseUrl;
    this.roles = config.roles;
    this.capabilities = config.capabilities;
    if (config.reviewEvidence) {
      this.reviewEvidence = config.reviewEvidence;
    }
    if (config.supportedGrantSchemaVersion) {
      this.supportedGrantSchemaVersion = config.supportedGrantSchemaVersion;
    }
  }

  /** Hand this adapter the run's owner page for Account entry (see `ownerPage`). */
  attachOwnerPage(page: OwnerPage): void {
    this.ownerPage = page;
  }

  get ownerReadParams(): Readonly<Record<string, string>> | undefined {
    return this.config.ownerReadParams;
  }

  /**
   * Co-located AS and RS, so the authorization server is the same origin --
   * and this deployment's PDPP AS is mounted under `/pdpp/v1`, which is its
   * RFC 8414 issuer path.
   *
   * The path matters to discovery: RFC 8414 §3 puts the metadata document at
   * `/.well-known/oauth-authorization-server/pdpp/v1`, well-known first with
   * the issuer path appended. The suite's discovery helper derives that, so
   * the full issuer URL belongs here rather than the bare origin, which would
   * send it looking for the MCP authorization server's document instead.
   */
  get authorizationServerUrl(): string {
    return `${this.config.baseUrl}/pdpp/v1`;
  }

  /**
   * The suite's selection fixture stream (vana-ps-selection.ts), which vana-target.sh installs through the ordinary
   * declaration route with `selection.resources` enabled; the configured source's streams opt out of resources. Its
   * primary key is the single `id` field, so a plain string is a canonical key: `r1` is the seeded record's id.
   * stageApproval sends a request naming only this stream to the fixture source.
   */
  readonly resourceSelection = {
    stream: SELECTION_FIXTURE.stream,
    fields: [SELECTION_FIXTURE.floor],
    resource: "r1",
  } as const;

  /** The source a staged request is for: the selection fixture source when it names only that stream. */
  private sourceFor(wanted: GrantRequest): string {
    return wanted.streams.length > 0 && wanted.streams.every(({ name }) => name === this.resourceSelection.stream)
      ? SELECTION_FIXTURE.source
      : this.config.sourceId;
  }

  /** The issuers the resource server is configured to name: the one authorization server mounted beside it. */
  get expectedAuthorizationServers(): readonly string[] {
    return [this.authorizationServerUrl];
  }

  get introspectionCredentials(): { readonly clientId: string; readonly clientSecret: string } | undefined {
    return this.config.introspectionCredentials;
  }

  /**
   * The Vana test deployment exposes owner-authenticated token inspection.
   * Its introspect method uses the same token authority as the co-located RS.
   * This does not establish separated-RS authentication support. A missing
   * owner credential returns null; HTTP failures remain observable responses.
   */
  async coLocatedIntrospect(accessToken: string): Promise<PdppResponse | null> {
    const owner = await this.ownerToken();
    if (!owner) {
      return null;
    }
    return await request(this.config.baseUrl, "/pdpp/v1/introspect", {
      method: "POST",
      token: owner,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
  }

  async setup(): Promise<{ readonly streams: readonly SeededStream[] }> {
    const probe = await fetch(`${this.config.baseUrl}/.well-known/oauth-protected-resource`).catch((error: unknown) => {
      throw new Error(
        `Target ${this.targetId} is not reachable at ${this.config.baseUrl}: ${
          error instanceof Error ? error.message : String(error)
        }. Start the Personal Server before running the suite.`,
        { cause: error }
      );
    });
    if (probe.status === 0) {
      throw new Error(`Target ${this.targetId} did not answer an HTTP probe.`);
    }
    return { streams: this.config.streams };
  }

  async teardown(): Promise<void> {
    // The suite did not create this server and does not tear it down.
    await Promise.resolve();
  }

  /** Mint an owner token. How the owner authenticates is out of Core's scope. */
  async ownerToken(sourceId: string = this.config.sourceId): Promise<string | null> {
    return await mintOwnerToken(this.config.baseUrl, this.config.ownerBootstrapToken, sourceId);
  }

  /**
   * One more owner-token request for the configured source, so a case can cite it: the route takes a source id and
   * returns one bearer, and has no way to name a second subject.
   */
  async ownerSubjectExchange(): Promise<void> {
    await mintOwnerToken(this.config.baseUrl, this.config.ownerBootstrapToken, this.config.sourceId);
  }

  /**
   * Drive this server's authorization journey to a grant-bound token:
   * authorize (owner-authenticated) → review → approve → code → PKCE exchange.
   *
   * Returns null at any refusal so the case reports `skip` with the reason,
   * rather than a grant the server declined becoming a silent pass.
   */
  /**
   * Open an authorization session and review it, stopping short of approval, so
   * the approval-binding and replay cases can drive the final step themselves.
   */
  async stageApproval(
    wanted: GrantRequest,
    client: { readonly clientId: string; readonly redirectUri: string } = {
      clientId: this.config.clientId,
      redirectUri: this.config.redirectUri,
    }
  ): Promise<StagedApproval | null> {
    // Each refusal returns null (the case reports skip) and names its step on stderr, so a fixture that never
    // issues says where the product's routes answered no. The step is the product's answer, never a verdict.
    const refused = (step: string, detail: string): null => {
      process.stderr.write(`[vana-ps-adapter] stageApproval stopped at ${step}: ${detail}\n`);
      return null;
    };
    const owner = await this.ownerToken(this.sourceFor(wanted));
    if (!owner) {
      return refused("owner-token", "no owner token for the requested source");
    }
    const ownerAuth = { authorization: `Bearer ${owner}` };

    // Account entry with the owner's page: the app's request is pushed to Account and Account's page opens the server
    // session, as for a real app. The owner's token is not used for that step.
    let pageReview: PageReview | undefined;
    let sessionId: string | undefined;
    if (accountEntry() && this.ownerPage) {
      const body = await this.authorizeBody(wanted, client);
      const opened = await this.ownerPage.open({ ...body, state: "vana-adapter-state" });
      if (opened.kind !== "review") {
        return refused("account-page", opened.reason);
      }
      pageReview = opened.review;
      sessionId = pageReview.session;
    } else {
      const authorized = await fetch(`${this.config.baseUrl}/pdpp/v1/authorize`, {
        method: "POST",
        headers: { ...ownerAuth, "content-type": "application/json" },
        body: JSON.stringify(await this.authorizeBody(wanted, client)),
      });
      if (authorized.status !== 201) {
        return refused("authorize", `${authorized.status} ${(await authorized.text().catch(() => "")).slice(0, 300)}`);
      }
      ({ session_id: sessionId } = (await authorized.json()) as { session_id?: string });
    }
    if (!sessionId) {
      return refused("authorize", "no session id");
    }

    // The owner's narrowing must be attached to the review AND to the approval,
    // identically. This server derives the review digest from the narrowed
    // selection, so reviewing with choices and approving without them (or with
    // different ones) is a genuine `stale_review` — the digest covers what the
    // owner saw. Sending the same choices to both is what makes the approval
    // bind the selection the owner actually reviewed; the two legs carry them in
    // different places, which `ownerChoiceBody` explains.
    const choices = ownerChoiceQuery((wanted as LegacyGrantRequest).ownerChoices);
    const choicesBody = ownerChoiceBody((wanted as LegacyGrantRequest).ownerChoices);

    // Account entry: the owner's review and approval go through Account's consent routes, which carry the review
    // digest the server checks and answer the server's refusal; else they go to the server's own routes.
    const account = accountEntry() ? this.config.account : undefined;
    const decisionBase = account
      ? `${account.origin}/api/pdpp-consent/${encodeURIComponent(sessionId)}`
      : `${this.config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}`;
    const decisionAuth = account ? ownerHeadersFor(new URL(decisionBase), account, owner) : ownerAuth;
    const reviewed = await fetch(`${decisionBase}/review${choices}`, {
      headers: decisionAuth,
    });
    // Kept WHOLE, not narrowed to the digest. The server's own review body is
    // the final approval artifact clauses 7.2-2 and 6.3-2 are about, and
    // reshaping it here would mean the cases inspect this adapter's summary
    // rather than what the Personal Server actually publishes.
    const review = reviewed.ok
      ? ((await reviewed.json()) as { review?: Record<string, unknown> })
      : (refused("review", `${reviewed.status} ${(await reviewed.text().catch(() => "")).slice(0, 300)}`) ?? undefined);
    this.reviewExchanges.set(sessionId, {
      request: {
        method: "GET",
        url: `${decisionBase}/review`,
        headerNames: account ? ["cookie", "x-pdpp-owner-token"] : ["authorization"],
      },
      status: reviewed.status,
    });

    // Retained only inside this closure so no case body can see or reuse the
    // code directly — `replayLastCode` is the sole way to act on it again.
    let lastRedeemedCode: string | null = null;
    let pageDecided = false;

    type ApprovalRefusal = { code: string; request: CapturedRequest; status: number };
    const approve = async (
      revision?: string,
      explicitAiTrainingConsent?: boolean,
      seen?: { refusal?: ApprovalRefusal }
    ): Promise<IssuedGrant | null> => {
      const body: Record<string, unknown> = revision ? { review_digest: revision } : {};
      if (explicitAiTrainingConsent !== undefined) {
        body.explicit_ai_training_consent = explicitAiTrainingConsent;
      }
      if (choicesBody) {
        body.owner_choices = choicesBody;
      }
      // Account entry with the owner's page: a plain approval is the owner's click on Account's page, once. An approval
      // that carries a digest, a consent flag or a narrowing, or any later one, goes to Account's consent route.
      let pageApproval: { redirect_uri: string; grant_id: string } | undefined;
      if (pageReview && !pageDecided && revision === undefined && explicitAiTrainingConsent === undefined && !choicesBody && !seen) {
        pageDecided = true;
        const decision = await pageReview.decide("approve");
        if (decision.kind !== "redirect" || !pageReview.completedGrantId) {
          return refused("approve", `Account's page did not complete the approval (${decision.kind})`);
        }
        pageApproval = { redirect_uri: decision.location, grant_id: pageReview.completedGrantId };
      }
      const response = pageApproval
        ? undefined
        : await fetch(`${decisionBase}/approve${choices}`, {
            method: "POST",
            headers: { ...decisionAuth, "content-type": "application/json" },
            body: JSON.stringify(body),
          });
      if (response && !response.ok) {
        // The approval endpoint's own decoded refusal (`{ error }`), kept for approveWithTokenResponse.
        const answer = await response.text().catch(() => "");
        const decoded: unknown = (() => {
          try {
            return JSON.parse(answer);
          } catch {
            return undefined;
          }
        })();
        const code = (decoded as { error?: unknown } | undefined)?.error;
        if (seen && typeof code === "string") {
          seen.refusal = {
            code,
            status: response.status,
            request: {
              method: "POST",
              url: `${decisionBase}/approve`,
              headerNames: account ? ["cookie", "x-pdpp-owner-token", "content-type"] : ["authorization", "content-type"],
            },
          };
        }
        return refused("approve", `${response.status} ${answer.slice(0, 300)}`);
      }
      const approval = (pageApproval ?? (await (response as Response).json())) as {
        redirect_uri?: string;
        grant_id?: string;
        grant?: { streams?: { name?: string; fields?: string[] }[] };
      };
      if (!(approval.redirect_uri && approval.grant_id)) {
        return refused("approve", "2xx without redirect_uri and grant_id");
      }
      lastRedeemedCode = new URL(approval.redirect_uri).searchParams.get("code");
      const token = await this.exchangeCode(approval.redirect_uri, client);
      if (!token) {
        return refused("token-exchange", `the code exchange issued no access token (last status ${this.lastTokenResponseStatus ?? "unknown"})`);
      }
      const resolved = approval.grant?.streams ?? [];
      // What the AS FROZE, taken from the token response's granted
      // `authorization_details` -- not from `wanted`.
      //
      // Core Section 5 requires a stream's schema-required fields to be
      // present in every resolved allowlist, so this AS legitimately widens a
      // narrowed request (`requestedFields` unions `declared.required_fields`
      // on v0.1). RS-2's projection case and RS-15's client-metadata case both
      // say in as many words that they judge the RS against the fields the AS
      // RESOLVED, and they read them from here. Reporting the REQUESTED shape
      // made the adapter's own bookkeeping the oracle: a correct server that
      // added a required field and then served it read as overbroad access.
      // `IssuedGrant.streams`' own contract says the requested shape is a
      // fallback and "NOT evidence of what the target resolved", which is
      // exactly how it is used below -- only when the target published
      // nothing.
      const granted = grantedStreams(this.lastTokenResponseBody);
      return {
        grantId: approval.grant_id,
        accessToken: token,
        streams:
          granted ??
          wanted.streams.map((s) => {
            const got = resolved.find((r) => r.name === s.name);
            return { name: s.name, fields: got?.fields ? [...got.fields] : [...s.fields] };
          }),
        // Only when the approval response actually carried a grant body, which
        // on this target it does not: /approve returns
        // `{ redirect_uri, grant_id }` and nothing else, so in practice this is
        // absent and AS-3's two cases skip for missing evidence.
        //
        // Nor does any other surface here publish the v0.1 Section 7 artifact,
        // which is why it is not fetched from one:
        //
        //   - The TOKEN response carries `authorization_details` as RFC 9396
        //     Section 7 requires, but for a v0.1 grant that element is core's
        //     `toAuthorizationDetail` projection -- type, source, purpose_code,
        //     access_mode, streams. It drops `version`, `grant_id`,
        //     `issued_at`, `subject`, `client` and `source_declaration`, and
        //     the server's own comment calls it a lossy summary. Handing it to
        //     `grantSchemaViolations` would report six absent Section 7 rows as
        //     violations of a grant the target never claimed to publish.
        //   - For a v0.2 grant the same element IS `{ type, grant }` carrying
        //     the whole artifact, but its `version` is `0.2.0` while the
        //     suite's oracle is transcribed from the v0.1 field tables
        //     (`grant-schema.ts` requires exactly `0.1.0`), and no case asks
        //     this adapter for a v0.2 grant. A v0.2 artifact judged by the v0.1
        //     tables would fail for its revision, not its shape.
        //   - `/pdpp/v1/introspect` returns the same projection as the token
        //     response, by the same function.
        //   - Owner-authenticated `GET /pdpp/v1/grants` is a listing summary
        //     (grant_id, client_id, status, issued_at, access_mode,
        //     purpose_code, and each stream's name and fields). It is missing
        //     the same required rows as the token projection, so it is a
        //     summary in exactly the sense AS-3 warns against.
        //
        // `tokenResponseBody` below carries whichever of those elements the
        // exchange really returned, so the RFC 9396 Section 7 case still has
        // its evidence; what stays unreported is the Section 7 ARTIFACT.
        ...(approval.grant === undefined
          ? {}
          : {
              rawGrant: approval.grant,
              rawGrantExchange: {
                request: {
                  method: "POST",
                  url: `${decisionBase}/approve`,
                  headerNames: account ? ["cookie", "x-pdpp-owner-token", "content-type"] : ["authorization", "content-type"],
                },
                status: response?.status ?? 200,
              },
            }),
        ...this.lastTokenExchange(),
      };
    };

    /**
     * Redeem the SAME code from the most recent `approve`, with the SAME PKCE
     * verifier, a second time at the token endpoint. AS-19's replay oracle
     * (Section 9 AS item 19).
     */
    const replayLastCode = async (): Promise<{ status: number; errorCode?: string; accessToken?: string } | null> => {
      if (!lastRedeemedCode) {
        return null;
      }
      let response: Response;
      try {
        response = await fetch(`${this.config.baseUrl}/pdpp/v1/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: lastRedeemedCode,
            client_id: client.clientId,
            redirect_uri: client.redirectUri,
            code_verifier: PKCE_VERIFIER,
          }).toString(),
        });
      } catch {
        return null;
      }
      const responseBody: unknown = await response.json().catch(() => undefined);
      if (response.ok) {
        const accessToken = (responseBody as { access_token?: unknown } | undefined)?.access_token;
        return { status: response.status, ...(typeof accessToken === "string" ? { accessToken } : {}) };
      }
      const errorCode = (responseBody as { error?: unknown } | undefined)?.error;
      return { status: response.status, ...(typeof errorCode === "string" ? { errorCode } : {}) };
    };

    const reviewBody = review?.review;
    const digest = typeof reviewBody?.review_digest === "string" ? reviewBody.review_digest : undefined;
    return {
      handle: sessionId,
      ...(digest ? { reviewRevision: digest } : {}),
      // The server's review body verbatim, when it published one. A target that
      // returns no review body offers no artifact, and the cases report `skip`
      // rather than the suite reconstructing one from its own request.
      ...(reviewBody === undefined ? {} : { approvalArtifact: async () => reviewBody }),
      approve: (revision) => approve(revision),
      // The approval response carries no grant body here, so AS-15 reads the issued grant back from the owner's listing.
      storedGrant: (grantId) => this.storedGrantRow(grantId),
      // The same approval, plus the approval endpoint's decoded refusal. A revision the server never issued is
      // answered 409 `stale_review` by the product itself; nothing here decides that.
      approveWithTokenResponse: async (revision) => {
        const seen: { refusal?: ApprovalRefusal } = {};
        const approved = await approve(revision, undefined, seen);
        // The stored grant, read back from the owner listing, is the approval artifact AS-4's freeze case judges.
        // Only this entry point takes it: issueGrant shares approve() and AS-3 would read it as a Section 7 artifact.
        const stored = approved && approved.rawGrant === undefined ? await this.storedGrantRow(approved.grantId) : null;
        const grant = approved && stored ? { ...approved, ...stored } : approved;
        return {
          grant,
          ...(seen.refusal ? { approvalRefusal: seen.refusal } : {}),
          ...(grant ? { tokenResponseBody: this.lastTokenResponseBody } : {}),
        };
      },
      replayLastCode,
    };
  }

  /**
   * The owner's listing row for one grant, as the Personal Server stored it at approval (GET /pdpp/v1/grants,
   * packages/core/src/pdpp-http/pdpp-auth.ts). Its `streams` carry the fields frozen into the stored grant, and the
   * read is independent of the token response. A read only: nothing is written. Null when the listing does not show the grant.
   */
  private async storedGrantRow(
    grantId: string
  ): Promise<{ rawGrant: unknown; rawGrantExchange: { request: CapturedRequest; status: number } } | null> {
    const owner = await this.ownerToken();
    if (!owner) {
      return null;
    }
    const url = `${this.config.baseUrl}/pdpp/v1/grants`;
    const response = await fetch(url, { headers: { authorization: `Bearer ${owner}` } }).catch(() => null);
    if (!response?.ok) {
      return null;
    }
    const body = (await response.json().catch(() => undefined)) as { grants?: unknown } | undefined;
    const rows = Array.isArray(body?.grants) ? body.grants : [];
    const row = rows.find(
      (entry): entry is { grant_id: string } =>
        typeof entry === "object" && entry !== null && (entry as { grant_id?: unknown }).grant_id === grantId
    );
    return row
      ? {
          rawGrant: row,
          rawGrantExchange: {
            request: { method: "GET", url, headerNames: ["authorization"] },
            status: response.status,
          },
        }
      : null;
  }

  /**
   * Offer a candidate source declaration and report the AS's decision, without
   * approving anything (clauses 4.8-1, 5.2-2, 5.2-3, 5.2-5, 5.8-2, 5.8-4,
   * 6.9-1).
   *
   * `POST /pdpp/declarations`, added in personal-server-ts e3a7142. Before it
   * this deployment had a real validator that ran only at construction, so
   * offering a candidate meant editing `declarationPaths` and restarting --
   * which puts a case's control and its negative in two different server
   * lifetimes and measures what survives a reboot rather than what the AS
   * refuses.
   *
   * The route is operator-authenticated, never client-authenticated. So this
   * sends the operator credential, not a grant token and not the owner token.
   *
   * WHAT THIS ADAPTER DOES NOT DECIDE. The submission is translated into the
   * normative §5 document and posted as-is; every refusal in the result is the
   * server's. In particular `source.id` is submitted verbatim, including the
   * values the negative cases choose, because this server's trust decision IS a
   * check on that id (its connector gate) and rewriting it would mean the
   * adapter answering a question the AS is supposed to answer.
   */
  async submitDeclaration(declaration: SourceDeclarationSubmission): Promise<DeclarationOutcome | null> {
    if (!this.config.operatorToken) {
      return null;
    }
    const response = await fetch(`${this.config.baseUrl}/pdpp/declarations`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.config.operatorToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(normativeDeclarationDocument(declaration)),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const errorCode = (body as { error?: unknown } | undefined)?.error;
    // Read back AFTER the submission, from the server, never restated from
    // what was submitted -- see `retainedDeclarationStreams`. Absent when this
    // server cannot be made to show what it holds for THIS key, which reports
    // clause 5.8-4's retention half `skip` rather than assuming it.
    const retainedContent = await this.retainedDeclarationStreams(declaration);
    // The route's 200 is its decoded admission decision: a JSON object naming source_id, version, digest and streams.
    // The kit reads that body; it does not infer acceptance from the status alone.
    const decoded = response.status === 200 && typeof body === "object" && body !== null && "source_id" in body;
    return {
      accepted: response.ok,
      status: response.status,
      request: {
        method: "POST",
        url: `${this.config.baseUrl}/pdpp/declarations`,
        headerNames: ["authorization", "content-type"],
      },
      ...(decoded ? { decisionSource: "decoded-admission" as const } : {}),
      ...(typeof errorCode === "string" ? { errorCode } : {}),
      ...(retainedContent === undefined ? {} : { retainedContent }),
      body,
    };
  }

  /**
   * Submit a Core declaration document as given and report the AS's decision on it (the
   * `submitDeclarationDocument` hook). Every member is posted unchanged, so the server judges the
   * document the case built.
   *
   * Two answers decide the document: 200 (accepted, with the snapshot the server retained) and 400
   * (refused, with the server's error code). Anything else says nothing about the document: a 401
   * means the operator credential was not accepted, and a 5xx or a non-JSON body means no decision
   * was reached. Those return null, so the case reports the decision as not observed, not refused.
   */
  async submitDeclarationDocument(document: Readonly<Record<string, unknown>>): Promise<DeclarationOutcome | null> {
    return submitDeclarationDocumentTo(this.config, document);
  }

  /**
   * The streams and fields this AS still holds for a declaration key, read
   * back from the server after a submission (clause 5.8-4's retention half).
   *
   * WHY THIS ROUTE. The acceptance response carries stream NAMES only, and a
   * refusal carries no retained content at all, so neither answers "what is
   * held now". The resource server's `GET /v1/streams/:stream` owner metadata
   * does carry a stream's declared schema, but its registry is built once at
   * boot from the snapshots that existed then (`records-bootstrap.ts` takes a
   * `DeclarationSnapshot[]`, and `bootstrap.ts` fills it from
   * `declarationRegistry.list()` at construction), so a declaration submitted
   * in this lifetime never reaches it. The AS's own `resolveDeclaration` IS
   * live, and the consent review is where it surfaces: opening an
   * authorization session for the source and fetching its review returns
   * `data.streams[].fields` resolved against the RETAINED SNAPSHOT.
   *
   * WHY THE REQUEST NAMES NO FIELDS. Core Section 6 "Note on defaults": a
   * stream request that omits `fields` asks the AS to resolve all permitted
   * fields from the retained snapshot. So the field list that comes back is
   * the server's copy of the declaration, not an echo of this adapter's
   * input -- which is the whole point, since the clause is about content the
   * suite must not be able to supply.
   *
   * WHY THE VERSION IS CHECKED. `resolveDeclaration` answers for the source's
   * CURRENT declaration, and the key clause 5.8-4 is about is (authority,
   * source.id, declaration_version). The review publishes
   * `data.source_declaration_version`, so when it differs from the version
   * just submitted this returns undefined rather than reporting some other
   * revision's content as the key's.
   *
   * Nothing is approved: the session is opened and reviewed only. No grant is
   * issued, and the session expires on its own.
   */
  private async retainedDeclarationStreams(
    declaration: SourceDeclarationSubmission
  ): Promise<readonly SourceDeclarationStream[] | undefined> {
    if (accountEntry()) {
      // Account entry: the app's request is pushed to Account and Account's page opens the server session and reads its
      // review, as for a real app. The review is the page's own read of the server's reply; nothing here is built.
      if (!this.ownerPage) refuseKitOwnerSession("an owner review read for the retained declaration's fields");
      return await this.retainedDeclarationStreamsAtAccount(declaration);
    }
    const owner = await this.ownerToken(declaration.source.id);
    if (!owner) {
      return undefined;
    }
    const ownerAuth = { authorization: `Bearer ${owner}` };
    const opened = await fetch(`${this.config.baseUrl}/pdpp/v1/authorize`, {
      method: "POST",
      headers: { ...ownerAuth, "content-type": "application/json" },
      body: JSON.stringify({
        client_id: this.config.clientId,
        redirect_uri: this.config.redirectUri,
        code_challenge: await s256Challenge(PKCE_VERIFIER),
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [
          {
            type: detailType("0.1"),
            source: { id: declaration.source.id },
            purpose_code: this.config.purposeCode ?? "https://pdpp.dev/purpose/personal_analytics",
            access_mode: "continuous",
            streams: declaration.streams.map((stream) => ({ name: stream.name })),
          },
        ],
      }),
    });
    if (opened.status !== 201) {
      return undefined;
    }
    const { session_id: sessionId } = (await opened.json()) as { session_id?: string };
    if (!sessionId) {
      return undefined;
    }
    const reviewed = await fetch(`${this.config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/review`, {
      headers: ownerAuth,
    });
    if (!reviewed.ok) {
      return undefined;
    }
    const data = (
      (await reviewed.json().catch(() => undefined)) as
        | {
            review?: {
              data?: {
                source_declaration_version?: unknown;
                streams?: { name?: unknown; fields?: unknown }[];
              };
            };
          }
        | undefined
    )?.review?.data;
    if (data?.source_declaration_version !== declaration.declarationVersion) {
      return undefined;
    }
    if (!Array.isArray(data.streams)) {
      return undefined;
    }
    return data.streams.flatMap((stream) =>
      typeof stream.name === "string" && Array.isArray(stream.fields)
        ? [{ name: stream.name, fields: stream.fields.map(String) }]
        : []
    );
  }

  /**
   * `retainedDeclarationStreams` for Account entry. The request names no fields (Core Section 6, "Note on defaults"), so
   * the field list on the review the owner's page fetched is the server's own copy of the retained declaration. Nothing is
   * approved: the page is opened and read, and the session expires on its own. A refusal or an unreadable page leaves the
   * retention half of clause 5.8-4 unmeasured, as the direct route does.
   */
  private async retainedDeclarationStreamsAtAccount(
    declaration: SourceDeclarationSubmission
  ): Promise<readonly SourceDeclarationStream[] | undefined> {
    const page = this.ownerPage as OwnerPage;
    const opened = await page.open({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      code_challenge: await s256Challenge(PKCE_VERIFIER),
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [
        {
          type: detailType("0.1"),
          source: { id: declaration.source.id },
          purpose_code: this.config.purposeCode ?? "https://pdpp.dev/purpose/personal_analytics",
          access_mode: "continuous",
          streams: declaration.streams.map((stream) => ({ name: stream.name })),
        },
      ],
      state: "vana-adapter-state",
    });
    if (opened.kind !== "review") return undefined;
    const data = (opened.review.envelope as { review?: { data?: { source_declaration_version?: unknown; streams?: unknown } } })
      .review?.data;
    if (data?.source_declaration_version !== declaration.declarationVersion || !Array.isArray(data.streams)) return undefined;
    return (data.streams as { name?: unknown; fields?: unknown }[]).flatMap((stream) =>
      typeof stream.name === "string" && Array.isArray(stream.fields)
        ? [{ name: stream.name, fields: stream.fields.map(String) }]
        : []
    );
  }

  /**
   * Submit a selection request and report what the AS answered, without
   * approving it. Used by the selection-time validation cases, which are about
   * refusals a successful grant can never demonstrate.
   */
  async submitSelection(wanted: LegacySelectionRequest, retention?: Readonly<Record<string, unknown>>): Promise<SelectionOutcome | null> {
    // In Account entry the app's answer to this request is Account's (its pushed-request route, then the callback), and the
    // rule is judged on that answer. Without the owner's page there is no such answer to read.
    if (accountEntry() && !this.ownerPage) refuseKitOwnerSession("a selection request with no owner page in front of the server");
    const owner = await this.ownerToken();
    if (!owner) {
      return null;
    }
    const detail: Record<string, unknown> = {
      type: detailType((wanted as LegacyGrantRequest).specVersion),
      source: { id: this.config.sourceId },
      purpose_code: wanted.purposeCode ?? this.config.purposeCode ?? "https://pdpp.dev/purpose/personal_analytics",
      access_mode: "continuous",
    };
    if (wanted.streams) {
      detail.streams = wanted.streams.map((stream) => {
        const s = stream as typeof stream & LegacyStreamExtras;
        return {
          name: s.name,
          // An absent `fields` is the request-time convenience AS-4 must expand,
          // so it has to reach the server absent rather than as an empty array.
          ...(s.fields ? { fields: [...s.fields] } : {}),
          // `view` at request scope, which is mutually exclusive with `fields`.
          // Emitted independently of `fields` on purpose: clause 6.8-1's negative
          // is a request carrying BOTH, and an adapter that dropped one could not
          // construct it.
          ...(s.view ? { view: s.view } : {}),
          // Emitted regardless of `specVersion`; see authorizeBody for why a case
          // must be able to put a v0.2 member on a v0.1 request on purpose.
          ...(s.necessity ? { necessity: s.necessity } : {}),
          ...(s.minimum ? { minimum: minimumBody(s.minimum) } : {}),
          // The request-level `time_range` applies to every stream the request
          // names (SelectionRequest.timeRange), and this server carries it per
          // stream. Without this the constraint never left the suite: the AS-2
          // time-range cases sent a plain request, the server accepted it
          // correctly, and the case read its own omission as the server failing
          // to refuse.
          ...(wanted.timeRange ? { time_range: { ...wanted.timeRange } } : {}),
        };
      });
    }
    if (wanted.purposeDescription !== undefined) {
      detail.purpose_description = wanted.purposeDescription;
    }
    // The request-level processing permissions go to the server as asked, so a reserved or unsupported one is
    // judged by the server's own answer (AS-14) rather than dropped here.
    if (wanted.processingPermissions !== undefined) {
      detail.processing_permissions = [...wanted.processingPermissions];
    }
    if (retention !== undefined) {
      detail.retention = { ...retention };
    }
    if (wanted.selectionPreset !== undefined) {
      detail.selection_preset = wanted.selectionPreset;
    }

    if (accountEntry() && this.ownerPage) {
      return await this.submitSelectionAtAccount(detail);
    }
    const headers = {
      authorization: `Bearer ${owner}`,
      "content-type": "application/json",
      ...(wanted.pdppVersion ? { "PDPP-Version": wanted.pdppVersion } : {}),
    };
    const sent = {
      method: "POST",
      url: `${this.config.baseUrl}/pdpp/v1/authorize`,
      headerNames: Object.keys(headers),
    } as const;
    const response = await fetch(sent.url, {
      method: sent.method,
      headers,
      body: JSON.stringify({
        client_id: this.config.clientId,
        redirect_uri: this.config.redirectUri,
        code_challenge: await s256Challenge(PKCE_VERIFIER),
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [detail],
      }),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const errorCode = (body as { error?: unknown } | undefined)?.error;
    const refusalReason = purposeRefusalReason(response.status, body, wanted.purposeDescription !== undefined);
    return {
      status: response.status,
      ...(typeof errorCode === "string" ? { errorCode } : {}),
      ...(refusalReason ? { refusalReason } : {}),
      body,
      request: sent,
    };
  }

  /**
   * The app's request pushed to Account, and what the app is told: Account's pushed-request answer (a refusal with its
   * status and OAuth error, or 201), or, when the Personal Server refuses it at the owner's page, the callback the page's
   * "Return to the app" sends the browser to. Nothing is built here: each answer is Account's own.
   */
  private async submitSelectionAtAccount(detail: Record<string, unknown>): Promise<SelectionOutcome | null> {
    const page = this.ownerPage as OwnerPage;
    const accountOrigin = this.config.account?.origin ?? "";
    const sent = { method: "POST", url: `${accountOrigin}/api/pdpp/par`, headerNames: ["content-type"] } as const;
    const opened = await page.open(
      {
        client_id: this.config.clientId,
        redirect_uri: this.config.redirectUri,
        code_challenge: await s256Challenge(PKCE_VERIFIER),
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [detail],
        state: "vana-adapter-state",
      },
      undefined,
      true
    );
    if (opened.kind === "review") {
      // Account's own answer to the push (its request_uri), so a case can tell a request that reached review from one that did not.
      return { status: 201, body: opened.requested?.status === 201 ? opened.requested.body : undefined, request: sent };
    }
    if (opened.pushRefusal) {
      const { status, errorCode } = opened.pushRefusal;
      return { status, ...(errorCode ? { errorCode } : {}), body: errorCode ? { error: errorCode } : undefined, request: sent };
    }
    if (opened.returned) {
      const error = new URL(opened.returned).searchParams.get("error");
      return {
        status: 302,
        ...(error ? { errorCode: error } : {}),
        body: undefined,
        redirect: { location: opened.returned, registeredUri: this.config.redirectUri },
        request: { method: "GET", url: opened.returned, headerNames: [] },
      };
    }
    return { status: 0, ownerPageRefusal: { reason: opened.reason, url: `${accountOrigin}/pdpp/authorize` }, body: undefined, request: sent };
  }

  /**
   * Submit a selection whose retention carries the given raw `max_duration`, through the same normal authorization
   * request as any selection (AS item 31). The value reaches the server unchanged: a non-day duration is the case.
   */
  submitRetentionSelection(wanted: LegacySelectionRequest, maxDuration: unknown): Promise<SelectionOutcome | null> {
    return this.submitSelection(wanted, { max_duration: maxDuration, on_expiry: "delete" });
  }

  /** The review request last sent for a staged request, and the status that answered it. */
  reviewExchange(handle: string): { readonly request: CapturedRequest; readonly status: number } | undefined {
    return this.reviewExchanges.get(handle);
  }

  /**
   * Read the resolved grant the server bound to a staged request, so AS-4 can
   * check that request-time conveniences were expanded before issuance.
   */
  async reviewedStreams(handle: string): Promise<readonly { name: string; fields: readonly string[] }[] | null> {
    const owner = await this.ownerToken();
    if (!owner) {
      return null;
    }
    const response = await fetch(`${this.config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(handle)}/review`, {
      headers: { authorization: `Bearer ${owner}` },
    });
    this.reviewExchanges.set(handle, {
      request: {
        method: "GET",
        url: `${this.config.baseUrl}/pdpp/v1/authorize/${handle}/review`,
        headerNames: ["authorization"],
      },
      status: response.status,
    });
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as {
      review?: { data?: { streams?: { name?: string; fields?: string[]; instance_ids?: string[] }[] } };
    };
    const streams = body.review?.data?.streams;
    if (!streams) {
      return null;
    }
    return streams.map((s) => ({ name: s.name ?? "", fields: [...(s.fields ?? [])] }));
  }

  /** Issue a grant carrying a refresh token, for the rotation/reuse oracle. */
  async issueRefreshableGrant(wanted: GrantRequest): Promise<RefreshableGrant | null> {
    const staged = await this.stageApproval(wanted);
    if (!staged?.reviewRevision) {
      return null;
    }
    const approved = await this.approveForTokens(staged.handle, staged.reviewRevision);
    return approved;
  }

  /** The RFC 9396 selection request this server expects, for both entry points. */
  private async authorizeBody(
    wanted: GrantRequest,
    client: { readonly clientId: string; readonly redirectUri: string } = {
      clientId: this.config.clientId,
      redirectUri: this.config.redirectUri,
    }
  ): Promise<Record<string, unknown>> {
    return {
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      code_challenge: await s256Challenge(PKCE_VERIFIER),
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [
        {
          type: detailType((wanted as LegacyGrantRequest).specVersion),
          source: { id: this.sourceFor(wanted) },
          purpose_code: wanted.purposeCode ?? this.config.purposeCode ?? "https://pdpp.dev/purpose/personal_analytics",
          access_mode: wanted.accessMode ?? "continuous",
          // Sent only when the case asked for retention terms, so no existing
          // request shape changes. Clause 7.2-2 requires the approval artifact
          // to STATE retention, and a server can only state what was requested
          // — it is a requested term, not one the AS invents.
          ...(wanted.retention
            ? {
                retention: {
                  max_duration: wanted.retention.maxDuration,
                  on_expiry: wanted.retention.onExpiry,
                },
              }
            : {}),
          // Core Section 6 places `client_claims` inside each
          // authorization_details entry. Sent only when the case supplied any,
          // so no existing request shape changes. If this deployment ignores
          // them, the 6.3-2 case sees no bound claims in the review body and
          // reports `skip` (the clause is conditional on claims being
          // rendered) rather than failing the server for a capability Core
          // does not require it to have.
          ...(wanted.clientClaims?.commitments?.length
            ? { client_claims: { commitments: [...wanted.clientClaims.commitments] } }
            : {}),
          streams: wanted.streams.map((stream) => {
            const s = stream as typeof stream & LegacyStreamExtras;
            return {
              name: s.name,
              // A grant requested by view name carries `view` and no `fields`: the two are mutually exclusive, and
              // the AS resolves the view at issuance (the case still records the fields it expects in `fields`).
              ...(s.view ? { view: s.view } : s.fields.length > 0 ? { fields: [...s.fields] } : {}),
              // `necessity` and `minimum` are emitted whenever the case set them,
              // WITHOUT checking `specVersion`. A case that puts a `minimum` on a
              // v0.1 request is exercising `v0.2/1-1` — the AS must reject it
              // rather than ignore it — and an adapter that stripped the member
              // would turn that case into a test of the adapter's own filtering.
              ...(s.necessity ? { necessity: s.necessity } : {}),
              ...(s.minimum ? { minimum: minimumBody(s.minimum) } : {}),
              // Sent only when the case named resources (clause 7.2-7), so no other request shape changes.
              ...(s.resources ? { resources: [...s.resources] } : {}),
              ...(wanted.timeConstraint
                ? {
                    time_range: {
                      ...(wanted.timeConstraint.from ? { since: wanted.timeConstraint.from } : {}),
                      ...(wanted.timeConstraint.to ? { until: wanted.timeConstraint.to } : {}),
                    },
                  }
                : {}),
            };
          }),
        },
      ],
    };
  }

  /** Redeem the authorization code the approval redirect carries, with PKCE. */
  private async exchangeCode(
    redirectUri: string,
    client: { readonly clientId: string; readonly redirectUri: string } = {
      clientId: this.config.clientId,
      redirectUri: this.config.redirectUri,
    }
  ): Promise<string | null> {
    const code = new URL(redirectUri).searchParams.get("code");
    if (!code) {
      return null;
    }
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      code_verifier: PKCE_VERIFIER,
    }).toString();
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
      ...(this.config.clientSecret !== undefined && {
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(this.config.clientSecret)}`).toString("base64")}`,
      }),
    };
    const captured = this.config.captureTokenExchanges
      ? await request(this.config.baseUrl, "/pdpp/v1/token", { method: "POST", headers, body: form })
      : undefined;
    const response = captured
      ? { ok: captured.status >= 200 && captured.status < 300, status: captured.status, headers: captured.headers }
      : await fetch(`${this.config.baseUrl}/pdpp/v1/token`, { method: "POST", headers, body: form });
    if (!response.ok) {
      return null;
    }
    const parsedBody: unknown = captured ? captured.json : await (response as Response).json();
    const token = parsedBody as { access_token?: string };
    if (token.access_token) {
      this.lastTokenResponseBody = parsedBody;
      // Recorded only for a response that actually carried a token: clause
      // 10.2-4 binds "every successful token response that contains an access
      // token or refresh token", so headers from a tokenless response would be
      // evidence about a different obligation.
      this.lastTokenResponseHeaders = Object.fromEntries([...response.headers].map(([k, v]) => [k.toLowerCase(), v]));
      this.lastTokenResponseStatus = response.status;
      if (captured) this.tokenExchanges.set(token.access_token, captured);
    }
    return token.access_token ?? null;
  }

  /**
   * Approve a staged request and redeem its code, keeping the refresh token.
   *
   * `exchangeCode` deliberately returns only the access token, because that is
   * all every other case should see. The rotation oracle needs the family, so it
   * redeems here instead of widening the common path.
   */
  private async approveForTokens(handle: string, revision: string): Promise<RefreshableGrant | null> {
    const owner = await this.ownerToken();
    if (!owner) {
      return null;
    }
    const approved = await fetch(`${this.config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(handle)}/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify({ review_digest: revision }),
    });
    if (!approved.ok) {
      return null;
    }
    const { redirect_uri: redirectUri } = (await approved.json()) as { redirect_uri?: string };
    const code = redirectUri ? new URL(redirectUri).searchParams.get("code") : null;
    if (!code) {
      return null;
    }
    const redeemed = await this.redeem(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: this.config.clientId,
        redirect_uri: this.config.redirectUri,
        code_verifier: PKCE_VERIFIER,
      })
    );
    return redeemed && "refused" in redeemed ? null : redeemed;
  }

  /** One token-endpoint redemption, shaped as a refreshable family member. */
  private async redeem(form: URLSearchParams): Promise<RefreshableGrant | RefreshRefusal | null> {
    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/pdpp/v1/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
    } catch {
      return null;
    }
    if (!response.ok) {
      if (isNonDecision(response.status) || response.status >= 500) {
        return null;
      }
      let errorCode: string | undefined;
      try {
        const body: unknown = await response.json();
        if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
          errorCode = body.error;
        }
      } catch {
        // The status is still an observed refusal, but its error code is unavailable.
      }
      return { refused: true, status: response.status, ...(errorCode === undefined ? {} : { errorCode }) };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    if (typeof body !== "object" || body === null || !("access_token" in body) || !("refresh_token" in body)) {
      return null;
    }
    if (
      typeof body.access_token !== "string" ||
      body.access_token.trim().length === 0 ||
      typeof body.refresh_token !== "string" ||
      body.refresh_token.trim().length === 0
    ) {
      return null;
    }
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      // The token endpoint's own body, as received: AS-32 compares the grant it carries across a refresh.
      tokenResponseBody: body,
      refresh: (token: string) =>
        this.redeem(
          new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: token,
            client_id: this.config.clientId,
          })
        ),
    };
  }

  /**
   * The whole journey, for cases that just need a grant: stage, then approve
   * with the revision the server issued. Built on stageApproval so there is one
   * implementation of the flow rather than two that can drift apart.
   */
  async issueGrant(wanted: GrantRequest): Promise<IssuedGrant | null> {
    const staged = await this.stageApproval(wanted);
    if (!staged) {
      return null;
    }
    const issued = await staged.approve(staged.reviewRevision);
    return issued ? await this.withBeginningSyncInventory(issued, wanted) : issued;
  }

  private beginningSyncInventory?: ReturnType<typeof vanaBeginningSyncInventory>;

  /**
   * Attach `beginningSyncInventory` for the first granted stream the launcher seeded, and only when the request put no
   * resources list or time window on that stream (such a grant sees every seeded record). The inventory comes from the
   * seed fixtures' own list of launcher-written ids and the grant's introspection bindings, never from a record read.
   */
  private async withBeginningSyncInventory(issued: IssuedGrant, wanted: GrantRequest): Promise<IssuedGrant> {
    this.beginningSyncInventory ??= vanaBeginningSyncInventory(
      {
        baseUrl: this.config.baseUrl,
        clientId: this.config.clientId,
        ownerBootstrapToken: this.config.ownerBootstrapToken,
        purposeCode: this.config.purposeCode ?? "https://pdpp.dev/purpose/personal_analytics",
        redirectUri: this.config.redirectUri,
      },
      this.config.sourceId
    );
    if (wanted.timeConstraint) {
      return issued;
    }
    for (const stream of issued.streams) {
      const asked = wanted.streams.find((entry) => entry.name === stream.name) as
        | { readonly resources?: readonly unknown[] }
        | undefined;
      if (!asked || (asked.resources?.length ?? 0) > 0) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: the first stream with a defined inventory ends the search.
      const inventory = await this.beginningSyncInventory(issued.accessToken, stream.name).catch(() => undefined);
      if (inventory) {
        return { ...issued, beginningSyncInventory: inventory };
      }
    }
    return issued;
  }

  /**
   * Mint a token bound to a grant at a CHOSEN grant-schema version (clause
   * 7.4-2), through the ordinary consent journey.
   *
   * This AS stamps `grant.version` from the revision the selection request
   * asks for and from nothing else: the v0.1 detail type yields `0.1.0`, the
   * v0.2 type yields `0.2.0` (core `tokens.ts` / `types.ts`). So exactly two
   * versions are mintable, and this maps each to the request that produces
   * it rather than editing a grant body -- a suite-authored artifact would
   * test the suite's idea of the grant schema instead of the target's.
   *
   * Any other version returns null, which reports RS-11 `skip`. That is the
   * honest outcome: refusing to ISSUE a grant at an unknown major is not the
   * obligation 7.4-2 states (which is on the RS refusing to ENFORCE one), and
   * the only way to hand the RS such a grant here would be to forge it.
   */
  async grantWithSchemaVersion(
    version: string,
    wanted: GrantRequest
  ): Promise<{ readonly accessToken: string; readonly grantId: string } | null> {
    const revision = GRANT_SCHEMA_VERSIONS[version];
    if (!revision) {
      return null;
    }
    const issued = await this.issueGrant({ ...wanted, specVersion: revision } as LegacyGrantRequest);
    return issued ? { accessToken: issued.accessToken, grantId: issued.grantId } : null;
  }

  async revokeGrant(grantId: string): Promise<void> {
    const owner = await this.ownerToken();
    // Form-encoded, not JSON. This server splits its bodies deliberately: the
    // consent endpoints take JSON while /token, /introspect and /revoke take
    // form encoding, matching the OAuth endpoints they mirror. Sending JSON here
    // returns 400 "grant_id is required", the revoke never lands, and the
    // revocation oracle then reports a target that enforces revocation correctly
    // as failing to — which is exactly what this adapter got wrong first time.
    //
    // The route also requires the owner's disposition for the data the client
    // holds and answers 400 without one. "keep" ends the grant and removes
    // nothing, which is all the revocation oracles need.
    recordOwnerAction({ action: "end-grant", path: "server-route", route: "POST /pdpp/v1/revoke", site: "vana-ps-adapter.revokeGrant", grants: 1, why: WHY.setup });
    await fetch(`${this.config.baseUrl}/pdpp/v1/revoke`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(owner ? { authorization: `Bearer ${owner}` } : {}),
      },
      body: new URLSearchParams({ grant_id: grantId, disposition: "keep" }).toString(),
    });
  }

  /**
   * Absent by design rather than by omission: this deployment binds one owner to
   * the server, so there is no second subject to prove isolation against. RS-12
   * reports `skip` naming that, which is honest — the requirement is untested
   * here, not satisfied.
   */
  // Not `async` without an await: the adapter contract is async because a real
  // adapter does I/O to mint a token. This deployment has no second subject.
  foreignSubjectOwnerToken(): Promise<string | null> {
    return Promise.resolve(null);
  }

  /** Change exactly one field on a uniquely observed disposable owner row. */
  async writeRecordField(stream: string, recordId: string, field: string, value: unknown): Promise<boolean> {
    const seeded = this.config.streams.find((entry) => entry.name === stream);
    if (!seeded) return false;
    const owner = await this.ownerToken();
    if (!owner) return false;
    const object = (candidate: unknown): Record<string, unknown> =>
      candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)
        ? candidate as Record<string, unknown>
        : {};

    const streamPath = `/v1/streams/${encodeURIComponent(stream)}`;
    const read = await request(this.config.baseUrl, `${streamPath}/records`, {
      token: owner,
      query: { limit: "100" },
    });

    // A record id is unique within an instance, not across them. Never take
    // one record's body and assign it to a handle from an unrelated review.
    const rows = object(read.json).data;
    if (read.status !== 200 || !Array.isArray(rows)) return false;
    const matches = rows.map(object).filter((row) => row.id === recordId && row.deleted !== true);
    if (matches.length !== 1) return false;
    const { data, instance_id: instance } = matches[0]!;
    if (!data || typeof data !== "object" || Array.isArray(data) ||
      typeof instance !== "string" || !instance) return false;
    if (seeded.disposableOwnerRecords && !seeded.disposableOwnerRecords.some((row) =>
      row.id === recordId && row.instanceId === instance)) return false;

    const metadata = await request(this.config.baseUrl, streamPath, { token: owner });
    const declaration = object(metadata.json);
    const properties = object(object(declaration.schema).properties);
    if (metadata.status !== 200 || !Array.isArray(declaration.primary_key) ||
      declaration.primary_key.includes(field) || !Object.hasOwn(properties, field)) return false;

    // The suite independently reads back the exact value it supplied. If the
    // product schema refuses that value, leave the fixture unresolved.
    const response = await fetch(
      `${this.config.baseUrl}${streamPath}/records/ingest?${writeQuery(this.config.sourceId)}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
        body: JSON.stringify([
          { instance, key: recordId, emitted_at: new Date().toISOString(), data: { ...data, [field]: value } },
        ]),
      }
    );
    if (!response.ok) return false;
    return object(await response.json().catch(() => undefined)).accepted === 1;
  }

  /**
   * The blob `vana-target.sh` uploaded and referenced from a seeded record.
   *
   * Reports the digest and length the SEEDER computed from the bytes it sent,
   * never anything read back from the target — the case's whole job is to
   * check that what the fetch returns is what was stored, and an expectation
   * sourced from the server under test could not fail.
   */
  blobFixture(): Promise<BlobFixture | null> {
    const fixture = this.config.blobFixture;
    if (!fixture) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      blobId: fixture.blobId,
      mimeType: fixture.mimeType,
      digest: { sha256: fixture.sha256, length: Number(fixture.sizeBytes) },
      // The stored bytes themselves, for RS-1's range case. These are the literal that `seed_blobs` in
      // scripts/vana-target.sh uploads as the in-grant blob; the seeder hashes the same literal into
      // sha256 and sizeBytes, so change all three together.
      rawBytes: new TextEncoder().encode("conformance-blob-in-grant"),
      grantRequest: {
        streams: [{ name: fixture.stream, fields: [...fixture.fields] }],
      },
      ...(fixture.outOfGrantBlobId === undefined ? {} : { outOfGrantBlobId: fixture.outOfGrantBlobId }),
    });
  }

  /**
   * A token bound to a grant that has genuinely expired under this
   * deployment's own operator policy — never a fabricated token, a shortened
   * global default, or a different issuer.
   *
   * Drives the real authorize → review → approve → PKCE-redeem journey for
   * `expiryFixture.clientId`, the SAME journey every other case uses, just
   * against the dedicated short-lived client. Before returning, it proves the
   * SAME token reads the expected seeded record (the positive control AS-8's
   * case needs to isolate expiry as the cause of the later refusal, mirroring
   * the revocation case's before/after pair), then sleeps past the
   * deployment-configured lifetime and returns that SAME token unchanged.
   *
   * Returns null only when the fixture is not configured. For configured fixtures, the
   * positive control is a hard precondition: a denied, malformed, empty, or
   * mismatched pre-expiry read throws, so a broken fixture surfaces as AS-8
   * `fail` rather than a silent `skip` that would look identical to "no
   * expiry support configured".
   */
  async expiredGrantToken(streamName?: string): Promise<string | null> {
    const fixture = this.config.expiryFixture;
    if (!fixture) {
      return null;
    }
    // The grant covers the stream the case will read: a token for another stream is refused for scope, not expiry.
    const stream = this.config.streams.find((s) => s.name === (streamName ?? fixture.stream)) ?? this.config.streams[0];
    if (!stream) {
      throw new Error("Configured expiry fixture requires a seeded stream.");
    }

    const staged = await this.stageApproval(
      { streams: [{ name: stream.name, fields: [...stream.fields] }] },
      { clientId: fixture.clientId, redirectUri: fixture.redirectUri }
    );
    if (!staged) {
      throw new Error("Configured expiry fixture could not establish authorization.");
    }
    const requestedAt = Date.now();
    const grant = await staged.approve(staged.reviewRevision);
    if (!grant) {
      throw new Error("Configured expiry fixture could not obtain a grant token.");
    }

    const before = await fetch(`${this.config.baseUrl}/v1/streams/${encodeURIComponent(stream.name)}/records`, {
      headers: { authorization: `Bearer ${grant.accessToken}` },
    });
    if (before.status !== 200) {
      throw new Error(
        `expiryFixture is configured but the pre-expiry read of stream "${stream.name}" returned ${before.status}, not 200. The positive control this oracle needs (proof the token worked before expiry) did not hold.`
      );
    }
    const body = (await before.json().catch(() => undefined)) as { data?: unknown } | undefined;
    if (!(Array.isArray(body?.data) && body.data.length > 0)) {
      throw new Error(
        `expiryFixture is configured but the pre-expiry read of stream "${stream.name}" returned no records. The positive control this oracle needs did not hold.`
      );
    }

    // Wait on the product's real clock until two seconds past the ending the product answered for this grant.
    const answered = Date.parse(String((grant.rawGrant as { expires_at?: unknown } | undefined)?.expires_at ?? ""));
    const ending = Number.isFinite(answered) ? answered : requestedAt + fixture.grantLifetimeSeconds * 1000;
    await sleep(Math.max(0, ending + 2000 - Date.now()));

    return grant.accessToken;
  }

  // HOOKS THIS DEPLOYMENT CANNOT SUPPLY, and why each is absent rather than
  // faked. Every one of them reports its case `skip`; none of the three is a
  // finding against the target, and none can be closed from the adapter
  // without manufacturing an artifact the server never issued.
  //
  // `tokenWithIntrospectedKind` (RS-4, clause 8.2-3) is not supplied on the measured server: this server defines
  // exactly the two kinds Core does, `pdpp_token_kind` is written by `PdppTokenService.issueAccessToken` as `owner` or
  // `client`, and no route, parameter or configuration reaches that column. The case runs on a throwaway server instead
  // (vana-ps-disposable.ts, `withUnrecognizedTokenKind`) as an isolated control: a genuine grant's token is issued through
  // the ordinary routes, the stopped server's store gets that token's kind rewritten to one this build does not define
  // (vana-ps-stored-token.ts: the state a store written by a build that defines more kinds would hold), and the server is
  // started again. A suite-minted string is a token of NO kind, which this server rejects at authentication for an
  // entirely different reason, so none is used.
  //
  // `expireSyncCursor` (RS-7, clause 4.3-2). This deployment never retires a
  // cursor it issued. `CursorExpiredError` is thrown from exactly one place in
  // `pdpp-records-sqlite-store.ts`: a `changes_since` token that does not
  // decode as base64url JSON at all. There is no retention window over
  // `pdpp_record_changes`, no pruning pass and no operator route that ages a
  // token, so there is nothing to ask the target to do. Expiry is a MAY, and
  // declining it is not a violation -- but the ONE honest way to reach this
  // clause would be to hand the server a token it did not issue, which is
  // exactly what the hook exists to avoid.
  //
  // `reissueAgainstConsumedGrant` (AS-10). A `single_use` grant is consumed
  // atomically at its first client-token issuance
  // (`issueAccessToken(consumeSingleUse)`), and this server offers no second
  // way to aim the token endpoint at an already-issued grant id: an
  // authorization code is minted once, at approve time, for one grant;
  // `redeemAuthorizationCode` burns it via `consumeAuthCode` before it reads
  // anything else; a second approve on the same session is refused as already
  // decided; and a `single_use` grant is issued no refresh token. So replaying
  // the code is refused at the CODE layer ("authorization code is invalid,
  // expired, or already redeemed") and never reaches the consumption check.
  // Implementing the hook that way would return null -- which the case reads
  // as the conformant outcome -- for a reason that has nothing to do with
  // grant consumption, so the case would pass on evidence about something
  // else. Absent is the honest state.
}
