// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeclarationCheck, Issue } from "./declaration.ts";

export const SOURCE_DECLARATION_CHECKS = {
  "4.6-3": "primary-key-string-types",
  "4.6-4": "primary-key-required-fields",
  "5.3-2": "default-language-with-maps",
  "5.3-3": "declared-key-and-cursor-fields",
  "5.3-5": "declared-consent-time-field",
  "5.5-1": "language-tag-syntax",
  "5.5-2": "case-insensitive-language-key-uniqueness",
  "5.5-3": "nonempty-language-maps-and-values",
  "5.5-6": "each-map-includes-default-language",
  "5.6-1": "separately-declared-time-members",
  "5.6-2": "declared-consent-time-format",
  "5.6-4": "period-content-disclosure-flag",
} as const;

export type SourceDeclarationClause = keyof typeof SOURCE_DECLARATION_CHECKS;

export function sourceDeclarationCheckId(clauseId: string): string | undefined {
  return Object.hasOwn(SOURCE_DECLARATION_CHECKS, clauseId)
    ? SOURCE_DECLARATION_CHECKS[clauseId as SourceDeclarationClause]
    : undefined;
}

export interface SourceDeclarationEvidence {
  readonly actor: "source-declaration";
  readonly applicability?: { readonly condition: string; readonly evidence: string };
  readonly check_id: string;
  readonly clause_id: string;
  readonly issue_codes?: readonly string[];
  readonly result: "pass" | "fail" | "not-tested" | "not-applicable" | "partial" | "review-required";
}

export function declarationEvidence(check: {
  readonly status: DeclarationCheck["status"];
  readonly issues?: readonly Issue[];
  readonly languageMapsPresent?: boolean;
  readonly consentTimePresent?: boolean;
}): SourceDeclarationEvidence[] {
  return Object.entries(SOURCE_DECLARATION_CHECKS).map(([clause, checkId]) => {
    const issueCodes = [
      ...new Set(
        (check.issues ?? [])
          .filter(({ clauses }) => clauses?.includes(clause as SourceDeclarationClause))
          .map(({ code }) => code)
      ),
    ];
    const base = { actor: "source-declaration", clause_id: clause, check_id: checkId } as const;
    if (issueCodes.length > 0) {
      return { ...base, issue_codes: issueCodes, result: "fail" };
    }
    if (check.status !== "pass") {
      return { ...base, result: "not-tested" };
    }
    if (
      (clause === "5.5-6" && check.languageMapsPresent === undefined) ||
      (clause === "5.6-2" && check.consentTimePresent === undefined)
    ) {
      return { ...base, result: "not-tested" };
    }
    if (clause === "5.5-6" && check.languageMapsPresent === false) {
      return {
        ...base,
        result: "not-applicable",
        applicability: {
          condition: "A localized language map is present.",
          evidence: "The checked declaration contains no localized language maps.",
        },
      };
    }
    if (clause === "5.6-2" && check.consentTimePresent === false) {
      return {
        ...base,
        result: "not-applicable",
        applicability: {
          condition: "A stream declares consent_time_field.",
          evidence: "The checked declaration has no consent_time_field in any stream.",
        },
      };
    }
    if (clause === "5.6-4") {
      return { ...base, result: "review-required" };
    }
    return { ...base, result: clause === "5.6-1" ? "partial" : "pass" };
  });
}
