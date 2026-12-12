// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Clause-specific oracles for a published SourceDeclaration. Each oracle reads
// only the members its Core sentence names. A malformed member the sentence
// does not name never hides a violation of the sentence, and a violation found
// anywhere wins over a member this oracle could not read.

import { parse } from "bcp-47";
import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";

export type Verdict = "violation" | "ok" | "inapplicable" | "unreadable" | "malformed-optional";
export type Oracle = (declaration: Record<string, unknown>, repeatedTextKey?: boolean) => Verdict;

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A violation wins; a witnessed malformed option is more informative than an unreadable arm. */
export function fold(verdicts: Iterable<Verdict>): Verdict {
  let result: Verdict = "inapplicable";
  for (const verdict of verdicts) {
    if (verdict === "violation") {
      return "violation";
    }
    if (verdict === "malformed-optional" || (verdict === "unreadable" && result !== "malformed-optional")) {
      result = verdict;
    } else if (verdict === "ok" && result === "inapplicable") {
      result = "ok";
    }
  }
  return result;
}

/**
 * Judge each stream with `judge`. A stream list that is absent, empty or holds a stream the oracle
 * cannot read is unreadable: with no stream there is nothing to judge, which is not the same as a
 * clause whose trigger was seen not to occur.
 */
export function eachStream(
  declaration: Record<string, unknown>,
  judge: (stream: Record<string, unknown>) => Verdict
): Verdict {
  if (!Array.isArray(declaration.streams) || declaration.streams.length === 0) {
    return "unreadable";
  }
  return fold(declaration.streams.map((stream: unknown) => (isObject(stream) ? judge(stream) : "unreadable")));
}

/** Keywords whose value is one schema, a list of schemas, or a map of name to schema (2020-12 and 2019-09). */
const SCHEMA_VALUED = [
  "additionalProperties",
  "additionalItems",
  "items",
  "contains",
  "if",
  "then",
  "else",
  "not",
].concat(["propertyNames", "unevaluatedItems", "unevaluatedProperties", "contentSchema"]);
const SCHEMA_LISTS = ["allOf", "anyOf", "oneOf", "prefixItems", "items"];
const SCHEMA_MAPS = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas", "dependencies"];

interface SchemaPosition {
  readonly node: Record<string, unknown>;
  /** Whether the schema's base URI is a remote one, set by an absolute `$id` on it or on an ancestor. */
  readonly remoteBase: boolean;
}

const hasScheme = (uri: string) => REFERENCE_SCHEME.test(uri);
const isNetworkRelative = (uri: string) => uri.startsWith("//");

/**
 * Every schema object at a schema position: the root, and the values of subschema keywords.
 * Annotations and instance data (`default`, `const`, `enum`, `examples`, unknown members) hold
 * JSON that only looks like a schema, so the walk never enters them. A property named `$ref` is
 * a property, not a keyword.
 */
function* schemaPositions(schema: unknown, remoteBase = false): Generator<SchemaPosition> {
  if (!isObject(schema)) {
    return;
  }
  const base =
    remoteBase || (typeof schema.$id === "string" && (hasScheme(schema.$id) || isNetworkRelative(schema.$id)));
  yield { node: schema, remoteBase: base };
  for (const keyword of SCHEMA_VALUED) {
    yield* schemaPositions(schema[keyword], base);
  }
  for (const keyword of SCHEMA_LISTS) {
    if (Array.isArray(schema[keyword])) {
      for (const child of schema[keyword]) {
        yield* schemaPositions(child, base);
      }
    }
  }
  for (const keyword of SCHEMA_MAPS) {
    if (isObject(schema[keyword])) {
      for (const child of Object.values(schema[keyword])) {
        yield* schemaPositions(child, base);
      }
    }
  }
}

interface Reference {
  readonly remoteBase: boolean;
  readonly value: string;
}

/** `$ref` and `$dynamicRef` strings at schema positions. */
function referencesIn(schema: unknown): Reference[] {
  const references: Reference[] = [];
  for (const { node, remoteBase } of schemaPositions(schema)) {
    for (const keyword of ["$ref", "$dynamicRef"]) {
      const value = node[keyword];
      if (typeof value === "string") {
        references.push({ value, remoteBase });
      }
    }
  }
  return references;
}

/**
 * A reference that would be fetched from outside the declaration: it names a scheme, it is
 * network-relative (`//host/path`), or it is any non-fragment reference under an absolute `$id`.
 */
const isRemoteReference = ({ value, remoteBase }: Reference) =>
  hasScheme(value) || isNetworkRelative(value) || (remoteBase && !value.startsWith("#"));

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
const FULL_DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const DATE_TIME =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})[Tt](?:[01]\d|2[0-3]):[0-5]\d:(?:[0-5]\d|60)(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u;

/** Whether a value is a string in the RFC 3339 `full-date` or `date-time` form (`date-time` always has an offset). */
function isRfc3339(format: string, value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const parts = (format === "date" ? FULL_DATE : DATE_TIME).exec(value)?.groups;
  if (parts === undefined) {
    return false;
  }
  const month = Number(parts.month);
  // Day 0 of the next month is the last day of this one.
  return (
    month >= 1 &&
    month <= 12 &&
    Number(parts.day) >= 1 &&
    Number(parts.day) <= new Date(Date.UTC(Number(parts.year), month, 0)).getUTCDate()
  );
}

/** The non-null values a schema itself names: `const`, each `enum` member, `default` and each `examples` member. */
function namedValues(schema: Record<string, unknown>): unknown[] {
  const list = (key: string) => (Array.isArray(schema[key]) ? (schema[key] as unknown[]) : []);
  return [
    ...(Object.hasOwn(schema, "const") ? [schema.const] : []),
    ...list("enum"),
    ...(Object.hasOwn(schema, "default") ? [schema.default] : []),
    ...list("examples"),
  ].filter((value) => value !== null);
}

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
  return isObject(schema) ? effectiveSchema(schema, schemaOf(stream) ?? {}, 0) : "violation";
}

/** Resolves a local `#/...` JSON Pointer inside the stream schema. */
function localReference(root: Record<string, unknown>, ref: string): Record<string, unknown> | undefined {
  let node: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!isObject(node) || !Object.hasOwn(node, key)) {
      return undefined;
    }
    node = node[key];
  }
  return isObject(node) ? node : undefined;
}

/**
 * The effective `type`, `format` and named values of a property schema: a local `$ref` (Core 798) and the
 * `allOf`/`anyOf`/`oneOf` branches are folded in, so a declaration that reaches its type or format indirectly
 * is judged on what it declares. `type` is a list; `format` is the first one found; named values go to `enum`.
 */
function effectiveSchema(
  schema: Record<string, unknown>,
  root: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [schema];
  if (depth < 8) {
    if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/")) {
      const target = localReference(root, schema.$ref);
      if (target !== undefined) {
        parts.push(effectiveSchema(target, root, depth + 1));
      }
    }
    for (const key of ["allOf", "anyOf", "oneOf"]) {
      const branches = schema[key];
      if (Array.isArray(branches)) {
        for (const branch of branches) {
          if (isObject(branch)) {
            parts.push(effectiveSchema(branch, root, depth + 1));
          }
        }
      }
    }
  }
  const types = parts.flatMap((part) => typesOf(part) ?? []);
  const format = parts.map((part) => part.format).find((value) => typeof value === "string");
  const named = parts.flatMap(namedValues);
  return { ...(types.length > 0 ? { type: [...new Set(types)] } : {}), ...(format === undefined ? {} : { format }), enum: named };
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

const LANGUAGE_TAG = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]{1,8})*$/u;

function isWellFormedLanguageTag(tag: string): boolean {
  if (!LANGUAGE_TAG.test(tag)) {
    return false;
  }
  const language = parse(tag.toLowerCase(), { normalize: false });
  return Boolean(language.language || language.irregular || language.regular || language.privateuse.length);
}

/** Judge a direct key type or an unambiguous pointer chain within the stream's own schema resource. */
function primaryKeyType(
  field: Record<string, unknown>,
  root: Record<string, unknown>,
  depth = 0,
  inheritedString = false
): Verdict {
  if (Object.hasOwn(field, "type") && field.type !== "string") {
    return "violation";
  }
  if (!Object.hasOwn(field, "$ref")) {
    if (Object.hasOwn(field, "$dynamicRef")) {
      return "unreadable";
    }
    return field.type === "string" || inheritedString ? "ok" : "violation";
  }
  const { $ref } = field;
  // This is not a full schema evaluator. Do not guess on resource changes, anchors, composition or cycles.
  if (
    depth >= 8 ||
    field.$id !== undefined ||
    field.$dynamicRef !== undefined ||
    ["allOf", "anyOf", "oneOf", "not", "if"].some((key) => Object.hasOwn(field, key)) ||
    typeof $ref !== "string" ||
    !/^#\/\$defs\/[^/%]+$/u.test($ref)
  ) {
    return "unreadable";
  }
  const target = localReference(root, $ref);
  return target && target.$id === undefined
    ? primaryKeyType(target, root, depth + 1, inheritedString || field.type === "string")
    : "unreadable";
}

export const SOURCE_ARTIFACT_ORACLES: Readonly<Record<SourceArtifactFault, Oracle>> = {
  "4.6-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      const properties = propertiesOf(stream);
      if (!Array.isArray(stream.primary_key) || schema === undefined || properties === undefined) {
        return "unreadable";
      }
      if (stream.primary_key.length === 0) {
        return "violation";
      }
      return fold(
        stream.primary_key.map((key: unknown) => {
          const field = typeof key === "string" && Object.hasOwn(properties, key) ? properties[key] : undefined;
          return isObject(field) ? primaryKeyType(field, schema) : "violation";
        })
      );
    }),
  "4.6-4": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (!Array.isArray(stream.primary_key) || schema === undefined) {
        return "unreadable";
      }
      const { required } = schema;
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
      const references = referencesIn(schema);
      if (references.length === 0) {
        return "inapplicable";
      }
      return references.every(({ value }) => value.startsWith("#")) ? "ok" : "violation";
    }),
  "5.R798-4": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) {
        return "unreadable";
      }
      return referencesIn(schema).some(isRemoteReference) ? "violation" : "ok";
    }),
  "5.3-2": (declaration) => {
    if (languageMaps(declaration).length === 0) {
      return "inapplicable";
    }
    const { display } = declaration;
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
      return isObject(stream.display) ? "ok" : "malformed-optional";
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
  "5.5-2": (declaration, repeatedTextKey) => {
    const parsed = eachLanguageMap(declaration, (map) => {
      const keys = Object.keys(map).map((key) => key.toLowerCase());
      return new Set(keys).size === keys.length;
    });
    if (parsed === "violation" || parsed === "inapplicable") {
      return parsed;
    }
    // A parsed map keeps the last of two identical keys: only the served text can show the repeat.
    if (repeatedTextKey === undefined) {
      return "unreadable";
    }
    if (repeatedTextKey) {
      return "violation";
    }
    return parsed;
  },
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
    const { display } = declaration;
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
      // Private-use ("x-…") and grandfathered ("i-…") tags have no primary language subtag to publish.
      return [...keys].every((key) => !key.includes("-") || /^[xi]-/u.test(key) || keys.has(key.split("-")[0] ?? ""));
    }),
  "5.R875-1": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = consentTimeSchema(stream);
      if (typeof schema === "string") {
        return schema;
      }
      // Core 875: every non-null value is a string in that format. `format` constrains strings only,
      // so a schema with no declared type admits other values and does not declare the field a string.
      const nonNull = typesOf(schema)?.filter((type) => type !== "null");
      const declaresString = nonNull?.length === 1 && nonNull[0] === "string";
      if (!(typeof schema.format === "string" && TIME_FORMATS.has(schema.format) && declaresString)) {
        return "violation";
      }
      // The format label says nothing about the values the schema itself names.
      const { format } = schema;
      return namedValues(schema).every((value) => isRfc3339(format, value)) ? "ok" : "violation";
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
      // The MAY permits null; the non-null type restriction belongs to 5.R875-1.
      return types.includes("string") && types.every((type) => type === "string" || type === "null")
        ? "ok"
        : "malformed-optional";
    }),
  "5.8-1": (declaration) =>
    eachStream(declaration, (stream) => {
      if (!Object.hasOwn(stream, "views")) {
        return "inapplicable";
      }
      const { views } = stream;
      const wellFormed = (view: unknown) =>
        isObject(view) &&
        typeof view.id === "string" &&
        view.id !== "" &&
        Array.isArray(view.fields) &&
        view.fields.every((field: unknown) => typeof field === "string");
      return Array.isArray(views) && views.every(wellFormed) ? "ok" : "malformed-optional";
    }),
};
