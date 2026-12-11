// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner isolation on a co-located server that serves one subject. Core 1957 allows a local equivalent for co-located
// deployments, and Core 2026 binds the resource server to reject any request for data outside the authenticated
// subject's scope, so a co-located server is measured, not excused. Such a server has one owner, so a switched
// introspection subject inside one server cannot happen; what can be observed is two servers with two owners.

import { established, needed } from "../harness/case-stop.ts";
import type { OtherOwnerServer, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyRunContext } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { dataOf, decodedListReply, decodedRecordReply, Observation, object } from "./resource-family-kit.ts";
import { topologyEvidence } from "./resource-topology-evidence.ts";

/** What each owner read asks for: a record list, an owner sync from the beginning, or one known record. */
export type IsolationRead = "list" | "sync" | "detail";

const LIMIT_OF_THE_TOPOLOGY =
  "This shows that a foreign owner's token is refused and that each server holds one subject's store. It cannot show a switched introspection subject inside one server: a co-located single-subject server has only one.";

/** The target declares a co-located deployment that serves one subject per server and offers a second owner's server. */
export function colocatedSingleSubject(family: ResourcesFamily, context: FamilyRunContext | undefined): boolean {
  return (
    family.ownerSubjects === "single" &&
    family.openOtherOwnerServer !== undefined &&
    family.openSeparatedResources === undefined &&
    family.resourceTopology !== "separated" &&
    (family.resourceTopology === "co-located" || topologyEvidence(context, "co-located") !== undefined)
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
  const atB = other(family, second);
  const { records, streams } = family.fixture.cast;
  const query: Record<string, string> = { limit: "100", ...(read === "sync" && { changes_since: "beginning" }) };
  const get = (where: ResourcesFamily, token: string, path: string, params: Record<string, string> = query) =>
    seen.get(where, path, { token, query: params });

  // Controls: each owner reads its own server's records.
  const listA = await get(family, ownerA, streamPath(streams.primary));
  const listB = await get(atB, second.ownerToken, streamPath(second.stream));
  const idsB = needed(
    await second.recordIds(),
    reason.fixture(
      "second-owner-store-independently-issued",
      "A second owner store with an independently issued credential and attributable records"
    )
  );
  const rowA = dataOf(listA).find(({ id }) => id === records.shared);
  const rowB = dataOf(listB).find(({ id }) => typeof id === "string" && idsB.includes(id));
  established(
    decodedListReply(listA) && decodedListReply(listB) && rowA !== undefined && rowB !== undefined,
    reason.fixture(
      "successful-reads-locating-attributable-records",
      "Successful reads locating attributable records in both owners' stores"
    )
  );
  seen.expect(
    rowA !== undefined && rowB !== undefined,
    "Each owner's token read that owner's own server's records.",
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
    `Owner A's token was refused with no data at the other owner's server. ${LIMIT_OF_THE_TOPOLOGY}`,
    `Owner A's token was not refused with no data at the other owner's server: it answered ${aAtB.status}.`,
    "Owner A's token presented at the other owner's server"
  );
  seen.expectResponse(
    bAtA,
    refusedWithoutData(bAtA),
    `The other owner's token was refused with no data at owner A's server. ${LIMIT_OF_THE_TOPOLOGY}`,
    `The other owner's token was not refused with no data at owner A's server: it answered ${bAtA.status}.`,
    "The other owner's token presented at owner A's server"
  );
}
