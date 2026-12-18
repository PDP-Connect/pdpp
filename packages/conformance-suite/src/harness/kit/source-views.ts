// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The views a declaration publishes, as one source-level list. Core publishes a view on the stream that declares it
// (`streams[].views`). A product that publishes owner views from a source-level list instead (a view applies to each
// stream that declares its fields) reads this list, which a kit's declaration route places as it needs
// (`{declaration.views?}`). The suite derives it from the stream views it wrote; it adds none.

type Json = Record<string, unknown>;

const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** Every view the streams declare, once per id, with the fields of its first declaration. Empty when no stream declares one. */
export function sourceViews(streams: readonly unknown[]): Json[] {
  const views = new Map<string, Json>();
  for (const stream of streams) {
    const declared = object(stream).views;
    for (const raw of Array.isArray(declared) ? declared : []) {
      const view = object(raw);
      if (typeof view.id === "string" && view.id !== "" && Array.isArray(view.fields) && !views.has(view.id)) {
        views.set(view.id, { id: view.id, ...(typeof view.label === "string" && { label: view.label }), fields: [...view.fields] });
      }
    }
  }
  return [...views.values()];
}

/** `declaration` with its source-level view list, when its streams declare any. */
export function withSourceViews<D extends { readonly streams: readonly unknown[] }>(declaration: D): D & { readonly views?: readonly Json[] } {
  const views = sourceViews(declaration.streams);
  return views.length > 0 ? { ...declaration, views } : declaration;
}
