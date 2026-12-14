// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isConsentTimeValue } from "../source/consent-time.ts";

type Identity = { readonly id: unknown; readonly stream: string; readonly instanceId: string };
type Branch = "deleted" | "left_query";

/** The branch comes from an independent fixture action, never from the returned tombstone. */
export function observeOwnerRemoval(
  expected: Identity,
  rows: readonly Readonly<Record<string, unknown>>[],
  branch: Branch
) {
  const [row] = rows;
  const identityMatches = rows.length === 1 && typeof expected.id === "string" &&
    row?.id === expected.id && row.instance_id === expected.instanceId && row.stream === expected.stream;
  const removed = row?.object === "record" && row.deleted === true && row.removal === branch &&
    !Object.hasOwn(row, "data") && !Object.hasOwn(row, "evidence");
  const hasDeletedAt = row !== undefined && Object.hasOwn(row, "deleted_at");
  const hasEmittedAt = row !== undefined && Object.hasOwn(row, "emitted_at");
  const timestampsMatch = branch === "deleted"
    ? hasDeletedAt && hasEmittedAt &&
      isConsentTimeValue(row?.deleted_at, "date-time") && isConsentTimeValue(row?.emitted_at, "date-time")
    : !hasDeletedAt && !hasEmittedAt;
  return { branch, identityMatches, removed, hasDeletedAt, hasEmittedAt, matches: identityMatches && removed && timestampsMatch };
}
