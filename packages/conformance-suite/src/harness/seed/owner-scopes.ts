// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner credentials that differ from the seeded owner in one place each, for the owner-scope cases (Core 2236, 2362): a
// credential limited to the first instance and one limited to the second. The product mints them through its own owner
// token route (kit route `ownerTokenMint`); the suite then reads a record each credential should reach and proves it
// does, and cannot read the other instance's, before a case relies on it. A credential the product will not mint, that
// cannot read its own control record, or that reads what its label says it cannot, is an arrangement fault: it is left
// out with the reason recorded and only the cases that need it stay "not run". A mint or a probe that throws affects
// those cases alone. Nothing here answers for the product.
//
// Owner tokens expire. `refresh` mints them again; the target calls it before each case.

import { CaseStop } from "../case-stop.ts";
import type { OwnerBlobScopeFixture, OwnerQueryFixture, ResourceCast } from "../families/resources.ts";
import { request } from "../http.ts";
import { baseValues, ownerReadScopeOf, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { connectionWitness } from "./owner-scope-witnesses.ts";

const OPERATIONS = ["record", "blob"] as const;

export async function independentlyHeldRelatedId(
  id: string | undefined, heldInSecond: () => Promise<boolean>, firstStatus: () => Promise<number>
): Promise<string | undefined> {
  if (!id) return undefined;
  try {
    if (!(await heldInSecond())) return undefined;
    const status = await firstStatus();
    return status === 403 || status === 404 ? id : undefined;
  } catch { return undefined; }
}

export interface OwnerScopes {
  /** Why the credentials are left out, when they are (an arrangement fault or a failed mint); undefined when supplied. */
  reason(): string | undefined;
  /** The members of the owner-query fixture these credentials supply, as of the last mint. */
  current(): Pick<OwnerQueryFixture, "blobScope" | "scope" | "sessionScope">;
  /** Mint the credentials again (they expire). */
  refresh(): Promise<void>;
}

/**
 * The owner-query fixture as of now. The page-cursor part names the same first-connection credential as `sessionScope`, so
 * it takes the one just minted: the seed's own may have ended by then (expired, spoiled by a case, or lost to a restart).
 */
export function ownerQueryNow(
  seeded: OwnerQueryFixture | undefined,
  current: Pick<OwnerQueryFixture, "blobScope" | "scope" | "sessionScope"> | undefined
): OwnerQueryFixture {
  return {
    ...seeded,
    ...current,
    ...(seeded?.pageCursor && current?.sessionScope && { pageCursor: { ...seeded.pageCursor, narrowerScope: current.sessionScope } }),
  } as OwnerQueryFixture;
}

/** Undefined when the kit declares no way to mint a scoped owner credential, or the product keeps one instance. */
export function ownerScopes(options: {
  readonly cast: ResourceCast;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceAlias: string;
  readonly sourceId: string;
  readonly connectionExpansionId?: string;
}): OwnerScopes | undefined {
  const { cast, queryBase, run, session, sourceAlias, sourceId } = options;
  const mint = run.parameters.routes?.ownerTokenMint;
  if (!(mint && run.multiInstance)) return undefined;
  const context = routeContext(run, session);
  const scope = ownerReadScopeOf(run, sourceId, sourceAlias);
  const { first, second } = cast.instances;
  const { primary } = cast.streams;
  const subject = "owner";
  let built: Pick<OwnerQueryFixture, "blobScope" | "scope" | "sessionScope"> = {};

  let why: string | undefined;
  // An arrangement fault that a second mint would not change is not retried within the run.
  let settled = false;

  const mintFor = async (instanceId: string): Promise<string | undefined> => {
    const sent = await callRoute(mint, { ...baseValues(run), source: sourceId, sourceAlias, instanceId }, context);
    const token = sent.returned.token;
    return sent.reply.status >= 200 && sent.reply.status < 300 && typeof token === "string" && token !== "" ? token : undefined;
  };
  // Whether the credential is served the record, as the product's own reply names it: not on status alone.
  const holds = async (token: string, id: string, instanceId: string, stream = primary): Promise<boolean> => {
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
      token,
      query: { ...scope, instance_id: instanceId },
    });
    const row = reply.json && typeof reply.json === "object" ? (reply.json as Record<string, unknown>) : {};
    return reply.status === 200 && row.id === id && (row.instance_id === undefined || row.instance_id === instanceId);
  };

  const attempt = async (): Promise<void> => {
    // A cast name the product does not hold stops the case that reads it; here it only leaves the credentials out.
    let insideId: string;
    let secondId: string;
    try {
      insideId = cast.records.blobbed;
      secondId = cast.records.secondOnly;
    } catch (error) {
      if (error instanceof CaseStop) {
        why = "the cast's records the credentials are probed with are not held";
        return;
      }
      throw error;
    }
    const onFirst = await mintFor(first);
    const onSecond = await mintFor(second);
    if (!(onFirst && onSecond)) {
      why = "the product's owner token route did not mint a credential for each instance";
      return;
    }
    if (!((await holds(onFirst, insideId, first)) && (await holds(onSecond, secondId, second)))) {
      why = "a minted credential cannot read the record of its own instance";
      settled = true;
      return;
    }
    // The label says "limited to one instance": a credential that reads the other instance is not what the case names.
    if ((await holds(onFirst, secondId, second)) || (await holds(onSecond, insideId, first))) {
      why = "a credential the kit minted for one instance also reads the other instance, so it is not the scope the case needs; the product's scope handling is not judged with it";
      settled = true;
      return;
    }
    const candidate = options.connectionExpansionId;
    const connectionExpansionId = candidate === undefined ? undefined : await independentlyHeldRelatedId(
      candidate,
      () => holds(onSecond, candidate, second, cast.streams.related),
      async () => (await request(queryBase, `${queryBase}/streams/${encodeURIComponent(cast.streams.related)}/records/${encodeURIComponent(candidate)}`, {
        token: onFirst, query: { ...scope, instance_id: second },
      })).status);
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
      // The credential limited to the first connection, and the connection it leaves out.
      sessionScope: { token: onFirst, excludedInstance: second },
      scope: {
        stream: primary,
        inside: insideId,
        insideIdentity: identity,
        insideToken: onFirst,
        outside: [{ boundary: "connection", id: secondId, token: onSecond, identity: { ...identity, connection: second }, ...(connectionExpansionId && { expansionId: connectionExpansionId }) }],
      },
    };
  };

  const refresh = async (): Promise<void> => {
    if (settled) return;
    built = {};
    why = undefined;
    try {
      await attempt();
    } catch (error) {
      built = {};
      why = `minting or probing the credentials failed (${error instanceof Error ? error.constructor.name : "error"}); only the cases that need them are not run`;
    }
  };
  return { current: () => built, reason: () => why, refresh };
}
