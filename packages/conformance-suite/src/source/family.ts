// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { isObject } from "./declaration.ts";

function violation(declaration: unknown, id: SourceArtifactFault): boolean | undefined {
  if (!isObject(declaration) || !Array.isArray(declaration.streams)) return undefined;
  for (const stream of declaration.streams) {
    if (!isObject(stream) || !isObject(stream.schema) || !Array.isArray(stream.primary_key)) return undefined;
    const schema = stream.schema;
    if (id === "4.6-4") {
      if (stream.primary_key.some((key: unknown) => !Array.isArray(schema.required) || !schema.required.includes(key))) return true;
      continue;
    }
    if (!isObject(schema.properties)) return undefined;
    const properties = schema.properties;
    if (id === "4.6-3" && stream.primary_key.some((key: unknown) => typeof key !== "string" || !isObject(properties[key]) || properties[key].type !== "string")) return true;
    if (id === "5.3-3" && [...stream.primary_key, ...(stream.cursor_field === undefined ? [] : [stream.cursor_field])].some((key: unknown) => typeof key !== "string" || !Object.hasOwn(properties, key))) return true;
  }
  return false;
}

const definitions: readonly [SourceArtifactFault, string, number, string][] = [
  ["4.6-3", "primary-key-string-types", 402, 'Each primary-key field\'s schema type MUST be exactly `string`: not a type array such as `["string","null"]`, and not any other type.'],
  ["4.6-4", "primary-key-required-fields", 402, "The stream schema MUST list the field in `required`."],
  ["5.3-3", "declared-key-and-cursor-fields", 787, "`primary_key` and `cursor_field` MUST reference fields declared here."],
];

export const SOURCE_ARTIFACT_CASES: readonly FamilyCase<"sourceArtifacts">[] = definitions.map(([id, slug, coreLine, text]) => ({
  caseId: `${id}/${slug}`,
  family: "sourceArtifacts",
  requirement: { id, coreLine, text, role: "source-declaration", level: "must", trigger: { kind: "unconditional" }, evidenceMethod: "passive" },
  async run(family) {
    const result = violation(family.declaration, id);
    const evidence = [{ source: "Parsed source declaration", observation: result ? `${id} violation found.` : `No ${id} violation found.` }] as const;
    if (result) return { outcome: "fail", detail: `Declaration violates ${id}.`, evidence };
    if (result === undefined) {
      return { outcome: "not-verified", missingInput: `Declaration valid enough to evaluate ${id}` };
    }
    return { outcome: "pass", evidence };
  },
}));
