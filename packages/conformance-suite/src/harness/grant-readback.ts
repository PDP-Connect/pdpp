// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConsentTimeFormat } from "../source/consent-time.ts";
import { isConsentTimeValue } from "../source/consent-time.ts";
import type { GrantRequest, IssuedGrant } from "./adapter.ts";

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? (value as string[]) : undefined;
}

function grantStreams(artifact: unknown, grantId: string): readonly unknown[] | undefined {
  const grant = object(artifact);
  const streams = grant?.streams;
  return Array.isArray(streams) && grant?.grant_id === grantId ? streams : undefined;
}

export function returnedGrantStreams(artifact: unknown, grantId: string): IssuedGrant["streams"] | undefined {
  const streams = grantStreams(artifact, grantId);
  if (!Array.isArray(streams)) {
    return;
  }
  const read = streams.map((entry: unknown) => {
    const member = object(entry);
    const fields = strings(member?.fields);
    return typeof member?.name === "string" && fields ? { name: member.name, fields } : undefined;
  });
  // An entry that cannot be read makes the whole read-back unverified; dropping it would show a smaller grant.
  return read.every((entry) => entry !== undefined) ? read : undefined;
}

export function hasFrozenWindow(artifact: unknown, grantId: string): boolean {
  return grantStreams(artifact, grantId)?.some((entry) => object(entry)?.time_constraint !== undefined) ?? false;
}

export function frozenInstanceIds(
  grant: Pick<IssuedGrant, "grantId" | "rawGrant">,
  stream: string
): readonly string[] | undefined {
  if (object(grant.rawGrant)?.grant_id !== grant.grantId) {
    return;
  }
  const rows = grantStreams(grant.rawGrant, grant.grantId)?.filter((entry) => object(entry)?.name === stream);
  const handles = rows?.length === 1 ? strings(object(rows[0])?.instance_ids) : undefined;
  return handles?.length && handles.every(Boolean) && new Set(handles).size === handles.length ? handles : undefined;
}

export function hasFrozenSingleInstance(
  grant: Pick<IssuedGrant, "grantId" | "rawGrant">,
  stream: string,
  instanceId: string
): boolean {
  const handles = frozenInstanceIds(grant, stream);
  return handles?.length === 1 && handles[0] === instanceId;
}

export function frozenWindowMatches(
  artifact: unknown,
  grantId: string,
  streamName: string,
  format: ConsentTimeFormat,
  expected: NonNullable<GrantRequest["timeConstraint"]>
): boolean {
  if (
    (expected.from === undefined && expected.to === undefined) ||
    (expected.from !== undefined && !isConsentTimeValue(expected.from, format)) ||
    (expected.to !== undefined && !isConsentTimeValue(expected.to, format))
  ) {
    return false;
  }
  const members = grantStreams(artifact, grantId)?.filter((entry) => object(entry)?.name === streamName);
  const window = members?.length === 1 ? object(object(members[0])?.time_constraint) : undefined;
  return (
    window?.field === expected.field &&
    window.type === format &&
    window.since === expected.from &&
    window.until === expected.to
  );
}
