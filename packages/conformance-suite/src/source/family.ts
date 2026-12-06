// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { Verdict } from "./family-oracles.ts";
import { isObject, SOURCE_ARTIFACT_ORACLES } from "./family-oracles.ts";
import { repeatedLanguageKeyPointers } from "./raw-language-keys.ts";

interface CheckDefinition {
  /** The inventory record this check judges. It is also the id of the check's calibration fault. */
  readonly id: SourceArtifactFault;
  readonly slug: string;
}

/** Calibrated checks of a published declaration. Each judges one record of the Core inventory. */
export const SOURCE_ARTIFACT_CHECKS: readonly CheckDefinition[] = [
  { id: "4.6-3", slug: "primary-key-string-types" },
  { id: "4.6-4", slug: "primary-key-required-fields" },
  { id: "5.3-3", slug: "declared-key-and-cursor-fields" },
  { id: "5.R798-1", slug: "schema-dialect-is-2020-12" },
  { id: "5.R798-3", slug: "references-are-local-fragments" },
  { id: "5.R798-4", slug: "no-mutable-remote-schema" },
  { id: "5.3-2", slug: "default-language-with-maps" },
  { id: "5.3-5", slug: "declared-consent-time-field" },
  { id: "5.4-1", slug: "display-is-an-object" },
  { id: "5.4-4-sd", slug: "display-field-keys-are-declared" },
  { id: "5.5-1", slug: "language-tag-syntax" },
  { id: "5.5-2", slug: "case-insensitive-language-key-uniqueness" },
  { id: "5.5-3", slug: "nonempty-language-maps-and-values" },
  { id: "5.L856-1", slug: "primary-subtag-key" },
  { id: "5.5-6", slug: "each-map-includes-default-language" },
  { id: "5.R875-1", slug: "consent-time-field-type-and-format" },
  { id: "5.R875-2", slug: "consent-time-field-null-form" },
  { id: "5.8-1", slug: "suggested-views-shape" },
];

/**
 * Checks whose violation JSON.parse erases, so the parsed declaration cannot show them. Each reads the
 * published text, and the case cannot pass without it.
 */
const TEXT_CHECKS: Readonly<Partial<Record<SourceArtifactFault, (text: string) => boolean>>> = {
  "5.5-2": (text) => repeatedLanguageKeyPointers(text).length > 0,
};

/** True when `text` is valid JSON that parses to exactly the declaration under assessment. */
function textIsTheDeclaration(text: string, declaration: unknown): boolean {
  try {
    return isDeepStrictEqual(JSON.parse(text), declaration);
  } catch {
    return false;
  }
}

function observationFor(id: string, verdict: Verdict): string {
  if (verdict === "violation") {
    return `${id} violation found.`;
  }
  return verdict === "inapplicable"
    ? `No declaration member that ${id} governs is present.`
    : `No ${id} violation found.`;
}

function evidenceFor(id: string, verdict: Verdict) {
  const observation = observationFor(id, verdict);
  return [{ source: "Parsed source declaration", observation }] as const;
}

export const SOURCE_ARTIFACT_CASES: readonly FamilyCase<"sourceArtifacts">[] = SOURCE_ARTIFACT_CHECKS.map(
  (definition) => {
    const requirement = requirementRecord(definition.id);
    const oracle = SOURCE_ARTIFACT_ORACLES[definition.id];
    return {
      caseId: `${definition.id}/${definition.slug}`,
      family: "sourceArtifacts",
      requirements: [requirement],
      // biome-ignore lint/suspicious/useAwait: the family case interface types `run` as returning a Promise.
      async run({ declaration, declarationText }) {
        const readable = declarationText !== undefined && textIsTheDeclaration(declarationText, declaration);
        // A repeated key is visible only in the published text, and only if that text parses to this declaration.
        const verdict: Verdict = isObject(declaration)
          ? oracle(declaration, readable ? declarationText : undefined)
          : "unreadable";
        const inText = TEXT_CHECKS[definition.id];
        if (inText !== undefined && verdict !== "violation" && readable && inText(declarationText)) {
          // Keep the observed textual violation even if another parsed member is unreadable.
          return {
            outcome: "fail",
            detail: `Declaration violates ${definition.id}.`,
            evidence: evidenceFor(definition.id, "violation"),
          };
        }
        if (
          inText !== undefined &&
          !readable &&
          isObject(declaration) &&
          verdict !== "violation" &&
          verdict !== "inapplicable"
        ) {
          return {
            outcome: "not-verified",
            missingInput: `The declaration text as published, to check ${definition.id} (a parsed declaration cannot show a key repeated exactly)`,
          };
        }
        const evidence = evidenceFor(definition.id, verdict);
        switch (verdict) {
          case "violation":
            return { outcome: "fail", detail: `Declaration violates ${definition.id}.`, evidence };
          case "unreadable":
            return { outcome: "not-verified", missingInput: `Declaration valid enough to evaluate ${definition.id}` };
          case "inapplicable":
            if (requirement.trigger.kind !== "unconditional") {
              const { condition, coreLine } = requirement.trigger;
              return { outcome: "not-applicable", condition: { condition, coreLine }, evidence };
            }
            // An unconditional duty is never Not applicable, and no oracle sees its non-occurrence:
            // an "inapplicable" verdict here means nothing was there to read.
            return {
              outcome: "not-verified",
              missingInput: `A declaration with members that ${definition.id} governs`,
            };
          default:
            return { outcome: "pass", evidence };
        }
      },
    };
  }
);
