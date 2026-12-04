// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { RequirementLevel, RequirementRecord, RequirementTrigger } from "../requirements/catalog.ts";
import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { isObject, SOURCE_ARTIFACT_ORACLES, type Verdict } from "./family-oracles.ts";

interface CheckDefinition {
  readonly coreLine: number;
  readonly id: SourceArtifactFault;
  readonly level: RequirementLevel;
  readonly slug: string;
  readonly text: string;
  readonly trigger?: Extract<RequirementTrigger, { kind: "core-condition" }>;
}

const when = (coreLine: number, condition: string): NonNullable<CheckDefinition["trigger"]> => ({
  kind: "core-condition",
  coreLine,
  condition,
});

/** Calibrated checks of a published declaration. Ids are the requirement ids of the clause inventory. */
export const SOURCE_ARTIFACT_CHECKS: readonly CheckDefinition[] = [
  { id: "4.6-3", slug: "primary-key-string-types", coreLine: 402, level: "must",
    text: 'Each primary-key field\'s schema type MUST be exactly `string`: not a type array such as `["string","null"]`, and not any other type.' },
  { id: "4.6-4", slug: "primary-key-required-fields", coreLine: 402, level: "must",
    text: "The stream schema MUST list the field in `required`." },
  { id: "5.3-3", slug: "declared-key-and-cursor-fields", coreLine: 787, level: "must",
    text: "`primary_key` and `cursor_field` MUST reference fields declared here." },
  { id: "5.3-8", slug: "schema-dialect-is-2020-12", coreLine: 798, level: "must",
    text: "If `$schema` is present, it MUST equal `https://json-schema.org/draft/2020-12/schema`.",
    trigger: when(798, "a stream schema carries `$schema`") },
  { id: "5.L798-1", slug: "references-are-local-fragments", coreLine: 798, level: "must",
    text: "Embedded `$ref` and `$dynamicRef` values MUST be local fragment references.",
    trigger: when(798, "a stream schema embeds `$ref` or `$dynamicRef`") },
  { id: "5.L798-2", slug: "no-mutable-remote-schema", coreLine: 798, level: "must-not",
    text: "A declaration MUST NOT make consent interpretation depend on a mutable remote schema." },
  { id: "5.3-2", slug: "default-language-with-maps", coreLine: 781, level: "must",
    text: "It is REQUIRED when any display value is a language map.",
    trigger: when(781, "a display value is a language map") },
  { id: "5.3-5", slug: "declared-consent-time-field", coreLine: 790, level: "must",
    text: "MUST reference a top-level field declared in the schema with format `date` or `date-time` (see [consent_time_field](#consent-time-field)).",
    trigger: when(790, "the stream declares `consent_time_field`") },
  { id: "5.4-1", slug: "display-is-an-object", coreLine: 811, level: "may",
    text: "Streams MAY include a `display` object with human-readable metadata for the consent UI.",
    trigger: when(811, "a stream includes `display`") },
  { id: "5.4-4", slug: "display-field-keys-are-declared", coreLine: 817, level: "must",
    text: "Each key MUST name a top-level field declared in `streams[].schema`",
    trigger: when(817, "a stream declares `display.fields`") },
  { id: "5.5-1", slug: "language-tag-syntax", coreLine: 856, level: "must",
    text: "Each key of a language map MUST be a well-formed BCP 47 language tag.",
    trigger: when(856, "a display value is a language map") },
  { id: "5.5-2", slug: "case-insensitive-language-key-uniqueness", coreLine: 856, level: "must",
    text: "Keys MUST be unique when compared without regard to case.",
    trigger: when(856, "a display value is a language map") },
  { id: "5.5-3", slug: "nonempty-language-maps-and-values", coreLine: 856, level: "must",
    text: "Each value MUST be a non-empty string, and a map MUST have at least one entry.",
    trigger: when(856, "a display value is a language map") },
  { id: "5.L856-1", slug: "primary-subtag-key", coreLine: 856, level: "should",
    text: "A publisher SHOULD include a key with only a primary language subtag, such as `es`, so that a regional preference such as `es-MX` finds it.",
    trigger: when(856, "a display value is a language map") },
  { id: "5.5-6", slug: "each-map-includes-default-language", coreLine: 858, level: "must",
    text: "When any display value is a language map, `display.default_language` MUST be present, and every language map MUST have a key that matches it without regard to case.",
    trigger: when(858, "a display value is a language map") },
  { id: "5.6-2", slug: "consent-time-field-type-and-format", coreLine: 875, level: "must",
    text: "A `consent_time_field` MUST be a top-level field whose schema declares format `date` (RFC 3339 `full-date`) or `date-time` (RFC 3339 `date-time`, which always has an offset).",
    trigger: when(790, "the stream declares `consent_time_field`") },
  { id: "5.L875-1", slug: "consent-time-field-null-form", coreLine: 875, level: "may",
    text: "The schema MAY allow null.",
    trigger: when(875, "the consent time field's schema allows null") },
  { id: "5.8-1", slug: "suggested-views-shape", coreLine: 916, level: "may",
    text: "Declaration publishers MAY suggest views.",
    trigger: when(916, "a stream suggests views") },
];

function evidenceFor(id: string, verdict: Verdict) {
  const observation =
    verdict === "violation"
      ? `${id} violation found.`
      : verdict === "inapplicable"
        ? `No declaration member that ${id} governs is present.`
        : `No ${id} violation found.`;
  return [{ source: "Parsed source declaration", observation }] as const;
}

function recordOf(definition: CheckDefinition): RequirementRecord {
  const { id, coreLine, text, level, trigger } = definition;
  return {
    id, coreLine, text, level, role: "source-declaration",
    trigger: trigger ?? { kind: "unconditional" },
    evidenceMethod: "passive",
  };
}

export const SOURCE_ARTIFACT_CASES: readonly FamilyCase<"sourceArtifacts">[] = SOURCE_ARTIFACT_CHECKS.map((definition) => {
  const requirement = recordOf(definition);
  const oracle = SOURCE_ARTIFACT_ORACLES[definition.id];
  return {
    caseId: `${definition.id}/${definition.slug}`,
    family: "sourceArtifacts",
    requirement,
    async run({ declaration }) {
      const verdict: Verdict = isObject(declaration) ? oracle(declaration) : "unreadable";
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
          return { outcome: "pass", evidence };
        default:
          return { outcome: "pass", evidence };
      }
    },
  };
});
