// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ControlObservationsV1 } from "../controls/v1.ts";
import { decidingRun } from "./case-exchanges.ts";
import { stop } from "./case-stop.ts";
import type { ResourceFailureKind, ResourceFailureProbe, ResourceGrant, ResourcesFamily } from "./families/resources.ts";
import { type PdppResponse, request } from "./http.ts";
import { baseValues, type KitRun, routeContext } from "./kit/kit-config.ts";
import { callRoute, expandAddress, jsonPath } from "./kit/route-template.ts";
import type { OperatorDiagnosticControl } from "./case-channel-client.ts";

export function suiteBuildsResourceFamily(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_RESOURCES === "suite";
}

interface ResourceRoutes {
  readonly resource: string;
  readonly queryBase: string;
  readonly protectedUrl?: string;
}

/** Expected identifier and probe location come from deployment configuration. */
export function resourceReadEndpoints({ resource, queryBase, protectedUrl }: ResourceRoutes) {
  return {
    resource,
    queryBase,
    protectedUrl: protectedUrl ?? `${queryBase}/streams`,
    requireCoreVersion: true as const,
  };
}

/** What the suite built for itself from the product's kit: the seeded cast and its way to an owner's approval. */
export interface ResourceKitParts {
  readonly beforeCase?: () => Promise<void>;
  readonly afterCase?: ResourcesFamily["afterCase"];
  readonly submitRecord?: ResourcesFamily["submitRecord"];
  readonly controls?: ResourcesFamily["controls"];
  /** The controls the suite built from the product's declaration routes (resources-from-routes.ts). */
  readonly declarationControls?: Pick<ResourcesFamily, "publishTimeRevision" | "publishPreset" | "withdrawStream">;
  /** The kit's whole-document declaration submission (`declarationDocumentSubmit`), for the cases that read a refused admission. */
  readonly submitDeclarationDocument?: ResourcesFamily["submitDeclarationDocument"];
  /** The issuers the deployment is configured with, as the product's own kit states them (never the metadata under test). */
  readonly authorizationServerInventory?: ResourcesFamily["authorizationServerInventory"];
  /** The owner's list of client grants, from the kit's own `ownerGrants` route (see `ownerGrantListOfKit`). */
  readonly ownerGrantList?: ResourcesFamily["ownerGrantList"];
  /**
   * Store a state of the issued grant that no current writer makes: its frozen `required_fields` absent (the launcher's
   * `fault --change floor-absent`, which brings the product back on the same state). Gives `openFailureProbe` its
   * `legacy-authorization` kind.
   */
  readonly installLegacyAuthorization?: (grantId: string) => Promise<void>;
  /** Declared fault injection + typed redacted operator receipts through the case channel (generic, no product names). */
  readonly operatorDiagnostic?: OperatorDiagnosticControl;
  /** The sync history of a product whose history no clock prunes (`syncHistoryOfKit`). */
  readonly openSyncHistory?: ResourcesFamily["openSyncHistory"];
  /** The sources the deployment serves, from the kit's `ownerSources` route (see `servedSourcesOfKit`). */
  readonly servedSourceProbes?: ResourcesFamily["servedSourceProbes"];
  /** The internal subject id the product's own introspection names beside a grant's token (`subjectIdOfKit`). */
  readonly subjectIdForGrant?: ResourcesFamily["subjectIdForGrant"];
  /** `[]` when the kit's declaration answers that the resource implements no extension profile, so no profile token kind. */
  readonly profileTokenKindProbes?: ResourcesFamily["profileTokenKindProbes"];
  /**
   * The kit's declaration answers that no extension profile is installed and lists none (`profiles`, which intake holds
   * against the discovery documents in both directions): the deployment is Core-only, and the suite's own family is it.
   */
  readonly coreOnlyDeployment?: true;
  /** The kit's declaration answers that the deployment implements extensions of its own. */
  readonly implementsExtensions?: true;
  readonly fixture: () => ResourcesFamily["fixture"];
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  readonly grant: ResourcesFamily["grant"];
  /** A grant the owner approves on the product's own pages by naming a selection preset of the suite's declaration. */
  readonly grantFromPreset?: ResourcesFamily["grantFromPreset"];
  /** What the suite observed itself, built once after the seed (see `harness/observers`). */
  readonly reviewReceipts?: NonNullable<ResourcesFamily["reviewReceipts"]>;
  /** The run's whole-store copy and restore (run-lifecycle-deployment.ts `channelWholeStore`), when the run offers one. */
  readonly wholeStoreBackup?: ResourcesFamily["wholeStoreBackup"];
  /** A product that serves one owner per server (the kit's `ownerSubjects`), and the second server the run starts for it. */
  readonly ownerSubjects?: ResourcesFamily["ownerSubjects"];
  readonly openOtherOwnerServer?: ResourcesFamily["openOtherOwnerServer"];
  /** A product that serves several owners on one server: a second server the run starts with two of them. */
  readonly openSharedOwnerServer?: ResourcesFamily["openSharedOwnerServer"];
  /** The co-located introspection facet the suite built from the kit's `introspect` and `grantEnd` routes and the launcher's `fault` verb (kit/local-introspection.ts). */
  readonly introspection?: ResourcesFamily["introspection"];
  /** The co-located observation of a bearer's lifetime, given the family it reads through (kit/local-lifetime.ts). */
  readonly capturedLocalTokenValidation?: (family: () => ResourcesFamily) => NonNullable<ResourcesFamily["capturedLocalTokenValidation"]>;
  /** flip:res. The owner ending one of their connections through the product's own route (families/flip-res-owner-instance.ts). */
  readonly disconnectOwnerInstance?: ResourcesFamily["disconnectOwnerInstance"];
  readonly beforeOwnerDelete?: ResourcesFamily["beforeOwnerDelete"];
  readonly renewedOwnerToken?: ResourcesFamily["renewedOwnerToken"];
  readonly ownerRemovalDeletes?: ResourcesFamily["ownerRemovalDeletes"];
}

/**
 * What a kit states about the resource's issuers and token kinds, for the cases that hold the metadata against it: the one
 * authorization server the kit's own `addresses.authorizationServer` names, and no profile token kind when the declaration
 * answers `extension-profiles` false (the suite probes every item answered false before any case runs).
 */
export function resourceStatementsOfKit(
  bases: Readonly<Record<string, string>>,
  declaration: Readonly<Record<string, unknown>> | undefined
): Pick<ResourceKitParts, "authorizationServerInventory" | "profileTokenKindProbes" | "coreOnlyDeployment" | "implementsExtensions"> {
  const items = declaration?.items;
  const profiles = items && typeof items === "object" ? (items as Record<string, { answer?: unknown } | undefined>)["extension-profiles"] : undefined;
  const issuer = bases.as?.replace(/\/+$/u, "");
  return {
    ...(issuer && { authorizationServerInventory: [issuer] }),
    ...(profiles?.answer === false && { profileTokenKindProbes: [] }),
    ...(profiles?.answer === true && { implementsExtensions: true as const }),
    ...(profiles?.answer === false && (!Array.isArray(declaration?.profiles) || declaration.profiles.length === 0) && { coreOnlyDeployment: true as const }),
  };
}

/** The one profile token kind a kit states (`companionToken`), read with a credential the run's own two-detail request gives. */
export function companionTokenProbe(
  run: Pick<KitRun, "parameters">,
  issuer: () => (() => Promise<PdppResponse | null>) | undefined
): Pick<ResourceKitParts, "profileTokenKindProbes"> {
  const stated = run.parameters.companionToken;
  if (!stated) return {};
  const token = async () => {
    const reply = (await issuer()?.())?.json as { access_token?: unknown } | null | undefined;
    return typeof reply?.access_token === "string" ? reply.access_token : undefined;
  };
  return { profileTokenKindProbes: [{ ...stated, token }] };
}

/**
 * The owner's own list of the client grants held for this store, from the kit's `ownerGrants` route: the address the route
 * names and the identifiers its `returns.grantIds` path reads from the reply. A case that must show an owner read made no
 * grant reads this list before and after the read. A kit with no such route, or one that maps no `grantIds`, states none, and
 * the case stays Not run naming it.
 */
export function ownerGrantListOfKit(run: KitRun): Pick<ResourceKitParts, "ownerGrantList"> {
  const route = run.parameters.routes?.ownerGrants;
  const path = route?.returns?.grantIds;
  if (route === undefined || path === undefined || route.method !== "GET") return {};
  return {
    ownerGrantList: {
      url: expandAddress(route.url, baseValues(run), run.secrets),
      idsOf: (body) => {
        const ids = jsonPath(body, path);
        return Array.isArray(ids) && ids.every((id): id is string => typeof id === "string") ? ids : undefined;
      },
    },
  };
}

/**
 * The sources the deployment serves, as the owner lists them through the kit's `ownerSources` route (`returns.sourceIds`).
 * Each is probed with a tokenless protected read of `stream` naming it as `source=<id>`. A reply that is not 200, or that
 * holds no id list, names no source, and the case then stays Not run for want of two served sources.
 */
export function servedSourcesOfKit(run: KitRun, stream: () => string): Pick<ResourceKitParts, "servedSourceProbes"> {
  const route = run.parameters.routes?.ownerSources;
  const path = route?.returns?.sourceIds;
  if (route === undefined || path === undefined) return {};
  return {
    servedSourceProbes: async () => {
      const { reply } = await callRoute(route, baseValues(run), routeContext(run));
      const ids = reply.status === 200 ? jsonPath(reply.json, path) : undefined;
      if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string")) return [];
      const probe = `/streams/${encodeURIComponent(stream())}/records`;
      return ids.map((sourceId) => ({ sourceId, path: probe, query: { source: sourceId } }));
    },
  };
}

/**
 * The internal subject id the product bound to a grant, from its own introspection of the grant's token (the kit's
 * `introspect` route, asked under the owner's credential): the answer's `subject_id`, or the RFC 7662 `sub`, with the
 * grant id the same answer names. An answer that names no subject, or an inactive token, yields nothing, and the cases
 * that need the id stay not run naming it. Nothing is written.
 */
export function subjectIdOfKit(
  introspect: ((token: string) => Promise<{ readonly status: number; readonly body: unknown }>) | undefined
): Pick<ResourceKitParts, "subjectIdForGrant"> {
  if (!introspect) return {};
  const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
  return {
    subjectIdForGrant: async (grant) => {
      const answered = await introspect(grant.token);
      const body = typeof answered.body === "object" && answered.body !== null ? (answered.body as Record<string, unknown>) : {};
      const id = text(body.subject_id) ?? text(body.sub);
      const grantId = text(body.grant_id);
      if (!(answered.status === 200 && body.active === true && id !== undefined && grantId !== undefined)) return undefined;
      return { grantId, id, source: "introspection", evidence: "The product's introspection of the grant's token, asked with the owner's credential, answered 200 active with grant_id and a subject" };
    },
  };
}

/** Build the context for Core reads on a target configured over HTTP. */
export async function resourceFamilyFromReads(
  routes: ResourceRoutes,
  ownerCredential?: () => Promise<string | undefined>,
  kit?: ResourceKitParts
): Promise<ResourcesFamily> {
  const initialToken = await ownerCredential?.();
  const beforeCase = async (): Promise<void> => {
    await kit?.beforeCase?.();
    const token = await ownerCredential?.();
    if (token) family.ownerToken = token;
    else delete family.ownerToken;
  };
  const installLegacy = kit?.installLegacyAuthorization;
  const family: ResourcesFamily & { ownerToken?: string } = {
    ...resourceReadEndpoints(routes),
    kind: "resources",
    limits: [],
    ...(kit?.controls && { controls: kit.controls }),
    ...((kit?.beforeCase || ownerCredential) && { beforeCase }),
    ...(kit?.afterCase && { afterCase: kit.afterCase }),
    ...(kit?.declarationControls?.publishTimeRevision && { publishTimeRevision: kit.declarationControls.publishTimeRevision }),
    ...(kit?.declarationControls?.publishPreset && { publishPreset: kit.declarationControls.publishPreset }),
    ...(kit?.grantFromPreset && { grantFromPreset: kit.grantFromPreset }),
    ...(kit?.declarationControls?.withdrawStream && { withdrawStream: kit.declarationControls.withdrawStream }),
    ...(kit?.submitRecord && { submitRecord: kit.submitRecord }),
    ...(kit?.submitDeclarationDocument && { submitDeclarationDocument: kit.submitDeclarationDocument }),
    // The suite's own records are the disposable ones: a case that may change them starts from the seeded cast and leaves
    // the store as it found it, so the same family serves as the isolated one.
    ...(kit?.beforeCase && {
      openRecordReads: async () => {
        await beforeCase();
        return { family, close: () => kit.beforeCase?.() ?? Promise.resolve() };
      },
    }),
    ...(kit?.ownerReadScope && { ownerReadScope: kit.ownerReadScope }),
    ...(kit?.authorizationServerInventory && { authorizationServerInventory: kit.authorizationServerInventory }),
    ...(kit?.ownerGrantList && { ownerGrantList: kit.ownerGrantList }),
    ...((installLegacy || kit?.operatorDiagnostic) && {
      openFailureProbe: async (kind: ResourceFailureKind): Promise<ResourceFailureProbe> => {
        const diagnostic = kit?.operatorDiagnostic;
        if (kind === "legacy-authorization" && installLegacy) {
          return Object.assign(Object.create(family) as ResourcesFamily, {
            close: async () => {},
            installLegacyAuthorization: (grant: ResourceGrant) => installLegacy(grant.grantId),
            traceFor: async () => null,
          });
        }
        if ((kind === "invalid-stored-time" || kind === "internal-fault") && diagnostic) {
          const openedAt = Date.now();
          let armed = false;
          return Object.assign(Object.create(family) as ResourcesFamily, {
            close: async () => { if (armed) await diagnostic.repairRecordStore().catch(() => undefined); },
            ...(kind === "internal-fault" && { failNextRecordLookup: async () => { await diagnostic.failNextRecordLookup(); armed = true; } }),
            traceFor: async (requestId: string) => {
              await new Promise((resolve) => setTimeout(resolve, 2000));
              const receipt = await diagnostic.receipt(kind, requestId, openedAt - 50, Date.now());
              if (!receipt?.captured) return null;
              if (kind === "internal-fault" && armed) { await diagnostic.repairRecordStore(); armed = false; }
              return kind === "invalid-stored-time"
                ? { kind, reports: receipt.reports ?? [] }
                : { kind, storageFault: receipt.storageFault === true };
            },
          });
        }
        throw stop.control("resources.openFailureProbe", `A ${kind} control: the kit offers no declared fault/operator-receipt hook for it`);
      },
    }),
    ...(kit?.openSyncHistory && { openSyncHistory: kit.openSyncHistory }),
    ...(kit?.servedSourceProbes && { servedSourceProbes: kit.servedSourceProbes }),
    ...(kit?.wholeStoreBackup && { wholeStoreBackup: kit.wholeStoreBackup }),
    ...(kit?.ownerSubjects && { ownerSubjects: kit.ownerSubjects }),
    ...(kit?.openOtherOwnerServer && { openOtherOwnerServer: kit.openOtherOwnerServer }),
    ...(kit?.openSharedOwnerServer && { openSharedOwnerServer: kit.openSharedOwnerServer }),
    ...(kit?.subjectIdForGrant && { subjectIdForGrant: kit.subjectIdForGrant }),
    ...(kit?.profileTokenKindProbes && { profileTokenKindProbes: kit.profileTokenKindProbes }),
    ...(kit?.implementsExtensions && { implementsExtensions: true as const }),
    ...(kit?.coreOnlyDeployment && {
      // The inventory is the kit's own (no profile installed); the registered-evidence configuration is one this kit does not offer.
      openExtensionDeployment: async (configuration: "core-only" | "registered-evidence") => {
        if (configuration !== "core-only") {
          throw stop.control("openExtensionDeployment.registered-evidence", "A deployment that installs the registered evidence profile");
        }
        return { family, installedProfiles: [] as readonly string[], close: () => Promise.resolve() };
      },
    }),
    ...(kit?.reviewReceipts && { reviewReceipts: kit.reviewReceipts }),
    ...(kit?.disconnectOwnerInstance && { disconnectOwnerInstance: kit.disconnectOwnerInstance }),
    ...(kit?.beforeOwnerDelete && { beforeOwnerDelete: kit.beforeOwnerDelete }),
    ...(kit?.renewedOwnerToken && { renewedOwnerToken: kit.renewedOwnerToken }),
    ...(kit?.ownerRemovalDeletes !== undefined && { ownerRemovalDeletes: kit.ownerRemovalDeletes }),
    ...(kit?.introspection && { introspection: kit.introspection }),
    ...(kit?.capturedLocalTokenValidation && { capturedLocalTokenValidation: kit.capturedLocalTokenValidation(() => family) }),
    ...(initialToken && { ownerToken: initialToken }),
    get fixture(): ResourcesFamily["fixture"] {
      if (kit) {
        return kit.fixture();
      }
      throw stop.fixture("resource-cast", "An independently seeded resource cast and its expected keys and values");
    },
    grant:
      kit?.grant ??
      (() => {
        throw stop.control("owner-review", "The suite authorization journey to issue the requested grant");
      }),
  };
  return family;
}

interface OwnerInventoryRoute {
  readonly path: string;
  readonly listMember: string;
  readonly idMember: string;
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function ownerRouteUrl(baseUrl: string, path: string): string {
  const location = new URL(path, baseUrl);
  if (location.origin !== new URL(baseUrl).origin || location.username || location.password || location.hash) {
    throw new TypeError("The owner inventory route must be on the configured resource origin.");
  }
  return location.href;
}

function identifiers(body: unknown, route: OwnerInventoryRoute): readonly string[] | undefined {
  const rows = object(body)[route.listMember];
  if (!Array.isArray(rows)) return;
  const ids = rows.map((row: unknown) => object(row)[route.idMember]);
  return ids.every((id): id is string => typeof id === "string") ? ids : undefined;
}

export function ownerGrantList(
  baseUrl: string,
  route: OwnerInventoryRoute
): NonNullable<ResourcesFamily["ownerGrantList"]> {
  return {
    url: ownerRouteUrl(baseUrl, route.path),
    idsOf: (body) => identifiers(body, route),
  };
}

/** Read the deployment's owner inventory. Cases then send the tokenless Core probes themselves. */
export function servedSourceProbes(options: {
  readonly baseUrl: string;
  readonly route: OwnerInventoryRoute & { readonly sourceParameter: string };
  readonly ownerCredential: ControlObservationsV1["identities"]["ownerCredential"];
  readonly stream: () => string;
}): NonNullable<ResourcesFamily["servedSourceProbes"]> {
  const { baseUrl, route, ownerCredential, stream } = options;
  const url = ownerRouteUrl(baseUrl, route.path);
  return async () => {
    if (!ownerCredential) throw stop.control("identities", "An owner credential for the source inventory");
    const reply = await decidingRun(() => request(baseUrl, url, { token: ownerCredential }));
    const ids = reply.status === 200 ? identifiers(reply.json, route) : undefined;
    if (!ids) return [];
    const path = `/streams/${encodeURIComponent(stream())}/records`;
    return ids.map((sourceId) => ({ sourceId, path, query: { [route.sourceParameter]: sourceId } }));
  };
}
