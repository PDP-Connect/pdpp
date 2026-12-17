// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resources-family fixture members the kit owns the facts for:
//
//  - `ownerExportRecords`: the record keys the product acknowledged when the kit wrote them through owner ingest, for
//    the owner bearer to list.
//  - `internalSubjectId`: the product's internal subject, the owner wallet address lowercased. It comes only from
//    PDPP_VANA_OWNER_ADDRESS_DERIVED, which the launcher computes from the key it generated for this launch, in a
//    separate process, before the server boots, and checks against the address the boot reported. The server's own boot
//    line is never the source. Absent when the launcher could not derive it, and the two subject cases stay Not run.

import type { ResourceCast } from "@pdpp/conformance-suite";

export interface SeededRecord {
  readonly stream: string;
  readonly instance_id: string;
  readonly id: string;
}

/** The identity of one record in one instance of one stream. */
export const seededKey = ({ stream, instance_id, id }: SeededRecord): string => JSON.stringify([stream, instance_id, id]);

/**
 * Bare ids of the primary stream's two named records (blobbed, secondOnly) that the seed places in exactly one stored
 * instance and whose ingest the product acknowledged (accepted or already held, none rejected). The suite matches
 * listed rows by bare id, so an id placed in two or more stored instances would let one missing placement look
 * complete. The member is supplied only when every wanted id passes both checks; a subset would let the case credit a
 * partial export as complete. Evidence that is incomplete is unavailable, not empty: when any wanted id fails, the
 * result is `undefined` and the caller omits the member, so the case stays Not run.
 */
export function vanaOwnerExportRecords(
  cast: ResourceCast,
  stored: readonly string[],
  seeded: readonly SeededRecord[],
  acknowledged: ReadonlySet<string>
): Readonly<Record<string, readonly string[]>> | undefined {
  const wanted = [...new Set([cast.records.blobbed, cast.records.secondOnly])];
  const placements = seeded.filter((record) => record.stream === cast.streams.primary && stored.includes(record.instance_id));
  const ids = wanted.filter((id) => {
    const own = placements.filter((record) => record.id === id);
    return own.length === 1 && acknowledged.has(seededKey(own[0]!));
  });
  return ids.length === wanted.length ? { [cast.streams.primary]: ids } : undefined;
}

/** The launcher-derived owner address as the internal subject, or nothing when it is absent or malformed. */
export function vanaInternalSubjectId(derived: string | undefined): string | undefined {
  return derived !== undefined && /^0x[0-9a-f]{40}$/u.test(derived) ? derived : undefined;
}
