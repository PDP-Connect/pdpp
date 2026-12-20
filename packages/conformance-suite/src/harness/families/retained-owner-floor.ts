// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import { plainObject } from "../kit/reply-reading.ts";

/** Bind only the observed required floor; the approved/rendered terms are not retained evidence. */
export function bindRetainedOwnerFloor(
  record: Record<string, unknown> | null,
  grantId: string,
  revision: string,
): { readonly floor: { readonly stream: string; readonly requiredFields: readonly string[] } | null } | null {
  if (!record || !grantId || !revision || (Object.hasOwn(record, "grant_id") && record.grant_id !== grantId)) return null;
  const evidence = plainObject(record.evidence);
  if (evidence.review_digest !== revision) return null;
  const observed = Array.isArray(evidence.streams) ? evidence.streams.map(plainObject) : [];
  const row = observed.find((candidate) => typeof candidate.name === "string" && Array.isArray(candidate.required_fields));
  if (!row || typeof row.name !== "string" || observed.filter(({name}) => name === row.name).length !== 1) return { floor: null };
  const floor = row.required_fields;
  if (!Array.isArray(floor) || !floor.every((field): field is string => typeof field === "string")) return { floor: null };
  return { floor: { stream: row.name, requiredFields: floor } };
}
