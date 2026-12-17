// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationControls, SelectionFixture } from "@pdpp/conformance-suite";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE as FIXTURE, stop } from "@pdpp/conformance-suite";
import { temporalSortDeclarations } from "./vana-ps-b3.ts";
import {
  VANA_SELECTION_EMPTY_FLOOR,
  VANA_SELECTION_FIELDS_ONLY,
  VANA_SELECTION_NULLABLE_TIME,
} from "./vana-ps-selection.ts";

type Json = Record<string, unknown>;
type DeclarationControls = Required<
  Pick<AuthorizationControls, "declareEmptyRequiredFloor" | "declareFieldsOnlySelection" | "declareNullableConsentTime">
>;
type DeclarationFacts = Pick<
  SelectionFixture,
  | "statementDeclaration"
  | "instantTimeMeaning"
  | "budgetDateMeaning"
  | "compoundResource"
  | "untaggedLabel"
  | "temporalSortDeclarations"
>;
interface DeclarationReadConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** Issues the ordinary owner credential for the fixture source, not for the deployment's product source. */
  readonly ownerBearer: (source: string) => Promise<string>;
  /** Only the launcher's own synthetic declaration, paired with the version returned by owner review. */
  readonly readBootDeclaration?: () => unknown;
  readonly observedRevision?: () => string | undefined;
  /** True while the product's current revision is one the kit published with the boot content and the product acknowledged. */
  readonly holdsBootContent?: () => boolean;
}

function object(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

const valueFor = (metadata: Json | undefined, field: string) => object(object(object(metadata?.schema)?.properties)?.[field]);
const formatFor = (metadata: Json | undefined, field: string) => valueFor(metadata, field)?.format;
const displayField = (metadata: Json | undefined, field: string) =>
  object(object(object(metadata?.display)?.fields)?.[field]);
const meaningFor = (metadata: Json | undefined, field: string): string | undefined => {
  const value = displayField(metadata, field)?.meaning;
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
};

function readBootDeclaration(config: DeclarationReadConfig): Json | undefined {
  if (config.observedRevision?.() !== FIXTURE.revision && config.holdsBootContent?.() !== true) return undefined;
  try {
    const declaration = object(config.readBootDeclaration?.());
    const source = object(declaration?.source);
    return source?.kind === "connector" && source.id === FIXTURE.source &&
      declaration?.declaration_version === FIXTURE.revision ? declaration : undefined;
  } catch {
    return undefined;
  }
}

function bootStream(declaration: Json | undefined, name: string): Json | undefined {
  const streams = declaration?.streams;
  if (!Array.isArray(streams)) return undefined;
  const matches = streams.map(object).filter((stream) => stream?.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function isFlatDisplay(display: unknown, withFields = false): boolean {
  const value = object(display);
  if (!value) return false;
  return Object.entries(value).every(([key, member]) => {
    if (withFields && key === "fields") {
      const fields = object(member);
      return fields !== undefined && Object.values(fields).every((field) => {
        const row = object(field);
        return row !== undefined && Object.values(row).every((text) => typeof text === "string");
      });
    }
    return typeof member === "string";
  });
}

function hasOnlyFlatLabels(declaration: Json): boolean {
  const streams = declaration.streams;
  const presets = declaration.selection_presets;
  const flatRows = (value: unknown) => value === undefined ||
    (Array.isArray(value) && value.every((row) => typeof object(row)?.label === "string"));
  return isFlatDisplay(declaration.display) && flatRows(presets) && Array.isArray(streams) &&
    streams.every((row) => {
      const stream = object(row);
      return stream !== undefined && isFlatDisplay(stream.display, true) && flatRows(stream.views);
    });
}

function tiedMeaning(metadata: Json, boot: Json | undefined, field: string): string | undefined {
  // Don't replace explicit contradictory owner evidence with the boot fixture's wording.
  const present = displayField(metadata, field);
  if (present && Object.hasOwn(present, "meaning")) return meaningFor(metadata, field);
  return meaningFor(boot, field);
}

/**
 * These are boot fixtures, not operations that create streams. The Resource Server loads its stream registry at boot;
 * the declaration admission POST replaces a source's current version and cannot arrange these cases piecemeal.
 */
export function vanaDeclarationBindings(config: DeclarationReadConfig): {
  readonly controls: DeclarationControls;
  readonly selectionFacts: () => Promise<DeclarationFacts>;
} {
  const read = async (stream: string): Promise<Json | undefined> => {
    try {
      const bearer = await config.ownerBearer(FIXTURE.source);
      const response = await config.http(`${config.baseUrl}/v1/streams/${encodeURIComponent(stream)}`, {
        method: "GET",
        headers: { authorization: `Bearer ${bearer}` },
        redirect: "error",
      });
      if (response.status !== 200) return undefined;
      const value = object(await response.json());
      return value?.object === "stream_metadata" && value.name === stream ? value : undefined;
    } catch {
      // This is setup evidence. A failed read cannot establish any declaration shape or vote on the product.
      return undefined;
    }
  };

  const controls: DeclarationControls = {
    declareEmptyRequiredFloor: async () => {
      const stream = VANA_SELECTION_EMPTY_FLOOR;
      const field = FIXTURE.minimum;
      const metadata = await read(stream);
      const required = object(metadata?.schema)?.required;
      if (Array.isArray(required) && required.length === 0 && valueFor(metadata, field)?.type === "string") {
        return { stream, field };
      }
      throw stop.control("controls.declareEmptyRequiredFloor", "Owner metadata with an explicit empty schema.required and a selectable fixture field");
    },
    declareFieldsOnlySelection: async () => {
      const stream = VANA_SELECTION_FIELDS_ONLY;
      const field = FIXTURE.minimum;
      const metadata = await read(stream);
      const selection = object(metadata?.selection);
      if (selection?.fields === true && selection.resources === false && valueFor(metadata, field)?.type === "string") {
        return { stream, field };
      }
      throw stop.control("controls.declareFieldsOnlySelection", "Owner metadata with selection.fields true, selection.resources false, and a selectable fixture field");
    },
    declareNullableConsentTime: async () => {
      const { stream, field } = VANA_SELECTION_NULLABLE_TIME;
      const metadata = await read(stream);
      const shape = valueFor(metadata, field);
      const type = shape?.type;
      const format = shape?.format;
      return metadata?.consent_time_field === field &&
        Array.isArray(type) && type.length === 2 && type.includes("string") && type.includes("null") &&
        (format === "date" || format === "date-time")
        ? { stream, field, schema: { type, format } }
        : null;
    },
  };

  let facts: Promise<DeclarationFacts> | undefined;
  const selectionFacts = () => (facts ??= Promise.all([
    read(SEEDS.period.stream), read(FIXTURE.dateTime), read(FIXTURE.stream), read(SEEDS.compound.stream),
    temporalSortDeclarations(read),
  ]).then(([statement, instant, main, compound, temporal]) => {
    const boot = readBootDeclaration(config);
    const bootStatement = bootStream(boot, SEEDS.period.stream);
    const bootInstant = bootStream(boot, FIXTURE.dateTime);
    const bootMain = bootStream(boot, FIXTURE.stream);
    const statementMeaning = statement && tiedMeaning(statement, bootStatement, SEEDS.period.field);
    const contentMayExceed = statement && Object.hasOwn(statement, "consent_time_content_may_exceed")
      ? statement.consent_time_content_may_exceed
      : bootStatement?.consent_time_content_may_exceed;
    const statementDeclaration = statement?.consent_time_field === SEEDS.period.field &&
      formatFor(statement, SEEDS.period.field) === "date" && contentMayExceed === true && statementMeaning
      ? { stream: SEEDS.period.stream, field: SEEDS.period.field, format: "date", meaning: statementMeaning, contentMayExceed: true }
      : undefined;
    const instantTimeMeaning = instant?.consent_time_field === FIXTURE.instantField &&
      formatFor(instant, FIXTURE.instantField) === "date-time" ? tiedMeaning(instant, bootInstant, FIXTURE.instantField) : undefined;

    const budgetStream = main?.consent_time_field === FIXTURE.timeField && formatFor(main, FIXTURE.timeField) === "date";
    const mainFieldDisplay = displayField(main, FIXTURE.timeField);
    const mainMeaning = main && tiedMeaning(main, bootMain, FIXTURE.timeField);
    // Neither omission nor an empty projected display map proves the source declared no meaning.
    const bootMeaningAbsence = bootMain?.consent_time_field === FIXTURE.timeField &&
      formatFor(bootMain, FIXTURE.timeField) === "date" &&
      !Object.hasOwn(displayField(bootMain, FIXTURE.timeField) ?? {}, "meaning");
    const budgetDateMeaning = budgetStream
      ? mainMeaning ?? (!Object.hasOwn(mainFieldDisplay ?? {}, "meaning") && bootMeaningAbsence ? null : undefined)
      : undefined;
    // The owner stream envelope does not establish how the source title was tagged. Read the exact
    // launch input only after owner review confirms its revision; don't supply a rendered-label observation.
    const sourceDisplay = object(boot?.display);
    const untaggedLabel = budgetStream && boot && hasOnlyFlatLabels(boot) && sourceDisplay &&
      !Object.hasOwn(sourceDisplay, "default_language") &&
      typeof sourceDisplay.name === "string" && sourceDisplay.name.trim().length > 0
      ? { member: "display.name", text: sourceDisplay.name }
      : undefined;
    const key = compound?.primary_key;
    const compoundResource = Array.isArray(key) && key.length === SEEDS.compound.key.length &&
      SEEDS.compound.key.every((field, i) => key[i] === field && valueFor(compound, field)?.type === "string") &&
      object(compound?.selection)?.resources === true
      ? { stream: SEEDS.compound.stream, key: [...SEEDS.compound.key], components: [...SEEDS.compound.components] }
      : undefined;

    return {
      ...(statementDeclaration === undefined ? {} : { statementDeclaration }),
      ...(instantTimeMeaning === undefined ? {} : { instantTimeMeaning }),
      ...(budgetDateMeaning === undefined ? {} : { budgetDateMeaning }),
      ...(compoundResource === undefined ? {} : { compoundResource }),
      ...(untaggedLabel === undefined ? {} : { untaggedLabel }),
      ...(temporal === undefined ? {} : { temporalSortDeclarations: temporal }),
    };
  }));

  return { controls, selectionFacts };
}
