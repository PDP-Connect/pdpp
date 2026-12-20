// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The independently scoped related records the owner-expansion scope case reads (fixture:
// related-record-seeded-independently-scoped). Each outside witness names, as its expansionId, a related
// record held only in that witness's scope: the second connection's related row, and the other source's
// related row. A witness whose related row was not probed as held in exactly that scope, or whose record
// is not in the related stream at all, carries no expansionId: the case then stops naming the missing
// fixture instead of judging the product on a row that was never arranged.

export interface OutsideWitness {
  readonly boundary: "connection" | "source";
  readonly id: string;
  readonly token: string;
  readonly stream?: string;
  readonly identity: { readonly subject: string; readonly source: string; readonly connection: string };
  readonly expansionId?: string;
}

export function connectionWitness(input: {
  readonly id: string;
  readonly token: string;
  readonly identity: OutsideWitness["identity"];
  /** The related row of the second connection, when probed held there and not in the first. */
  readonly relatedId?: string;
}): OutsideWitness {
  return {
    boundary: "connection",
    id: input.id,
    token: input.token,
    identity: input.identity,
    ...(input.relatedId ? { expansionId: input.relatedId } : {}),
  };
}

export function sourceWitness(input: {
  readonly id: string;
  readonly stream: string;
  readonly relatedStream: string;
  readonly token: string;
  readonly identity: OutsideWitness["identity"];
}): OutsideWitness {
  return {
    boundary: "source",
    id: input.id,
    stream: input.stream,
    token: input.token,
    identity: input.identity,
    // Only a record of the related stream can be the expansion's independently scoped related row.
    ...(input.stream === input.relatedStream ? { expansionId: input.id } : {}),
  };
}
