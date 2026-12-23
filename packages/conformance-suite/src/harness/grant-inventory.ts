// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { GrantRequest, IssuedGrant, SeededStream } from "./adapter.ts";
import { frozenInstanceIds } from "./grant-readback.ts";

/**
 * The rows a fresh grant sees in a stream the suite's own seed wrote and declared disposable
 * (`IssuedGrant.beginningSyncInventory`). The ids are the ones the seed wrote, never read from a record read; the client's
 * handle for the owner's connection comes from the grant's own `instance_ids` for the stream. Only a grant that asked for
 * no resources list or time window on the stream sees every seeded record, and only a stream whose seeded rows sit in one
 * connection, held under one handle, has a complete client-visible list. Otherwise the grant is returned as issued.
 */
export function withBeginningSyncInventory(
  issued: IssuedGrant,
  wanted: GrantRequest,
  seeded: readonly SeededStream[]
): IssuedGrant {
  if (issued.beginningSyncInventory !== undefined || wanted.timeConstraint) {
    return issued;
  }
  for (const stream of wanted.streams) {
    const asked = stream as { readonly resources?: readonly unknown[] };
    if ((asked.resources?.length ?? 0) > 0) {
      continue;
    }
    const rows = seeded.find((entry) => entry.name === stream.name)?.disposableOwnerRecords;
    const handles = frozenInstanceIds(issued, stream.name);
    if (!rows?.length || new Set(rows.map((row) => row.instanceId)).size !== 1 || handles?.length !== 1) {
      continue;
    }
    const [handle] = handles;
    return { ...issued, beginningSyncInventory: { stream: stream.name, records: rows.map((row) => ({ id: row.id, instanceId: handle as string })) } };
  }
  return issued;
}
