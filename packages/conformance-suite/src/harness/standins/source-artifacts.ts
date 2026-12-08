// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  SourceArtifactFault,
  SourceArtifactPlatformFault,
  SourceArtifactStandIn,
} from "../families/source-artifacts.ts";

// biome-ignore lint/suspicious/noExplicitAny: faults edit arbitrary nested members of a declaration under test.
type Json = Record<string, any>;

/** A declaration that uses every member the checks govern and breaks none of their duties. */
export function cleanSourceDeclaration(): Json {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: "urn:example:source" },
    publisher: { id: "urn:example:publisher" },
    declaration_version: "revision-1",
    display: { name: { en: "Example", es: "Ejemplo" }, default_language: "en" },
    selection_presets: [
      { id: "everything", label: { en: "Everything", es: "Todo" }, streams: [{ name: "items", fields: ["*"] }] },
    ],
    streams: [
      {
        name: "items",
        description: { en: "Example items", es: "Elementos de ejemplo" },
        display: {
          label: { en: "Your items", es: "Tus elementos", "es-MX": "Tus elementos (MX)" },
          detail: "Item identifiers and update times.",
          fields: {
            id: { label: { en: "Identifier", es: "Identificador" }, meaning: "The identifier the source assigns." },
            updated_at: { label: "Updated", meaning: "When the source last changed the item, in UTC." },
          },
        },
        semantics: "mutable_state",
        selection: { fields: true, resources: false },
        primary_key: ["id"],
        cursor_field: "updated_at",
        consent_time_field: "updated_at",
        views: [{ id: "basic", label: { en: "Identifiers", es: "Identificadores" }, fields: ["id"] }],
        relationships: [{ name: "notes", stream: "notes", foreign_key: "item_id", cardinality: "has_many" }],
        schema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            id: { type: "string" },
            source_created_at: { type: "string", format: "date-time" },
            updated_at: { type: ["string", "null"], format: "date-time" },
            tags: { type: "array", items: { $ref: "#/$defs/tag" } },
          },
          required: ["id"],
          $defs: { tag: { type: "string" } },
        },
      },
      {
        name: "notes",
        display: { label: "Notes" },
        semantics: "append_only",
        selection: { fields: true, resources: false },
        primary_key: ["id"],
        schema: {
          type: "object",
          properties: { id: { type: "string" }, item_id: { type: "string" } },
          required: ["id"],
        },
      },
    ],
  };
}

type Fault = SourceArtifactFault | SourceArtifactPlatformFault;
const edits: Readonly<Record<Fault, (declaration: Json) => void>> = {
  "4.8-1": (d) => {
    const properties = d.streams[0].schema.properties;
    properties.created_at = properties.source_created_at;
    Reflect.deleteProperty(properties, "source_created_at");
  },
  "4.6-3": (d) => {
    d.streams[0].schema.properties.id.type = "integer";
  },
  "4.6-4": (d) => {
    d.streams[0].schema.required = [];
  },
  "5.3-3": (d) => {
    d.streams[0].cursor_field = "missing";
  },
  "5.R798-1": (d) => {
    d.streams[0].schema.$schema = "http://json-schema.org/draft-07/schema#";
  },
  "5.R798-3": (d) => {
    d.streams[0].schema.properties.tags.items.$ref = "other.json#/$defs/tag";
  },
  "5.R798-4": (d) => {
    d.streams[0].schema.properties.tags.items.$ref = "https://example.com/tag.json";
  },
  "5.3-2": (d) => {
    Reflect.deleteProperty(d.display, "default_language");
  },
  "5.3-5": (d) => {
    d.streams[0].consent_time_field = "ghost";
  },
  "5.4-1": (d) => {
    d.streams[1].display = "Notes";
  },
  "5.4-4-sd": (d) => {
    d.streams[0].display.fields.ghost = { label: "Ghost" };
  },
  "5.5-1": (d) => {
    d.streams[0].display.label["not a tag!"] = "x";
  },
  "5.5-2": (d) => {
    d.streams[0].display.label.ES = "Duplicado";
  },
  "5.5-3": (d) => {
    d.streams[0].display.label.es = "";
  },
  "5.5-6": (d) => {
    d.streams[0].display.label = { es: "Tus elementos", fr: "Vos éléments" };
  },
  "5.L856-1": (d) => {
    d.streams[0].display.label = { en: "Your items", "es-MX": "Tus elementos" };
  },
  "5.R875-1": (d) => {
    d.streams[0].schema.properties.updated_at.type = "integer";
  },
  "5.R875-2": (d) => {
    d.streams[0].schema.properties.updated_at.type = ["string", "integer", "null"];
  },
  "5.8-1": (d) => {
    d.streams[1].views = "basic";
  },
};

export function createSourceArtifactStandIn(platformFieldNames?: readonly string[]): SourceArtifactStandIn {
  let active: Fault | undefined;
  const read = () => {
    const declaration = cleanSourceDeclaration();
    if (active !== undefined) {
      edits[active](declaration);
    }
    return declaration;
  };
  return {
    kind: "sourceArtifacts",
    ...(platformFieldNames === undefined ? {} : { platformFieldNames }),
    limits: ["Synthetic declaration only; publisher process and record contents are not observed."],
    fault(id) {
      active = id;
    },
    captureArtifact(includeText) {
      const declaration = read();
      return includeText
        ? { declaration, declarationText: JSON.stringify(declaration), textOrigin: "fixture" }
        : { declaration };
    },
    get declaration() {
      return read();
    },
    // The fixture has no served response: its text is generated by the fixture itself.
    get declarationText() {
      return JSON.stringify(read());
    },
  };
}
