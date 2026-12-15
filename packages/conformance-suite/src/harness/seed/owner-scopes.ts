// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner credentials that differ from the seeded owner in one place each, for the owner-scope cases (Core 2236, 2362): a
// credential limited to the first instance and one limited to the second. The product mints them through its own owner
// token route (kit route `ownerTokenMint`); the suite then reads a record each credential should reach and proves it
// does, before a case relies on it. A credential the product will not mint, or that cannot read its own control record,
// is left out and the cases that need it stay "not run". Nothing here answers for the product.
//
// Owner tokens expire. `refresh` mints them again; the target calls it before each case.

import { CaseStop } from "../case-stop.ts";
import type { OwnerBlobScopeFixture, OwnerQueryFixture, ResourceCast } from "../families/resources.ts";
import { request } from "../http.ts";
import { baseValues, ownerReadScopeOf, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";

const OPERATIONS = ["record", "blob"] as const;

export interface OwnerScopes {
  /** The members of the owner-query fixture these credentials supply, as of the last mint. */
  current(): Pick<OwnerQueryFixture, "blobScope" | "scope">;
  /** Mint the credentials again (they expire). */
  refresh(): Promise<void>;
}

/** Undefined when the kit declares no way to mint a scoped owner credential, or the product keeps one instance. */
export function ownerScopes(options: {
  readonly cast: ResourceCast;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceAlias: string;
  readonly sourceId: string;
}): OwnerScopes | undefined {
  const { cast, queryBase, run, session, sourceAlias, sourceId } = options;
  const mint = run.parameters.routes?.ownerTokenMint;
  if (!(mint && run.multiInstance)) return undefined;
  const context = routeContext(run, session);
  const scope = ownerReadScopeOf(run, sourceId, sourceAlias);
  const { first, second } = cast.instances;
  const { primary } = cast.streams;
  const subject = "owner";
  let built: Pick<OwnerQueryFixture, "blobScope" | "scope"> = {};

  const mintFor = async (instanceId: string): Promise<string | undefined> => {
    const sent = await callRoute(mint, { ...baseValues(run), source: sourceId, sourceAlias, instanceId }, context);
    const token = sent.returned.token;
    return sent.reply.status >= 200 && sent.reply.status < 300 && typeof token === "string" && token !== "" ? token : undefined;
  };
  // The credential must read the record it is said to reach: otherwise it is not the scope the case thinks it is.
  const reads = async (token: string, id: string, instanceId: string): Promise<boolean> => {
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(primary)}/records/${encodeURIComponent(id)}`, {
      token,
      query: { ...scope, instance_id: instanceId },
    });
    return reply.status === 200;
  };

  const refresh = async (): Promise<void> => {
    built = {};
    const [onFirst, onSecond] = [await mintFor(first), await mintFor(second)];
    if (!(onFirst && onSecond)) return;
    // A cast name the product does not hold stops the case that reads it; here it only leaves the credentials out.
    let insideId: string;
    let secondId: string;
    try {
      insideId = cast.records.blobbed;
      secondId = cast.records.secondOnly;
    } catch (error) {
      if (error instanceof CaseStop) return;
      throw error;
    }
    if (!((await reads(onFirst, insideId, first)) && (await reads(onSecond, secondId, second)))) return;
    const identity = { subject, source: sourceId, connection: first };
    const blobScope: OwnerBlobScopeFixture = {
      authorized: { identity, operations: [...OPERATIONS] },
      restrictions: [
        {
          dimension: "connection",
          token: onSecond,
          identity: { ...identity, connection: second },
          operations: [...OPERATIONS],
          control: { stream: primary, id: secondId, instanceId: second },
        },
      ],
    };
    built = {
      blobScope,
      scope: {
        stream: primary,
        inside: insideId,
        insideIdentity: identity,
        insideToken: onFirst,
        outside: [{ boundary: "connection", id: secondId, token: onSecond, identity: { ...identity, connection: second } }],
      },
    };
  };
  return { current: () => built, refresh };
}
