// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner isolation on a co-located server that serves one subject. Core 1957 allows a local equivalent for co-located
// deployments, and Core 2026 binds the resource server to reject any request for data outside the authenticated
// subject's scope, so a co-located server is measured, not excused. Such a server has one owner, so a switched
// introspection subject inside one server cannot happen; what can be observed is two servers with two owners.
// A co-located server that serves several owners is read as each of two owners instead: neither may get the other's record.

import { established, needed } from "../harness/case-stop.ts";
import type { OtherOwnerServer, ResourcesFamily, SharedServerOwner } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyRunContext } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { dataOf, decodedListReply, decodedRecordReply, Observation, object } from "./resource-family-kit.ts";

/** What each owner read asks for: a record list, an owner sync from the beginning, or one known record. */
export type IsolationRead = "list" | "sync" | "detail";

const LIMIT_OF_THE_TOPOLOGY =
  "This shows that a foreign owner's token is refused and that each server holds one subject's store. It cannot show a switched introspection subject inside one server: a co-located single-subject server has only one.";

/**
 * The target serves one subject per server and offers a second owner's server, with no separated fixture. The measure needs no
 * claim about topology: it reads each owner's token at both real servers, and a foreign owner's token must be refused with no
 * data wherever the resource server sits (Core 2026). A target that states it is separated, or that has a separated fixture,
 * is judged on that fixture instead.
 */
export function colocatedSingleSubject(family: ResourcesFamily, _context?: FamilyRunContext | undefined): boolean {
  return (
    family.ownerSubjects === "single" &&
    family.openOtherOwnerServer !== undefined &&
    family.openSeparatedResources === undefined &&
    family.resourceTopology !== "separated"
  );
}

const streamPath = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;

/** A Core refusal of an owner read that carries no data. A credential the server does not know is answered 401. */
function refusedWithoutData(response: PdppResponse): boolean {
  return (
    (response.status === 401 || response.status === 403 || response.status === 404) &&
    !Object.hasOwn(object(response.json), "data")
  );
}

function other(family: ResourcesFamily, server: OtherOwnerServer): ResourcesFamily {
  return Object.create(family, { queryBase: { value: server.queryBase } }) as ResourcesFamily;
}

/**
 * Owner A reads only A's store at A, owner B reads only B's store at B, and each owner's token is refused with no data
 * at the other owner's server. The refusals use a stream and a record the serving server holds, so a refusal cannot be
 * a missing stream.
 */
export async function observeColocatedIsolation(
  family: ResourcesFamily,
  seen: Observation,
  ownerA: string,
  read: IsolationRead
): Promise<void> {
  const second = needed(
    await family.openOtherOwnerServer?.(),
    reason.control(
      "resources.openOtherOwnerServer",
      "A second throwaway server run by a different owner, whose credential this server does not know"
    )
  );
  try {
    const atB = other(family, second);
    const { records, streams } = family.fixture.cast;
    const query: Record<string, string> = { limit: "100", ...(read === "sync" && { changes_since: "beginning" }) };
    const get = (where: ResourcesFamily, token: string, path: string, params: Record<string, string> = query) =>
      seen.get(where, path, { token, query: params });

    // Controls: each owner reads its own server's records.
    const listA = await get(family, ownerA, streamPath(streams.primary));
    const listB = await get(atB, second.ownerToken, streamPath(second.stream));
    const rowA = dataOf(listA).find(({ id }) => id === records.shared);
    const [rowB] = dataOf(listB);
    established(
      decodedListReply(listA) && decodedListReply(listB) && rowA !== undefined && rowB !== undefined,
      reason.fixture(
        "successful-reads-locating-attributable-records",
        "Successful reads locating attributable records in both owners' stores"
      )
    );
    seen.expect(
      rowA !== undefined && rowB !== undefined,
      `Each owner's token read that owner's own server's records. ${LIMIT_OF_THE_TOPOLOGY}`,
      "An owner's token did not read its own server's records.",
      [listA, listB]
    );

    const aPath = streamPath(streams.primary);
    const bPath = streamPath(second.stream);
    let aTarget = { path: aPath, params: query };
    let bTarget = { path: bPath, params: query };
    if (read === "detail") {
      const idA = String(rowA?.id);
      const idB = String(rowB?.id);
      aTarget = { path: `${aPath}/${encodeURIComponent(idA)}`, params: { instance_id: String(rowA?.instance_id) } };
      bTarget = { path: `${bPath}/${encodeURIComponent(idB)}`, params: { instance_id: String(rowB?.instance_id) } };
      const ownA = await get(family, ownerA, aTarget.path, aTarget.params);
      const ownB = await get(atB, second.ownerToken, bTarget.path, bTarget.params);
      established(
        decodedRecordReply(ownA, idA) && decodedRecordReply(ownB, idB),
        reason.fixture(
          "independent-successful-detail-reads-authenticated",
          "Independent successful detail reads from each owner's own server"
        )
      );
    }

    const aAtB = await get(atB, ownerA, bTarget.path, bTarget.params);
    const bAtA = await get(family, second.ownerToken, aTarget.path, aTarget.params);
    seen.expectResponse(
      aAtB,
      refusedWithoutData(aAtB),
      `Owner A's token was refused with no data at the other owner's server.`,
      `Owner A's token was not refused with no data at the other owner's server: it answered ${aAtB.status}.`,
      "Owner A's token presented at the other owner's server"
    );
    seen.expectResponse(
      bAtA,
      refusedWithoutData(bAtA),
      `The other owner's token was refused with no data at owner A's server.`,
      `The other owner's token was not refused with no data at owner A's server: it answered ${bAtA.status}.`,
      "The other owner's token presented at owner A's server"
    );
  } finally {
    await second.close?.();
  }
}

const LIMIT_OF_ONE_SERVER =
  "This shows that each of two owners on one server reads only the own store. It does not show one bearer whose introspected subject changes: a co-located server issues each bearer to one owner.";

/** The target serves several owners on one server and offers such a server, with no separated fixture. */
export function sharedServerOwners(family: ResourcesFamily): boolean {
  return (
    family.ownerSubjects === undefined &&
    family.openSharedOwnerServer !== undefined &&
    family.openSeparatedResources === undefined &&
    family.resourceTopology !== "separated"
  );
}

/** A co-located target the owner isolation cases can measure, on two servers or on one. */
export const colocatedOwners = (family: ResourcesFamily, context?: FamilyRunContext | undefined): boolean =>
  colocatedSingleSubject(family, context) || sharedServerOwners(family);

const MAX_PAGES = 20;

/**
 * Two owners on one server, each with a record that only they wrote in the same stream. Each owner's list, read to its last
 * page, holds the own record and not the other's; a request that names the other's record is refused without data.
 */
export async function observeSharedServerIsolation(
  family: ResourcesFamily,
  seen: Observation,
  read: IsolationRead
): Promise<void> {
  const server = needed(
    await family.openSharedOwnerServer?.(),
    reason.control("resources.openSharedOwnerServer", "A throwaway server that holds two owners, each with an own record")
  );
  try {
    const path = streamPath(server.stream);
    const as = (owner: SharedServerOwner) =>
      Object.create(family, {
        queryBase: { value: server.queryBase },
        ownerToken: { value: owner.ownerToken },
      }) as ResourcesFamily;
    const get = (owner: SharedServerOwner, where: string, query: Record<string, string>) =>
      seen.get(as(owner), where, { token: owner.ownerToken, query });
    const complete = async (owner: SharedServerOwner) => {
      const rows: ReturnType<typeof dataOf>[number][] = [];
      const query: Record<string, string> = { limit: "100", ...(read === "sync" && { changes_since: "beginning" }) };
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const reply = await get(owner, path, query);
        rows.push(...dataOf(reply));
        const { has_more: more, next_cursor: next } = object(reply.json);
        if (!decodedListReply(reply) || (more === true && typeof next !== "string")) break;
        if (more === false) return { reply, rows };
        query.cursor = String(next);
      }
      return undefined;
    };
    const [a, b] = server.owners;
    const listA = await complete(a);
    const listB = await complete(b);
    const rowA = listA?.rows.find(({ id }) => id === a.recordId);
    const rowB = listB?.rows.find(({ id }) => id === b.recordId);
    established(
      listA !== undefined && listB !== undefined && rowA !== undefined && rowB !== undefined && a.recordId !== b.recordId,
      reason.fixture(
        "successful-reads-locating-attributable-records",
        "Complete reads by both owners, each locating the record that only that owner wrote"
      )
    );
    if (!(listA && listB && rowA && rowB)) return;
    seen.expect(
      !listA.rows.some(({ id }) => id === b.recordId) && !listB.rows.some(({ id }) => id === a.recordId),
      `Each owner's complete read held the own record and not the other owner's. ${LIMIT_OF_ONE_SERVER}`,
      "An owner's read returned a record that only the other owner on the same server wrote.",
      [listA.reply, listB.reply]
    );
    if (read !== "detail") return;
    const target = (row: typeof rowA) =>
      [`${path}/${encodeURIComponent(String(row.id))}`, { instance_id: String(row.instance_id) }] as const;
    const ownA = await get(a, ...target(rowA));
    const ownB = await get(b, ...target(rowB));
    established(
      decodedRecordReply(ownA, a.recordId) && decodedRecordReply(ownB, b.recordId),
      reason.fixture(
        "independent-successful-detail-reads-authenticated",
        "Independent successful detail reads by each owner of the own record"
      )
    );
    const cross = [
      ["The first owner", await get(a, ...target(rowB))],
      ["The second owner", await get(b, ...target(rowA))],
    ] as const;
    for (const [who, reply] of cross) {
      seen.expectResponse(
        reply,
        (reply.status === 403 || reply.status === 404) && !Object.hasOwn(object(reply.json), "data"),
        `${who}'s request for the other owner's record was refused with no data.`,
        `${who}'s request for the other owner's record was not refused with no data: it answered ${reply.status}.`,
        `${who}'s request for the other owner's record on the same server`
      );
    }
  } finally {
    await server.close?.();
  }
}
