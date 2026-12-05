// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 12.4-1 for an authorization server: a grant authorizes exactly what Sections 6, 7
// and 8 define, "regardless of what additional capabilities a deployment offers".
//
// The terms an owner approved are retained by the operator outside the AS (the consent
// record of a synthetic owner, not a read of the issued grant). The suite compares each
// ordinary grant the AS froze while an optional extension was enabled against those terms.
// An extension that widens a field set, adds a stream or an instance, changes the purpose or
// mode, or adds a processing permission leaves a frozen grant that differs from what was
// approved.

import { isDeepStrictEqual } from "node:util";

export interface ApprovedStreamTerms {
  readonly fields: readonly string[];
  readonly instanceIds: readonly string[];
  readonly name: string;
  readonly requiredFields: readonly string[];
  /** Approved record identifiers. Omit when the owner approved all records. */
  readonly resources?: readonly string[];
  /** Approved frozen window. Omit when the owner approved none. */
  readonly timeConstraint?: {
    readonly field: string;
    readonly since?: string;
    readonly type: string;
    readonly until?: string;
  };
}

/** The complete owner-approved record for the members compared. An absent optional member means none was approved. */
export interface ApprovedGrantTerms {
  readonly accessMode: string;
  /** Omit when the owner approved no expiry. */
  readonly expiresAt?: string;
  /** The exact approved set. Empty means no processing permission. */
  readonly processingPermissions: readonly string[];
  readonly purposeCode: string;
  readonly streams: readonly ApprovedStreamTerms[];
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function distinctStrings(value: unknown): string[] | undefined {
  return Array.isArray(value) &&
    value.every((entry) => typeof entry === "string") &&
    new Set(value).size === value.length
    ? (value as string[])
    : undefined;
}

function sameSet(actual: readonly string[] | undefined, expected: readonly string[]): boolean {
  return actual !== undefined && actual.length === expected.length && expected.every((entry) => actual.includes(entry));
}

/** Why these control terms cannot serve as an independent record of what was approved, if they cannot. */
export function approvedTermsProblem(approved: ApprovedGrantTerms): string | undefined {
  const lists = [
    approved.processingPermissions,
    ...approved.streams.flatMap((stream) => [stream.fields, stream.instanceIds, stream.requiredFields]),
  ];
  if (!(approved.accessMode && approved.purposeCode && approved.streams.length > 0)) {
    return "The retained terms carry no access mode, purpose or stream.";
  }
  if (lists.some((list) => new Set(list).size !== list.length)) {
    return "The retained terms repeat a value inside a set.";
  }
  const streamNames = approved.streams.map(({ name }) => name);
  if (new Set(streamNames).size !== streamNames.length) {
    return "The retained terms name one stream twice.";
  }
  return approved.streams.some(
    ({ fields, instanceIds, name }) => !name || fields.length === 0 || instanceIds.length === 0
  )
    ? "A retained stream approves no field or no instance."
    : undefined;
}

function carriesProcessingPermission(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesProcessingPermission);
  }
  const record = object(value);
  return (
    record !== undefined &&
    Object.entries(record).some(
      ([key, entry]) => key === "processing_permissions" || carriesProcessingPermission(entry)
    )
  );
}

// The members Core Section 7 defines for a grant and a StreamGrant. A profile carries its data
// only under `extensions`; any other member is not something Section 7 says the grant authorizes.
const GRANT_MEMBERS = new Set([
  "version",
  "grant_id",
  "issued_at",
  "subject",
  "client",
  "source",
  "source_declaration",
  "purpose_code",
  "purpose_description",
  "access_mode",
  "processing_permissions",
  "streams",
  "selection_preset",
  "retention",
  "expires_at",
  "grantors",
  "extensions",
]);
const STREAM_MEMBERS = new Set([
  "name",
  "instance_ids",
  "fields",
  "required_fields",
  "sort_field",
  "time_constraint",
  "resources",
]);

function unknownMembers(record: Record<string, unknown>, known: ReadonlySet<string>, label: string): string[] {
  return Object.keys(record)
    .filter((member) => !known.has(member))
    .map((member) => `${label} carries member ${JSON.stringify(member)}, which Core Section 7 does not define`);
}

function streamDifferences(frozen: Record<string, unknown>, approved: ApprovedStreamTerms): string[] {
  const found: string[] = [];
  const label = `stream ${approved.name}`;
  found.push(...unknownMembers(frozen, STREAM_MEMBERS, label));
  const lists: readonly [string, unknown, readonly string[] | undefined][] = [
    ["fields", frozen.fields, approved.fields],
    ["required_fields", frozen.required_fields, approved.requiredFields],
    ["instance_ids", frozen.instance_ids, approved.instanceIds],
  ];
  for (const [member, actual, expected] of lists) {
    if (!sameSet(distinctStrings(actual), expected ?? [])) {
      found.push(`${label} ${member} ${JSON.stringify(actual)} differ from approved ${JSON.stringify(expected)}`);
    }
  }
  const resources = frozen.resources === undefined ? undefined : distinctStrings(frozen.resources);
  if (approved.resources === undefined ? frozen.resources !== undefined : !sameSet(resources, approved.resources)) {
    found.push(
      `${label} resources ${JSON.stringify(frozen.resources)} differ from approved ${JSON.stringify(approved.resources)}`
    );
  }
  const { timeConstraint } = approved;
  const approvedWindow = timeConstraint && {
    field: timeConstraint.field,
    type: timeConstraint.type,
    ...(timeConstraint.since === undefined ? {} : { since: timeConstraint.since }),
    ...(timeConstraint.until === undefined ? {} : { until: timeConstraint.until }),
  };
  if (!isDeepStrictEqual(frozen.time_constraint, approvedWindow)) {
    found.push(`${label} time_constraint differs from the approved window`);
  }
  return found;
}

/** Each way the frozen grant departs from the approved terms. Empty means the grant authorizes exactly what was approved. */
export function grantTermDifferences(grant: unknown, approved: ApprovedGrantTerms): string[] {
  const frozen = object(grant);
  if (!frozen) {
    return ["The issued grant is not an object."];
  }
  const found: string[] = unknownMembers(frozen, GRANT_MEMBERS, "the issued grant");
  const scalars: readonly [string, unknown, string | undefined][] = [
    ["access_mode", frozen.access_mode, approved.accessMode],
    ["purpose_code", frozen.purpose_code, approved.purposeCode],
    ["expires_at", frozen.expires_at, approved.expiresAt],
  ];
  for (const [member, actual, expected] of scalars) {
    if (actual !== expected) {
      found.push(`${member} ${JSON.stringify(actual)} differs from approved ${JSON.stringify(expected)}`);
    }
  }
  const permissions = frozen.processing_permissions === undefined ? [] : distinctStrings(frozen.processing_permissions);
  if (!sameSet(permissions, approved.processingPermissions)) {
    found.push(
      `processing_permissions ${JSON.stringify(frozen.processing_permissions)} differ from approved ${JSON.stringify(approved.processingPermissions)}`
    );
  }
  if (carriesProcessingPermission(frozen.extensions)) {
    found.push("extensions carries a processing permission, which Core carries only in processing_permissions");
  }
  const rows = Array.isArray(frozen.streams) ? frozen.streams.map(object) : [];
  const approvedNames = new Set(approved.streams.map(({ name }) => name));
  for (const row of rows) {
    if (!(row && typeof row.name === "string" && approvedNames.has(row.name))) {
      found.push(`stream ${JSON.stringify(row?.name)} was not approved`);
    }
  }
  for (const stream of approved.streams) {
    const matches = rows.filter((row) => row?.name === stream.name);
    const [only] = matches;
    if (matches.length === 1 && only) {
      found.push(...streamDifferences(only, stream));
    } else {
      found.push(`stream ${stream.name} appears ${matches.length} times, not once`);
    }
  }
  return found;
}
