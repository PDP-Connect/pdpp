// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `declare` revision the projection-meaning case asks for: the seed source's declaration, published as a new version
// with the `unit` member of the priced stream declared or not. It is the document the seed source already ships, so a
// revision changes only that one member; the route that takes it is the operator's POST /pdpp/declarations.

import { vanaSeedDeclaration } from "./vana-ps-seed-fixtures.ts";
import { VANA_PROJECTION_MEANING_STREAM } from "./vana-ps-selection-s4.ts";

export const PROJECTION_MEANING_UNIT_FIELD = "unit";

type Json = Record<string, unknown>;

/** The seed declaration under a new version label, with the priced stream's `unit` member declared or left out. */
export function projectionMeaningRevision(label: string, declared: boolean): Json {
  const declaration = vanaSeedDeclaration();
  const streams = (declaration.streams as Json[]).map((stream) => {
    if (stream.name !== VANA_PROJECTION_MEANING_STREAM || declared) {
      return stream;
    }
    const schema = stream.schema as Json;
    const { [PROJECTION_MEANING_UNIT_FIELD]: _schemaUnit, ...properties } = schema.properties as Json;
    const display = stream.display as Json;
    const { [PROJECTION_MEANING_UNIT_FIELD]: _displayUnit, ...fields } = display.fields as Json;
    return { ...stream, schema: { ...schema, properties }, display: { ...display, fields } };
  });
  return { ...declaration, declaration_version: label, streams };
}
