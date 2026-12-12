// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SentRequest } from "../harness/answer-attribution.ts";
import {
  declaredPresetName,
  declaredViewName,
  isRetainedDeclaration,
  namesOnlyDeclaredSelections,
} from "../harness/declared-selection-names.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import { stop } from "../harness/stop.ts";

type DeclarationReader = Pick<AuthorizationFamily, "declarations">;

/** The declaration as an input to a request. `input` is the publisher's copy; `read` is only the fallback of a target that has no `input`. */
function declarationInput(family: DeclarationReader): Promise<unknown> | undefined {
  const { declarations } = family;
  const reader = declarations?.input ?? declarations?.read;
  return reader?.(FIXTURE.source, FIXTURE.revision);
}

async function selectionDeclaration(family: DeclarationReader): Promise<unknown> {
  const declaration = await declarationInput(family);
  if (!isRetainedDeclaration(declaration, FIXTURE.source, FIXTURE.revision)) {
    throw stop.fixture(
      "retained-selection-declaration",
      "The retained source declaration for the selection fixture and revision."
    );
  }
  return declaration;
}

export async function retainedViewName(
  family: DeclarationReader,
  stream: string,
  fields: readonly string[]
): Promise<string> {
  const name = declaredViewName(await selectionDeclaration(family), stream, fields, [FIXTURE.floor]);
  if (!name) {
    throw stop.fixture(
      "retained-selection-view",
      `A declared view on ${stream} selecting the required fixture fields.`
    );
  }
  return name;
}

export async function retainedPresetName(family: DeclarationReader): Promise<string> {
  const name = declaredPresetName(
    await selectionDeclaration(family),
    FIXTURE.stream,
    [FIXTURE.floor],
    [FIXTURE.minimum]
  );
  if (!name) {
    throw stop.fixture(
      "retained-selection-preset",
      `A declared preset selecting the fixture fields on ${FIXTURE.stream}.`
    );
  }
  return name;
}

/**
 * What the suite knows about a request it is about to send: it resolves a selection held by the retained declaration.
 * Proof comes from reading that declaration, never from the case's name; a target that does not retain it, or a request
 * naming anything the declaration lacks, is left unmarked so a later refusal is not attributed to Core 1244.
 */
export async function declaredSelectionRequest(
  family: DeclarationReader,
  request: unknown,
  fieldWildcardCounts = false
): Promise<Extract<SentRequest, { kind: "valid" }> | undefined> {
  const declaration = await declarationInput(family)?.catch(() => undefined);
  return isRetainedDeclaration(declaration, FIXTURE.source, FIXTURE.revision) &&
    namesOnlyDeclaredSelections(declaration, request, fieldWildcardCounts)
    ? { kind: "valid", reviewResolution: "declared-selection", ...declaredName(request) }
    : undefined;
}

const object = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** Whether a detail names a preset or a suggested view by id. A preset takes precedence: it carries the stronger duty. */
function declaredName(detail: unknown): { readonly declaredName?: "preset" | "view" } {
  const named = object(detail);
  if (typeof named?.selection_preset === "string") {
    return { declaredName: "preset" };
  }
  const streams = Array.isArray(named?.streams) ? named.streams : [];
  return streams.some((stream) => typeof object(stream)?.view === "string") ? { declaredName: "view" } : {};
}

/**
 * What the suite knows about a request that names a preset or a view: proved against the retained declaration, so an
 * undeclared name is left unmarked. The declaration is read once per family.
 */
const declarationReads = new WeakMap<object, Promise<unknown>>();
export async function declaredNameRequest(
  family: DeclarationReader,
  details: readonly unknown[]
): Promise<Extract<SentRequest, { kind: "valid" }> | undefined> {
  const named = details.map(declaredName);
  const kind = named.some(({ declaredName: n }) => n === "preset")
    ? "preset"
    : named.find(({ declaredName: n }) => n !== undefined)?.declaredName;
  if (kind === undefined) {
    return undefined;
  }
  let read = declarationReads.get(family);
  if (!read) {
    read = Promise.resolve(declarationInput(family)).catch(() => undefined);
    declarationReads.set(family, read);
  }
  const declaration = await read;
  return isRetainedDeclaration(declaration, FIXTURE.source, FIXTURE.revision) &&
    details.every(
      (detail, at) => named[at]?.declaredName === undefined || namesOnlyDeclaredSelections(declaration, detail)
    )
    ? { kind: "valid", declaredName: kind }
    : undefined;
}

/** Every stream the retained declaration declares, with the fields its schema declares: what a wildcard must expand to. */
export async function retainedDeclaredStreams(family: DeclarationReader): Promise<ReadonlyMap<string, readonly string[]>> {
  const declaration = await selectionDeclaration(family);
  const streams = (declaration as { streams?: readonly { name?: unknown; schema?: { properties?: Record<string, unknown> } }[] }).streams ?? [];
  return new Map(
    streams.flatMap((stream) =>
      typeof stream.name === "string" ? [[stream.name, Object.keys(stream.schema?.properties ?? {})] as const] : []
    )
  );
}
