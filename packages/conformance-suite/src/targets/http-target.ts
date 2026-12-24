// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An adapter for a real PDPP server reached over HTTP.
//
// This is the adapter a vendor actually uses, and the one that proves the suite
// is not shaped around its own bundled fixture. It contains no knowledge of any
// particular implementation: the Section 8 endpoint paths are the spec's, and
// everything deployment-specific — base URL, how to obtain tokens, what was
// seeded — arrives as configuration.
//
// Two provisioning strategies are supported, because the spec deliberately
// leaves credential acquisition out of scope (Core Section 8 "Authentication")
// and real deployments differ:
//
//   `preprovisioned` — the operator supplies tokens they minted out of band.
//     Works against any target, including one with no automatable grant flow,
//     which is the common case for a first integration run.
//   `endpoint` — the suite calls a grant-issuing endpoint the target exposes.
//     Needed for the cases that must issue a grant of a specific shape
//     (field-narrowed projections, revocation) rather than reuse a fixed one.
//
// Where a strategy cannot supply what a case needs, the adapter returns null and
// the case reads Not verified with the reason. It never fabricates a token, because
// a case that silently tests nothing is worse than one that reports a gap.
//
// Several methods are `async` without awaiting: the TargetAdapter contract is
// async because a real adapter may do I/O to mint a token. This one reads
// credentials the operator supplied in config, so there is nothing to await.

// biome-ignore-all lint/suspicious/useAwait: the TargetAdapter contract is async; this adapter reads operator-supplied config.

import { declaredAbsentSurfaces } from "../harness/declared-surface-classification.ts";
import { withBeginningSyncInventory } from "../harness/grant-inventory.ts";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { rfc8414Document, rfc8414MetadataUrl } from "../harness/evidence-routes.ts";
import type {
  GrantRequest,
  IssuedGrant,
  SeededStream,
  TargetAdapter,
  TargetCapabilities,
  TargetReviewIdentity,
} from "../harness/adapter.ts";
import { CaseRecoveryError } from "../harness/case-lifecycle-fence.ts";
import { CaseStop, stop } from "../harness/case-stop.ts";
import { publishedFailure } from "../harness/published-failure.ts";
import { isBootCredentialAdoptionError } from "../harness/boot-adoption-error.ts";
import { clientByName } from "../harness/families/flip-auth-pushed-approval.ts";
import { frozenWindowMatches, hasFrozenWindow, returnedGrantStreams } from "../harness/grant-readback.ts";
import { type InProcessResponse, type PdppResponse, request, resolveResponseLink } from "../harness/http.ts";
import { clientRevocation } from "../harness/families/flip-life-members.ts";
import { ProductAnswer, validProductMember } from "../harness/product-answer.ts";
import { authorizationKitMembers, type DeclarationRevisionMembers } from "../harness/families/authorization-kit-members.ts";
import type { CompanionAuthorization } from "../harness/families/authorization.ts";
import { authorizationFamilyFromKit, suiteBuildsAuthorizationFamily } from "../harness/families/authorization-from-kit.ts";
import { severalGrantsFromKit } from "../harness/families/several-grants-from-kit.ts";
import { ownerSetsExpiry, shortGrantEnding, suiteBuildsTokensFamily, tokensFamilyFromKit } from "../harness/families/tokens-from-kit.ts";
import { fixtureMembers, type KitTargetMembers, kitTargetMembers } from "../harness/kit-target-members.ts";
import { ownerSignerEntry } from "../harness/browser/flip-pages-owner-browser.ts";
import { AuthorizationJourney, type InstancePick } from "../harness/journey/authorization-journey.ts";
import { recoveryFromFamily } from "../harness/families/flip-life-recovery.ts";
import { ownerLifecycleFromKit } from "../harness/families/flip-owner-lifecycle.ts";
import type { TokenLifecycleFamily } from "../harness/families/tokens.ts";
import { baseValues, connectionOf, type KitRun, ownerReadScopeOf, routeContext, secretOf, writeConnectionHandle } from "../harness/kit/kit-config.ts";
import { callRoute, type TemplateValues } from "../harness/kit/route-template.ts";
import { productSourceId, sourceAliasOf } from "../harness/journey/api-approval.ts";
import { observerReceipts } from "../harness/observers/index.ts";
import type { ContractInventoryInput } from "../harness/observers/contract-inventory.ts";
import { companionTokenProbe, type ResourceKitParts, ownerGrantListOfKit, resourceFamilyFromReads, servedSourcesOfKit, subjectIdOfKit, resourceStatementsOfKit, suiteBuildsResourceFamily } from "../harness/resource-family-reads.ts";
import { DEFAULT_SOURCE } from "../harness/client-selection.ts";
import { kitTokenOwnerControls } from "../harness/families/tokens-owner-controls.ts";
import { kitEndGrant } from "../harness/seed/grant-end.ts";
import { kitIntrospect, kitIntrospectByScope } from "../harness/seed/token-introspect.ts";
import { kitLocalIntrospection } from "../harness/kit/local-introspection.ts";
import { otherOwnerServerOpener, sharedOwnerServerOpener, sharesServerBetweenOwners } from "../harness/seed/other-owner-server.ts";
import { type RevocationInterruption, revocationInterruption } from "../harness/families/revocation-interruption.ts";
import { caseChannelFromEnv, onProductBoot, onProductRecovery, operatorDiagnosticControl } from "../harness/case-channel-client.ts";
import { noteProductRestarted } from "../harness/seed/minted-owner.ts";
import { declaredFieldsOfDeclaration } from "../harness/families/owner-page-choice.ts";
import { refreshRunSecrets } from "../harness/kit/run-secrets-refresh.ts";
import { ownerProofRoute, sendBootstrapHistory } from "../harness/kit/history-recovery.ts";
import type { DeploymentLifetimes, LifecycleDeployment } from "../harness/lifecycle-deployment.ts";
import { parseProseReadings } from "../tests/prose-reading.ts";
import type { WholeStoreBackup } from "../harness/whole-store-backup.ts";
import { channelWholeStore, type ProductLifecycleMembers, runLifecycleDeployment, runOffersLifecycle } from "../harness/run-lifecycle-deployment.ts";
import { declarationFacts } from "../harness/seed/declaration-facts.ts";
import { seedSelectionSource, selectionDescriptors } from "../harness/seed/selection-seed.ts";
import { ownerQueryNow, ownerScopes } from "../harness/seed/owner-scopes.ts";
// flip:res
import { documentHostAddresses, withoutDocumentHost, type Connect } from "../harness/kit/outbound-trace.ts";
import { capturedLocalLifetime, SHORT_ACCESS_TOKEN_SECONDS } from "../harness/kit/local-lifetime.ts";
import { missingBindingLoader, persistedStateLoader, storedGrantFault } from "../harness/seed/persisted-state-load.ts";
import { ownerDeleteUndo, ownerInstanceControl } from "../harness/families/flip-res-owner-instance.ts";
import { FOREIGN_SOURCE, withForeignSource } from "../harness/seed/flip-res-foreign-source.ts";
import { mintSourceWideCredential } from "../harness/seed/source-connection.ts";
import { syncHistoryOfKit } from "../harness/seed/sync-history.ts";
import { seedResourceCast, seededStreamsOf, type StreamDescriptor } from "../harness/seed/cast-seed.ts";
import type { SentDeclaration } from "../harness/families/resources-from-routes.ts";
import { declaredFieldControl } from "../harness/seed/legacy-declaration.ts";
import { SOURCE_SENTINEL_RECORD } from "../harness/families/flip-owner-evidence.ts";
import { legacySeedExtra } from "../harness/seed/legacy-extras.ts";
import { legacyFixtures, type LegacyFixtures } from "../harness/seed/legacy-fixtures.ts";
import type { ResourceControls, ResourceGrant, ResourceIntrospectionFacet, ResourcesFamily } from "../harness/families/resources.ts";
import type { IntrospectedIssuance } from "../harness/separated-introspection.ts";
import { kitResourceControls, seededRecordsOf } from "../harness/seed/record-writes.ts";
import type { Evidence } from "../report/result.ts";
import { observeBoundTopology } from "../harness/kit/topology-evidence.ts";
import { type ApplicabilityDeclarations, validTopologyEvidence } from "../requirements/applicability.ts";
import type { Role } from "../requirements/catalog.ts";
import type { AbsenceProbeRow } from "../harness/absence-probes.ts";
import type { TargetDeclarations } from "../requirements/declared-outcomes.ts";
import { type AbsenceDecision, PROBES_WRITTEN, type ProbeWorld, decideAbsence } from "../run/absence-3.ts";
import { declProcedures } from "../run/flip-decl-procedures.ts"; // flip:decl
import type { ReadRepoFile } from "../run/citations-3.ts";
import type { SubjectPins } from "../report/subject.ts";
import { probeWorldFor } from "../run/probe-world-3.ts";

/** A grant the operator minted out of band, described so cases can match it. */
export interface PreprovisionedGrant extends GrantRequest {
  readonly accessToken: string;
  readonly grantId: string;
  /** Actual grant artifact captured at issuance, when available. */
  readonly rawGrant?: unknown;
}

export interface HttpTargetConfig {
  /** Independent, reviewed target description of in-process resolution; never inferred from a kit token route. */
  readonly localResourceResolution?: { readonly source: string };
  readonly baseUrl: string;
  readonly capabilities: TargetCapabilities;
  /** A token whose grant has already expired. Without it, expiry is not demonstrable. */
  /** Independently known stream in the expired token's issued grant. */
  readonly expiredGrantStream?: string;
  readonly expiredGrantToken?: string;
  /** A second subject's owner token. Without it, RS-12 cannot be demonstrated. */
  readonly foreignSubjectOwnerToken?: string;
  readonly grants?: {
    /** Grants minted out of band, matched to the complete requested shape. */
    readonly preprovisioned?: readonly PreprovisionedGrant[];
    /**
     * An endpoint the suite may POST a grant request to, returning
     * `{ grant_id, access_token, grant? }`. The optional grant is the actual
     * issued artifact. Deployment-specific and not part of Core;
     * a target without one still runs every case that fits a preprovisioned grant.
     */
    readonly issueEndpoint?: string;
    /** An endpoint the suite may POST `{ grant_id }` to in order to revoke. */
    readonly revokeEndpoint?: string;
    /** Bearer credential authorizing the two endpoints above. */
    readonly adminToken?: string;
  };
  /**
   * What the product supplies so the suite loads its own test records and obtains owner approval itself (adapter
   * contract `parameters.json`, with the run's private values). Absent: the resources family stops at the fixture.
   */
  readonly kit?: KitRun;
  /**
   * The product's version 3 declaration. With it, setup() sends the probe of every item answered `false` once the
   * product is seeded and granted, and reads the lines the answers cite through `readRepoFile`. Absent: nothing is probed.
   */
  readonly declaration?: Readonly<Record<string, unknown>>;
  /** The files of the product at its pin; a citation outside them fails the declaration. */
  readonly readRepoFile?: ReadRepoFile;
  /**
   * The release owner's signed contract inventory, once the suite has verified it, and where the product serves each
   * contract's document. Absent: the contract-inventory records keep their not-run reason.
   */
  readonly contractInventory?: ContractInventoryInput;
  readonly ownerToken?: string;
  /** Path prefix the Section 8 endpoints extend. Defaults to "/v1". */
  readonly queryBase?: string;
  readonly reviewIdentity?: TargetReviewIdentity;
  /** The exact party, artifacts and configuration the run assesses; the report records its digest, which signed statements must match. */
  readonly subject?: SubjectPins;
  readonly roles: readonly Role[];
  /** Streams the operator seeded, with the shape the suite needs to build requests. */
  readonly streams: readonly SeededStream[];
  readonly targetId: string;
  readonly targetVersion: string;
  /** Where the target publishes its RFC 9728 metadata document. */
  readonly wellKnownPath?: string;
}

function sameFieldSet(a: readonly string[], b: readonly string[]): boolean {
  const fields = new Set(b);
  return (
    a.length === b.length &&
    fields.size === b.length &&
    new Set(a).size === a.length &&
    a.every((field) => fields.has(field))
  );
}

function matchesPreprovisionedWindow(
  grant: PreprovisionedGrant,
  wanted: GrantRequest,
  seeded: readonly SeededStream[]
): boolean {
  const window = wanted.timeConstraint;
  if (grant.rawGrant === undefined) {
    return isDeepStrictEqual(grant.timeConstraint, window);
  }
  if (grant.timeConstraint !== undefined && !isDeepStrictEqual(grant.timeConstraint, window)) {
    return false;
  }
  if (!window) {
    return !hasFrozenWindow(grant.rawGrant, grant.grantId);
  }
  if (wanted.streams.length === 0) {
    return false;
  }
  // The window applies to every requested stream, so each must carry exactly this window.
  return wanted.streams.every((stream) => {
    const declared = seeded.find(
      ({ name, consentTimeField }) => name === stream.name && consentTimeField === window.field
    );
    const format =
      declared?.consentTimeFieldFormat ?? ((window.from ?? window.to)?.length === 10 ? "date" : "date-time");
    return frozenWindowMatches(grant.rawGrant, grant.grantId, stream.name, format, window);
  });
}

/**
 * Whether a preprovisioned grant satisfies a case's request exactly.
 *
 * Exact match, not superset: a case narrowing a projection to two fields and
 * receiving a three-field grant would "pass" its leak check against a grant that
 * never excluded anything. Matching loosely here would quietly defeat the
 * field-projection oracle, so a near-miss is Not verified rather than a substitution.
 */
function satisfies(grant: PreprovisionedGrant, wanted: GrantRequest, seeded: readonly SeededStream[]): boolean {
  if (
    grant.streams.length !== wanted.streams.length ||
    grant.accessMode !== wanted.accessMode ||
    grant.purposeCode !== wanted.purposeCode ||
    !matchesPreprovisionedWindow(grant, wanted, seeded) ||
    !isDeepStrictEqual(grant.retention, wanted.retention) ||
    !isDeepStrictEqual(grant.clientClaims, wanted.clientClaims)
  ) {
    return false;
  }
  const actual = grant.rawGrant === undefined ? grant.streams : returnedGrantStreams(grant.rawGrant, grant.grantId);
  if (!actual || actual.length !== wanted.streams.length) {
    return false;
  }
  return wanted.streams.every((want) => {
    const got = grant.streams.find((s) => s.name === want.name);
    const observed = actual.filter(({ name }) => name === want.name);
    return (
      got !== undefined &&
      got.view === want.view &&
      observed.length === 1 &&
      !!observed[0] &&
      sameFieldSet(observed[0].fields, want.fields)
    );
  });
}

/** True unless the kit declares its configurations and lists no `confidentialClient` build (the product then registers it on every start). */
export function needsConfidentialRestart(parameters: { readonly configurations?: { readonly builds: readonly string[] } | undefined }): boolean {
  return parameters.configurations === undefined || parameters.configurations.builds.includes("confidentialClient");
}

/** The `fetch_url` the resource server put on one file's `blob_ref`, as the grant's token lists the stream (Core: get a blob). */
async function recordFileLink(queryBase: string, stream: string, token: string, blobId: string): Promise<string | undefined> {
  const list = await request(queryBase, `${new URL(queryBase).pathname.replace(/\/$/u, "")}/streams/${encodeURIComponent(stream)}/records`, { token, query: { limit: "100" } });
  const rows = (list.json as { data?: readonly { data?: { blob_ref?: { blob_id?: unknown; fetch_url?: unknown } } }[] } | undefined)?.data;
  const link = list.status === 200 ? rows?.map((row) => row.data?.blob_ref).find((ref) => ref?.blob_id === blobId)?.fetch_url : undefined;
  return typeof link === "string" ? resolveResponseLink(list, link) : undefined;
}


export class HttpTargetAdapter implements TargetAdapter {
  private readonly seededDeclarationIdentity = {};
  private readonly stopBootListener: () => void;
  private readonly stopRecoveryListener: () => void;
  readonly targetId: string;
  readonly targetVersion: string;
  readonly baseUrl: string;
  families?: NonNullable<TargetAdapter["families"]>;
  /** What the product needs on an owner-token read, from the kit's `ownerReadScope`; absent when the kit declares none. */
  ownerReadParams?: Readonly<Record<string, string>>;
  queryBase: string | undefined;
  readonly queryBaseRequired = true;
  readonly wellKnownPath: string | undefined;
  readonly reviewIdentity?: TargetReviewIdentity;
  readonly subject?: SubjectPins;
  readonly roles: readonly Role[];
  readonly capabilities: TargetCapabilities;
  /** Records the suite observed Not applicable from the declaration's `false` answers (set by setup()). */
  declarations?: TargetDeclarations;
  /** What setup() decided from the declaration's `false` answers: contradictions, failed citations, not-run reasons. */
  absenceDecision?: AbsenceDecision;
  /** The topology the kit declared, with the product's own discovery documents as its evidence (set by setup(), only when they show it). */
  applicability?: ApplicabilityDeclarations;
  private probeRows: readonly AbsenceProbeRow[] | undefined;
  private readonly config: HttpTargetConfig;
  protected journey: Promise<AuthorizationJourney> | undefined;
  private seeding: ReturnType<HttpTargetAdapter["seed"]> | undefined;
  /** The members the kit's routes give this target (harness/kit-target-members.ts); the same function builds a product's own module's. */
  private readonly members: KitTargetMembers;
  declare readonly stageApproval?: NonNullable<TargetAdapter["stageApproval"]>;
  declare readonly stageUnredeemed?: NonNullable<TargetAdapter["stageUnredeemed"]>;
  declare readonly issueRefreshableGrant?: NonNullable<TargetAdapter["issueRefreshableGrant"]>;
  declare readonly reviewExchange?: NonNullable<TargetAdapter["reviewExchange"]>;
  declare readonly reviewedStreams?: NonNullable<TargetAdapter["reviewedStreams"]>;
  declare readonly grantWithSchemaVersion?: NonNullable<TargetAdapter["grantWithSchemaVersion"]>;
  declare readonly submitDeclaration?: NonNullable<TargetAdapter["submitDeclaration"]>;
  declare readonly submitDeclarationDocument?: NonNullable<TargetAdapter["submitDeclarationDocument"]>;
  declare readonly submitSelection?: NonNullable<TargetAdapter["submitSelection"]>;
  declare readonly submitRetentionSelection?: NonNullable<TargetAdapter["submitRetentionSelection"]>;
  declare readonly selectionFixture?: NonNullable<TargetAdapter["selectionFixture"]>;
  declare readonly blobFixture: NonNullable<TargetAdapter["blobFixture"]>;
  declare readonly exactInstantListFixture: NonNullable<TargetAdapter["exactInstantListFixture"]>;
  declare readonly fieldRefusalFixture: NonNullable<TargetAdapter["fieldRefusalFixture"]>;
  declare readonly resourceReferenceFixture: NonNullable<TargetAdapter["resourceReferenceFixture"]>;
  declare readonly singleInstanceClientReadFixture: NonNullable<TargetAdapter["singleInstanceClientReadFixture"]>;
  declare readonly singleInstanceOwnerReadFixture: NonNullable<TargetAdapter["singleInstanceOwnerReadFixture"]>;
  declare readonly sparseProjectionFixture: NonNullable<TargetAdapter["sparseProjectionFixture"]>;
  declare readonly selectionPresetForControl?: string;
  declare readonly selectionCapabilitiesArePublic?: true;
  declare readonly resourceSelection?: NonNullable<TargetAdapter["resourceSelection"]>;
  private selectionSeeded?: ReturnType<HttpTargetAdapter["seedSelection"]>;
  /** The suite's own seeded declaration and cast, kept once setup() has seeded them: the facts the members below read. */
  /** The streams the suite's seed loaded, set once setup has read them back. */
  private seededStreams: readonly SeededStream[] = [];
  private seededDeclared?: { readonly declaration: SentDeclaration<StreamDescriptor>; readonly fixture: NonNullable<Awaited<ReturnType<HttpTargetAdapter["seed"]>>["fixture"]> };
  /** What the product's own metadata showed of the declared streams: read once per run. */
  private declaredFacts?: ReturnType<typeof declarationFacts>;

  /** The run's whole-store copy and restore, when its case channel offers a state copy (set by setup()). */
  private wholeStore: WholeStoreBackup | undefined;
  /** The run's read-only search of the product's state folder, when a run offers one. */
  private searchState: ((values: readonly string[]) => Promise<{ readonly files: number; readonly found: readonly boolean[] }>) | undefined;

  /** The run's one record of the fixture source's declaration revisions (set by setup(); the family and the selection fixture share it). */
  private revisions: DeclarationRevisionMembers | undefined;

  /** Starts the product again with its confidential client registered, once per run; absent when the run cannot start it again (set by buildRunLifecycle). */
  protected confidentialClient: (() => Promise<void>) | undefined;
  /** The server's outbound internet connections, from the launcher's trace (configuration `traceConnects`); absent when the kit builds none. */
  private outboundTrace: NonNullable<ResourceIntrospectionFacet["outbound"]> | undefined;
  /** The launcher's stored change of a grant (`fault`), when the run offers it: the token-kind control uses it. */
  private storedKindFault: ((change: string, grantId: string, selector?: string) => Promise<unknown>) | undefined;

  /** The interruption of a revocation, the restart and the clock the run offers (set by buildRunLifecycle()); absent outside a run that can crash and start again. */
  private revocationInterruption: RevocationInterruption | undefined;
  /** Built in `setup` from the run's case channel when the run offers a crash and a start again; absent otherwise. */
  lifecycleDeployment?: LifecycleDeployment;

  /**
   * The members of a lifecycle fixture only the product can supply (issue, end, erase a grant). None here: a product's
   * own target module may override this; a member left out ends the case `not-run` naming it.
   */
  protected lifecycleProductMembers(_time: number): Promise<ProductLifecycleMembers> {
    return Promise.resolve({});
  }

  /**
   * The kit's declared topology, with the evidence the product's own discovery documents give for it (harness/kit/
   * topology-evidence.ts). Nothing is set when the documents do not show the declared state.
   */
  private checkedDiscoveryTopology?: Awaited<ReturnType<typeof observeBoundTopology>>;
  private checkedDiscoveryUrl?: string;

  /** The two discovery documents, and the process behind them, as the running instance shows them now. */
  private async boundTopology(): ReturnType<typeof observeBoundTopology> {
    const metadataIssuer = this.config.kit?.bases.as ?? this.baseUrl;
    const authorizationServerUrl = rfc8414MetadataUrl(metadataIssuer);
    if (!authorizationServerUrl) return undefined;
    return await observeBoundTopology({
      authorizationServerUrl,
      authorizationServerIssuer: metadataIssuer,
      resourceServerUrl: new URL(this.wellKnownPath ?? "/.well-known/oauth-protected-resource", this.baseUrl).href,
    });
  }

  private async observeTopology(): Promise<void> {
    const kit = this.config.kit;
    const declaration = this.config.declaration;
    if (!(kit && declaration && this.roles.includes("authorization-server") && this.roles.includes("resource-server"))) return;
    const authorizationServerUrl = rfc8414MetadataUrl(kit.bases.as ?? this.baseUrl);
    if (!authorizationServerUrl) return;
    const topology = await this.boundTopology();
    this.checkedDiscoveryTopology = topology;
    this.checkedDiscoveryUrl = authorizationServerUrl;
    // The declaration's word for two servers is "separate" (adapter-declaration-3).
    const declared = declaration.topology;
    if (topology && topology.state === (declared === "separate" ? "separated" : declared)) this.applicability = { ...this.applicability, topology };
  }

  /**
   * `openOwnerLifecycle` for the token family: a lifecycle fixture of the run, with the owner's history the kit's routes
   * serve. Offered only when the run offers a lifecycle deployment; otherwise the cases keep their missing-member reason.
   */
  private ownerLifecycleOpener(
    kit: KitRun,
    metadataUrl: string,
    queryBase: string,
    clients?: readonly [string, string]
  ): Pick<TokenLifecycleFamily, "openOwnerLifecycle" | "openOwnerLifecycleMovableClock"> {
    const deployment = this.lifecycleDeployment;
    if (!deployment) {
      return {};
    }
    const open = async (options?: { readonly lifetimes?: DeploymentLifetimes }) => {
        const fixture = await deployment.open(Date.now(), options?.lifetimes);
        if (fixture === null) {
          throw stop.control("tokens.openOwnerLifecycle", "A lifecycle fixture from the run: the deployment offered none");
        }
        if (fixture.now === undefined) {
          throw stop.suiteError("The run's lifecycle fixture carries no clock.");
        }
        const tokens = this.families?.tokens;
        const opened = ownerLifecycleFromKit(
          { ...fixture, now: fixture.now },
          {
            run: kit,
            ...(this.config.readRepoFile && { readRepoFile: this.config.readRepoFile }),
            metadataUrl,
            queryBase,
            ...(clients && { clients }),
            ...(tokens && { recoverWithCapture: recoveryFromFamily(tokens).recoverWithCapture }),
            // The product's own answer to a token question, as the exchange the case cites (the kit's `introspect` route).
            ...(kit.parameters.routes?.introspect && {
              introspect: async (token: string) => {
                const answer = await this.coLocatedIntrospect(token);
                if (answer === null) throw stop.control("tokens.openOwnerLifecycle.ownerHistory.introspect", "The product's introspection route, asked with a credential for the seeded source (parameters.routes.introspect)");
                return answer as PdppResponse;
              },
            }),
          }
        );
        // The endpoints a captured exchange is matched against are the AS's own (RFC 8414 discovery): issuance
        // at its `token_endpoint`, an unrequested ending at its `revocation_endpoint` (where clientRevocation posts).
        const discovered = await discoveredEndpoints(metadataUrl, kit.bases.as ?? this.baseUrl);
        if (opened.ownerHistory?.captures) {
          const endpoints = opened.ownerHistory.captures.endpoints as Record<string, string>;
          if (discovered.issuance !== undefined) endpoints.issuance = discovered.issuance;
          if (discovered.unrequestedEnd !== undefined) endpoints.unrequestedEnd = discovered.unrequestedEnd;
        }
        return opened;
    };
    const { movableClock } = deployment;
    return {
      openOwnerLifecycle: open,
      // The same fixture where the run moves the product's own clock (the launcher's clock verb), so a lifetime is not waited out.
      ...(movableClock && { openOwnerLifecycleMovableClock: async (options?: { readonly lifetimes?: DeploymentLifetimes }) => ({ ...(await open(options)), movableClock }) }),
    };
  }

  /**
   * AS-29's four grants on a co-located target, through the journey and the product's own introspection answer: the
   * suite's client twice and the kit's second client on the fixture source, and the suite's client on the kit's
   * second source (`seed.foreign`, named in `sourceAliases`). A grant the kit cannot arrange (no second client, no
   * second source, no handle or issuance capture) is left out; the case then stops naming the missing capture.
   */
  private pairwiseCaptures(
    kit: KitRun,
    fixture: NonNullable<ResourcesFamily["fixture"]>
  ): NonNullable<ResourceIntrospectionFacet["pairwiseCaptures"]> {
    const askForGrant = kitIntrospectByScope(kit);
    const object = (value: unknown): Record<string, unknown> =>
      typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const deliveredGrant = (body: unknown): Record<string, unknown> => {
      const details = object(body).authorization_details;
      const entry = Array.isArray(details) ? object(details[0]) : {};
      return object(entry.grant);
    };
    const capture = async (
      grant: ResourceGrant,
      approved: { readonly clientId: string; readonly logicalSource: string; readonly sourceId: string; readonly stream: string; readonly stored: string; readonly storedAlias?: string; readonly requiredFields?: readonly string[] }
    ): Promise<IntrospectedIssuance | undefined> => {
      const issued = grant.issuanceCapture;
      const delivered = deliveredGrant(issued?.json);
      const handle = grant.handles?.[approved.stored] ?? soleHandle(delivered, approved.stream);
      const revision = object(delivered.source_declaration).version;
      const streams = Array.isArray(delivered.streams) ? delivered.streams.map(object) : [];
      const floor = streams.find(({ name }) => name === approved.stream)?.required_fields;
      // The fixture source's floor is the seed's own; the second source's declaration is the product's, so its floor
      // is read from the grant it issued, as localClientContext reads the revision and client.
      const requiredFields = approved.requiredFields ?? (Array.isArray(floor) && floor.every((field) => typeof field === "string") ? (floor as string[]) : undefined);
      if (!(issued && handle && typeof revision === "string" && requiredFields)) return undefined;
      const answer = await askForGrant(grant.token, { source: approved.logicalSource, sourceAlias: sourceAliasOf(kit, approved.logicalSource), instance: approved.stored });
      if (!answer) return undefined;
      return {
        approved: {
          clientId: approved.clientId,
          ...(fixture.internalSubjectId ? { internalSubject: fixture.internalSubjectId } : {}),
          revision,
          sourceId: approved.sourceId,
          streams: [{ name: approved.stream, requiredFields, instances: [{ handle, stored: approved.stored, ...(approved.storedAlias !== undefined && { alias: approved.storedAlias }) }] }],
        },
        introspection: { status: answer.status, body: answer.body },
        tokenResult: { status: issued.status, body: issued.json },
        redactedExchanges: [answer.response?.evidence, issued.evidence].filter((entry): entry is Evidence => entry?.request !== undefined),
      };
    };
    return async () => {
      this.journey ??= AuthorizationJourney.open(kit);
      const journey = await this.journey;
      const { streams, instances } = fixture.cast;
      const requiredFields = fixture.streams.find(({ name }) => name === streams.primary)?.requiredFields;
      if (!requiredFields) return {};
      const selection = [{ name: streams.primary, fields: [...new Set([...requiredFields, "id", "title"])], instanceIds: [instances.first] }];
      requireHeld(fixture.storedInstances, selection);
      const instancePicks = unnamedInstancePicks(kit, selection, fixture);
      const primary = { logicalSource: fixture.sourceId, sourceId: fixture.productSourceId ?? fixture.sourceId, stream: streams.primary, stored: instances.first, ...(fixture.firstInstanceAlias !== undefined && { storedAlias: fixture.firstInstanceAlias }), requiredFields };
      const grantPrimary = (client?: { readonly id: string; readonly redirectUri: string }) =>
        journey.grant(selection, { sourceId: fixture.sourceId, ...(instancePicks && { instancePicks }), ...(client && { client }) });
      const client = await capture(await grantPrimary(), { ...primary, clientId: journey.client().id });
      const repeatedClient = await capture(await grantPrimary(), { ...primary, clientId: journey.client().id });
      const other = journey.otherClient();
      const otherClient = other ? await capture(await grantPrimary(other), { ...primary, clientId: other.id }) : undefined;
      const foreign = (kit.parameters.seed as { readonly foreign?: { readonly stream: string; readonly data?: Record<string, unknown> } } | undefined)?.foreign;
      const alias = kit.parameters.sourceAliases?.[FOREIGN_SOURCE];
      const stored = connectionOf(kit, FOREIGN_SOURCE, "suite-alternate-source-connection");
      // The kit's own name for that connection is what the suite writes under, not a handle the product serves: a request
      // names none then, and the one connection of the source is the answer.
      const named = kit.parameters.connectionAliases?.[FOREIGN_SOURCE] === undefined;
      const otherSource =
        foreign && alias && stored
          ? await capture(
              await journey.grant(
                [{ name: foreign.stream, fields: Object.keys(foreign.data ?? { id: true }), instanceIds: named ? [stored] : [] }],
                { sourceId: FOREIGN_SOURCE }
              ),
              { clientId: journey.client().id, logicalSource: FOREIGN_SOURCE, sourceId: productSourceId(kit, FOREIGN_SOURCE), stream: foreign.stream, stored }
            )
          : undefined;
      return {
        ...(client && { client }),
        ...(repeatedClient && { repeatedClient }),
        ...(otherClient && { otherClient }),
        ...(otherSource && { otherSource }),
      };
    };
  }

  /**
   * Resource-local evidence is a separate target fact; a direct token question says nothing about
   * whether the RS used a local equivalent or made an AS call. Launcher fault controls are independent.
   */
  private async localIntrospection(
    kit: KitRun,
    fixture: { readonly sourceId: string; readonly cast: { readonly instances: { readonly first: string } } } | undefined,
    queryBase: string,
    pairwise?: ResourceIntrospectionFacet["pairwiseCaptures"]
  ): Promise<Pick<ResourceKitParts, "introspection" | "installLegacyAuthorization" | "operatorDiagnostic">> {
    const mintValues = async () => ({
      source: fixture?.sourceId,
      sourceAlias: fixture ? sourceAliasOf(kit, fixture.sourceId) : undefined,
      instance: fixture?.cast.instances.first,
      instanceId: fixture?.cast.instances.first,
    });
    const channel = caseChannelFromEnv();
    const abilities = await channel?.abilities().catch(() => undefined);
    const operatorDiagnostic = channel && abilities?.fault ? operatorDiagnosticControl(channel) : undefined;
    const storedFault = abilities?.fault === true ? channel?.storedFault : undefined;
    this.storedKindFault = storedFault;
    const diagnostics = {
      ...(storedFault && { installLegacyAuthorization: async (grantId: string) => void (await storedFault("floor-absent", grantId)) }),
      ...(operatorDiagnostic && { operatorDiagnostic }),
    };
    if (!this.config.localResourceResolution?.source.trim()) return diagnostics;
    const introspect = kitIntrospect(kit, mintValues);
    if (!introspect) return diagnostics;
    const ending = kitEndGrant(kit, mintValues);
    const mint = kit.parameters.routes?.ownerTokenMint;
    const aliases = kit.parameters.sourceAliases;
    // The owner's token of each source the kit gives an alias, asked about as any token is: what the product says of it. A
    // product with one owner bearer for every source is asked about that bearer, whose answer holds each source's bindings.
    const ownerContexts =
      (mint || (routeContext(kit).credentials.owner !== undefined && kit.parameters.identities?.owner?.presentation?.kind === "bearer")) && aliases && fixture
        ? async () => {
            const sources = [fixture.sourceId, FOREIGN_SOURCE].filter((source, at, all) => all.indexOf(source) === at && aliases[source] !== undefined);
            const answers = [];
            for (const source of sources) {
              const standing = routeContext(kit).credentials.owner;
              const credential = mint
                ? await mintSourceWideCredential(mint, { ...baseValues(kit), source, sourceAlias: sourceAliasOf(kit, source) }, routeContext(kit))
                : { token: standing ?? "" };
              if ("token" in credential && credential.token !== "") {
                answers.push({ source, ...(await introspect(credential.token, credential.token)) });
              }
            }
            return answers;
          }
        : undefined;
    const shortLived =
      channel && abilities?.startAgain && abilities.lifetimes && kit.parameters.configurations?.builds.includes("lifetimes")
        ? async () => {
            // The running instance is stopped first: a launcher asked to start again while it runs reuses the running server.
            await (abilities.stopProduct ? channel.stopProduct() : channel.crash());
            await channel.startAgain({ durable: true, lifetimes: { accessToken: SHORT_ACCESS_TOKEN_SECONDS } });
          }
        : undefined;
    return {
      ...(shortLived && {
        capturedLocalTokenValidation: (family: () => ResourcesFamily) =>
          capturedLocalLifetime(family, { introspect, queryBase, startShortLived: shortLived }),
      }),
      ...diagnostics,
      introspection: kitLocalIntrospection({
        introspect,
        ...(ownerContexts && { ownerContexts }),
        ...(pairwise && { pairwiseCaptures: pairwise }),
        queryBase,
        ...(this.outboundTrace && { outbound: this.outboundTrace }),
        ...(shortLived && { shortenTokens: shortLived }),
        ...(ending && { endGrant: ending }),
        revokeAccessToken: async (token, clientId) => {
          const metadataIssuer = kit.bases.as ?? this.baseUrl;
          const metadataUrl = rfc8414MetadataUrl(metadataIssuer);
          if (!metadataUrl) return "not-offered";
          const document = await request(metadataUrl, "");
          const metadata = rfc8414Document(metadataIssuer, metadataUrl, { status: document.status, headers: document.headers, body: document.json });
          if (typeof metadata?.revocation_endpoint !== "string") return "not-offered";
          const reply = await clientRevocation(kit, metadataUrl, token, "access_token", clientId);
          if (reply.status !== 200) {
            throw stop.control("resources.introspection.answer.inactive", `The client's revocation of its access token answered HTTP ${reply.status}`);
          }
          return "revoked";
        },
        ...(storedFault && { storedFault: (change, grantId, selector) => storedFault(change, grantId, selector) }),
      }),
    };
  }

  /** After any action that boots the product again (a start again, a stored-state fault): its private values and sessions are new. */
  private async takeTheNewBoot(): Promise<void> {
    noteProductRestarted();
    await this.afterProductRestart();
  }

  /** The run's own process actions as a lifecycle deployment (run-lifecycle-deployment.ts). Outside a run: nothing. */
  private async buildRunLifecycle(): Promise<void> {
    const channel = caseChannelFromEnv();
    const kit = this.config.kit;
    if (!(channel && kit)) {
      return;
    }
    const abilities = await channel.abilities();
    this.wholeStore = channelWholeStore(channel, abilities);
    // A product the run can kill and start again: a revocation can be interrupted after it was acknowledged, and the clock moved.
    this.revocationInterruption =
      abilities.crash && abilities.startAgain
        ? revocationInterruption(channel, {
            clock: abilities.clock,
            configuration: { durable: true, ...(needsConfidentialRestart(kit.parameters) && { confidentialClient: true }) },
          })
        : undefined;
    this.searchState = abilities.state && channel.searchState ? (values) => (channel.searchState as NonNullable<typeof channel.searchState>)(values) : undefined;
    if (abilities.startAgain) {
      // The product registers the kit's confidential client only when it starts with that configuration: once per run.
      let started: Promise<void> | undefined;
      // The running instance is stopped first: a launcher asked to start again while it runs reuses the running server.
      const stopped = () => (abilities.stopProduct ? channel.stopProduct() : channel.crash());
      // A kit that lists no `confidentialClient` build registers the client on every start: no start again is needed, and
      // one would drop the configuration the case set (a short access-token lifetime, say).
      this.confidentialClient = needsConfidentialRestart(kit.parameters)
        ? () => (started ??= stopped().then(() => channel.startAgain({ confidentialClient: true })))
        : () => Promise.resolve();
      if (abilities.fault && kit?.parameters.configurations?.builds.includes("traceConnects")) {
        // The server is started again, once, under the launcher's trace of its connect calls (the state folder is kept).
        let traced: Promise<void> | undefined;
        const trace = async () => void (await (traced ??= stopped().then(() => channel.startAgain({ durable: true, traceConnects: true }))));
        this.outboundTrace = {
          mark: async () => {
            await trace();
            return Number(await channel.fault("outbound-mark"));
          },
          since: async (mark) => {
            const seen = JSON.parse(await channel.fault("outbound-since", String(mark))) as readonly Connect[];
            const counted = withoutDocumentHost(seen, await documentHostAddresses());
            // The suite's own log (not a verdict): which connections the trace saw, so a refused measurement can be read.
            if (seen.length > 0) process.stderr.write(`outbound trace since ${mark}: ${seen.length} seen, ${counted.length} not to the client document host: ${counted.map(({ address, port }) => `${address}:${port}`).join(", ")}\n`);
            return counted;
          },
          open: async () => {
            await trace();
            // A launcher that offers no such fault leaves the measurement as strict as it was: every connection since the start counts.
            const seen = await channel.fault("outbound-open").catch(() => undefined);
            return seen === undefined ? undefined : (JSON.parse(seen) as readonly Connect[]);
          },
          ownListeners: async () => {
            await trace();
            const topology = await this.boundTopology();
            const ports = [kit.bases.as, kit.bases.rs].map((base) => Number(URL.parse(base ?? "")?.port));
            const evidence = topology?.state === "co-located" && topology.evidence.every(({ kind }) => kind === "observed-process")
              ? validTopologyEvidence(topology.evidence, "co-located")
              : undefined;
            return evidence && ports.every((port) => port > 0) ? { ports, evidence } : undefined;
          },
        };
      }
    }
    if (!runOffersLifecycle(abilities)) {
      return;
    }
    const metadataIssuer = kit.bases.as ?? this.baseUrl;
    const metadataUrl = rfc8414MetadataUrl(metadataIssuer);
    if (!metadataUrl) return;
    // The operator, not the kit or target, supplies independent readings. An absent or unusable
    // file leaves the normal missing-input verdict; the judge still binds each reading to its captured text.
    const proseReadingsPath = process.env.PDPP_CONFORMANCE_READINGS;
    const proseReadings = (() => {
      if (!proseReadingsPath) return undefined;
      try { return parseProseReadings(JSON.parse(readFileSync(proseReadingsPath, "utf8"))); }
      catch { return undefined; }
    })();
    this.lifecycleDeployment = runLifecycleDeployment({
      ...(proseReadings && { proseReadings }),
      abilities,
      adapterId: this.targetId,
      channel,
      metadataIssuer,
      metadataUrl,
      ...(kit.parameters.revocationEndpoint && { revocationUrl: kit.parameters.revocationEndpoint.url.replace(/\{(\w+)\}/gu, (whole, name: string) => kit.bases[name] ?? whole).replace(/([^:])\/\/+/gu, "$1/") }),
      ...(kit.parameters.detectedRestorePaths && { detectedRestorePaths: kit.parameters.detectedRestorePaths }),
      ...(kit.parameters.singleStoreNoReplica && { singleStoreNoReplica: kit.parameters.singleStoreNoReplica }),
      ...(kit.parameters.persistedGrantVersions && { persistedGrantVersions: kit.parameters.persistedGrantVersions }),
      ...(kit.parameters.absentCapabilities && { absentCapabilities: kit.parameters.absentCapabilities }),
      ...healthAndBuild(kit),
      product: (time) => this.lifecycleProductMembers(time),
    });
  }

  /**
   * The run started the instance again, and its bring-up may have given the owner new values (the owner-facing service makes a new page
   * session on every start). The run rewrote the context file; the kit's secrets and signer take its values, and the owner's
   * browser that held the old session is dropped, so the next page task presents the new one.
   */
  protected async afterProductRestart(): Promise<void> {
    const kit = this.config.kit;
    if (!kit) {
      return;
    }
    const path = process.env.PDPP_RUN_CONTEXT;
    if (!path && !process.env.PDPP_ENV_FILE) {
      // No snapshot to adopt from: reporting adoption success would leave later cases presenting the previous
      // boot's credential, so this is an adoption failure, not a quiet return.
      throw new Error("the product booted again but the run has neither a private product context nor a launcher env file to adopt its new credentials from");
    }
    // With no runner context (an older kit), refreshRunSecrets reads the launcher env file instead.
    refreshRunSecrets(kit, path);
    const secrets = kit.secrets as Record<string, string>;
    const { signer } = ownerSignerEntry(kit.parameters, secrets);
    Object.assign(kit, { signer });
    await (await this.journey?.catch(() => undefined))?.renewOwnerSession();
  }

  constructor(config: HttpTargetConfig) {
    this.config = config;
    const absentSurfaces = declaredAbsentSurfaces(config.declaration);
    if (absentSurfaces.length > 0) this.declarations = { absentSurfaces };
    this.stopBootListener = onProductBoot(() => this.takeTheNewBoot());
    const kit = config.kit;
    const absentCapabilities = kit?.parameters.absentCapabilities;
    if (absentCapabilities) this.applicability = { absentCapabilities };
    const proof = kit && ownerProofRoute(kit);
    this.stopRecoveryListener = onProductRecovery(async () => {
      if (!kit) return false;
      const mint = routeContext(kit).mintOwnerToken;
      if (mint) {
        await mint({});
        return true;
      }
      if (!proof) return false;
      const { reply } = await sendBootstrapHistory(kit, proof);
      if (reply.status !== 200) throw new CaseRecoveryError("history read", "failed", { status: reply.status });
      if (proof === "ownerGrants" && typeof reply.json === "object" && reply.json !== null) return true;
      if (typeof reply.json !== "object" || reply.json === null || !("current" in reply.json) || typeof reply.json.current !== "boolean") {
        throw new CaseRecoveryError("history read", "invalid response");
      }
      if (!reply.json.current) throw new CaseRecoveryError("history read", "still not current");
      return true;
    }, { providesOwnerProof: Boolean(kit?.parameters.routes?.ownerTokenMint || proof) });
    this.members = kit
      ? kitTargetMembers({
          run: kit,
          client: async (name) => clientByName(await this.openJourney(kit), name, kit),
          session: async () => (await this.openJourney(kit)).ownerSession(),
          // flip:auth — the owner's browser for the pushed-request members (flip-auth-pushed-approval.ts).
          pushedOwner: () => this.openJourney(kit),
          envelopeOwner: () => this.openJourney(kit),
          sourceId: () => this.seededSourceId(kit),
          // contract 6.4: the grant at a schema version the product does not issue is an ordinary grant whose stored version the launcher rewrites.
          storedFault: async () => {
            const channel = caseChannelFromEnv();
            const offered = (await channel?.abilities().catch(() => undefined))?.fault === true;
            return offered ? channel?.storedFault : undefined;
          },
          // The grant-integrity trial asks the product about each token it issued, as its own introspection answers.
          introspect: () =>
            kitIntrospect(kit, async () => {
              const source = await this.seededSourceId(kit);
              const instance = await this.seededFirstInstance(kit);
              return { source, sourceAlias: sourceAliasOf(kit, source), instance, instanceId: instance };
            }),
          ...(kit.multiInstance && { ownerInstance: () => this.seededFirstInstance(kit) }),
          selectionSource: async () => {
            const seeded = await this.selectionSeed(await this.openJourney(kit));
            if (seeded && "failure" in seeded) throw seeded.failure;
            if (seeded === undefined) return undefined;
            const { instanceId, writtenAs, countRecords, declaration, streamMetadata } = seeded.seeded;
            return { instanceId, writtenAs, countRecords, declaredFields: declaredFieldsOfDeclaration(declaration as { streams?: unknown }), declarationFacts: () => (this.declaredFacts ??= declarationFacts(streamMetadata, declaration)) };
          },
          legacy: () => this.legacy(),
          revisionHooks: () => (this.revisions === undefined ? { declarationSnapshot: () => this.seededDeclarationIdentity } : { setDeclarationLabel: this.revisions.controls.setDeclarationLabel, setLocalizedDeclarationName: this.revisions.controls.setLocalizedDeclarationName, setLocalizedStreamLabel: this.revisions.controls.setLocalizedStreamLabel, setStreamDescription: this.revisions.controls.setStreamDescription, ...this.revisions.selectionHooks, restore: this.revisions.restore }),
          wholeStore: () => this.wholeStore,
          grant: async (selection, options) => (await this.openJourney(kit)).grant(selection, options),
          // flip:passive — the query base discovery found, so the passive capture skips its own metadata read.
          queryBase: () => this.queryBase,
        })
      : fixtureMembers(() => this.legacy());
    // Offered only when built, so a target without them keeps today's missing member and its reason. issueGrant and
    // revokeGrant are the class's own: a minted grant or an endpoint answers first, the kit's routes after.
    const { issueGrant: _issue, revokeGrant: _revoke, ...offered } = this.members;
    Object.assign(this, offered);
    this.targetId = config.targetId;
    this.targetVersion = config.targetVersion;
    this.baseUrl = config.baseUrl;
    this.queryBase = config.queryBase;
    this.wellKnownPath = config.wellKnownPath;
    if (config.reviewIdentity !== undefined) {
      this.reviewIdentity = config.reviewIdentity;
    }
    if (config.subject !== undefined) {
      this.subject = config.subject;
    }
    this.roles = config.roles;
    if (this.roles.includes("authorization-server")) {
      const metadataIssuer = kit?.bases.as ?? config.baseUrl;
      const metadataUrl = rfc8414MetadataUrl(metadataIssuer);
      if (metadataUrl) {
        this.families = {
          ...this.families,
          authorizationDiscovery: {
            kind: "authorizationDiscovery",
            limits: [],
            metadataIssuer,
            metadataUrl,
            request: (outbound) => {
              if (outbound.url !== metadataUrl) throw new Error("The discovery case tried an address other than the configured metadata URL.");
              return fetch(outbound, { redirect: "manual" });
            },
          },
        };
      }
    }
    this.capabilities = config.capabilities;
    // A kit that states declaration acceptance is public (parameters.declarationAcceptance.scope) establishes that the
    // seeded source's capabilities are public: selection cases then judge a refusal at entry, not in owner review.
    if (kit?.parameters.declarationAcceptance?.scope === "public") this.selectionCapabilitiesArePublic = true;
  }

  /**
   * Confirm the target is reachable and serving PDPP before any case runs.
   *
   * A target that is not listening produces a cascade of identical connection
   * failures, one per case, which reads like dozens of conformance defects. One
   * clear error here names the real problem instead.
   */
  async setup(): Promise<{ readonly streams: readonly SeededStream[] }> {
    const buildResources = suiteBuildsResourceFamily() && this.roles.includes("resource-server");
    let reachable: boolean;
    try {
      const probe = await request(this.baseUrl, this.wellKnownPath ?? "/.well-known/oauth-protected-resource");
      // Any HTTP status means something is listening and speaking HTTP. Whether
      // the document is correct is RS-16's job to judge, not setup's.
      reachable = probe.status > 0;
      if (this.queryBase === undefined) {
        const read = queryBaseFromDiscovery(probe.status, probe.json, this.baseUrl, buildResources);
        this.queryBase = read.queryBase;
        if (read.note) process.stderr.write(`${read.note}\n`);
      }
    } catch (error) {
      throw new Error(
        `Target ${this.targetId} is not reachable at ${this.baseUrl}: ${
          error instanceof Error ? error.message : String(error)
        }. The suite tests a running server over HTTP; start the target before running it.`,
        { cause: error }
      );
    }
    if (!reachable) {
      throw new Error(`Target ${this.targetId} at ${this.baseUrl} did not answer an HTTP probe.`);
    }
    await this.buildRunLifecycle();
    await this.observeTopology();
    if (suiteBuildsAuthorizationFamily() && this.roles.includes("authorization-server") && this.config.kit) {
      // A journey that cannot open (no registered client, unreachable metadata) leaves the family out: the cases then
      // stop on the missing family with the product's own answer, never on a verdict the suite did not observe.
      try {
        this.journey ??= AuthorizationJourney.open(this.config.kit);
        const journey = await this.journey;
        const selection = await this.selectionSeed(journey);
        const kitMembers = await authorizationKitMembers(journey, this.config.kit, selection !== undefined && "seeded" in selection);
        this.revisions = kitMembers.revisions;
        this.families = { ...this.families, authorization: { ...authorizationFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), declarationSnapshot: () => this.seededDeclarationIdentity, ...kitMembers, persistedState: persistedStateLoader(), missingBinding: missingBindingLoader(), ...(this.config.kit.parameters.persistedGrantVersions && { storedGrantFault: storedGrantFault() }), ...(selection && { selection }), ...(this.config.kit.parameters.authorizationEntry && this.config.kit.parameters.authorizationEntry.flow !== "api-approval" && { entryFlow: this.config.kit.parameters.authorizationEntry.flow }), run: this.config.kit, ...(this.queryBase && { clientViewQueryBase: new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, "") }), ...severalGrantsOf(this.config.kit, journey), ...(declaresNotOffered(this.config.declaration, "owner-review.set-language") && { ownerLanguageUnsupported: true }) }), throwawaySelectionFixture: async () => (await this.selectionFixture?.()) ?? null } };
      } catch (error) {
        process.stderr.write(`authorization family not built: ${publishedFailure(error)}\n`);
        this.journey = undefined;
      }
    }
    if (buildResources && this.queryBase && isQueryBasePath(this.queryBase)) {
      const queryBase = new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, "");
      const kit = this.config.kit;
      const seeded = kit ? await this.seedOnce(kit, queryBase) : undefined;
      if (seeded?.ownerReadScope && Object.keys(seeded.ownerReadScope).length > 0) this.ownerReadParams = seeded.ownerReadScope;
      const grantFor: ResourceKitParts["grant"] = async (selection) => {
        if (!(kit && seeded) || seeded.error || !seeded.fixture) {
          throw seeded?.error;
        }
        requireHeld(seeded.fixture.storedInstances, selection);
        this.journey ??= AuthorizationJourney.open(kit);
        const instancePicks = unnamedInstancePicks(kit, selection, seeded.fixture);
        return (await this.journey).grant(selection, { sourceId: seeded.fixture.sourceId, ...(instancePicks && { instancePicks }) });
      };
      const grantFromPreset: NonNullable<ResourceKitParts["grantFromPreset"]> = async (preset) => {
        if (!(kit && seeded) || seeded.error || !seeded.fixture) {
          throw seeded?.error;
        }
        this.journey ??= AuthorizationJourney.open(kit);
        // A preset names no connected account, so a product with several asks which to share: the cast's first instance.
        const { cast } = seeded.fixture;
        const instancePicks = unnamedInstancePicks(kit, [{ name: cast.streams.primary, instanceIds: [] }], seeded.fixture);
        return (await this.journey).grant([], { sourceId: seeded.fixture.sourceId, preset, ...(instancePicks && { instancePicks }) });
      };
      // The suite's own observations (blob ranges, session tokens, the wire half of lookup order, the contract
      // inventory) are made once, on the seeded store, and the store is put back before any case runs.
      const receipts =
        kit && seeded?.fixture && !seeded.error
          ? await this.observeReceipts({ queryBase, seeded: { ...seeded, fixture: seeded.fixture }, grant: grantFor })
          : undefined;
      if (kit && seeded?.fixture && !seeded.error) {
        // A product's answer or a typed stop while probing is the product's answer to those probes, not a reason to end
        // the run: the probe rows stay unset, so each absence case is not run, and every other case still runs. Any other
        // error (the suite's own, a file it could not read) still ends setup. The published line names only the typed
        // member, status and registered code, never the product's prose.
        try {
          await this.probeAbsence({ queryBase, seeded: { fixture: seeded.fixture }, grant: grantFor });
        } catch (error) {
          if (isBootCredentialAdoptionError(error)) throw error;
          if (!(error instanceof ProductAnswer || error instanceof CaseStop)) throw error;
          process.stderr.write(`absence probes not built: ${publishedFailure(error)}\n`);
        }
      }
      const runChannel = caseChannelFromEnv();
      const wholeStoreBackup = runChannel && channelWholeStore(runChannel, await runChannel.abilities());
      const openSyncHistory =
        kit && seeded?.fixture
          ? syncHistoryOfKit(kit, { instances: seeded.fixture.cast.instances, originals: seeded.originals, storedInstances: seeded.fixture.storedInstances ?? [seeded.fixture.cast.instances.first] }, wholeStoreBackup)
          : undefined;
      this.families = {
        ...this.families,
        resources: await resourceFamilyFromReads(
          { resource: this.baseUrl.replace(/\/$/u, ""), queryBase },
          () => this.ownerReadToken(),
          kit &&
            seeded && {
              ...(seeded.controls && { controls: seeded.controls }),
              ...(seeded.declarationControls && { declarationControls: seeded.declarationControls }),
              ...(this.submitDeclarationDocument && { submitDeclarationDocument: this.submitDeclarationDocument }),
              ...(seeded.restore && { beforeCase: seeded.restore }),
              ...(seeded.putBack && { afterCase: seeded.putBack }),
              ...(seeded.submitRecord && { submitRecord: seeded.submitRecord }),
              ...(seeded.ownerReadScope && { ownerReadScope: seeded.ownerReadScope }),
              ...(wholeStoreBackup && { wholeStoreBackup }),
              ...(openSyncHistory && { openSyncHistory }),
              ...(kit.parameters.ownerSubjects === "single" && {
                ownerSubjects: "single" as const,
                openOtherOwnerServer: otherOwnerServerOpener({
                  channel: runChannel,
                  queryBase,
                  run: kit,
                  seed: async (secondRun, base) => {
                    const journey = await AuthorizationJourney.open(secondRun);
                    try {
                      const cast = await seedResourceCast({ queryBase: base, run: secondRun, session: await journey.ownerSession() });
                      return { ownerToken: await cast.freshOwnerReader(), stream: cast.fixture.cast.streams.primary };
                    } finally {
                      await journey.close();
                    }
                  },
                }),
              }),
              ...(sharesServerBetweenOwners(kit.parameters) && {
                openSharedOwnerServer: sharedOwnerServerOpener({
                  channel: runChannel,
                  queryBase,
                  run: kit,
                  seed: async (server, base) => {
                    const journey = await AuthorizationJourney.open(server);
                    try {
                      const { fixture, freshOwnerReader, originals } = await seedResourceCast({ queryBase: base, run: server, session: await journey.ownerSession() });
                      const { instances, records, streams } = fixture.cast;
                      const data = originals.get(`${instances.first}\u0000${streams.primary}\u0000${records.shared}`);
                      if (data === undefined) throw stop.fixture("first-owner-record", "The first owner's shared record, held as written");
                      return { ownerToken: await freshOwnerReader(), record: { id: records.shared, data }, source: fixture.sourceId, stream: streams.primary };
                    } finally {
                      await journey.close();
                    }
                  },
                }),
              }),
              ...resourceStatementsOfKit(kit.bases, this.config.declaration),
              ...companionTokenProbe(kit, () => (this as TargetAdapter).issueSharedGrants),
              ...ownerGrantListOfKit(kit),
              ...servedSourcesOfKit(kit, () => (seeded.fixture as NonNullable<typeof seeded.fixture>).cast.streams.primary),
              ...subjectIdOfKit(kit && kitIntrospect(kit, async () => ({ source: seeded.fixture?.sourceId, sourceAlias: seeded.fixture ? sourceAliasOf(kit, seeded.fixture.sourceId) : undefined, instance: seeded.fixture?.cast.instances.first, instanceId: seeded.fixture?.cast.instances.first }))),
              fixture: () => {
                if (seeded.error) {
                  throw seeded.error;
                }
                return seeded.fixture as NonNullable<typeof seeded.fixture>;
              },
              grant: grantFor,
              grantFromPreset,
              ...(receipts && { reviewReceipts: receipts }),
              ...(seeded.disconnectOwnerInstance && { disconnectOwnerInstance: seeded.disconnectOwnerInstance }),
              ...(seeded.beforeOwnerDelete && { beforeOwnerDelete: seeded.beforeOwnerDelete }),
              ...(kit?.parameters.identities?.owner?.renewedAtStart === true && { renewedOwnerToken: () => routeContext(kit).credentials.owner }),
              ...(seeded.ownerRemovalDeletes !== undefined && { ownerRemovalDeletes: seeded.ownerRemovalDeletes }),
              ...(await this.localIntrospection(kit, seeded.fixture, queryBase,
                seeded.fixture ? this.pairwiseCaptures(kit, seeded.fixture) : undefined
              )),
            }
        ),
      };
    }
    if (suiteBuildsTokensFamily() && this.roles.includes("authorization-server") && this.config.kit && this.queryBase && isQueryBasePath(this.queryBase)) {
      try {
        const kit = this.config.kit;
        this.journey ??= AuthorizationJourney.open(kit);
        const journey = await this.journey;
        const queryBase = new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, "");
        const seeded = await this.seedOnce(kit, queryBase);
        const primary = seeded?.fixture?.streams.find(({ name }) => name === seeded.fixture?.cast.streams.primary);
        const mintValues = async () => ({
          source: seeded?.fixture?.sourceId,
          sourceAlias: sourceAliasOf(kit, seeded?.fixture?.sourceId as string),
          instance: seeded?.fixture?.cast.instances.first,
          instanceId: seeded?.fixture?.cast.instances.first,
        });
        if (seeded?.fixture && primary) {
          this.families = {
            ...this.families,
            tokens: tokensFamilyFromKit({
              journey,
              metadataUrl: journey.metadataUrl(),
              ...(kit.parameters.authorizationEntry && kit.parameters.authorizationEntry.flow !== "api-approval" && { entryFlow: kit.parameters.authorizationEntry.flow }),
              queryBase,
              ...endGrantOf(kit, mintValues),
              ...introspectOf(kit, mintValues),
              ...severalGrantsOf(kit, journey, mintValues),
              ownerControls: kitTokenOwnerControls(kit, mintValues, kitIntrospect(kit, mintValues)),
              run: kit,
              ...(this.confidentialClient && { confidentialClient: this.confidentialClient }),
              ...(this.revocationInterruption && { interruption: this.revocationInterruption }),
              searchState: (values) => (this.searchState ? this.searchState(values) : Promise.resolve({ files: 0, found: [] })),
              ...this.ownerLifecycleOpener(kit, journey.metadataUrl(), queryBase, ((other) => (other ? ([journey.client().id, other.id] as const) : undefined))(journey.otherClient())),
              fixture: {
                sourceId: seeded.fixture.sourceId,
                stream: primary.name,
                fields: primary.fields,
                ...(kit.multiInstance && {
                  instanceId: seeded.fixture.cast.instances.first,
                  other: { instanceId: seeded.fixture.cast.instances.second, records: [seeded.fixture.cast.records.blobbed, seeded.fixture.cast.records.secondOnly] },
                }),
              },
            }),
          };
        }
      } catch (error) {
        process.stderr.write(`tokens family not built: ${publishedFailure(error)}\n`);
      }
    }
    // The kit path names no streams of its own: the cases read the ones the suite's seed loaded, when it loaded them.
    if (this.config.streams.length === 0 && this.seeding) {
      const seeded = await this.seeding;
      if (seeded.fixture && "readback" in seeded) {
        this.seededDeclared = { declaration: seeded.declaration, fixture: seeded.fixture };
        this.offerSeededMembers();
        this.seededStreams = seededStreamsOf(seeded);
        return { streams: this.seededStreams };
      }
    }
    return { streams: this.config.streams };
  }

  /**
   * The views the suite's own declaration publishes, each with the stream that holds it: the suite wrote them, so they are
   * known without asking the product. Empty until setup() has seeded the source.
   */
  async declaredViews(): Promise<readonly { readonly stream: string; readonly view: string; readonly fields: readonly string[] }[]> {
    return (this.seededDeclared?.declaration.streams ?? []).flatMap((stream) =>
      (stream.views ?? []).flatMap((raw) => {
        const view = raw as { id?: unknown; fields?: unknown };
        return typeof view.id === "string" && Array.isArray(view.fields) ? [{ stream: stream.name, view: view.id, fields: view.fields.filter((field): field is string => typeof field === "string") }] : [];
      })
    );
  }

  /**
   * The facts the suite knows from its own seed, as the members a case reads synchronously. Offered only where the seed
   * and the kit support them, so a case that needs one keeps its missing-member reason without it.
   *
   * `selectionPresetForControl`: a preset the suite's selection source declares, for the preset-only request of a
   * control, where the kit sends selection requests. `resourceSelection`: one resource of the seeded primary stream, which
   * the seed declares open to resource selection, by its canonical key (its primary key value); the suite wrote that record.
   */
  private offerSeededMembers(): void {
    const seeded = this.seededDeclared?.fixture;
    const primary = seeded?.streams.find(({ name }) => name === seeded.cast.streams.primary);
    const preset = (selectionDescriptors().presets[0] as { readonly id?: string } | undefined)?.id;
    Object.assign(this, {
      ...(this.members.submitSelection && preset !== undefined && { selectionPresetForControl: preset }),
      ...(seeded && primary && this.members.stageApproval && {
        resourceSelection: { stream: primary.name, fields: primary.fields.filter((field, index) => field === "id" || index === 1), resource: seeded.cast.records.shared },
      }),
    });
  }

  /**
   * Every stream the suite's own declaration names, whether or not the run seeded records into it: the suite wrote the
   * declaration, so the names are known without asking the product (Core "Request resolution": a wildcard expands against
   * the retained declaration). Null until setup() has seeded the source.
   */
  declaredStreams: NonNullable<TargetAdapter["declaredStreams"]> = async () => {
    const streams = this.seededDeclared?.declaration.streams;
    return streams ? streams.map(({ name }) => name) : null;
  };

  /** The fields a wildcard on each declared stream expands to: every field the suite's declaration gives the stream. */
  declaredStreamFields: NonNullable<TargetAdapter["declaredStreamFields"]> = async () => {
    const streams = this.seededDeclared?.declaration.streams;
    return streams
      ? streams.map((stream) => ({ name: stream.name, fields: Object.keys((stream as { properties?: Record<string, unknown> }).properties ?? {}) }))
      : null;
  };

  /** Evolve one declared view by one field, as a new revision of the suite's own declaration (Core 946). */
  widenView: NonNullable<TargetAdapter["widenView"]> = async (stream, view, addField) =>
    (await this.seeding)?.declarationControls?.widenView?.(stream, view, addField) ?? null;

  /**
   * Change one field of one seeded record through the kit's own record-write route, as the product's operator would. The
   * record is the cast's, held by its first instance. Without a write route or a seeded cast the member says it cannot.
   */
  writeRecordField: NonNullable<TargetAdapter["writeRecordField"]> = async (stream, recordId, field, value) => {
    const kit = this.config.kit;
    if (!(kit && this.queryBase && isQueryBasePath(this.queryBase))) return false;
    const seeded = await this.seedOnce(kit, new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, ""));
    const write = seeded.controls?.write;
    const instanceId = seeded.fixture?.cast.instances.first;
    if (!(write && instanceId)) return false;
    await write({ kind: "patch", stream, instanceId, id: recordId, data: { [field]: value } });
    return true;
  };

  /** The probe rows setup() sent, joined by the report to the records they confirm; undefined when none was sent. */
  absenceProbes = (): readonly AbsenceProbeRow[] | undefined => this.probeRows;

  /**
   * Send the probe of every declaration item answered `false`, on the seeded and granted product, before any case runs.
   * The grant is the probes' client credential. A grant that cannot be had leaves the client probes unable to read, so
   * they show nothing (not-run), never a pass.
   */
  private async probeAbsence(options: {
    readonly queryBase: string;
    readonly seeded: { readonly fixture: NonNullable<Awaited<ReturnType<HttpTargetAdapter["seed"]>>["fixture"]> };
    readonly grant: ResourceKitParts["grant"];
  }): Promise<void> {
    const { declaration, readRepoFile } = this.config;
    if (!declaration) {
      return;
    }
    const items = declaration.items && typeof declaration.items === "object" ? (declaration.items as Record<string, { answer?: unknown }>) : {};
    const probed = Object.entries(items).some(([item, answer]) => answer?.answer === false && PROBES_WRITTEN.has(item));
    const { fixture } = options.seeded;
    const stream = fixture.streams.find(({ name }) => name === fixture.cast.streams.primary);
    let grant: Awaited<ReturnType<ResourceKitParts["grant"]>> | undefined;
    let clientGrantStop: CaseStop | undefined;
    if (probed && stream) {
      try {
        grant = await options.grant([{ name: stream.name, fields: stream.fields, instanceIds: [fixture.cast.instances.first] }]);
      } catch (error) {
        if (isBootCredentialAdoptionError(error)) throw error;
        if (error instanceof CaseStop && error.outcome.outcome === "not-run") {
          clientGrantStop = error;
        }
        process.stderr.write(`absence probes: no grant for the client credential: ${publishedFailure(error)}\n`);
      }
    }
    const origin = new URL(options.queryBase).origin;
    const ownerRead = await this.ownerReadToken();
    // flip:decl the multi-request probes (run/flip-decl-procedures.ts), built when a probe of an answered-false item needs one.
    const kitRun = this.config.kit;
    const session = probed && kitRun ? await this.openJourney(kitRun).then((journey) => journey.ownerSession()).catch(() => undefined) : undefined;
    const extra = async () => {
      const observed = this.checkedDiscoveryTopology;
      const entry = observed?.evidence.find((row) => row.kind === "verified-metadata" || row.kind === "observed-process");
      if (!(observed && entry && this.checkedDiscoveryUrl)) return undefined;
      return {
        request: { credential: "none" as const, method: "GET" as const, url: this.checkedDiscoveryUrl },
        answer: { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ topology: observed.state, metadataSha256: entry.sha256 }) },
      };
    };
    const procedures = probed && stream
      ? (send: ProbeWorld["send"]) =>
          ({ ...declProcedures({
            addresses: { as: this.config.kit?.bases.as ?? origin, rs: this.config.kit?.bases.rs ?? origin },
            ...(kitRun && { kit: kitRun, ownerReadScope: ownerReadScopeOf(kitRun, fixture.sourceId, kitRun.parameters.sourceAliases?.[fixture.sourceId] ?? fixture.sourceId) }),
            ...(session && { session }),
            grant: options.grant,
            grantSelection: [{ name: stream.name, fields: stream.fields, instanceIds: [fixture.cast.instances.first] }],
            ...(ownerRead && { ownerToken: ownerRead }),
            queryBase: options.queryBase,
            ...(this.members.submitSelection && { select: this.members.submitSelection }),
            send,
            sourceId: fixture.sourceId,
            stream: { name: stream.name, fields: stream.fields },
          }), checkedDiscoveryTopology: extra })
      : () => ({ checkedDiscoveryTopology: extra });
    // The signed-redirect probe fetches the seeded file as an app does: by the link the grant's record read carries.
    const file = fixture.blobs.find(({ instanceId }) => instanceId === fixture.cast.instances.first);
    const fileLink = file && grant && stream ? await recordFileLink(options.queryBase, stream.name, grant.token, file.id) : undefined;
    const world = probeWorldFor({
      addresses: { as: this.config.kit?.bases.as ?? origin, rs: this.config.kit?.bases.rs ?? origin },
      ...(clientGrantStop && { clientGrantStop }),
      ...(file && fileLink && { blob: { mediaType: file.contentType, url: fileLink } }),
      ...(grant && { grant }),
      ...(ownerRead && { ownerToken: ownerRead }),
      procedures,
      ...(stream && { stream: stream.name }),
    });
    const decision = await decideAbsence(declaration, { world, ...(readRepoFile && { readRepoFile }) });
    this.absenceDecision = decision;
    this.probeRows = decision.rows;
    this.declarations = { ...this.declarations, inapplicable: [...(this.declarations?.inapplicable ?? []), ...decision.inapplicable] };
    for (const line of [...decision.declarationFailures, ...decision.contradictions, ...decision.notRun]) {
      process.stderr.write(`${line}\n`);
    }
  }

  /** The authorization fixture source is put into the product once per run; a refusal is kept and handed to the cases. */
  private openJourney(kit: KitRun): Promise<AuthorizationJourney> {
    this.journey ??= AuthorizationJourney.open(kit);
    return this.journey;
  }

  /** The source the suite seeded into the product: every grant a member asks for names it. */
  /** The seeded source a subclass's members list grants under (kit-target.ts, flip:pages). */
  protected async seededSourceIdFor(kit: KitRun): Promise<string> {
    return await this.seededSourceId(kit);
  }

  /** The seeded source's first instance as the product names it: what a grant asks for when the product holds several. */
  private async seededFirstInstance(kit: KitRun): Promise<string> {
    await this.seededSourceId(kit);
    const seeded = await this.seedOnce(kit, new URL(this.queryBase as string, this.baseUrl).href.replace(/\/$/u, ""));
    return (seeded.fixture as NonNullable<typeof seeded.fixture>).cast.instances.first;
  }

  private async seededSourceId(kit: KitRun): Promise<string> {
    if (!(this.queryBase && isQueryBasePath(this.queryBase))) {
      throw stop.control("queryBase", "The product's query base, under which the suite seeds the source its grants name");
    }
    const seeded = await this.seedOnce(kit, new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, ""));
    if (seeded.error || !seeded.fixture) {
      throw seeded.error ?? stop.fixture("seed", "The suite's source was not seeded into the product");
    }
    return seeded.fixture.sourceId;
  }

  /** The selection source is seeded once per run; the family and the selection members share it. */
  private selectionSeed(journey: AuthorizationJourney) {
    this.selectionSeeded ??= this.seedSelection(journey);
    return this.selectionSeeded;
  }

  private async seedSelection(journey: AuthorizationJourney) {
    const { kit } = this.config;
    if (!(kit && this.queryBase && isQueryBasePath(this.queryBase))) {
      return undefined;
    }
    try {
      const queryBase = new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, "");
      return { seeded: await seedSelectionSource({ queryBase, run: kit, session: await journey.ownerSession(), sessionForRead: () => journey.ownerSession() }) };
    } catch (error) {
      process.stderr.write(`selection source not seeded: ${publishedFailure(error)}\n`);
      return { failure: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /** What the suite saw itself on the seeded store, as `reviewReceipts`. A member it could not build is left out and said so. */
  private async observeReceipts(options: {
    readonly queryBase: string;
    readonly seeded: {
      readonly fixture: NonNullable<Awaited<ReturnType<HttpTargetAdapter["seed"]>>["fixture"]>;
      readonly controls?: { readonly write?: ResourceControls["write"] } | undefined;
      readonly ownerReadScope?: Readonly<Record<string, string>> | undefined;
      readonly restore?: (() => Promise<void>) | undefined;
    };
    readonly grant: ResourceKitParts["grant"];
  }) {
    const { queryBase, seeded, grant } = options;
    const ownerRead = await this.ownerReadToken();
    const serverTrace = await this.lookupTraceOf(this.config.kit);
    try {
      const { notes, receipts } = await observerReceipts({
        ...(serverTrace && { serverTrace }),
        ...(this.config.kit?.parameters.absentCapabilities?.["byte-ranges"]?.source.trim() && { noByteRanges: true }),
        queryBase,
        fixture: seeded.fixture,
        grant,
        ...(ownerRead && { ownerToken: ownerRead }),
        ...(seeded.ownerReadScope && { ownerReadScope: seeded.ownerReadScope }),
        ...(seeded.controls?.write && { write: seeded.controls.write }),
        ...(this.config.contractInventory && { contractInventory: this.config.contractInventory }),
      });
      for (const note of notes) {
        process.stderr.write(`${note}\n`);
      }
      return receipts;
    } finally {
      // The observers changed fields outside every credential's scope; each case starts from the seeded cast.
      await seeded.restore?.();
    }
  }

  /** The product's lookup trace, read through the kit's `lookupTrace` route with the operator's credential; absent when the kit declares none. */
  private async lookupTraceOf(kit: KitRun | undefined) {
    const route = kit?.parameters.routes?.lookupTrace;
    if (!(kit && route)) return undefined;
    const run = kit;
    const session = await this.openJourney(run).then((journey) => journey.ownerSession()).catch(() => undefined);
    const pins = (run.parameters as { readonly subject?: { readonly pins?: { readonly product?: unknown } } }).subject?.pins;
    return {
      build: typeof pins?.product === "string" ? pins.product : this.baseUrl,
      read: async (requestId: string): Promise<unknown> => {
        const sent = await callRoute(route, { ...baseValues(run), requestId }, routeContext(run, session));
        return sent.reply.status === 200 ? sent.reply.json : undefined;
      },
    };
  }

  /** The cast is put into the product once per run, whichever family asks first. */
  private seedOnce(kit: KitRun, queryBase: string) {
    this.seeding ??= this.seed(kit, queryBase);
    return this.seeding;
  }

  /** Seed the suite's cast. A failure is kept and thrown by each case that needs the cast, so it reads Not run. */
  private async seed(kit: KitRun, queryBase: string) {
    try {
      this.journey ??= AuthorizationJourney.open(kit);
      const session = await (await this.journey).ownerSession();
      // A stored reference names its source as a grant does: the wire identity, never the kit's local storage key.
      const referenceSourceId = productSourceId(kit, DEFAULT_SOURCE);
      const cast = await seedResourceCast({ queryBase, run: kit, session, extra: legacySeedExtra(referenceSourceId) });
      const { instances, records, streams } = cast.fixture.cast;
      const store = kitResourceControls({
        freshOwnerReader: cast.freshOwnerReader,
        queryBase,
        run: kit,
        session,
        originals: cast.originals,
        // The owner-delete case (8.L2345c) removes the shared record of the first instance and one record of the other stream.
        removedByCases: [
          { stream: streams.primary, id: records.deletable, instanceId: instances.first },
          { stream: streams.primary, id: records.shared, instanceId: instances.first },
          ...seededRecordsOf(cast.originals, streams.unrelated),
        ],
        addedByCases: [{ stream: streams.primary, id: SOURCE_SENTINEL_RECORD, instanceId: instances.first }],
        ...(cast.fixture.storedInstances && { storedInstances: cast.fixture.storedInstances }),
      });
      // BEGIN owner scopes: credentials limited to one instance each, minted again before every case (they expire).
      // flip:res: the credential limited to another source and the cross-source reference, from the kit's `seed.foreign`.
      const connectionExpansionId = cast.fixture.ownerQuery?.connectionExpansionId;
      const scopes = withForeignSource(ownerScopes({ cast: cast.fixture.cast, queryBase, run: kit, session, sourceAlias: kit.parameters.sourceAliases?.[cast.fixture.sourceId] ?? cast.fixture.sourceId, sourceId: cast.fixture.sourceId, ...(connectionExpansionId && { connectionExpansionId }) }), { cast: cast.fixture.cast, queryBase, run: kit, session });
      // flip:res: the owner ending a connection through the kit's routes, and putting it back before the next case.
      const ownerInstance = ownerInstanceControl({
        wholeStore: () => this.wholeStore,
        originals: cast.originals,
        run: kit, session,
        sourceAlias: kit.parameters.sourceAliases?.[cast.fixture.sourceId] ?? cast.fixture.sourceId,
        sourceId: cast.fixture.sourceId,
        ...(cast.fixture.storedInstances && { storedInstances: cast.fixture.storedInstances }),
      });
      const ownerDelete = ownerDeleteUndo(() => this.wholeStore);
      await scopes?.refresh();
      let loggedReason = scopes?.reason();
      if (loggedReason) process.stderr.write(`owner scopes not supplied: ${loggedReason}\n`);
      // The older record fixtures (sparse record, single instance, reference, instants, field refusal, blobs, owner order) are
      // built from the seed just made, with the suite's own grants and store control.
      const sourceAlias = kit.parameters.sourceAliases?.[cast.fixture.sourceId] ?? cast.fixture.sourceId;
      const declaredField = declaredFieldControl({ ownerToken: cast.freshOwnerReader, queryBase, run: kit, seeded: cast, session, sourceAlias });
      const legacy = legacyFixtures({
        declaredField,
        grant: async (selection) => {
          requireHeld(cast.fixture.storedInstances, selection);
          this.journey ??= AuthorizationJourney.open(kit);
          const instancePicks = unnamedInstancePicks(kit, selection, cast.fixture);
          return (await this.journey).grant(selection, { sourceId: cast.fixture.sourceId, ...(instancePicks && { instancePicks }) });
        },
        multiInstance: kit.multiInstance,
        wholeStore: () => this.wholeStore,
        ownerToken: cast.freshOwnerReader,
        ownerScope: () => scopes?.current().scope,
        queryBase,
        seeded: cast,
        referenceSourceId,
        withdrawStream: cast.declarationControls.withdrawStream,
        ...(store?.controls.write && { write: store.controls.write }),
      });
      // The owner's internal subject, as the kit states it: independent of any answer a case judges (Core 7.4-6, 8.3-2b).
      const internalSubjectId = secretOf(kit.parameters.identities?.owner?.subject, kit.secrets);
      const firstServed = cast.fixture.cast.instances.first;
      const firstNamed = writeConnectionHandle(kit, cast.fixture.sourceId, firstServed, cast.fixture.storedInstances);
      const fixture = {
        ...cast.fixture,
        ...(firstNamed !== firstServed && { firstInstanceAlias: firstNamed }),
        ...(internalSubjectId !== undefined && { internalSubjectId }),
        ...(productSourceId(kit, cast.fixture.sourceId) !== cast.fixture.sourceId && { productSourceId: productSourceId(kit, cast.fixture.sourceId) }),
        get ownerQuery() {
          const order = legacy.ownerOrder();
          return { ...ownerQueryNow(cast.fixture.ownerQuery, scopes?.current()), ...(order && { order }) };
        },
      };
      const restoreDeclaration = cast.declarationControls.restore;
      const restoreStore = async () => {
        await ownerDelete.restore();
        await restoreDeclaration();
        await legacy.restore();
        await store?.restore();
        await ownerInstance?.restore();
      };
      const restore = scopes && store ? async () => { await restoreStore?.(); await scopes.refresh(); const now = scopes.reason(); if (now && now !== loggedReason) process.stderr.write(`owner scopes not supplied: ${now}\n`); loggedReason = now; } : restoreStore;
      // END owner scopes
      return { ...cast, fixture, legacy, controls: store?.controls, declarationControls: cast.declarationControls, submitRecord: store?.submitRecord, restore, error: undefined, disconnectOwnerInstance: ownerInstance?.disconnectOwnerInstance, ownerRemovalDeletes: ownerInstance?.removalDeletes, beforeOwnerDelete: ownerDelete.beforeOwnerDelete, putBack: () => ownerDelete.owed() ?? ownerInstance?.owed() };
    } catch (error) {
      return {
        controls: undefined,
        declarationControls: undefined,
        restore: undefined,
        submitRecord: undefined,
        disconnectOwnerInstance: undefined,
        ownerRemovalDeletes: undefined,
        beforeOwnerDelete: undefined,
        putBack: undefined,
        ownerReadScope: undefined,
        fixture: undefined,
        // A stop or the product's own answer is kept as it is; anything else is the suite's own fault, said so.
        error: error instanceof CaseStop || error instanceof ProductAnswer ? error : stop.fixture("seed", error instanceof Error ? error.message : String(error)),
      };
    }
  }

  async teardown(): Promise<void> {
    this.stopBootListener();
    this.stopRecoveryListener();
    // The suite did not create this target and does not tear it down: silently deleting data on someone else's
    // server is not a test runner's business. It only closes what it opened itself (its client listener and browser).
    await (await this.journey?.catch(() => undefined))?.close();
  }

  /** POST an arrangement request; a transport error means the step did not happen, so the case reruns. */
  private async arrange(endpoint: string, body: string): Promise<Awaited<ReturnType<typeof request>>> {
    try {
      return await request(this.baseUrl, endpoint, {
        method: "POST",
        ...(this.config.grants?.adminToken && { token: this.config.grants.adminToken }),
        headers: { "content-type": "application/json" },
        body,
      });
    } catch (error) {
      throw stop.rerun(
        `${endpoint} could not reach the target: ${error instanceof Error ? error.message : String(error)}`,
        undefined,
        error
      );
    }
  }

  /** The older record fixtures, built from the seed. Null where there is no kit, or the seed could not be made. */
  private async legacy(): Promise<LegacyFixtures | undefined> {
    const kit = this.config.kit;
    if (!(kit && this.queryBase && isQueryBasePath(this.queryBase))) {
      return undefined;
    }
    const seeded = await this.seedOnce(kit, new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, ""));
    return seeded.error ? undefined : seeded.legacy;
  }

  async issueGrant(wanted: GrantRequest): Promise<IssuedGrant | null> {
    const issued = await this.issueGrantAsKit(wanted);
    return issued === null ? null : withBeginningSyncInventory(issued, wanted, this.seededStreams);
  }

  private async issueGrantAsKit(wanted: GrantRequest): Promise<IssuedGrant | null> {
    const preprovisioned = this.config.grants?.preprovisioned?.find((g) => satisfies(g, wanted, this.config.streams));
    if (preprovisioned) {
      return {
        grantId: preprovisioned.grantId,
        accessToken: preprovisioned.accessToken,
        streams: returnedGrantStreams(preprovisioned.rawGrant, preprovisioned.grantId) ?? preprovisioned.streams,
        ...(preprovisioned.rawGrant === undefined ? {} : { rawGrant: preprovisioned.rawGrant }),
      };
    }

    const endpoint = this.config.grants?.issueEndpoint;
    if (!endpoint) {
      // The owner approves on the product's own routes when the kit says so. Otherwise there is no way to obtain this
      // grant shape: the case records Not verified, naming the gap, rather than being silently dropped.
      return this.members.issueGrant ? this.members.issueGrant(wanted) : null;
    }

    const response = await this.arrange(endpoint, JSON.stringify(wanted));
    if (response.status < 200 || response.status >= 300) {
      throw new ProductAnswer("issueGrant", { status: response.status });
    }
    const body = response.json as { grant_id?: unknown; access_token?: unknown; grant?: unknown } | undefined;
    if (
      !(
        typeof body?.grant_id === "string" &&
        body.grant_id &&
        typeof body.access_token === "string" &&
        body.access_token
      )
    ) {
      throw stop.fixture(
        "issued-grant-result",
        `The grant issue step answered HTTP ${response.status} without grant_id/access_token`
      );
    }
    return {
      grantId: body.grant_id,
      accessToken: body.access_token,
      streams:
        body.grant === undefined
          ? wanted.streams.map(({ name, fields }) => ({ name, fields }))
          : (returnedGrantStreams(body.grant, body.grant_id) ?? []),
      ...(body.grant === undefined ? {} : { rawGrant: body.grant }),
    };
  }

  /**
   * Legacy adapter name for the direct product token question. The kit's HTTP answer is an AS observation,
   * not evidence that a protected resource read used local resolution.
   */
  async coLocatedIntrospect(accessToken: string): Promise<PdppResponse | InProcessResponse | null> {
    const kit = this.config.kit;
    if (!(kit?.parameters.routes?.introspect && this.queryBase && isQueryBasePath(this.queryBase))) return null;
    const seeded = await this.seedOnce(kit, new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, ""));
    if (seeded.error || !seeded.fixture) return null;
    const { fixture } = seeded;
    const ask = kitIntrospect(kit, async () => ({
      source: fixture.sourceId,
      sourceAlias: sourceAliasOf(kit, fixture.sourceId),
      instance: fixture.cast.instances.first,
      instanceId: fixture.cast.instances.first,
    }));
    return (await ask?.(accessToken))?.response ?? null;
  }

  async revokeGrant(grantId: string): Promise<void> {
    const endpoint = this.config.grants?.revokeEndpoint;
    if (!endpoint && this.members.revokeGrant) {
      // The owner ends the grant on the product's own ending route.
      return this.members.revokeGrant(grantId);
    }
    if (!endpoint) {
      // Without a revocation path the AS-8 case cannot establish its precondition
      // and reports Not verified. A silent return would let it judge a grant that was
      // never revoked.
      throw stop.control("revokeGrant", "no grants.revokeEndpoint is configured, so the grant cannot be revoked");
    }
    const response = await this.arrange(endpoint, JSON.stringify({ grant_id: grantId }));
    if (response.status < 200 || response.status >= 300) {
      throw new ProductAnswer("revokeGrant", { status: response.status });
    }
  }

  async ownerToken(): Promise<string | null> {
    return (await this.ownerReadToken()) ?? null;
  }

  /**
   * The credential the owner's record reads go under: where the kit mints owner credentials per source, one minted for
   * the cast's source by the seed (minted again once it could have expired); otherwise the owner's own.
   */
  private async ownerReadToken(): Promise<string | undefined> {
    const seeded = await this.seeding;
    const fresh = seeded && !seeded.error && "freshOwnerReader" in seeded ? seeded.freshOwnerReader : undefined;
    const kit = this.config.kit;
    // The run's current values first: a product that booted again made a new owner credential.
    const reference = kit?.parameters.identities?.owner?.credential;
    return fresh ? await fresh() : kit && reference !== undefined ? secretOf(reference, kit.secrets) : this.config.ownerToken;
  }

  /** A kit whose `instance.kind` is `throwaway` runs on a server the launcher started for this run, which holds only the suite's records. */
  get multiInstanceOwnerNamespaceDisposable(): boolean {
    return this.config.kit?.parameters.instance?.kind === "throwaway";
  }

  get advertisedIssuer(): string | undefined {
    return this.config.kit?.bases.as?.replace(/\/+$/u, "");
  }

  /**
   * Another subject's owner token: the config's, else (a product that serves one owner per server) the owner token of the
   * second server the run starts for it, which this server has never issued.
   */
  /** The issuers the resource server names: the one authorization server the kit's `addresses.authorizationServer` gives. */
  /**
   * A genuine token whose stored kind the product does not define: the grant is issued ordinarily, then the launcher's
   * `fault` verb changes its access token's stored kind and brings the product back (contract 6.4). Offered only where the
   * run offers that verb.
   */
  get tokenWithIntrospectedKind(): TargetAdapter["tokenWithIntrospectedKind"] {
    const fault = this.storedKindFault;
    if (!fault) return undefined;
    return async (_kind, request) => {
      const issued = await this.issueGrant(request);
      if (!issued) return null;
      await fault("kind-unknown", issued.grantId);
      return {
        accessToken: issued.accessToken,
        isolatedControl: "the launcher changed the stored kind of this grant's access token to an unrecognized kind and started the product again",
      };
    };
  }

  get expectedAuthorizationServers(): readonly string[] | null {
    const issuer = this.advertisedIssuer;
    return issuer === undefined ? null : [issuer];
  }

  async foreignSubjectOwnerToken(): Promise<string | null> {
    if (this.config.foreignSubjectOwnerToken) return this.config.foreignSubjectOwnerToken;
    const open = this.families?.resources?.openOtherOwnerServer;
    if (this.families?.resources?.ownerSubjects !== "single" || !open) return null;
    this.otherOwnerToken ??= (async () => {
      const other = await open();
      try {
        return other?.ownerToken ?? null;
      } finally {
        await other?.close?.();
      }
    })();
    return await this.otherOwnerToken;
  }
  private otherOwnerToken: Promise<string | null> | undefined;

  async expiredGrantToken(stream: string): Promise<string | null> {
    if (this.config.expiredGrantStream === stream) {
      return this.config.expiredGrantToken ?? null;
    }
    return await this.expiredKitToken(stream);
  }

  /**
   * A grant that ends in about 20 seconds is given the stream, the token is proven to read it, and the suite waits on the
   * product's own clock until the grant's ending the product answered has passed. The ending comes from the kit's short-lived
   * client (`expiry`), or from the owner at approval when the kit's review takes `ownerExpiresAt`. Null when it has neither.
   */
  private async expiredKitToken(stream: string): Promise<string | null> {
    const kit = this.config.kit;
    const seeded = this.seededStreams.find((candidate) => candidate.name === stream);
    const expiryClient = kit?.parameters.clients?.some((c) => c.name === "expiry") === true;
    const ownerChooses = ownerSetsExpiry(kit);
    if (!(kit && this.members.issueGrant && seeded && (expiryClient || ownerChooses))) {
      return null;
    }
    const grant = await this.members.issueGrant({
      ...(expiryClient && { client: "expiry" }),
      ...(ownerChooses && { ownerExpiresAt: shortGrantEnding() }),
      streams: [{ name: seeded.name, fields: [...seeded.fields] }],
    });
    if (!grant) {
      return null;
    }
    const before = await fetch(`${this.baseUrl.replace(/\/$/u, "")}${this.queryBase}/streams/${encodeURIComponent(stream)}/records`, {
      headers: { authorization: `Bearer ${grant.accessToken}` },
    });
    if (before.status !== 200) {
      throw new ProductAnswer("expiredGrantToken.control", { status: before.status });
    }
    const wait = grantEndOf(grant) + 2_000 - Date.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return grant.accessToken;
  }
}

/** The `token_endpoint` of the AS's discovery document, without its query; undefined when discovery does not answer one. */
export async function discoveredTokenEndpoint(metadataUrl: string, metadataIssuer?: string): Promise<string | undefined> {
  return (await discoveredEndpoints(metadataUrl, metadataIssuer)).issuance;
}

/**
 * The AS's own endpoints from its discovery document, without queries: `token_endpoint` (issuance) and
 * `revocation_endpoint` (an unrequested ending). A member discovery does not name stays undefined, so a capture
 * bound to it stays unbound and its case keeps its reason.
 */
export async function discoveredEndpoints(metadataUrl: string, metadataIssuer?: string): Promise<{ readonly issuance?: string; readonly unrequestedEnd?: string }> {
  const answer = await fetch(metadataUrl, { redirect: "manual" }).catch(() => undefined);
  const body: unknown = await answer?.json().catch(() => undefined);
  const metadata = answer && rfc8414Document(metadataIssuer, metadataUrl, { status: answer.status, headers: answer.headers, body });
  if (!metadata) throw stop.input("issuer-bound-metadata", "An RFC 8414 JSON document for the exact configured issuer.");
  const endpoint = (value: unknown): string | undefined => {
    const url = typeof value === "string" ? URL.parse(value) : null;
    return url ? `${url.origin}${url.pathname}` : undefined;
  };
  const issuance = endpoint(metadata?.token_endpoint);
  const unrequestedEnd = endpoint(metadata?.revocation_endpoint);
  return { ...(issuance !== undefined && { issuance }), ...(unrequestedEnd !== undefined && { unrequestedEnd }) };
}

/** The ending the product answered for a grant: the token response's `authorization_details[].grant.expires_at`, else the raw grant's. */
export function grantEndOf(grant: IssuedGrant): number {
  const details = (grant.tokenResponseBody as { authorization_details?: { grant?: { expires_at?: unknown } }[] } | undefined)?.authorization_details;
  const raw = details?.[0]?.grant?.expires_at ?? (grant.rawGrant as { expires_at?: unknown } | undefined)?.expires_at;
  const at = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
  if (!Number.isFinite(at)) {
    throw new ProductAnswer("expiredGrantToken.grantEnd", { status: 200 });
  }
  return at;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The same origin, or (departure, local throwaway runs only) two loopback names of one server: equal scheme and port,
 * both hosts loopback. Only the advertised query base is read this way; issuer, redirect and audience checks stay exact.
 */
/** Whether the kit's declaration lists `action` in `notOffered`: the product says it has no such control. */
export function declaresNotOffered(declaration: Readonly<Record<string, unknown>> | undefined, action: string): boolean {
  const listed = declaration?.notOffered;
  return Array.isArray(listed) && listed.some((entry) => (entry as { action?: unknown } | null)?.action === action);
}

function sameServer(url: URL, base: URL): boolean {
  if (url.origin === base.origin) return true;
  return url.protocol === base.protocol && url.port === base.port && LOOPBACK_HOSTS.has(url.hostname) && LOOPBACK_HOSTS.has(base.hostname);
}

/**
 * The query base from the resource server's discovery answer, and a note when the suite cannot use one (so the resource
 * and token cases that end not run for want of it can be traced to what was advertised). Only a run that builds the
 * resource family takes a full URL on the same origin, or says why it took none.
 */
export function queryBaseFromDiscovery(status: number, body: unknown, baseUrl: string, buildResources: boolean): { readonly note?: string; readonly queryBase?: string } {
  const origin = new URL(baseUrl).origin;
  const notBuilt = (why: string) => (buildResources ? { note: `resources and tokens families not built: ${why}` } : {});
  if (status !== 200) return notBuilt(`the resource server's discovery answered ${status}, so it advertises no pdpp_core_query_base`);
  const advertised = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).pdpp_core_query_base : undefined;
  if (advertised === undefined) return notBuilt(`the resource server's discovery advertises no pdpp_core_query_base`);
  if (typeof advertised !== "string") return notBuilt(`pdpp_core_query_base is not a string`);
  if (isQueryBasePath(advertised)) return { queryBase: advertised };
  if (!buildResources) return {};
  const queryBase = sameOriginQueryBasePath(advertised, baseUrl);
  if (queryBase === undefined) {
    return notBuilt(`pdpp_core_query_base is not a query base path on the resource server's origin ${origin} (no credentials, query or fragment)`);
  }
  return URL.parse(advertised)?.origin === origin
    ? { queryBase }
    : { queryBase, note: `note: pdpp_core_query_base names the resource server ${origin} by another loopback name; taken as the same server` };
}

/** The one handle an issued grant gives a stream; undefined when it gives none or several. */
export function soleHandle(grant: Readonly<Record<string, unknown>>, stream: string): string | undefined {
  const rows = Array.isArray(grant.streams) ? (grant.streams as readonly { readonly name?: unknown; readonly instance_ids?: unknown }[]) : [];
  const ids = rows.find((row) => row?.name === stream)?.instance_ids;
  return Array.isArray(ids) && ids.length === 1 && typeof ids[0] === "string" ? ids[0] : undefined;
}

/**
 * A product that holds several instances of the source asks which to share when a request names none for a stream. The owner
 * then picks the cast's first instance for each such stream, as for a preset. The page is asked for it by the kit's own name
 * for the connection, which can differ from the handle the product serves in its rows.
 */
export function unnamedInstancePicks(
  run: KitRun,
  selection: readonly { readonly name: string; readonly instanceIds: readonly string[] }[],
  fixture: { readonly sourceId: string; readonly storedInstances?: readonly string[]; readonly cast: { readonly instances: { readonly first: string } } }
): readonly InstancePick[] | undefined {
  if ((fixture.storedInstances?.length ?? 0) < 2) return undefined;
  const { first } = fixture.cast.instances;
  const named = writeConnectionHandle(run, fixture.sourceId, first, fixture.storedInstances);
  const picks = selection
    .filter((stream) => stream.instanceIds.length === 0)
    .map((stream) => ({ stream: stream.name, instance: first, ...(named !== first && { named }) }));
  return picks.length > 0 ? picks : undefined;
}

/**
 * A selection that names an instance the product does not hold cannot be approved by anyone. What is held comes from the
 * seed's own read-back; a seed that reported nothing leaves the case not run, never "assume held".
 */
export function requireHeld(held: readonly string[] | undefined, selection: readonly { readonly instanceIds: readonly string[] }[]): void {
  if (!held) {
    throw stop.fixture("seed-not-present", "The suite's seed did not report which instances of its source the product holds");
  }
  if (selection.some((stream) => stream.instanceIds.some((id) => !held.includes(id)))) {
    throw stop.fixture("seed-not-present", "The product holds one instance of the suite's source, and this case needs a grant that names another");
  }
}

export function sameOriginQueryBasePath(value: string, base: string): string | undefined {
  const url = URL.parse(value);
  return url &&
    sameServer(url, new URL(base)) &&
    !(url.username || url.password || url.search || url.hash) &&
    isQueryBasePath(url.pathname)
    ? url.pathname
    : undefined;
}

function isQueryBasePath(value: string): boolean {
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return false;
  }
  try {
    const parsed = new URL(value, "https://query-base.invalid");
    return (
      parsed.origin === "https://query-base.invalid" &&
      parsed.pathname === value &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

/**
 * Build an adapter from a JSON config file, so running against a real target is
 * a config change rather than a code change.
 */
export function httpTargetFromConfig(config: HttpTargetConfig): HttpTargetAdapter {
  return new HttpTargetAdapter(config);
}

function introspectOf(
  kit: KitRun,
  mintValues?: () => Promise<TemplateValues>
): { readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }> } {
  const introspect = kitIntrospect(kit, mintValues);
  return introspect ? { introspect } : {};
}

/** One request with several details, for a kit whose owner page declines single details of it. */
function severalGrantsOf(
  kit: KitRun,
  journey: AuthorizationJourney,
  mintValues?: () => Promise<TemplateValues>
): { readonly companionAuthorization?: CompanionAuthorization } {
  const companionAuthorization = severalGrantsFromKit({ run: kit, journey, ...endGrantOf(kit, mintValues), ...introspectOf(kit, mintValues) });
  return companionAuthorization ? { companionAuthorization } : {};
}

function endGrantOf(
  kit: KitRun,
  mintValues?: () => Promise<TemplateValues>
): { readonly endGrant?: (grantId: string, disposition: "keep" | "delete") => Promise<void> } {
  const endGrant = kitEndGrant(kit, mintValues);
  return endGrant ? { endGrant } : {};
}


const BUILD_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
/** A product pinned by the sha256 digest of its packaged files names no commit, so it declares no build to compare. */
const CONTENT_DIGEST = /^sha256:[0-9a-f]{64}$/u;

/**
 * The health address a server answers its build on (the kit's `addresses.health`, bases filled in) and the build the kit's
 * `subject.pins` name for the product: a pinned commit is a build whose tracked files the run did not change. Either is
 * left out when the kit gives none, and a case that needs the comparison then says which input is missing.
 * A content digest is not a Git commit. For that pin type, only the generic build observation from the launched checkout
 * can supply the declared commit; the product still has to report its independently measured build.
 */
export function healthAndBuild(kit: KitRun): { readonly healthUrl?: string; readonly healthBuildHeader?: string; readonly declaredBuild?: { readonly commit: string; readonly dirty: boolean } } {
  const template = (kit.parameters as { readonly addresses?: { readonly health?: unknown } }).addresses?.health;
  const header = kit.parameters.addresses?.healthBuildHeader;
  const pinned = (kit.parameters as { readonly subject?: { readonly pins?: { readonly product?: unknown } } }).subject?.pins?.product;
  if (pinned !== undefined && (typeof pinned !== "string" || !(BUILD_COMMIT.test(pinned) || CONTENT_DIGEST.test(pinned)))) {
    throw new Error("subject.pins.product must be a full commit (40 or 64 lowercase hexadecimal characters) or a sha256: content digest");
  }
  const launchCommit = kit.secrets.PRODUCT_BUILD_COMMIT;
  const commit = typeof pinned === "string" && BUILD_COMMIT.test(pinned) ? pinned
    : typeof pinned === "string" && CONTENT_DIGEST.test(pinned) && typeof launchCommit === "string" && BUILD_COMMIT.test(launchCommit)
      ? launchCommit : undefined;
  return {
    ...(typeof template === "string" && { healthUrl: template.replace(/\{(\w+)\}/gu, (whole, name: string) => kit.bases[name] ?? whole) }),
    ...(typeof header === "string" && { healthBuildHeader: header }),
    ...(commit && { declaredBuild: { commit, dirty: false } }),
  };
}
