// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The arrangement members a kit's routes give a target: grants the owner approves on the product's own routes
// (api-approval-members.ts), selection requests and the selection fixture (journey/selection-members.ts), the
// declaration submit route (seed/declaration-submit.ts) and the older record fixtures answered from the suite's seed
// (seed/legacy-fixtures.ts). The suite's generic target (targets/http-target.ts) and a product's own target module both
// take them from here, so one kit gives both the same members. A member whose routes the kit does not declare is left out,
// so the case that needs it keeps the reason it has without one.

import type { TargetAdapter } from "./adapter.ts";
import { stop } from "./case-stop.ts";
import type { ResourceGrant, ResourceStreamSelection } from "./families/resources.ts";
import { kitMultiInstance } from "./seed/multi-instance.ts";
import { kitOperatorHttpFixture } from "./seed/operator-http-fixture.ts";
import { kitProjectionMeaning } from "./seed/projection-meaning.ts";
import { kitOwnerReads } from "./families/tokens-owner-controls.ts";
import { kitIntrospect } from "./seed/token-introspect.ts";
import { baseValues, connectionOf, defaultOwnerSourceValues, routeContext } from "./kit/kit-config.ts";
import { mintedOwner } from "./seed/minted-owner.ts";
import { SELECTION_CONNECTION } from "./seed/selection-seed.ts";
import { source as SELECTION_SOURCE } from "./standins/authorization.ts";
import { productSourceId, sourceAliasOf } from "./journey/api-approval.ts";
import { type ApiApprovalMemberParts, type ApiApprovalMembers, apiApprovalMembers } from "./journey/api-approval-members.ts";
import { type SelectionMemberParts, selectionMembers } from "./journey/selection-members.ts";
import { declarationDocumentMember, declarationSubmitMember } from "./seed/declaration-submit.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";
import { kitRecordOperatorFixture, OPERATOR_SOURCE } from "./seed/operator-fixture.ts";
import { type PushedOwner, pushedApprovalMembers } from "./families/flip-auth-pushed-approval.ts";
import { pushedSelectionMembers, type RenderRevisionHooks } from "./families/flip-auth-pushed-selection.ts";
import { pushedPrivacyFixture } from "./families/flip-auth-privacy.ts";
import { envelopeConsentFromKit } from "./families/flip-envelope-consent.ts";
import type { AuthorizationJourney } from "./journey/authorization-journey.ts";
import type { LegacyFixtures } from "./seed/legacy-fixtures.ts";
import { otherSourceSingleRead } from "./seed/single-source-read.ts";
// flip:hosted
import { hostedClientMembers } from "./families/flip-hosted-clients.ts";
// flip:passive
import { kitPassiveEvidence } from "./families/flip-passive-capture.ts";

export interface KitTargetMemberParts extends SelectionMemberParts, FlipAuthParts {
  /**
   * The record fixtures the suite's seed supports, or undefined when the seed was not made. Absent: the target has no
   * seed, and the fixture members are left out.
   */
  readonly legacy?: () => Promise<LegacyFixtures | undefined>;
  /** The product's Core query base path, where discovery gave one (flip:passive). */
  readonly queryBase?: () => string | undefined;
  /** The run's authorization journey, for the envelope consent fixture (the owner's decisions on the product's pages). */
  readonly envelopeOwner?: () => Promise<AuthorizationJourney>;
  /** The run's launcher `fault` verb, resolved when the run says whether it offers it (see ApiApprovalMemberParts). */
  readonly storedFault?: ApiApprovalMemberParts["storedFault"];
  /** The product's own introspection of a token, from the kit's `introspect` route (the grant-integrity trial). */
  readonly introspect?: () => ((token: string) => Promise<{ readonly status: number; readonly body: unknown }>) | undefined;
  /** The run's whole-store copy and restore, set when the run's case channel offers one (HttpTarget.setup). */
  readonly wholeStore?: () => WholeStoreBackup | undefined;
  /** One grant the owner approves on the product's own pages, for a source the suite seeded (the run's authorization journey). */
  readonly grant?: (selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }) => Promise<ResourceGrant>;
}

const GRANT_MEMBERS = ["issueGrant", "issueRefreshableGrant", "stageApproval", "stageUnredeemed", "reviewExchange", "reviewedStreams", "revokeGrant", "grantWithSchemaVersion"] as const;
const SELECTION_MEMBERS = ["submitSelection", "submitRetentionSelection", "selectionFixture"] as const;
const FIXTURE_MEMBERS = [
  "blobFixture",
  "exactInstantListFixture",
  "fieldRefusalFixture",
  "issueMultiInstanceGrant",
  "resourceReferenceFixture",
  "singleInstanceClientReadFixture",
  "singleInstanceOwnerReadFixture",
  "sparseProjectionFixture",
] as const;

export type KitTargetMemberName = (typeof GRANT_MEMBERS)[number] | (typeof SELECTION_MEMBERS)[number] | "submitDeclaration" | "submitDeclarationDocument" | "recordOperatorFixture" | "operatorHttpFixture" | "projectionMeaningFixture" | "issueMultiInstanceGrant" | "multiInstanceOwnerScope" | "fanInSelectionAttempt" | (typeof FIXTURE_MEMBERS)[number] | "envelopeConsentFixture" | "offerUrlHostedClientIdentity" | "openUrlHostedClientDocument" | "passiveOperatorEvidence" | "ownerSubjectExchange" | (typeof FLIP_AUTH_MEMBERS)[number];
export type KitTargetMembers = { readonly [Name in KitTargetMemberName]?: NonNullable<TargetAdapter[Name]> };

/** The record fixtures from the seed. A fixture the seed cannot support is null, as a target without the member answers. */
export function fixtureMembers(legacy: () => Promise<LegacyFixtures | undefined>) {
  return {
    blobFixture: async () => (await (await legacy())?.blobFixture?.()) ?? null,
    exactInstantListFixture: async (rows: Parameters<NonNullable<TargetAdapter["exactInstantListFixture"]>>[0]) => (await (await legacy())?.exactInstantListFixture?.(rows)) ?? null,
    fieldRefusalFixture: async () => (await (await legacy())?.fieldRefusalFixture?.()) ?? null,
    issueMultiInstanceGrant: async () => (await (await legacy())?.issueMultiInstanceGrant?.()) ?? null,
    resourceReferenceFixture: async () => (await (await legacy())?.resourceReferenceFixture?.()) ?? null,
    singleInstanceClientReadFixture: async () => (await (await legacy())?.singleInstanceClientReadFixture?.()) ?? null,
    singleInstanceOwnerReadFixture: async () => (await (await legacy())?.singleInstanceOwnerReadFixture?.()) ?? null,
    sparseProjectionFixture: async () => (await (await legacy())?.sparseProjectionFixture?.()) ?? null,
  };
}

/** The seed's own single-instance read, else the kit's other source, of which the owner has one instance. */
function singleInstanceOwnerRead(parts: Pick<KitTargetMemberParts, "run" | "session" | "queryBase">, legacy: () => Promise<LegacyFixtures | undefined>) {
  const seeded = fixtureMembers(legacy).singleInstanceOwnerReadFixture;
  return async () => {
    const own = await seeded();
    if (own) return own;
    const queryBase = parts.queryBase?.();
    return queryBase ? await otherSourceSingleRead({ run: parts.run, queryBase: new URL(queryBase, parts.run.bases.rs).href.replace(/\/$/u, ""), session: parts.session }) : null;
  };
}

/** The owner's listing row for one grant, read with the credential the product accepts for the seeded source (asked for by name). */
function ownerGrantRowOf(parts: Pick<KitTargetMemberParts, "run" | "sourceId">) {
  const { run } = parts;
  return run.parameters.routes?.ownerGrants
    ? kitOwnerReads(run, async () => {
        const source = await parts.sourceId();
        return { source, sourceAlias: sourceAliasOf(run, source) };
      }).grantRow
    : undefined;
}

/** The members the kit's routes support, for one target: each is the product's own answer to the request the case asked. */
export function kitTargetMembers(parts: KitTargetMemberParts): KitTargetMembers {
  const { run } = parts;
  const ownerGrantRow = ownerGrantRowOf(parts);
  const approval: ApiApprovalMembers | undefined = apiApprovalMembers({ run, client: parts.client, session: parts.session, sourceId: parts.sourceId, ...(ownerGrantRow && { ownerGrantRow }), ...(parts.storedFault && { storedFault: parts.storedFault }) });
  // The grants this introspector is asked about are the selection source's: mint for that scope (as
  // authorization-kit-members does), not the cast source, or a per-source mint answers inactive/bindings-less.
  const selectionConnection = connectionOf(run, SELECTION_SOURCE.id, SELECTION_CONNECTION);
  const introspect = kitIntrospect(run, async () => ({
    source: SELECTION_SOURCE.id,
    sourceAlias: run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id,
    ...(selectionConnection !== undefined && { instance: selectionConnection, instanceId: selectionConnection }),
  }));
  const selection = selectionMembers({ ...parts, ...(introspect && { introspectToken: introspect }) });
  const submitDeclaration = declarationSubmitMember({ run, session: parts.session });
  const submitDeclarationDocument = declarationDocumentMember({ run, session: parts.session });
  const recordOperatorFixture = kitRecordOperatorFixture({ run, session: parts.session, ...(introspect && { introspect: (token: string) => introspect(token) }), ...(parts.grant && { grant: parts.grant }), ...(parts.wholeStore && { wholeStore: parts.wholeStore }) });
  const operatorHttpFixture =
    recordOperatorFixture && parts.grant && parts.queryBase
      ? kitOperatorHttpFixture({ run, open: recordOperatorFixture, grant: parts.grant, queryBase: () => parts.queryBase?.() ?? "/v1", ...(submitDeclarationDocument && { publish: submitDeclarationDocument }), ...(introspect && { introspect: (token: string, asOwner?: string) => introspect(token, asOwner) }), ownerReader: async () => { const alias = run.parameters.sourceAliases?.[OPERATOR_SOURCE.id]; if (alias === undefined) return undefined; const signedIn = routeContext(run, await parts.session()); return run.parameters.routes?.instanceCreate ? signedIn.credentials.owner : mintedOwner(run, signedIn, { ...baseValues(run), source: OPERATOR_SOURCE.id, sourceAlias: alias })?.reader(); } })
      : undefined;
  const operatorDocument = run.parameters.operatorHttp?.retainedRevision;
  const projectionMeaningFixture =
    recordOperatorFixture && parts.grant
      ? kitProjectionMeaning({
          open: recordOperatorFixture,
          grant: parts.grant,
          ...(operatorDocument && submitDeclarationDocument && { declaration: { document: operatorDocument, publish: submitDeclarationDocument } }),
        })
      : undefined;
  const flip = flipAuthMembers(parts, introspect);
  const multiInstance =
    recordOperatorFixture && parts.grant
      ? kitMultiInstance({
          run,
          session: parts.session,
          open: recordOperatorFixture,
          grant: parts.grant,
          submit: async () => (await (flip.selectionFixture ?? selection?.selectionFixture)?.())?.submit,
        })
      : undefined;
  const envelopeConsentFixture = parts.envelopeOwner && envelopeConsentFromKit({ journey: parts.envelopeOwner, run });
  const members: KitTargetMembers = {
    ...(approval && { ...approval }),
    ...(envelopeConsentFixture && { envelopeConsentFixture }),
    ...multiInstance,
    ...(recordOperatorFixture && { recordOperatorFixture }),
    ...(operatorHttpFixture && { operatorHttpFixture }),
    ...(projectionMeaningFixture && { projectionMeaningFixture }),
    ...selection,
    ...(submitDeclaration && { submitDeclaration }),
    ...(submitDeclarationDocument && { submitDeclarationDocument }),
    ...(parts.legacy && fixtureMembers(parts.legacy)),
    ...(parts.legacy && { singleInstanceOwnerReadFixture: singleInstanceOwnerRead(parts, parts.legacy) }),
    // A product that mints the owner's credential for one source names no second owner subject: one more request to its own mint
    // route is the exchange a second-subject leg that does not apply cites.
    ...(run.parameters.routes?.ownerTokenMint && run.parameters.routes.instanceRegister && {
      ownerSubjectExchange: async () => {
        // "The mint names no second subject" rests on two things the member shows: the route the kit declares has nowhere to
        // put a subject, and the product answered it with a credential.
        const route = run.parameters.routes?.ownerTokenMint;
        if (route === undefined || /\{subject/u.test(JSON.stringify(route))) {
          throw stop.control("identities.ownerTokenMint", "An owner-credential mint route that takes a source alone: the kit's route names a subject");
        }
        const minted = mintedOwner(run, routeContext(run, await parts.session()), { ...baseValues(run), ...defaultOwnerSourceValues(run) });
        const credential = minted === undefined ? undefined : await minted.reader();
        if (!credential) {
          throw stop.control("identities.ownerTokenMint", "The product's owner-credential mint answering with a credential for the seeded source");
        }
        return { minted: true };
      },
    }),
    // flip:hosted
    ...hostedClientMembers({ run, sourceId: parts.sourceId, ...(parts.pushedOwner && { owner: parts.pushedOwner }) }),
    // flip:passive: the suite sends the setup requests of the passive operator records itself (M6), from the kit's routes.
    ...(parts.legacy && kitPassiveEvidence({ legacy: parts.legacy, run, session: parts.session, sourceId: parts.sourceId, ...(parts.queryBase && { queryBase: parts.queryBase }), ...(parts.storedFault && { storedFault: parts.storedFault }), ...(parts.introspect && { introspect: parts.introspect }) })),
    ...flip,
  };
  return withBeginningSyncInventory(members, parts);
}

/**
 * Give a grant the record inventory the suite itself seeded (RS-7, RS-8). The ids are the ones the seed wrote, never read
 * from the product; the client's handle for the stream comes from the product's introspection of the grant's own token
 * (`pdpp_instance_bindings`). Only for a request that put no resources list or time window on the stream, which then sees
 * every seeded record, and only when exactly one handle is bound for the stream. Otherwise the grant is returned as issued.
 */
function withBeginningSyncInventory(members: KitTargetMembers, parts: KitTargetMemberParts): KitTargetMembers {
  const issue = members.issueGrant;
  if (!(issue && parts.legacy)) {
    return members;
  }
  const { legacy } = parts;
  return {
    ...members,
    issueGrant: async (wanted) => {
      const issued = await issue(wanted);
      const seed = await legacy();
      const introspect = parts.introspect?.();
      if (!(issued && seed && introspect) || wanted.timeConstraint) {
        return issued;
      }
      const source = await parts.sourceId();
      for (const stream of issued.streams) {
        const asked = wanted.streams.find((entry) => entry.name === stream.name) as { readonly resources?: readonly unknown[] } | undefined;
        const ids = seed.seededIds(stream.name);
        if (!asked || (asked.resources?.length ?? 0) > 0 || ids.length === 0) {
          continue;
        }
        const answer = await introspect(issued.accessToken).catch(() => undefined);
        const bindings = (answer?.body as { pdpp_instance_bindings?: unknown } | undefined)?.pdpp_instance_bindings;
        const handles = new Set(
          (Array.isArray(bindings) ? bindings : [])
            .filter((binding): binding is Record<string, unknown> => typeof binding === "object" && binding !== null)
            .filter((binding) => binding.stream === stream.name && (binding.source_id === source || binding.source_id === productSourceId(parts.run, source)))
            .map((binding) => binding.instance_id)
            .filter((handle): handle is string => typeof handle === "string")
        );
        const [handle] = [...handles];
        if (handles.size === 1 && handle) {
          return { ...issued, beginningSyncInventory: { stream: stream.name, records: ids.map((id) => ({ id, instanceId: handle })) } };
        }
      }
      return issued;
    },
  };
}

// flip:auth
// The pushed-authorization-request entry (the client pushes its request; the owner decides on the product's consent page):
// the same grant members as api-approval over that entry, the selection requests pushed as the client, and the privacy
// fixture over the run's second instance (families/flip-auth-*.ts). They need the owner's browser, the run's one
// authorization journey (`pushedOwner`); a target that does not pass it leaves them out, and the cases keep their reasons.
// Introspection is not built here: a co-located product names no introspection the suite can call, so those cases stay
// "not run" with the suite's own reason (tests/authorization-server.ts, `coLocatedIntrospect`).
export interface FlipAuthParts {
  /** The selection fixture's declaration revision hook, from the run's one record of the fixture source's revisions. */
  readonly revisionHooks?: () => RenderRevisionHooks | undefined;
  /** The owner's browser for a pushed-request entry: the run's authorization journey. */
  readonly pushedOwner?: () => Promise<PushedOwner>;
  /** The instance a pushed grant asks for when the case names none and the product holds several (PushedApprovalParts). */
  readonly ownerInstance?: () => Promise<string>;
}

const FLIP_AUTH_MEMBERS = ["authorizationPrivacyFixture", "renderLocalizedConsent"] as const;

function flipAuthMembers(parts: KitTargetMemberParts, introspect: ReturnType<typeof kitIntrospect>): KitTargetMembers {
  const owner = parts.pushedOwner;
  if (owner === undefined || parts.run.parameters.authorizationEntry?.flow !== "pushed-authorization-request") return {};
  const ownerGrantRow = ownerGrantRowOf(parts);
  const grants = pushedApprovalMembers({ run: parts.run, owner, sourceId: parts.sourceId, ...(ownerGrantRow && { ownerGrantRow }), ...(parts.ownerInstance && { ownerInstance: parts.ownerInstance }), ...(parts.storedFault && { storedFault: parts.storedFault }) });
  const selection = pushedSelectionMembers({ run: parts.run, owner, sourceId: parts.sourceId, selectionSource: parts.selectionSource, ...(introspect && { introspectToken: introspect }), ...(parts.revisionHooks && { revisionHooks: parts.revisionHooks }) });
  const authorizationPrivacyFixture = pushedPrivacyFixture({ run: parts.run, owner, selectionSource: parts.selectionSource });
  return { ...grants, ...selection, ...(authorizationPrivacyFixture && { authorizationPrivacyFixture }) };
}
