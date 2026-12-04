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
