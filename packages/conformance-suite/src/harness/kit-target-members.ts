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
import { type ApiApprovalMembers, apiApprovalMembers } from "./journey/api-approval-members.ts";
import { type SelectionMemberParts, selectionMembers } from "./journey/selection-members.ts";
import { declarationSubmitMember } from "./seed/declaration-submit.ts";
import type { LegacyFixtures } from "./seed/legacy-fixtures.ts";
// flip:hosted
import { hostedClientMembers } from "./families/flip-hosted-clients.ts";
// flip:passive
import { kitPassiveEvidence } from "./families/flip-passive-capture.ts";

export interface KitTargetMemberParts extends SelectionMemberParts {
  /**
   * The record fixtures the suite's seed supports, or undefined when the seed was not made. Absent: the target has no
   * seed, and the fixture members are left out.
   */
  readonly legacy?: () => Promise<LegacyFixtures | undefined>;
}

const GRANT_MEMBERS = ["issueGrant", "issueRefreshableGrant", "stageApproval", "reviewExchange", "reviewedStreams", "revokeGrant", "grantWithSchemaVersion"] as const;
const SELECTION_MEMBERS = ["submitSelection", "submitRetentionSelection", "selectionFixture"] as const;
const FIXTURE_MEMBERS = [
  "blobFixture",
  "exactInstantListFixture",
  "fieldRefusalFixture",
  "resourceReferenceFixture",
  "singleInstanceClientReadFixture",
  "singleInstanceOwnerReadFixture",
  "sparseProjectionFixture",
] as const;

export type KitTargetMemberName = (typeof GRANT_MEMBERS)[number] | (typeof SELECTION_MEMBERS)[number] | "submitDeclaration" | (typeof FIXTURE_MEMBERS)[number] | "offerUrlHostedClientIdentity" | "openUrlHostedClientDocument" | "passiveOperatorEvidence";
export type KitTargetMembers = { readonly [Name in KitTargetMemberName]?: NonNullable<TargetAdapter[Name]> };

/** The record fixtures from the seed. A fixture the seed cannot support is null, as a target without the member answers. */
export function fixtureMembers(legacy: () => Promise<LegacyFixtures | undefined>) {
  return {
    blobFixture: async () => (await (await legacy())?.blobFixture?.()) ?? null,
    exactInstantListFixture: async (rows: Parameters<NonNullable<TargetAdapter["exactInstantListFixture"]>>[0]) => (await (await legacy())?.exactInstantListFixture?.(rows)) ?? null,
    fieldRefusalFixture: async () => (await (await legacy())?.fieldRefusalFixture?.()) ?? null,
    resourceReferenceFixture: async () => (await (await legacy())?.resourceReferenceFixture?.()) ?? null,
    singleInstanceClientReadFixture: async () => (await (await legacy())?.singleInstanceClientReadFixture?.()) ?? null,
    singleInstanceOwnerReadFixture: async () => (await (await legacy())?.singleInstanceOwnerReadFixture?.()) ?? null,
    sparseProjectionFixture: async () => (await (await legacy())?.sparseProjectionFixture?.()) ?? null,
  };
}

/** The members the kit's routes support, for one target: each is the product's own answer to the request the case asked. */
export function kitTargetMembers(parts: KitTargetMemberParts): KitTargetMembers {
  const { run } = parts;
  const approval: ApiApprovalMembers | undefined = apiApprovalMembers({ run, client: parts.client, session: parts.session, sourceId: parts.sourceId });
  const selection = selectionMembers(parts);
  const submitDeclaration = declarationSubmitMember({ run, session: parts.session });
  return {
    ...(approval && { ...approval }),
    ...selection,
    ...(submitDeclaration && { submitDeclaration }),
    ...(parts.legacy && fixtureMembers(parts.legacy)),
    // flip:hosted
    ...hostedClientMembers({ run, sourceId: parts.sourceId }),
    // flip:passive: the suite sends the setup requests of the passive operator records itself (M6), from the kit's routes.
    ...(parts.legacy && kitPassiveEvidence({ legacy: parts.legacy, run, session: parts.session, sourceId: parts.sourceId })),
  };
}
