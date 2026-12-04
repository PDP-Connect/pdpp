// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactFault, SourceArtifactStandIn } from "../families/source-artifacts.ts";

type Json = Record<string, any>;

/** A declaration that uses every member the checks govern and breaks none of their duties. */
export function cleanSourceDeclaration(): Json {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: "urn:example:source" },
    publisher: { id: "urn:example:publisher" },
    declaration_version: "revision-1",
    display: { name: "Example", default_language: "en" },
    streams: [
      {
        name: "items",
        semantics: "mutable_state",
        selection: { fields: true, resources: false },
        primary_key: ["id"],
        cursor_field: "updated_at",
        schema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            updated_at: { type: "string", format: "date-time" },
            tags: { type: "array", items: { $ref: "#/$defs/tag" } },
          },
          required: ["id"],
          $defs: { tag: { type: "string" } },
        },
      },
    ],
  };
}

const edits: Readonly<Record<SourceArtifactFault, (declaration: Json) => void>> = {
  "4.6-3": (d) => { d.streams[0].schema.properties.id.type = "integer"; },
  "4.6-4": (d) => { d.streams[0].schema.required = []; },
  "5.3-3": (d) => { d.streams[0].cursor_field = "missing"; },
  "5.3-8": (d) => { d.streams[0].schema.$schema = "http://json-schema.org/draft-07/schema#"; },
  "5.L798-1": (d) => { d.streams[0].schema.properties.tags.items.$ref = "other.json#/$defs/tag"; },
  "5.L798-2": (d) => { d.streams[0].schema.properties.tags.items.$ref = "https://example.com/tag.json"; },
};

export function createSourceArtifactStandIn(): SourceArtifactStandIn {
  let active: SourceArtifactFault | undefined;
  return {
    kind: "sourceArtifacts",
    limits: ["Synthetic declaration only; publisher process and record contents are not observed."],
    fault(id) { active = id; },
    get declaration() {
      const declaration = cleanSourceDeclaration();
      if (active !== undefined) edits[active](declaration);
      return declaration;
    },
  };
}
