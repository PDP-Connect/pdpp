// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { familyPlanItems } from "../harness/runner.ts";
import type { AssertionPlanItem } from "../report/result.ts";
import { AUTHORIZATION_CASES } from "./authorization-family.ts";
import { HELD_DATA_FAMILY_CASES } from "./held-data-family.ts";
import { RESOURCE_CASES } from "./resource-family.ts";
import { TOKEN_LIFECYCLE_CASES } from "./token-family.ts";
import { SOURCE_ARTIFACT_CASES } from "../source/family.ts";

/**
 * Every registered family's cases. A family joins the assessment plan by adding
 * its case list here; a family the target does not supply still plans its cases,
 * and each reports the missing family adapter as a named input.
 */
export const FAMILY_CASES: { readonly [Kind in keyof FamilyAdapters]?: readonly FamilyCase<Kind>[] } = {
  authorization: AUTHORIZATION_CASES,
  heldData: HELD_DATA_FAMILY_CASES,
  resources: RESOURCE_CASES,
  sourceArtifacts: SOURCE_ARTIFACT_CASES,
  tokens: TOKEN_LIFECYCLE_CASES,
};

/** Every registered case, once. A case that cites several records is still one case to run. */
export function registeredFamilyCaseList(): readonly FamilyCase<keyof FamilyAdapters>[] {
  return Object.values(FAMILY_CASES).flat() as readonly FamilyCase<keyof FamilyAdapters>[];
}

/** The plan's assertions: one per record each registered case cites. */
export function registeredFamilyCases(): readonly AssertionPlanItem[] {
  return registeredFamilyCaseList().flatMap(familyPlanItems);
}
