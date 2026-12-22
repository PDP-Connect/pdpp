// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the product's own owner read of a stream's metadata says about the suite's fixture source, for the declaration
// fixtures and controls the authorization cases ask for (`compoundResource`, `temporalSortDeclarations`, `untaggedLabel`,
// and the controls `declareEmptyRequiredFloor`, `declareFieldsOnlySelection` and `declareNullableConsentTime`). The empty-floor
// stream is declared with a key field and no required field, as the signed pass at the same product declared it; a product
// that refuses that declaration leaves the control reading metadata that is not as declared, and the case names it.
//
// The suite declared these streams itself when it seeded the source (seed/selection-seed.ts), so none of this changes the
// product. Each member is given only when the product's metadata answer shows the shape the case needs; a stream the
// product did not keep as declared, or a read it refused, leaves the member out, and the case that needs it stops naming it.
// Nothing here is the product's statement about itself: the suite reads and compares.

import { stop } from "../case-stop.ts";
import type { AuthorizationControls } from "../families/authorization.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, KIT_SELECTION_FIXTURE, SELECTION_FIXTURE as FIXTURE, TIME_FIELD_DECLARATIONS } from "../selection-fixture.ts";
import type { SelectionFixture } from "../selection-fixture.ts";

type Json = Record<string, unknown>;

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
const propertyOf = (metadata: Json | undefined, field: string) => object(object(object(metadata?.schema)?.properties)?.[field]);

/** A stream's metadata as the owner reads it (`GET {query base}/streams/{stream}`); undefined when not served as that stream's. */
export type StreamMetadataRead = (stream: string) => Promise<Json | undefined>;

export type DeclarationControls = Required<
  Pick<AuthorizationControls, "declareEmptyRequiredFloor" | "declareFieldsOnlySelection" | "declareNullableConsentTime" | "readRequiredFloors">
>;

export type DeclarationFacts = Pick<
  SelectionFixture,
  "budgetDateMeaning" | "compoundResource" | "instantTimeMeaning" | "readTwoStreamFloorDeclaration" | "statementDeclaration" | "temporalSortDeclarations" | "untaggedLabel"
>;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

/** Each named stream's primary key and `schema.required`, for the streams whose metadata the server serves. */
async function requiredFloors(read: StreamMetadataRead, names: readonly string[]) {
  const floors: { readonly name: string; readonly primaryKey: readonly string[]; readonly required: readonly string[] }[] = [];
  for (const name of names) {
    const metadata = await read(name);
    if (metadata !== undefined) floors.push({ name, primaryKey: strings(metadata.primary_key), required: strings(object(metadata.schema)?.required) });
  }
  return floors;
}

/** The controls for the declared streams that need no new declaration: each reads the stream back and refuses what is not as declared. */
export function declarationControls(read: StreamMetadataRead): DeclarationControls {
  return {
    readRequiredFloors: () => requiredFloors(read, [FIXTURE.stream, SEEDS.fieldFloor.stream]),
    declareEmptyRequiredFloor: async () => {
      const { stream, field } = KIT_SELECTION_FIXTURE.emptyFloor;
      const metadata = await read(stream);
      const required = object(metadata?.schema)?.required;
      if (Array.isArray(required) && required.length === 0 && propertyOf(metadata, field)?.type === "string") return { stream, field };
      throw stop.control("controls.declareEmptyRequiredFloor", "Owner metadata with an explicit empty schema.required and a selectable fixture field");
    },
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

  // The consent-time facts. The suite declared each field's meaning, and the statement stream's wider-content flag, in the
  // document it sent; Core's owner metadata serves neither, so the declaration stands for them. A product that retained
  // the time field as declared (its name and format) and shows nothing against the meaning or the flag has retained it; one
  // whose metadata shows another meaning or flag, or another time field, leaves the fact out and the case stops naming it.
  const timeFact = async (stream: string, format: "date" | "date-time") => {
    const wanted = TIME_FIELD_DECLARATIONS.get(stream);
    const row = (Array.isArray(declared.streams) ? declared.streams : []).map(object).find((entry) => entry?.name === stream);
    const sent = object(object(object(row?.display)?.fields)?.[wanted?.field ?? ""])?.meaning;
    if (!(wanted && row && sent === wanted.meaning && (wanted.mayExceed === undefined || row.consent_time_content_may_exceed === true))) return undefined;
    const metadata = await read(stream);
    if (metadata?.consent_time_field !== wanted.field || propertyOf(metadata, wanted.field)?.format !== format) return undefined;
    const shown = object(object(object(metadata.display)?.fields)?.[wanted.field]);
    if (shown !== undefined && Object.hasOwn(shown, "meaning") && shown.meaning !== wanted.meaning) return undefined;
    if (Object.hasOwn(metadata, "consent_time_content_may_exceed") && metadata.consent_time_content_may_exceed !== (wanted.mayExceed === true)) return undefined;
    return wanted;
  };
  const [statement, instant, budget] = await Promise.all([
    timeFact(SEEDS.period.stream, "date"),
    timeFact(FIXTURE.dateTime, "date-time"),
    timeFact(FIXTURE.stream, FIXTURE.timeFieldFormat),
  ]);

  // The two streams the field-floor case binds, as the product's owner metadata keeps them (primary key and schema.required),
  // The metadata serves no revision. The document label we sent is not the product-assigned snapshot revision.
  const floorStreams = await requiredFloors(read, [FIXTURE.stream, SEEDS.fieldFloor.stream]);
  const twoStreamFloors = floorStreams.length === 2 ? { source: FIXTURE.source, streams: floorStreams } : undefined;

  return {
    ...(twoStreamFloors && { readTwoStreamFloorDeclaration: () => Promise.resolve(twoStreamFloors) }),
    ...(statement && { statementDeclaration: { stream: SEEDS.period.stream, field: statement.field, format: "date", meaning: statement.meaning, contentMayExceed: true } }),
    ...(instant && { instantTimeMeaning: instant.meaning }),
    ...(budget && { budgetDateMeaning: budget.meaning }),
    ...(compoundResource && { compoundResource }),
    ...(temporalSortDeclarations && { temporalSortDeclarations }),
    ...(untaggedLabel && { untaggedLabel }),
  };
}
