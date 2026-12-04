// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";

export const DATA_ACCESS = "https://pdpp.dev/data-access";
export const LIFECYCLE_RECOVERY = "https://pdpp.dev/grant-lifecycle";
export const DEFAULT_SOURCE = "https://fixture.invalid/source";

const PURPOSES = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map((p) => `https://pdpp.dev/purpose/${p}`)
);
const URI = /^[A-Za-z][A-Za-z\d+.-]*:[^\s]+$/u;
const POSITIVE_DAYS = /^P0*[1-9]\d*D$/u;
const TOP_LEVEL_FIELD = /^[^.[\]*]+$/u;

export type Detail = Readonly<Record<string, unknown>>;
export type Disposition = "keep" | "delete";
type TimeType = "date" | "date-time";
export interface TimeRange {
  readonly since?: string;
  readonly until?: string;
}

export interface FixtureStreamGrant {
  readonly fields: readonly string[];
  readonly instance_ids: readonly string[];
  readonly name: string;
  readonly required_fields: readonly string[];
  readonly resources?: readonly string[];
  readonly sort_field?: string;
  readonly time_constraint?: TimeRange & { readonly field: string; readonly type: TimeType };
}

export interface FixtureGrant {
  readonly access_mode: "continuous" | "single_use";
  readonly client: { readonly client_id: string };
  readonly expires_at?: string;
  readonly grant_id: string;
  readonly issued_at: string;
  readonly purpose_code: string;
  readonly purpose_description?: string;
  readonly retention?: { readonly max_duration: string; readonly on_expiry: "delete" | "anonymize" };
  readonly selection_preset?: string;
  readonly source: { readonly id: string; readonly kind: "connector" | "provider_native" };
  readonly source_declaration: { readonly version: string };
  readonly streams: readonly FixtureStreamGrant[];
  readonly subject: { readonly id: string };
  readonly version: "0.1.0";
}

/** Retained synthetic declaration used to resolve requests and freeze the grant. */
export interface ClientFixtureSource {
  readonly id: string;
  readonly kind: FixtureGrant["source"]["kind"];
  readonly presets?: Readonly<Record<string, readonly Detail[]>>;
  readonly streams: readonly ClientFixtureStream[];
  readonly version: string;
}

export interface ClientFixtureStream {
  readonly consentTime?: { readonly field: string; readonly type: TimeType };
  readonly cursorField?: string;
  /** The synthetic default stream resolves opaque view IDs to this field set. */
  readonly defaultViewFields?: readonly string[];
  readonly fields: readonly string[];
  readonly instanceIds: readonly string[];
  readonly name: string;
  /** The canonical key uses one string by default. Compound keys use these fields in order. */
  readonly primaryKey?: readonly string[];
  readonly requiredFields: readonly string[];
  /** Direct record data fields that carry Core resource_ref values. */
  readonly resourceRefFields?: readonly string[];
  readonly views?: Readonly<Record<string, readonly string[]>>;
}

export const DEFAULT_SOURCES: readonly ClientFixtureSource[] = [
  {
    id: DEFAULT_SOURCE,
    kind: "connector",
    version: "1",
    streams: [
      {
        name: "fixture_stream",
        fields: ["id", "title", "blob_ref", "created_at"],
        requiredFields: ["id"],
        instanceIds: ["instance-a"],
        consentTime: { field: "created_at", type: "date-time" },
        cursorField: "created_at",
        defaultViewFields: ["id", "title"],
      },
    ],
    presets: { basic: [{ name: "fixture_stream", fields: ["id", "title"] }] },
  },
];

export interface ClientFixtureOwnerChoice {
  readonly fields?: readonly string[];
  readonly instanceIds?: readonly string[];
  readonly resources?: readonly string[];
  readonly timeRange?: TimeRange;
}

export interface ClientFixtureApproval {
  /** Per-stream choice after resolution. null declines the stream. */
  readonly chooseStream?: (detail: Detail, stream: FixtureStreamGrant) => ClientFixtureOwnerChoice | null | undefined;
  /** Deny the entire authorization, including a lifecycle recovery request. */
  readonly deny?: boolean;
  /** Optional grant expiry, applied at issuance. */
  readonly expiresAt?: string;
}

export function object(value: unknown): Detail | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Detail) : undefined;
}

function hasOnly(value: Detail, allowed: readonly string[]): boolean {
  return Object.keys(value).every((field) => allowed.includes(field));
}

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

export function distinctStrings(value: unknown): value is string[] {
  return strings(value) && value.length > 0 && value.every(nonempty) && new Set(value).size === value.length;
}

function subset(values: readonly string[], ceiling: readonly string[]): boolean {
  return values.every((value) => ceiling.includes(value));
}

function parseRange(raw: unknown, type: TimeType | undefined, both = false): TimeRange | undefined {
  const range = object(raw);
  if (!(type && range && hasOnly(range, ["since", "until"]))) {
    return;
  }
  const { since, until } = range;
  if (
    (since === undefined && until === undefined) ||
    (both && (since === undefined || until === undefined)) ||
    (since !== undefined && !isConsentTimeValue(since, type)) ||
    (until !== undefined && !isConsentTimeValue(until, type)) ||
    (since !== undefined && until !== undefined && (compareConsentTimes(since, until, type) ?? 0) >= 0)
  ) {
    return;
  }
  return range as TimeRange;
}

function containsRange(outer: TimeRange, inner: TimeRange, type: TimeType): boolean {
  return (
    (outer.since === undefined ||
      (inner.since !== undefined && (compareConsentTimes(outer.since, inner.since, type) ?? 1) <= 0)) &&
    (outer.until === undefined ||
      (inner.until !== undefined && (compareConsentTimes(inner.until, outer.until, type) ?? 1) <= 0))
  );
}

interface CandidateStream {
  readonly consentTime: ClientFixtureStream["consentTime"];
  readonly eligibleInstances: readonly string[];
  readonly grant: FixtureStreamGrant;
  readonly minimumFields: readonly string[];
  readonly minimumTime: TimeRange | undefined;
  readonly ownerMustChooseInstance: boolean;
  readonly primaryKeyArity: number;
  readonly required: boolean;
}

function readMinimum(
  raw: unknown,
  fields: readonly string[],
  range: TimeRange,
  type?: TimeType
): { fields: readonly string[]; time?: TimeRange } | undefined {
  if (raw === undefined) {
    return { fields: [] };
  }
  const minimum = object(raw);
  if (!(minimum && Object.keys(minimum).length && hasOnly(minimum, ["fields", "time_range"]))) {
    return;
  }
  const minima = minimum.fields ?? [];
  if (minimum.fields !== undefined && !(distinctStrings(minima) && subset(minima, fields))) {
    return;
  }
  const time = minimum.time_range === undefined ? undefined : parseRange(minimum.time_range, type, true);
  if (minimum.time_range !== undefined && !(time && type && containsRange(range, time, type))) {
    return;
  }
  return { fields: minima as readonly string[], ...(time ? { time } : {}) };
}

function resolveFields(request: Detail, stream: ClientFixtureStream): readonly string[] | undefined {
  const { fields, view } = request;
  if (fields !== undefined && view === undefined && distinctStrings(fields)) {
    if (fields.length === 1 && fields[0] === "*") {
      return stream.fields;
    }
    return fields.every((field) => TOP_LEVEL_FIELD.test(field)) && subset(fields, stream.fields) ? fields : undefined;
  }
  if (fields === undefined && nonempty(view)) {
    return stream.views && Object.hasOwn(stream.views, view) ? stream.views[view] : stream.defaultViewFields;
  }
  return undefined;
}

function canonicalResource(id: string, arity: number) {
  if (arity === 1) {
    return id.length > 0;
  }
  try {
    const value: unknown = JSON.parse(id);
    return strings(value) && value.length === arity && value.every(nonempty) && JSON.stringify(value) === id;
  } catch {
    return false;
  }
}

function resolveInstances(request: Detail, stream: ClientFixtureStream): readonly string[] | undefined {
  const { instance_ids: ids, resources } = request;
  if (
    resources !== undefined &&
    (!strings(resources) ||
      (Array.isArray(ids) && ids.length > 1) ||
      !resources.every((id) => canonicalResource(id, stream.primaryKey?.length ?? 1)))
  ) {
    return;
  }
  if (ids !== undefined) {
    return distinctStrings(ids) && subset(ids, stream.instanceIds) ? ids : undefined;
  }
  return stream.instanceIds.length ? stream.instanceIds : undefined;
}

function resolveStream(request: Detail, stream: ClientFixtureStream): CandidateStream | undefined {
  if (
    !hasOnly(request, ["name", "fields", "view", "necessity", "instance_ids", "resources", "time_range", "minimum"]) ||
    (request.necessity !== undefined && request.necessity !== "optional" && request.necessity !== "required")
  ) {
    return;
  }
  const requestedFields = resolveFields(request, stream);
  if (!requestedFields) {
    return;
  }
  const fields = [...new Set([...stream.requiredFields, ...requestedFields])];
  const instances = resolveInstances(request, stream);
  if (!instances) {
    return;
  }
  const resources = strings(request.resources) ? request.resources : undefined;
  const range = request.time_range === undefined ? undefined : parseRange(request.time_range, stream.consentTime?.type);
  if (request.time_range !== undefined && !range) {
    return;
  }
  const minimum = readMinimum(request.minimum, fields, range ?? {}, stream.consentTime?.type);
  if (!minimum) {
    return;
  }
  return {
    eligibleInstances: instances,
    primaryKeyArity: stream.primaryKey?.length ?? 1,
    ownerMustChooseInstance: request.instance_ids === undefined && stream.instanceIds.length > 1,
    required: request.necessity === "required",
    minimumFields: minimum.fields,
    minimumTime: minimum.time,
    consentTime: stream.consentTime,
    grant: {
      name: stream.name,
      fields,
      required_fields: stream.requiredFields,
      instance_ids: request.instance_ids === undefined ? instances.slice(0, 1) : instances,
      ...(resources === undefined ? {} : { resources }),
      ...(stream.cursorField && fields.includes(stream.cursorField) ? { sort_field: stream.cursorField } : {}),
      ...(range && stream.consentTime ? { time_constraint: { ...stream.consentTime, ...range } } : {}),
    },
  };
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: owner choices must preserve each independent bound.
function narrowStream(candidate: CandidateStream, choice: ClientFixtureOwnerChoice): FixtureStreamGrant | undefined {
  const { grant, eligibleInstances, minimumFields, minimumTime, consentTime } = candidate;
  const fields = choice.fields ?? grant.fields;
  const instances = choice.instanceIds ?? grant.instance_ids;
  const resources = choice.resources ?? grant.resources;
  const range =
    choice.timeRange === undefined ? grant.time_constraint : parseRange(choice.timeRange, consentTime?.type);
  if ((candidate.ownerMustChooseInstance && choice.instanceIds === undefined) || (choice.timeRange && !range)) {
    return;
  }
  if (
    !(
      distinctStrings(fields) &&
      subset(fields, grant.fields) &&
      subset([...grant.required_fields, ...minimumFields], fields) &&
      distinctStrings(instances) &&
      subset(instances, eligibleInstances)
    ) ||
    (choice.instanceIds !== undefined && grant.instance_ids.length === 1 && instances.length !== 1) ||
    (resources !== undefined &&
      (instances.length !== 1 ||
        (grant.resources && !subset(resources, grant.resources)) ||
        !resources.every((id) => canonicalResource(id, candidate.primaryKeyArity)))) ||
    (consentTime && range && !containsRange(grant.time_constraint ?? {}, range, consentTime.type)) ||
    (minimumTime && consentTime && !containsRange(range ?? {}, minimumTime, consentTime.type))
  ) {
    return;
  }
  const { sort_field: sort, ...rest } = grant;
  return {
    ...rest,
    fields,
    instance_ids: instances,
    ...(resources === undefined ? {} : { resources }),
    ...(range && consentTime ? { time_constraint: { ...consentTime, ...range } } : {}),
    ...(sort && fields.includes(sort) ? { sort_field: sort } : {}),
  };
}

type GrantTerms = Omit<
  FixtureGrant,
  "version" | "grant_id" | "issued_at" | "expires_at" | "subject" | "client" | "streams"
>;
export interface ResolvedDetail {
  readonly requested: Detail;
  readonly streams: readonly CandidateStream[];
  readonly terms: GrantTerms;
}

function readRetention(raw: unknown): FixtureGrant["retention"] {
  const value = object(raw);
  if (
    value &&
    hasOnly(value, ["max_duration", "on_expiry"]) &&
    typeof value.max_duration === "string" &&
    POSITIVE_DAYS.test(value.max_duration) &&
    (value.on_expiry === "delete" || value.on_expiry === "anonymize")
  ) {
    return { max_duration: value.max_duration, on_expiry: value.on_expiry };
  }
  return undefined;
}

function acceptsDetail(detail: Detail): boolean {
  const { source, purpose_code: purpose, purpose_description: description, client_claims: claims } = detail;
  const binding = object(source);
  const claimObject = object(claims);
  return (
    detail.type === DATA_ACCESS &&
    hasOnly(detail, [
      "type",
      "source",
      "purpose_code",
      "purpose_description",
      "access_mode",
      "processing_permissions",
      "retention",
      "streams",
      "selection_preset",
      "client_claims",
    ]) &&
    !!(binding && hasOnly(binding, ["id"]) && typeof binding.id === "string" && URI.test(binding.id)) &&
    typeof purpose === "string" &&
    URI.test(purpose) &&
    (description === undefined || typeof description === "string") &&
    (PURPOSES.has(purpose) || (typeof description === "string" && description.trim().length > 0)) &&
    (detail.access_mode === "continuous" || detail.access_mode === "single_use") &&
    (detail.processing_permissions === undefined ||
      (Array.isArray(detail.processing_permissions) && detail.processing_permissions.length === 0)) &&
    (claims === undefined ||
      !!(
        claimObject &&
        hasOnly(claimObject, ["commitments"]) &&
        (claimObject.commitments === undefined || strings(claimObject.commitments))
      ))
  );
}

function expandStreams(detail: Detail, source: ClientFixtureSource): readonly Detail[] | undefined {
  const preset = detail.selection_preset;
  if (preset !== undefined && !(nonempty(preset) && detail.streams === undefined)) {
    return;
  }
  const requests: unknown = nonempty(preset)
    ? source.presets && Object.hasOwn(source.presets, preset) && source.presets[preset]
    : detail.streams;
  if (!(Array.isArray(requests) && requests.length && requests.every((r) => object(r) && nonempty(r.name)))) {
    return;
  }
  if (requests[0].name === "*" && requests.length === 1) {
    return source.streams.map((stream) => ({ ...requests[0], name: stream.name }));
  }
  const names = requests.map((r) => r.name);
  return new Set(names).size === names.length && !names.includes("*") ? requests : undefined;
}

export function resolveDetail(detail: Detail, sources: readonly ClientFixtureSource[]): ResolvedDetail | undefined {
  if (!acceptsDetail(detail)) {
    return;
  }
  const source = sources.find((row) => row.id === object(detail.source)?.id);
  const requests = source && expandStreams(detail, source);
  const retention = readRetention(detail.retention);
  if (!(source && requests?.length) || (detail.retention !== undefined && !retention)) {
    return;
  }
  const streams: CandidateStream[] = [];
  for (const request of requests) {
    const stream = source.streams.find((row) => row.name === request.name);
    const resolved = stream && resolveStream(request, stream);
    if (!resolved) {
      return;
    }
    streams.push(resolved);
  }
  return {
    requested: detail,
    terms: {
      source: { id: source.id, kind: source.kind },
      source_declaration: { version: source.version },
      purpose_code: detail.purpose_code as string,
      access_mode: detail.access_mode as FixtureGrant["access_mode"],
      ...(typeof detail.purpose_description === "string" ? { purpose_description: detail.purpose_description } : {}),
      ...(typeof detail.selection_preset === "string" ? { selection_preset: detail.selection_preset } : {}),
      ...(retention ? { retention } : {}),
    },
    streams,
  };
}

export function approveDetail(
  detail: ResolvedDetail,
  approval: ClientFixtureApproval
): (GrantTerms & { readonly streams: readonly FixtureStreamGrant[] }) | undefined {
  const streams: FixtureStreamGrant[] = [];
  for (const candidate of detail.streams) {
    const choice = approval.chooseStream?.(structuredClone(detail.requested), structuredClone(candidate.grant));
    const narrowed = choice === null ? undefined : narrowStream(candidate, choice ?? {});
    if (narrowed) {
      streams.push(narrowed);
    } else if (candidate.required) {
      return;
    }
  }
  return streams.length ? { ...detail.terms, streams } : undefined;
}
