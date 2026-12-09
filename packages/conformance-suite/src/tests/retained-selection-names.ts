// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/stop.ts";
import {
  declaredPresetName,
  declaredViewName,
  isRetainedDeclaration,
} from "../harness/declared-selection-names.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";

type DeclarationReader = Pick<AuthorizationFamily, "declarations">;

async function selectionDeclaration(family: DeclarationReader): Promise<unknown> {
  const declaration = await family.declarations?.read(FIXTURE.source, FIXTURE.revision);
  if (!isRetainedDeclaration(declaration, FIXTURE.source, FIXTURE.revision)) {
    throw stop.fixture("retained-selection-declaration", "The retained source declaration for the selection fixture and revision.");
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
    throw stop.fixture("retained-selection-view", `A declared view on ${stream} selecting the required fixture fields.`);
  }
  return name;
}

export async function retainedPresetName(family: DeclarationReader): Promise<string> {
  const name = declaredPresetName(await selectionDeclaration(family), FIXTURE.stream, [FIXTURE.floor], [FIXTURE.minimum]);
  if (!name) {
    throw stop.fixture("retained-selection-preset", `A declared preset selecting the fixture fields on ${FIXTURE.stream}.`);
  }
  return name;
}
