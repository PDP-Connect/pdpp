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

function carriesProcessingPermission(extensions: unknown): boolean {
  const value = object(extensions);
  return (
    value !== undefined &&
    Object.entries(value).some(
      ([key, entry]) => key === "processing_permissions" || (object(entry) && carriesProcessingPermission(entry))
    )
  );
}

function streamDifferences(frozen: Record<string, unknown>, approved: ApprovedStreamTerms): string[] {
  const found: string[] = [];
  const label = `stream ${approved.name}`;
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
  const found: string[] = [];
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
