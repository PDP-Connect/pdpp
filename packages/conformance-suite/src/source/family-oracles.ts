// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Clause-specific oracles for a published SourceDeclaration. Each oracle reads
// only the members its Core sentence names. A malformed member the sentence
// does not name never hides a violation of the sentence, and a violation found
// anywhere wins over a member this oracle could not read.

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
    if (verdict === "violation") return "violation";
    if (verdict === "unreadable") result = "unreadable";
    else if (verdict === "ok" && result === "inapplicable") result = "ok";
  }
  return result;
}

/** Judge each stream with `judge`; a stream list or stream the oracle cannot read is unreadable. */
export function eachStream(declaration: Record<string, unknown>, judge: (stream: Record<string, unknown>) => Verdict): Verdict {
  if (!Array.isArray(declaration.streams)) return "unreadable";
  return fold(declaration.streams.map((stream: unknown) => (isObject(stream) ? judge(stream) : "unreadable")));
}

/** Every schema object nested under `value`, including `value` itself. */
function* schemaNodes(value: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const item of value) yield* schemaNodes(item);
  } else if (isObject(value)) {
    yield value;
    for (const child of Object.values(value)) yield* schemaNodes(child);
  }
}

/** Values of `$ref` and `$dynamicRef` that are strings, wherever they sit in the schema. */
function referenceValues(schema: unknown): string[] {
  const references: string[] = [];
  for (const node of schemaNodes(schema)) {
    for (const keyword of ["$ref", "$dynamicRef"]) {
      const value = node[keyword];
      if (typeof value === "string") references.push(value);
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

export const SOURCE_ARTIFACT_ORACLES: Readonly<Record<SourceArtifactFault, Oracle>> = {
  "4.6-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const properties = propertiesOf(stream);
      if (!Array.isArray(stream.primary_key) || properties === undefined) return "unreadable";
      const violating = stream.primary_key.some((key: unknown) => {
        const field = typeof key === "string" ? properties[key] : undefined;
        return !isObject(field) || field.type !== "string";
      });
      return violating ? "violation" : "ok";
    }),
  "4.6-4": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (!Array.isArray(stream.primary_key) || schema === undefined) return "unreadable";
      const required = schema.required;
      return stream.primary_key.some((key: unknown) => !Array.isArray(required) || !required.includes(key))
        ? "violation"
        : "ok";
    }),
  "5.3-3": (declaration) =>
    eachStream(declaration, (stream) => {
      const properties = propertiesOf(stream);
      if (!Array.isArray(stream.primary_key) || properties === undefined) return "unreadable";
      const named = [...stream.primary_key, ...(stream.cursor_field === undefined ? [] : [stream.cursor_field])];
      return named.some((key: unknown) => typeof key !== "string" || !Object.hasOwn(properties, key)) ? "violation" : "ok";
    }),
  "5.3-8": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) return "unreadable";
      if (!Object.hasOwn(schema, "$schema")) return "inapplicable";
      return schema.$schema === DIALECT ? "ok" : "violation";
    }),
  "5.L798-1": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) return "unreadable";
      const references = referenceValues(schema);
      if (references.length === 0) return "inapplicable";
      return references.every((reference) => reference.startsWith("#")) ? "ok" : "violation";
    }),
  "5.L798-2": (declaration) =>
    eachStream(declaration, (stream) => {
      const schema = schemaOf(stream);
      if (schema === undefined) return "unreadable";
      return referenceValues(schema).some((reference) => REFERENCE_SCHEME.test(reference)) ? "violation" : "ok";
    }),
};
