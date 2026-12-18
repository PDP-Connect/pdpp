// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the product's own owner read of a stream's metadata says about the suite's fixture source, for the declaration
// fixtures and controls the authorization cases ask for (`compoundResource`, `temporalSortDeclarations`, `untaggedLabel`,
// and the controls `declareFieldsOnlySelection` and `declareNullableConsentTime`). There is no `declareEmptyRequiredFloor`:
// a stream whose schema requires no field cannot be declared with a primary key (Core 4.6-4 makes each key field required),
// so no kit can hold that stream and the empty-floor records stay not run for a product the suite declares streams to.
//
// The suite declared these streams itself when it seeded the source (seed/selection-seed.ts), so none of this changes the
// product. Each member is given only when the product's metadata answer shows the shape the case needs; a stream the
// product did not keep as declared, or a read it refused, leaves the member out, and the case that needs it stops naming it.
// Nothing here is the product's statement about itself: the suite reads and compares.

import { stop } from "../case-stop.ts";
import type { AuthorizationControls } from "../families/authorization.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, KIT_SELECTION_FIXTURE, SELECTION_FIXTURE as FIXTURE } from "../selection-fixture.ts";
import type { SelectionFixture } from "../selection-fixture.ts";

type Json = Record<string, unknown>;

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
const propertyOf = (metadata: Json | undefined, field: string) => object(object(object(metadata?.schema)?.properties)?.[field]);

/** A stream's metadata as the owner reads it (`GET {query base}/streams/{stream}`); undefined when not served as that stream's. */
export type StreamMetadataRead = (stream: string) => Promise<Json | undefined>;

export type DeclarationControls = Required<
  Pick<AuthorizationControls, "declareFieldsOnlySelection" | "declareNullableConsentTime">
>;

export type DeclarationFacts = Pick<SelectionFixture, "compoundResource" | "temporalSortDeclarations" | "untaggedLabel">;

/** The controls for the declared streams that need no new declaration: each reads the stream back and refuses what is not as declared. */
export function declarationControls(read: StreamMetadataRead): DeclarationControls {
  return {
    declareFieldsOnlySelection: async () => {
      const { stream, field } = KIT_SELECTION_FIXTURE.fieldsOnly;
      const metadata = await read(stream);
      const selection = object(metadata?.selection);
      if (selection?.fields === true && selection.resources === false && propertyOf(metadata, field)?.type === "string") return { stream, field };
      throw stop.control("controls.declareFieldsOnlySelection", "Owner metadata with selection.fields true, selection.resources false, and a selectable fixture field");
    },
    declareNullableConsentTime: async () => {
      const { stream, field } = KIT_SELECTION_FIXTURE.nullableTime;
      const metadata = await read(stream);
      const shape = propertyOf(metadata, field);
      const { type, format } = shape ?? {};
      return metadata?.consent_time_field === field &&
        Array.isArray(type) && type.length === 2 && type.includes("string") && type.includes("null") &&
        (format === "date" || format === "date-time")
        ? { stream, field, schema: { type: type as readonly string[], format } }
        : null;
    },
  };
}

/** The members of the selection fixture the declared streams give, each only when the product's metadata shows it. */
export async function declarationFacts(read: StreamMetadataRead, declared: Readonly<Record<string, unknown>>): Promise<DeclarationFacts> {
  const compound = await read(SEEDS.compound.stream);
  const key = compound?.primary_key;
  const compoundResource =
    Array.isArray(key) && key.length === SEEDS.compound.key.length &&
    SEEDS.compound.key.every((field, index) => key[index] === field && propertyOf(compound, field)?.type === "string") &&
    object(compound?.selection)?.resources === true
      ? { stream: SEEDS.compound.stream, key: [...SEEDS.compound.key], components: [...SEEDS.compound.components] }
      : undefined;

  const temporal = await Promise.all(
    [SEEDS.dates, SEEDS.instants].map(async ({ stream, cursor, consent, format }) => {
      const metadata = await read(stream);
      return metadata?.cursor_field === cursor && metadata.consent_time_field === consent &&
        propertyOf(metadata, cursor)?.format === format && propertyOf(metadata, consent)?.format === format
        ? { stream, cursor, consent, format }
        : undefined;
    })
  );
  const temporalSortDeclarations = temporal.every((row) => row !== undefined) ? temporal : undefined;

  // The label is the one the suite's own declaration gave: a flat name with no default language and no language map.
  const display = object(declared.display);
  const untaggedLabel =
    display && !Object.hasOwn(display, "default_language") && typeof display.name === "string" && display.name.trim().length > 0 &&
    (await read(FIXTURE.stream))?.consent_time_field === FIXTURE.timeField
      ? { member: "display.name", text: display.name }
      : undefined;

  return {
    ...(compoundResource && { compoundResource }),
    ...(temporalSortDeclarations && { temporalSortDeclarations }),
    ...(untaggedLabel && { untaggedLabel }),
  };
}
