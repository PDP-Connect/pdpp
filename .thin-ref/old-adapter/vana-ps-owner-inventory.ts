// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner-side inventory the resources family hands the suite: which streams the owner's store holds and which
// connections (instances) the owner may read. Both come from what the kit arranged (the declared streams and the
// two connections it registered) and are confirmed against the server's own owner connection listing, so a
// connection the server does not list is left out and the cases that need it read Not verified.

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export interface OwnerInventory {
  /** Instance handles the owner may read, per stream, in the order given. */
  readonly ownerAuthorizedInstances: Readonly<Record<string, readonly string[]>>;
  /** Stream names the owner's fixture store holds. */
  readonly ownerStreams: readonly string[];
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

/** The connection ids the owner's connection list shows for a source; null when the list cannot be read. */
export async function listedConnectionIds(
  base: string,
  bearer: string,
  sourceId: string,
  http: Fetch
): Promise<ReadonlySet<string> | null> {
  const response = await http(`${base}/pdpp/connections?${new URLSearchParams({ source_id: sourceId })}`, {
    headers: { authorization: `Bearer ${bearer}` },
  });
  if (!response.ok) {
    return null;
  }
  const listed = object(await response.json().catch(() => undefined)).connections;
  if (!Array.isArray(listed)) {
    return null;
  }
  return new Set(
    listed.map(object).flatMap(({ connection_id: id }) => (typeof id === "string" ? [id] : []))
  );
}

/**
 * The inventory for the streams the kit declared and seeded. A stream's instances are the handles the kit seeded it
 * under that the server's connection list also shows. No connection list, or none of the seeded handles in it: no
 * inventory, so the suite reports the missing input and the kit asserts nothing.
 */
export async function ownerInventory(
  base: string,
  bearer: string,
  sourceId: string,
  http: Fetch,
  streams: readonly { readonly name: string; readonly instanceIds: readonly string[] }[],
  stored: readonly string[]
): Promise<OwnerInventory | undefined> {
  const listed = await listedConnectionIds(base, bearer, sourceId, http);
  if (listed === null || streams.length === 0) {
    return undefined;
  }
  const held = (stream: { readonly instanceIds: readonly string[] }) =>
    stream.instanceIds.filter((handle) => stored.includes(handle) && listed.has(handle));
  if (streams.every((stream) => held(stream).length === 0)) {
    return undefined;
  }
  return {
    ownerStreams: streams.map(({ name }) => name),
    ownerAuthorizedInstances: Object.fromEntries(streams.map((stream) => [stream.name, held(stream)])),
  };
}
