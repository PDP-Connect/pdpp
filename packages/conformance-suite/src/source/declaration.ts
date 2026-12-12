// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createRequire } from "node:module";
import type { SourceDeclaration, SourceDeclarationStream } from "@pdpp/reference-contract/public/source";
import { SourceDeclarationSchema, validateSourceDeclarationSemantics } from "@pdpp/reference-contract/public/source";
import type { Ajv as AjvClass, Plugin, ValidateFunction } from "ajv";
import type { FormatsPluginOptions } from "ajv-formats";
import { parse } from "bcp-47";
import type { ConsentTimeFormat } from "./consent-time.ts";
import type { SourceDeclarationClause } from "./declaration-evidence.ts";

const requireCjs = createRequire(import.meta.url);
const Ajv2020 = requireCjs("ajv/dist/2020.js") as typeof AjvClass;
const addFormats = requireCjs("ajv-formats") as Plugin<FormatsPluginOptions>;

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const nonEmptyString = { type: "string", minLength: 1 };
const languageTag = { ...nonEmptyString, format: "bcp47" };
const localizedText = {
  anyOf: [
    nonEmptyString,
    { type: "object", minProperties: 1, propertyNames: languageTag, additionalProperties: nonEmptyString },
  ],
};

function isLanguageTag(tag: string): boolean {
  const language = parse(tag.toLowerCase(), { normalize: false });
  return (
    Boolean(language.language || language.irregular || language.regular || language.privateuse.length) &&
    new Set(language.variants).size === language.variants.length &&
    new Set(language.extensions.map(({ singleton }) => singleton)).size === language.extensions.length
  );
}

// Use the reference schema for the common wire shape, with a narrow overlay
// for the locked Core §5 fields that the checked-in reference shape predates.
const base = SourceDeclarationSchema.properties;
const stream = base.streams.items;
const preset = base.selection_presets.items;
const declarationSchema = {
  ...SourceDeclarationSchema,
  properties: {
    ...base,
    source: {
      ...base.source,
      properties: { ...base.source.properties, kind: nonEmptyString },
    },
    display: {
      ...base.display,
      properties: { name: localizedText, default_language: languageTag },
    },
    selection_presets: {
      ...base.selection_presets,
      items: {
        ...preset,
        properties: {
          ...preset.properties,
          label: localizedText,
          streams: {
            ...preset.properties.streams,
            items: {
              ...preset.properties.streams.items,
              oneOf: [{ required: ["fields"] }, { required: ["view"] }],
            },
          },
        },
      },
    },
    streams: {
      ...base.streams,
      items: {
        ...stream,
        properties: {
          ...stream.properties,
          consent_time_content_may_exceed: { type: "boolean" },
          description: localizedText,
          display: {
            ...stream.properties.display,
            properties: {
              label: localizedText,
              detail: localizedText,
              fields: {
                type: "object",
                additionalProperties: {
                  type: "object",
                  additionalProperties: false,
                  properties: { label: localizedText, meaning: localizedText },
                },
              },
            },
          },
          views: {
            ...stream.properties.views,
            items: {
              ...stream.properties.views.items,
              properties: { ...stream.properties.views.items.properties, label: localizedText },
            },
          },
        },
      },
    },
  },
};

type LocalizedText = string | Record<string, string>;
interface FieldDisplay {
  label?: LocalizedText;
  meaning?: LocalizedText;
}
type Stream = Omit<SourceDeclarationStream, "description" | "display" | "views"> & {
  description?: LocalizedText;
  display?: FieldDisplay & { detail?: LocalizedText; fields?: Record<string, FieldDisplay> };
  views?: Array<{ fields: string[]; id: string; label: LocalizedText }>;
};
type Declaration = Omit<SourceDeclaration, "display" | "selection_presets" | "source" | "streams"> & {
  display: { name: LocalizedText; default_language?: string };
  selection_presets?: Array<
    Omit<NonNullable<SourceDeclaration["selection_presets"]>[number], "label"> & {
      label: LocalizedText;
    }
  >;
  source: { kind: string; id: string };
  streams: Stream[];
};

export interface Issue {
  clauses?: readonly SourceDeclarationClause[];
  code: string;
  path: string;
}
interface CheckedStream {
  consentTime: { field: string; format: ConsentTimeFormat } | undefined;
  stream: Stream;
  validate: ValidateFunction;
}
export type DeclarationCheck =
  | {
      status: "pass";
      sourceId: string;
      declarationVersion: string;
      languageMapsPresent: boolean;
      consentTimePresent: boolean;
      streams: CheckedStream[];
    }
  | { status: "fail" | "not-tested"; issues: Issue[] };

const shapeAjv = new Ajv2020({ allErrors: true, logger: false, ownProperties: true, strict: false });
addFormats(shapeAjv);
shapeAjv.addFormat("bcp47", isLanguageTag);
const validateShape = shapeAjv.compile<Declaration>(declarationSchema);

function checkDisplay(
  text: LocalizedText | undefined,
  language: string | undefined,
  path: string,
  issues: Issue[]
): void {
  if (!isObject(text)) {
    return;
  }
  const keys = Object.keys(text).map((key) => key.toLowerCase());
  if (new Set(keys).size !== keys.length) {
    issues.push({ path, code: "duplicate-display-language", clauses: ["5.5-2"] });
  }
  if (language === undefined || !keys.includes(language)) {
    issues.push({
      path,
      code: "missing-default-display-language",
      clauses: language === undefined ? ["5.3-2", "5.5-6"] : ["5.5-6"],
    });
  }
}

function keyFieldIssues(member: Stream, properties: Record<string, unknown>, path: string, issues: Issue[]): void {
  const required: unknown[] = Array.isArray(member.schema.required) ? member.schema.required : [];
  if (required.some((field) => typeof field === "string" && !Object.hasOwn(properties, field))) {
    issues.push({ path: `${path}/schema/required`, code: "required-field-not-declared" });
  }
  for (const field of member.primary_key) {
    const property = Object.hasOwn(properties, field) ? properties[field] : undefined;
    const clauses: SourceDeclarationClause[] = [];
    if (!Object.hasOwn(properties, field)) {
      clauses.push("5.3-3");
    }
    if (!isObject(property) || property.type !== "string") {
      clauses.push("4.6-3");
    }
    if (!required.includes(field)) {
      clauses.push("4.6-4");
    }
    if (clauses.length > 0) {
      issues.push({ path: `${path}/primary_key`, code: "primary-key-must-be-required-string", clauses });
    }
  }
  if (member.cursor_field !== undefined && !Object.hasOwn(properties, member.cursor_field)) {
    issues.push({ path: `${path}/cursor_field`, code: "undeclared-cursor-field", clauses: ["5.3-3"] });
  }
}

/**
 * Which localizable display positions get the language-key rules (5.5-2, 5.5-6). `display.name` and field labels
 * always do. `all` also covers every other position Core Section 5 lists; the reference fixture can be told to skip
 * those so a conformance case has a defect that leaves them unchecked.
 */
export type LocalizedPositions = "all" | "name-and-field-labels";

export interface DeclarationCheckOptions {
  readonly localizedPositions?: LocalizedPositions;
}

function streamIssues(
  member: Stream,
  index: number,
  language: string | undefined,
  issues: Issue[],
  positions: LocalizedPositions
): void {
  const path = `/streams/${index}`;
  const properties = isObject(member.schema.properties) ? member.schema.properties : {};
  const checkEverywhere = positions === "all";
  keyFieldIssues(member, properties, path, issues);
  if (checkEverywhere) {
    checkDisplay(member.description, language, `${path}/description`, issues);
    checkDisplay(member.display?.label, language, `${path}/display/label`, issues);
    checkDisplay(member.display?.detail, language, `${path}/display/detail`, issues);
  }
  for (const [field, fieldDisplay] of Object.entries(member.display?.fields ?? {})) {
    if (!Object.hasOwn(properties, field)) {
      issues.push({ path: `${path}/display/fields`, code: "display-field-not-declared" });
    }
    checkDisplay(fieldDisplay.label, language, `${path}/display/fields/label`, issues);
    if (checkEverywhere) {
      checkDisplay(fieldDisplay.meaning, language, `${path}/display/fields/meaning`, issues);
    }
  }
  if (checkEverywhere) {
    for (const [viewIndex, view] of (member.views ?? []).entries()) {
      checkDisplay(view.label, language, `${path}/views/${viewIndex}/label`, issues);
    }
  }
}

// These keywords either declare the consent-time type/format or leave the
// field's possible values unchanged. Other constraints need more evidence.
const simpleConsentTimeKeywords = new Set([
  "type",
  "format",
  "$anchor",
  "$comment",
  "$defs",
  "$id",
  "definitions",
  "title",
  "description",
  "default",
  "deprecated",
  "examples",
  "readOnly",
  "writeOnly",
]);

function adjacentFieldSchemas(record: Record<string, unknown>, field: string): unknown[] | undefined {
  const matching: unknown[] = [];
  if (isObject(record.properties) && Object.hasOwn(record.properties, field)) {
    matching.push(record.properties[field]);
  }
  try {
    if (isObject(record.patternProperties)) {
      for (const [pattern, schema] of Object.entries(record.patternProperties)) {
        if (new RegExp(pattern, "u").test(field)) {
          matching.push(schema);
        }
      }
    }
  } catch {
    return;
  }
  // additionalProperties only looks at adjacent properties and patterns.
  // unevaluatedProperties can also depend on annotations from other applicators.
  if (matching.length > 0) {
    return matching;
  }
  if (record.additionalProperties !== undefined) {
    return [record.additionalProperties];
  }
  return record.unevaluatedProperties === undefined || record.unevaluatedProperties === true ? matching : undefined;
}

const unresolvedRecordConstraints = ["$ref", "$dynamicRef", "not", "const", "enum"];

function hasConditionalTimeConstraints(record: Record<string, unknown>, field: string): boolean {
  const branches = [
    ...(record.if === undefined ? [] : [record.if, record.then, record.else]),
    ...(Array.isArray(record.anyOf) ? record.anyOf : []),
    ...(Array.isArray(record.oneOf) ? record.oneOf : []),
    ...(isObject(record.dependentSchemas) ? Object.values(record.dependentSchemas) : []),
    ...(isObject(record.dependencies) ? Object.values(record.dependencies) : []),
  ];
  return branches.some(
    (branch) => branch === false || (isObject(branch) && !consentTimeSchemas(branch, field).next().done)
  );
}

// Project unconditional constraints from the record to the named property.
// Tests of other values (including property names) stay with record validation.
// An undefined entry marks an applicable constraint we cannot resolve.
function* consentTimeSchemas(
  record: Record<string, unknown>,
  field: string,
  withinStreamResource = true
): Generator<unknown> {
  if (
    unresolvedRecordConstraints.some((key) => Object.hasOwn(record, key)) ||
    hasConditionalTimeConstraints(record, field)
  ) {
    yield;
    return;
  }
  const matching = adjacentFieldSchemas(record, field);
  if (matching === undefined) {
    yield;
    return;
  }
  for (const schema of matching) {
    yield !withinStreamResource && isObject(schema) && Object.hasOwn(schema, "$ref") ? undefined : schema;
  }
  if (Array.isArray(record.allOf)) {
    for (const branch of record.allOf) {
      if (isObject(branch)) {
        yield* consentTimeSchemas(branch, field, withinStreamResource && !Object.hasOwn(branch, "$id"));
      } else if (branch === false) {
        yield;
      }
    }
  }
}

function resolveConsentTimeSchemas(candidates: Iterable<unknown>, resolveReference: (reference: string) => unknown) {
  const schemas: Record<string, unknown>[] = [];
  let hasReference = false;
  for (const property of candidates) {
    if (property === true) {
      continue;
    }
    if (!isObject(property)) {
      return;
    }
    const { $ref, ...siblings } = property;
    schemas.push(siblings);
    if ($ref !== undefined) {
      // Resolve one hop only, from a property in the stream's schema resource.
      const target = typeof $ref === "string" && siblings.$id === undefined ? resolveReference($ref) : undefined;
      if (!isObject(target)) {
        return;
      }
      hasReference = true;
      schemas.push(target);
    }
  }
  return { schemas, hasReference };
}

interface RecordSchemaInspection {
  readonly hasUnresolvedKeywords: (schema: Record<string, unknown>) => boolean;
  readonly resolveReference: (reference: string) => unknown;
}

function checkConsentTime(
  { consent_time_field: field, schema: record }: Stream,
  path: string,
  inspection: RecordSchemaInspection | undefined
) {
  if (field === undefined) {
    return { status: "pass", consentTime: undefined } as const;
  }
  const { properties } = record;
  const invalidType = {
    status: "fail",
    issue: { path, code: "invalid-consent-time-field", clauses: ["5.6-2"] },
  } as const;
  const invalidFormat = { ...invalidType, issue: { ...invalidType.issue, clauses: ["5.3-5", "5.6-2"] } } as const;
  if (!(isObject(properties) && Object.hasOwn(properties, field) && properties[field] !== false)) {
    return invalidFormat;
  }
  const unverified = { status: "not-tested", issue: { path, code: "unverified-consent-time-schema" } } as const;
  if (inspection === undefined) {
    return unverified;
  }
  const resolved = resolveConsentTimeSchemas(consentTimeSchemas(record, field), inspection.resolveReference);
  if (resolved === undefined || resolved.schemas.some(inspection.hasUnresolvedKeywords)) {
    return unverified;
  }
  const { schemas, hasReference } = resolved;

  const typeSets = schemas
    .map((schema) => schema.type)
    .filter((type) => type !== undefined)
    .map((type): unknown[] => (Array.isArray(type) ? type : [type]));
  const admits = (type: unknown) =>
    typeSets.every((types) => types.includes(type) || (type === "integer" && types.includes("number")));
  const contradictsConsentType =
    typeSets.length > 0 &&
    (!admits("string") || typeSets.flat().some((type) => type !== "string" && type !== "null" && admits(type)));

  // Competing format annotations cannot repair a contradiction in the types.
  const formats = new Set(schemas.map((schema) => schema.format).filter((value) => value !== undefined));
  if (formats.size > 1) {
    return contradictsConsentType ? invalidType : unverified;
  }
  const [format] = formats;
  if (format === undefined && hasReference) {
    return { status: "not-tested", issue: { path, code: "unverified-consent-time-format" } } as const;
  }
  if (format !== "date" && format !== "date-time") {
    return invalidFormat;
  }
  if (typeSets.length === 0) {
    return { status: "not-tested", issue: { path, code: "unverified-consent-time-type" } } as const;
  }
  return contradictsConsentType ? invalidType : ({ status: "pass", consentTime: { field, format } } as const);
}

// Visit schema-valued keywords. A property called "$ref", or a literal
// containing one in an example or const, is ordinary data.
function* schemaObjects(value: unknown): Generator<Record<string, unknown>> {
  if (!isObject(value)) {
    return;
  }
  yield value;
  for (const key of ["$defs", "definitions", "properties", "patternProperties", "dependentSchemas", "dependencies"]) {
    const map = value[key];
    if (isObject(map)) {
      for (const child of Object.values(map)) {
        yield* schemaObjects(child);
      }
    }
  }
  for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
    const schemas = value[key];
    if (Array.isArray(schemas)) {
      for (const child of schemas) {
        yield* schemaObjects(child);
      }
    }
  }
  for (const key of [
    "additionalProperties",
    "unevaluatedProperties",
    "propertyNames",
    "items",
    "unevaluatedItems",
    "contains",
    "not",
    "if",
    "then",
    "else",
  ]) {
    yield* schemaObjects(value[key]);
  }
}

// Only direct type constraints on the record and its allOf branches apply here.
function rootTypeExcludesObjects({ type, allOf }: Record<string, unknown>): boolean {
  return (
    (type !== undefined && !(Array.isArray(type) ? type.includes("object") : type === "object")) ||
    (Array.isArray(allOf) && allOf.some((branch) => isObject(branch) && rootTypeExcludesObjects(branch)))
  );
}

function checkRecordSchema(schema: Record<string, unknown>, path: string) {
  // Core uses the 2020-12 dialect, whose format vocabulary is annotation.
  // This Ajv instance is isolated per stream. Local IDs can repeat between streams.
  const ajv = new Ajv2020({ logger: false, ownProperties: true, strict: false, validateFormats: false });
  try {
    for (const node of schemaObjects(schema)) {
      for (const key of ["$ref", "$dynamicRef"]) {
        const reference = node[key];
        if (typeof reference === "string" && !reference.startsWith("#")) {
          return { status: "fail", issue: { path, code: "nonlocal-schema-reference" } } as const;
        }
      }
      // These Ajv extensions can change the meaning of a legal Core schema.
      if (Object.hasOwn(node, "nullable") || Object.hasOwn(node, "$async")) {
        return { status: "not-tested", issue: { path, code: "validator-specific-keyword" } } as const;
      }
    }
    if (!ajv.validateSchema(schema)) {
      return { status: "fail", issue: { path, code: "invalid-stream-metaschema" } } as const;
    }
    const validate = ajv.compile(schema);
    const id = typeof schema.$id === "string" ? schema.$id : "";
    const baseId = id.endsWith("#") ? id.slice(0, -1) : id;
    const resolveReference = (reference: string): unknown => {
      try {
        const fragment = decodeURIComponent(reference.slice(1));
        const resolved = ajv.getSchema(baseId + reference)?.schema;
        // Ajv can follow a reference-only target through to another schema.
        // Inspect the immediate target so intermediate annotations stay visible.
        if (!fragment.startsWith("/")) {
          const anchors = [...schemaObjects(schema)].filter((node) => node.$anchor === fragment);
          return anchors.length === 1 && anchors[0] === resolved ? resolved : undefined;
        }
        let target: unknown = schema;
        for (const part of fragment.slice(1).split("/")) {
          const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
          if (typeof target === "object" && target !== null && Object.hasOwn(target, key)) {
            target = (target as Record<string, unknown>)[key];
          } else {
            return undefined;
          }
        }
        return target === resolved && [...schemaObjects(schema)].some((node) => node === target) ? target : undefined;
      } catch {
        return undefined;
      }
    };
    const inspection: RecordSchemaInspection = {
      resolveReference,
      hasUnresolvedKeywords(property) {
        // JSON Schema 2020-12 §4.3.1 treats unknown keywords as annotations.
        // Keep known constraints and dialect changes outside this projection.
        return Object.keys(property).some(
          (key) => !simpleConsentTimeKeywords.has(key) && (key === "$schema" || typeof ajv.getKeyword(key) === "object")
        );
      },
    };
    if (rootTypeExcludesObjects(schema)) {
      return {
        status: "not-tested",
        issue: { path, code: "stream-schema-excludes-objects" },
        inspection,
      } as const;
    }
    return { status: "pass", validate, inspection } as const;
  } catch {
    // Compilation can fail on a schema this validator cannot evaluate, even
    // though the metaschema passed. Never fetch a missing schema.
    return { status: "not-tested", issue: { path, code: "stream-schema-cannot-be-evaluated" } } as const;
  }
}

function declarationIssues(value: Declaration, positions: LocalizedPositions): Issue[] {
  const language = value.display.default_language?.toLowerCase();
  const issues: Issue[] = [];
  checkDisplay(value.display.name, language, "/display/name", issues);

  // The existing validator does not read display text or provenance kind.
  // Apply only the Core rules here. Profile query semantics stay with profiles.
  const semantics = validateSourceDeclarationSemantics(value as SourceDeclaration);
  if (!semantics.ok) {
    for (const { code, path, reference } of semantics.failures) {
      if (
        code.endsWith(".nonlocal_schema_reference") ||
        code.endsWith(".invalid_query_field_type") ||
        path.includes("/query/search") ||
        path.includes("/query/aggregations") ||
        (code.endsWith(".unknown_schema_field") && path.startsWith("/selection_presets/") && reference === "*")
      ) {
        continue;
      }
      issues.push({ code, path });
    }
  }
  for (const [index, presetSelection] of (value.selection_presets ?? []).entries()) {
    if (positions === "all") {
      checkDisplay(presetSelection.label, language, `/selection_presets/${index}/label`, issues);
    }
    for (const [streamIndex, selection] of presetSelection.streams.entries()) {
      if (selection.fields?.includes("*") && selection.fields.length !== 1) {
        issues.push({
          path: `/selection_presets/${index}/streams/${streamIndex}/fields`,
          code: "mixed-wildcard-fields",
        });
      }
    }
  }
  for (const [index, member] of value.streams.entries()) {
    streamIssues(member, index, language, issues, positions);
  }
  return issues;
}

export function checkDeclaration(value: unknown, options: DeclarationCheckOptions = {}): DeclarationCheck {
  if (!validateShape(value)) {
    return {
      status: "fail",
      issues: (validateShape.errors ?? []).map(({ instancePath, keyword, schemaPath }) => ({
        path: instancePath,
        code: keyword,
        ...(keyword === "propertyNames" && schemaPath.includes("/anyOf/1/propertyNames")
          ? { clauses: ["5.5-1" as const] }
          : {}),
        ...(schemaPath.includes("/anyOf/1/") &&
        (keyword === "minProperties" || schemaPath.includes("/additionalProperties/"))
          ? { clauses: ["5.5-3" as const] }
          : {}),
      })),
    };
  }
  const issues = declarationIssues(value, options.localizedPositions ?? "all");
  const streams: CheckedStream[] = [];
  const untested: Issue[] = [];
  if (!base.source.properties.kind.enum.includes(value.source.kind)) {
    untested.push({ path: "/source/kind", code: "unsupported-source-kind" });
  }
  for (const [index, member] of value.streams.entries()) {
    const schema = checkRecordSchema(member.schema, `/streams/${index}/schema`);
    const time = checkConsentTime(member, `/streams/${index}/consent_time_field`, schema.inspection);
    for (const check of [time, schema]) {
      if (check.status === "fail") {
        issues.push(check.issue);
      } else if (check.status === "not-tested") {
        untested.push(check.issue);
      }
    }
    if (schema.status === "pass" && time.status === "pass") {
      streams.push({ stream: member, validate: schema.validate, consentTime: time.consentTime });
    }
  }
  if (issues.length) {
    return { status: "fail", issues: [...issues, ...untested] };
  }
  return untested.length
    ? { status: "not-tested", issues: untested }
    : {
        status: "pass",
        sourceId: value.source.id,
        declarationVersion: value.declaration_version,
        languageMapsPresent: [
          value.display.name,
          ...(value.selection_presets ?? []).map(({ label }) => label),
          ...value.streams.flatMap((entry) => [
            entry.description,
            entry.display?.label,
            entry.display?.detail,
            ...Object.values(entry.display?.fields ?? {}).flatMap((field) => [field.label, field.meaning]),
            ...(entry.views ?? []).map(({ label }) => label),
          ]),
        ].some(isObject),
        consentTimePresent: value.streams.some(({ consent_time_field }) => consent_time_field !== undefined),
        streams,
      };
}
