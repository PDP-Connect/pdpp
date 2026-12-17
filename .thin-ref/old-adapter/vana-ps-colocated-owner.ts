// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The second owner's server, offered to the owner-isolation cases of a co-located server that serves one subject.
//
// The Personal Server serves one owner per server (vana-ps-second-owner.ts), so two owners are two servers. The suite
// reads each owner at its own server and presents each owner's token at the other. Before it offers the server, the kit
// checks what the products themselves say about the other owner's credential (`isOtherOwnersCredential`): the other
// server's owner reads it active and names a subject, this server does not know it, and the subjects differ.

import type { OtherOwnerServer, ResourcesFamily } from "@pdpp/conformance-suite";
import { isOtherOwnersCredential, type SecondOwner } from "./vana-ps-second-owner.ts";

type Json = Readonly<Record<string, unknown>>;

const asObject = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

export interface OtherOwnerSources {
  /** Start (once) and read the second owner's server; null when the launch has none. */
  readonly open: () => Promise<SecondOwner | null>;
  /** This server's own introspection answer for a bearer. */
  readonly introspectHere: (bearer: string) => Promise<unknown>;
  /** This server's own owner bearer. */
  readonly ownerHere: () => Promise<string | null>;
}

/** What the suite is offered: the other owner's server, or null when the products do not show a different owner. */
export function otherOwnerServer(sources: OtherOwnerSources): () => Promise<OtherOwnerServer | null> {
  return async () => {
    const other = await sources.open();
    if (!other) return null;
    const theirs = asObject(await other.introspect(other.token));
    const here = asObject(await sources.introspectHere(other.token));
    const ownerBearer = await sources.ownerHere();
    const ownerSubjectHere = ownerBearer ? asObject(await sources.introspectHere(ownerBearer)).subject_id : undefined;
    if (!isOtherOwnersCredential({ theirs, here, ownerSubjectHere })) return null;
    return {
      queryBase: `${other.baseUrl}/v1`,
      ownerToken: other.token,
      stream: other.stream,
    };
  };
}

/** Offer the second owner's server on the resources family. The family object is shared, so it is set in place. */
export function attachOtherOwnerServer(family: ResourcesFamily | undefined, sources: OtherOwnerSources): void {
  if (!family) return;
  (family as { -readonly [K in keyof ResourcesFamily]: ResourcesFamily[K] }).openOtherOwnerServer =
    otherOwnerServer(sources);
}
