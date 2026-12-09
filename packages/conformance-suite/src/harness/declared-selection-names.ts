// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const entries = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function fieldsOf(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) &&
    value.length > 0 &&
    new Set(value).size === value.length &&
    value.every((field): field is string => typeof field === "string" && field.length > 0)
    ? value
    : undefined;
}

function sameFields(actual: readonly string[], expected: readonly string[]): boolean {
  return new Set(actual).size === actual.length &&
    actual.length === expected.length &&
    expected.every((field) => actual.includes(field));
}

function viewOn(declaration: unknown, streamName: string) {
  const stream = entries(object(declaration)?.streams).map(object).find((member) => member?.name === streamName);
  return entries(stream?.views).map(object);
}

/** Match by the exact field projection the case intends to observe, not by the spelling of a fixture view. */
export function declaredViewName(
  declaration: unknown,
  stream: string,
  expected?: readonly string[],
  required: readonly string[] = []
): string | undefined {
  const projection = expected && [...new Set([...required, ...expected])];
  for (const view of viewOn(declaration, stream)) {
    const fields = fieldsOf(view?.fields);
    const id = view?.id;
    if (typeof id !== "string" || id.length === 0 || !fields) continue;
    if (!projection || sameFields([...new Set([...required, ...fields])], projection)) return id;
  }
  return undefined;
}

function presetStreamFields(declaration: unknown, stream: Record<string, unknown>, streamName: string) {
  if (typeof stream.view === "string") {
    if (stream.fields !== undefined) return undefined;
    return fieldsOf(viewOn(declaration, streamName).find((view) => view?.id === stream.view)?.fields);
  }
  return fieldsOf(stream.fields);
}

/** Pick only a preset for the exact stream and projection needed by the case; a different preset changes the test. */
export function declaredPresetName(
  declaration: unknown,
  streamName: string,
  required: readonly string[],
  selected: readonly string[]
): string | undefined {
  const expected = [...new Set([...required, ...selected])];
  for (const member of entries(object(declaration)?.selection_presets)) {
    const preset = object(member);
    const id = preset?.id;
    const streams = entries(preset?.streams);
    const selection = streams.length === 1 ? object(streams[0]) : undefined;
    if (typeof id !== "string" || id.length === 0 || selection?.name !== streamName) continue;
    const fields = presetStreamFields(declaration, selection, streamName);
    if (fields && sameFields([...new Set([...required, ...fields])], expected)) return id;
  }
  return undefined;
}

/** Bind observations to the exact source and retained revision the authorization request names. */
export function isRetainedDeclaration(declaration: unknown, sourceId: string, revision: string): boolean {
  const document = object(declaration);
  return object(document?.source)?.id === sourceId && document?.declaration_version === revision;
}
