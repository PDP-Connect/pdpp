// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

type Json = Record<string, unknown>;

export type DeclarationDisplayValueChange =
  | { readonly kind: "stream-label"; readonly text: string }
  | { readonly kind: "field-label"; readonly field: string; readonly text: string }
  | { readonly kind: "stream-description"; readonly text: string };

export interface ObservedDisplayValue {
  readonly member: string;
  readonly text: string;
  readonly language: string | null;
}

const object = (value: unknown): Json | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;

/** Change one input value in the selection fixture, without changing scope, schema, or any other display member. */
export function changeFixtureDisplayValue(
  document: Json,
  sourceId: string,
  streamName: string,
  change: DeclarationDisplayValueChange
): Json | undefined {
  if (object(document.source)?.id !== sourceId || !Array.isArray(document.streams)) return undefined;
  if (typeof change.text !== "string" || !change.text.trim() || change.text.length > 160) return undefined;
  const matches = document.streams.map((row, index) => ({ stream: object(row), index }))
    .filter(({ stream }) => stream?.name === streamName);
  const hit = matches.length === 1 ? matches[0] : undefined;
  const stream = hit?.stream;
  const display = object(stream?.display);
  if (!hit || !stream || !display) return undefined;

  if (change.kind === "stream-description") {
    // The description is the stream's own text, beside its display block, not inside it.
    if (typeof stream.description !== "string" || stream.description === change.text) return undefined;
    return { ...document, streams: document.streams.map((row, index) =>
      index === hit.index ? { ...stream, description: change.text } : row) };
  }
  let nextDisplay: Json;
  if (change.kind === "stream-label") {
    if (typeof display.label !== "string" || display.label === change.text) return undefined;
    nextDisplay = { ...display, label: change.text };
  } else if (change.kind === "field-label") {
    const properties = object(object(stream.schema)?.properties);
    if (!properties || !Object.hasOwn(properties, change.field)) return undefined;
    const fields = display.fields === undefined ? {} : object(display.fields);
    if (!fields) return undefined;
    const previous = Object.hasOwn(fields, change.field) ? object(fields[change.field]) : {};
    if (!previous || (previous.label !== undefined && typeof previous.label !== "string") || previous.label === change.text)
      return undefined;
    // A first call can introduce a baseline label for an as-yet unlabeled declared field. A comparison
    // then replaces that label, leaving a pre-existing meaning and all other terms untouched.
    nextDisplay = { ...display, fields: { ...fields, [change.field]: { ...previous, label: change.text } } };
  } else {
    return undefined;
  }

  return { ...document, streams: document.streams.map((row, index) =>
    index === hit.index ? { ...stream, display: nextDisplay } : row) };
}

/**
 * The same declaration with the source's name as one plain string and no default language. A one-value comparison must not
 * carry a language tag on the value it changes (a plain string takes `display.default_language`), so the comparison runs on
 * a declaration that names no language. The language versions of the name are measured by the localized vectors.
 */
export function withPlainSourceName(document: Json, name: string): Json {
  const { default_language: _language, name: _name, ...display } = object(document.display) ?? {};
  return { ...document, display: { ...display, name } };
}

/** Read only this response's exact, unambiguous tuples; absent or malformed is not an empty list. */
export function observedDisplayValues(value: unknown): readonly ObservedDisplayValue[] | undefined {
  if (!Array.isArray(value) || value.length > 200) return undefined;
  const observed: ObservedDisplayValue[] = [], members = new Set<string>();
  for (const item of value) {
    const row = object(item);
    const id = row?.id;
    const text = row?.value;
    const language = row?.language;
    if (typeof id !== "string" || !id || id.length > 256 || members.has(id) || typeof text !== "string" || text.length > 2048 ||
      (language !== undefined && language !== null && (typeof language !== "string" || !language || language.length > 64)))
      return undefined;
    members.add(id);
    observed.push({ member: id, text, language: language ?? null });
  }
  return observed;
}
