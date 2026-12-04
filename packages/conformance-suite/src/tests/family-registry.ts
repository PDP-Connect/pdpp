// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "./token-family.ts";

/**
 * Every registered family's cases. A family joins the assessment plan by adding
 * its case list here; a family the target does not supply still plans its cases,
 * and each reports the missing family adapter as a named input.
 */
export const FAMILY_CASES: { readonly [Kind in keyof FamilyAdapters]?: readonly FamilyCase<Kind>[] } = {
  tokens: TOKEN_LIFECYCLE_CASES,
};

export function registeredFamilyCases(): readonly FamilyCase<keyof FamilyAdapters>[] {
  return Object.values(FAMILY_CASES).flat() as readonly FamilyCase<keyof FamilyAdapters>[];
}
