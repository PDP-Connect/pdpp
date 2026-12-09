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
    ? { kind: "valid", reviewResolution: "declared-selection" }
    : undefined;
}
