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

/** The assessed product must read back the declaration it retained. Submission is not readback. */
async function retainedDeclarationRead(family: DeclarationReader): Promise<unknown> {
  const declarations = family.declarations;
  if (declarations?.readSelection) {
    const held = await declarations.readSelection();
    const version = object(held)?.declaration_version;
    return typeof version === "string" && version.trim() !== "" && isRetainedDeclaration(held, FIXTURE.source, version)
      ? held
      : undefined;
  }
  const legacy = await declarations?.read?.(FIXTURE.source, FIXTURE.revision);
  return isRetainedDeclaration(legacy, FIXTURE.source, FIXTURE.revision) ? legacy : undefined;
}

async function selectionDeclaration(family: DeclarationReader): Promise<unknown> {
  const declaration = await retainedDeclarationRead(family);
  if (declaration === undefined) {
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
  const declaration = await retainedDeclarationRead(family).catch(() => undefined);
  return declaration !== undefined &&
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
 * undeclared name is left unmarked. Read each time so a revised snapshot cannot be mistaken for an earlier one.
 */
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
  const declaration = await retainedDeclarationRead(family).catch(() => undefined);
  return declaration !== undefined &&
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
