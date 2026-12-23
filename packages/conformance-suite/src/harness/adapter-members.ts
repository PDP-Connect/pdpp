// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AcceptanceDuty, RequestClass } from "../requirements/acceptance-duties.ts";

export const ARRANGEMENT_MEMBERS = [
  "authorizationPrivacyFixture",
  "blobFixture",
  "declaredViews",
  "envelopeConsentFixture",
  "evidenceBindingFixture",
  "evidenceDisclosureFixture",
  "expireSyncCursor",
  "fieldRefusalFixture",
  "expiredGrantToken",
  "foreignSubjectOwnerToken",
  "foreignSubjectRecordIds",
  "issueGrant",
  "issueMultiInstanceGrant",
  "issueRefreshableGrant",
  "openProviderAction",
  "ownerSubjectExchange",
  "ownerToken",
  "passiveOperatorEvidence",
  "projectionMeaningFixture",
  "provenancePolicyFixture",
  "revokeGrant",
  "recordOperatorFixture",
  "resourceReferenceFixture",
  "signedBlobExpiryFixture",
  "singleInstanceClientReadFixture",
  "singleInstanceOwnerReadFixture",
  "selectionFixture",
  "separatedIntrospectionFixture",
  "stageApproval",
  "stageUnredeemed",
  "sparseProjectionFixture",
  "tokenWithIntrospectedKind",
  "unrecognizedSemanticsFixture",
  "widenView",
  "writeRecordField",
] as const;

/** Retains the arrangement proxy's exact membership until the caller changes over. */
export const ARRANGEMENT_HOOKS: ReadonlySet<string | symbol> = new Set(ARRANGEMENT_MEMBERS);

interface ProductMember {
  readonly kind: "product";
  readonly requestClass: RequestClass;
  readonly stage: AcceptanceDuty["stage"];
}

export type AdapterMember = { readonly kind: "control" } | ProductMember;

const PRODUCT_ENTRIES = [
  ["issueGrant", { kind: "product", requestClass: "grant-issuance", stage: "after-approval" }],
  ["issueMultiInstanceGrant", { kind: "product", requestClass: "grant-issuance", stage: "after-approval" }],
  ["issueRefreshableGrant", { kind: "product", requestClass: "grant-issuance", stage: "after-approval" }],
  ["authorization.review", { kind: "product", requestClass: "owner-review", stage: "authenticated" }],
  // An already-bound owner decision, distinct from merely opening the review control.
  ["authorization.request-review", { kind: "product", requestClass: "authorization-request", stage: "authenticated" }],
  ["authorization.approve", { kind: "product", requestClass: "owner-approval", stage: "after-approval" }],
  ["authorization.submit", { kind: "product", requestClass: "authorization-request", stage: "public" }],
  ["authorization.exchange", { kind: "product", requestClass: "token-exchange", stage: "after-approval" }],
] as const satisfies readonly (readonly [string, ProductMember])[];

export type AdapterProductName = (typeof PRODUCT_ENTRIES)[number][0];
const PRODUCTS: ReadonlyMap<string, ProductMember> = new Map<string, ProductMember>(PRODUCT_ENTRIES);

/** Exact registered names used by the additive migration inventory. */
export const REGISTERED_ADAPTER_MEMBER_NAMES: readonly string[] = Object.freeze([
  ...new Set([...ARRANGEMENT_MEMBERS, ...PRODUCTS.keys()]),
]);

export function adapterMember(name: string): AdapterMember | undefined {
  return PRODUCTS.get(name) ?? (ARRANGEMENT_HOOKS.has(name) ? { kind: "control" } : undefined);
}
