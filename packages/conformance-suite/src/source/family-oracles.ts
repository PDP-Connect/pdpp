// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Clause-specific oracles for a published SourceDeclaration. Each oracle reads
// only the members its Core sentence names. A malformed member the sentence
// does not name never hides a violation of the sentence, and a violation found
// anywhere wins over a member this oracle could not read.

import { parse } from "bcp-47";
import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";

export type Verdict = "violation" | "ok" | "inapplicable" | "unreadable";
export type Oracle = (declaration: Record<string, unknown>) => Verdict;

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Violation beats unreadable beats ok beats inapplicable. */
export function fold(verdicts: Iterable<Verdict>): Verdict {
  let result: Verdict = "inapplicable";
  for (const verdict of verdicts) {
    if (verdict === "violation") {
      return "violation";
    }
    if (verdict === "unreadable") {
      result = "unreadable";
    } else if (verdict === "ok" && result === "inapplicable") {
      result = "ok";
    }
  }
  return result;
}

/** Judge each stream with `judge`; a stream list or stream the oracle cannot read is unreadable. */
export function eachStream(
  declaration: Record<string, unknown>,
  judge: (stream: Record<string, unknown>) => Verdict
): Verdict {
  if (!Array.isArray(declaration.streams)) {
    return "unreadable";
  }
  return fold(declaration.streams.map((stream: unknown) => (isObject(stream) ? judge(stream) : "unreadable")));
}

/** Every schema object nested under `value`, including `value` itself. */
function* schemaNodes(value: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const item of value) {
      yield* schemaNodes(item);
    }
  } else if (isObject(value)) {
    yield value;
    for (const child of Object.values(value)) {
      yield* schemaNodes(child);
    }
  }
}

/** Values of `$ref` and `$dynamicRef` that are strings, wherever they sit in the schema. */
function referenceValues(schema: unknown): string[] {
  const references: string[] = [];
  for (const node of schemaNodes(schema)) {
    for (const keyword of ["$ref", "$dynamicRef"]) {
      const value = node[keyword];
      if (typeof value === "string") {
        references.push(value);
      }
    }
  }
  return references;
}

const REFERENCE_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;
const DIALECT = "https://json-schema.org/draft/2020-12/schema";

function schemaOf(stream: Record<string, unknown>): Record<string, unknown> | undefined {
  return isObject(stream.schema) ? stream.schema : undefined;
}

/** The root `properties` object of a stream schema. */
function propertiesOf(stream: Record<string, unknown>): Record<string, unknown> | undefined {
  const schema = schemaOf(stream);
  return schema !== undefined && isObject(schema.properties) ? schema.properties : undefined;
}

const TIME_FORMATS = new Set(["date", "date-time"]);

/** The declared top-level property schema a stream's `consent_time_field` names, or why it has none. */
function consentTimeSchema(stream: Record<string, unknown>): Verdict | Record<string, unknown> {
  if (!Object.hasOwn(stream, "consent_time_field")) {
    return "inapplicable";
  }
  const properties = propertiesOf(stream);
  const field = stream.consent_time_field;
  if (typeof field !== "string") {
    return "violation";
  }
  if (properties === undefined) {
    return "unreadable";
  }
  const schema = Object.hasOwn(properties, field) ? properties[field] : undefined;
  return isObject(schema) ? schema : "violation";
}

function typesOf(schema: Record<string, unknown>): readonly unknown[] | undefined {
  if (Array.isArray(schema.type)) {
    return schema.type;
  }
  return schema.type === undefined ? undefined : [schema.type];
}

/** Every localizable display value the declaration can carry, wherever it sits (Core 836). */
function displayValues(declaration: Record<string, unknown>): unknown[] {
  const values: unknown[] = [];
  const take = (container: unknown, member: string) => {
    if (isObject(container) && Object.hasOwn(container, member)) {
      values.push(container[member]);
    }
  };
  const each = (list: unknown, visit: (item: Record<string, unknown>) => void) => {
    if (Array.isArray(list)) {
      for (const item of list) {
        if (isObject(item)) {
          visit(item);
        }
      }
    }
  };
  take(declaration.display, "name");
  each(declaration.selection_presets, (preset) => take(preset, "label"));
  each(declaration.streams, (stream) => {
    take(stream, "description");
    if (isObject(stream.display)) {
      take(stream.display, "label");
      take(stream.display, "detail");
      if (isObject(stream.display.fields)) {
        for (const entry of Object.values(stream.display.fields)) {
          take(entry, "label");
          take(entry, "meaning");
        }
      }
    }
    each(stream.views, (view) => take(view, "label"));
  });
  return values;
}

function languageMaps(declaration: Record<string, unknown>): Record<string, unknown>[] {
  return displayValues(declaration).filter(isObject);
}

/** Judge each language map; no map means the clause does not apply. */
function eachLanguageMap(
  declaration: Record<string, unknown>,
  judge: (map: Record<string, unknown>) => boolean
): Verdict {
  const maps = languageMaps(declaration);
  if (maps.length === 0) {
    return "inapplicable";
  }
  return maps.every(judge) ? "ok" : "violation";
}

function isWellFormedLanguageTag(tag: string): boolean {
  if (!/^[A-Za-z0-9]+(?:-[A-Za-z0-9]{1,8})*$/u.test(tag)) {
    return false;
  }
  const language = parse(tag.toLowerCase(), { normalize: false });
  return (
    Boolean(language.language || language.irregular || language.regular || language.privateuse.length) &&
    new Set(language.variants).size === language.variants.length &&
    new Set(language.extensions.map(({ singleton }) => singleton)).size === language.extensions.length
  );
}

export const SOURCE_ARTIFACT_ORACLES: Readonly<Record<SourceArtifactFault, Oracle>> = {
  "4.6-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const properties = propertiesOf(stream);
      if (!Array.isArray(stream.primary_key) || properties === undefined) {
        return "unreadable";
      }
      const violating = stream.primary_key.some((key: unknown) => {
        const field = typeof key === "string" ? properties[key] : undefined;
        return !isObject(field) || field.type !== "string";
      });
      return violating ? "violation" : "ok";
    }),
  "4.6-4": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (!Array.isArray(stream.primary_key) || schema === undefined) {
        return "unreadable";
      }
      const required = schema.required;
      return stream.primary_key.some((key: unknown) => !(Array.isArray(required) && required.includes(key)))
        ? "violation"
        : "ok";
    }),
  "5.3-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const properties = propertiesOf(stream);
      if (!Array.isArray(stream.primary_key) || properties === undefined) {
        return "unreadable";
      }
      const named = [...stream.primary_key, ...(stream.cursor_field === undefined ? [] : [stream.cursor_field])];
      return named.some((key: unknown) => typeof key !== "string" || !Object.hasOwn(properties, key))
        ? "violation"
        : "ok";
    }),
  "5.R798-1": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) {
        return "unreadable";
      }
      if (!Object.hasOwn(schema, "$schema")) {
        return "inapplicable";
      }
      return schema.$schema === DIALECT ? "ok" : "violation";
    }),
  "5.R798-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) {
        return "unreadable";
      }
      const references = referenceValues(schema);
      if (references.length === 0) {
        return "inapplicable";
      }
      return references.every((reference) => reference.startsWith("#")) ? "ok" : "violation";
    }),
  "5.R798-4": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) {
        return "unreadable";
      }
      return referenceValues(schema).some((reference) => REFERENCE_SCHEME.test(reference)) ? "violation" : "ok";
    }),
  "5.3-2": (declaration) => {
    if (languageMaps(declaration).length === 0) {
      return "inapplicable";
    }
    const display = declaration.display;
    return isObject(display) && display.default_language !== undefined && display.default_language !== null
      ? "ok"
      : "violation";
  },
  "5.3-5": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = consentTimeSchema(stream);
      if (typeof schema === "string") {
        return schema;
      }
      return typeof schema.format === "string" && TIME_FORMATS.has(schema.format) ? "ok" : "violation";
    }),
  "5.4-1": (declaration) =>
    eachStream(declaration, (stream) => {
      if (!Object.hasOwn(stream, "display")) {
        return "inapplicable";
      }
      return isObject(stream.display) ? "ok" : "violation";
    }),
  "5.4-4-sd": (declaration) =>
    eachStream(declaration, (stream) => {
      if (!(isObject(stream.display) && Object.hasOwn(stream.display, "fields"))) {
        return "inapplicable";
      }
      const properties = propertiesOf(stream);
      if (!isObject(stream.display.fields) || properties === undefined) {
        return "unreadable";
      }
      return Object.keys(stream.display.fields).every((key) => Object.hasOwn(properties, key)) ? "ok" : "violation";
    }),
  "5.5-1": (declaration) => eachLanguageMap(declaration, (map) => Object.keys(map).every(isWellFormedLanguageTag)),
  "5.5-2": (declaration) =>
    eachLanguageMap(declaration, (map) => {
      const keys = Object.keys(map).map((key) => key.toLowerCase());
      return new Set(keys).size === keys.length;
    }),
  "5.5-3": (declaration) =>
    eachLanguageMap(
      declaration,
      (map) =>
        Object.keys(map).length > 0 && Object.values(map).every((value) => typeof value === "string" && value !== "")
    ),
  "5.5-6": (declaration) => {
    if (languageMaps(declaration).length === 0) {
      return "inapplicable";
    }
    const display = declaration.display;
    const language = isObject(display) ? display.default_language : undefined;
    if (typeof language !== "string") {
      return "violation";
    }
    return eachLanguageMap(declaration, (map) =>
      Object.keys(map).some((key) => key.toLowerCase() === language.toLowerCase())
    );
  },
  "5.L856-1": (declaration) =>
    eachLanguageMap(declaration, (map) => {
      const keys = new Set(Object.keys(map).map((key) => key.toLowerCase()));
      return [...keys].every((key) => !key.includes("-") || keys.has(key.split("-")[0] ?? ""));
    }),
  "5.R875-1": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = consentTimeSchema(stream);
      if (typeof schema === "string") {
        return schema;
      }
      const types = typesOf(schema);
      const stringLike =
        types === undefined ||
        (types.includes("string") && types.every((type) => type === "string" || type === "null"));
      return typeof schema.format === "string" && TIME_FORMATS.has(schema.format) && stringLike ? "ok" : "violation";
    }),
  "5.R875-2": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = consentTimeSchema(stream);
      if (typeof schema === "string") {
        return schema === "violation" ? "inapplicable" : schema;
      }
      const types = typesOf(schema);
      if (types === undefined || !types.includes("null")) {
        return "inapplicable";
      }
      return types.includes("string") && types.every((type) => type === "string" || type === "null")
        ? "ok"
        : "violation";
    }),
  "5.8-1": (declaration) =>
    eachStream(declaration, (stream) => {
      if (!Object.hasOwn(stream, "views")) {
        return "inapplicable";
      }
      const views = stream.views;
      const wellFormed = (view: unknown) =>
        isObject(view) &&
        typeof view.id === "string" &&
        view.id !== "" &&
        Array.isArray(view.fields) &&
        view.fields.every((field: unknown) => typeof field === "string");
      return Array.isArray(views) && views.every(wellFormed) ? "ok" : "violation";
    }),
};
