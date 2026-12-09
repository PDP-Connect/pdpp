// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";
import {
  captureSourceArtifact,
  declarationTextMissingInput,
  sourceArtifactEvidence,
} from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { legacyUndecided } from "../report/interim-legacy.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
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

const OPTIONAL_SHAPE: Partial<Record<SourceArtifactFault, string>> = {
  "5.4-1": "stream display is not an object",
  "5.R875-2": "a nullable schema has an incompatible non-null type; 5.R875-1 judges the required type",
  "5.8-1": "an advisory view suggestion does not have the expected shape",
};

function observeExactRepeat(
  text: ReturnType<typeof captureSourceArtifact>["text"]
): { repeated: boolean; origin?: "fixture" } | undefined {
  return text.kind === "matched"
    ? {
        repeated: repeatedLanguageKeyPointers(text.text).length > 0,
        ...(text.origin === undefined ? {} : { origin: text.origin }),
      }
    : undefined;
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
      async run(family) {
        // Current direct family callers still consume the legacy label. The reason
        // constructor chooses the owner and action before the sanctioned projection.
        const { id } = definition;
        const needsText = id === "5.5-2";
        const { declaration, text } = captureSourceArtifact(family, needsText);
        if (!isObject(declaration)) {
          return {
            outcome: "not-verified",
            ...legacyUndecided(
              reason.input(INPUT.artifact("source-declaration"), `A captured declaration object to evaluate ${id}`)
            ),
          };
        }

        const parsed = oracle(declaration);
        // A parsed violation already has sufficient evidence and needs no textual corroboration.
        if (parsed === "violation") {
          return {
            outcome: "fail",
            detail: `Declaration violates ${id}.`,
            evidence: sourceArtifactEvidence(id, parsed),
          };
        }

        // Exact repeats can disappear when JSON is decoded. Preserve a textual violation even when
        // another member makes the parsed observation unreadable or seemingly inapplicable.
        const textFinding = observeExactRepeat(text);
        if (textFinding?.repeated) {
          return {
            outcome: "fail",
            detail: `Declaration violates ${id}.`,
            evidence: sourceArtifactEvidence(id, "violation", textFinding),
          };
        }
        if (needsText && text.kind !== "matched" && parsed !== "inapplicable") {
          return {
            outcome: "not-verified",
            ...legacyUndecided(
              reason.input(
                INPUT.artifact("published-declaration-text"),
                `${declarationTextMissingInput(text)} (Core ${id})`
              )
            ),
          };
        }

        const verdict = textFinding === undefined ? parsed : oracle(declaration, textFinding.repeated);
        switch (verdict) {
          case "violation":
            return {
              outcome: "fail",
              detail: `Declaration violates ${id}.`,
              evidence: sourceArtifactEvidence(id, verdict, textFinding),
            };
          case "malformed-optional":
            return {
              outcome: "not-verified",
              ...legacyUndecided(
                reason.input(
                  INPUT.artifact("source-declaration"),
                  `The captured declaration shows an observed malformed optional member (${OPTIONAL_SHAPE[id] ?? id}); this MAY is not a failing requirement.`
                )
              ),
            };
          case "unreadable":
            return {
              outcome: "not-verified",
              ...legacyUndecided(
                reason.input(
                  INPUT.artifact("source-declaration"),
                  `A captured declaration with readable members for ${id}`
                )
              ),
            };
          case "inapplicable":
            if (requirement.trigger.kind !== "unconditional") {
              const { condition, coreLine } = requirement.trigger;
              return {
                outcome: "not-applicable",
                condition: { condition, coreLine },
                evidence: sourceArtifactEvidence(id, verdict, textFinding),
              };
            }
            return {
              outcome: "not-verified",
              ...legacyUndecided(
                reason.fixture(
                  "declaration-with-governed-members",
                  `A captured declaration with members that ${id} governs`
                )
              ),
            };
          default:
            return { outcome: "pass", evidence: sourceArtifactEvidence(id, verdict, textFinding) };
        }
      },
    };
  }
);
