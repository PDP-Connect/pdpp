// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Co-located routes for duties that the separated cases (resource-family-separated.ts, separated-introspection.ts) state
// without a condition. Core 1957, 2006 and 2581 let a co-located AS and RS resolve the token context "through a local
// equivalent", so a throwaway co-located server is judged on the product's own answers to ordinary requests. The only
// controls are the ones the sibling local routes already use (separated-local.ts, resource-family-introspection.ts): the
// facet's stored-state `answer` (an isolated control: a stored change made from outside the product while it is stopped)
// and the owner's own connection removal (`disconnectOwnerInstance`). Every verdict is read from the product's HTTP answer;
// the kit judges nothing, and no clock moves.
//
// Pattern copied from: separated-local.ts `localGrantMajor` (stored grant major, positive control first) and
// resource-family-introspection.ts `ownerReadsAroundDisconnect` (owner ends one connection through its own route).

import { established, isStop as isStopError, needed } from "../harness/case-stop.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import type {
  ResourceGrant,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  ResourcesFamily,
} from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { evidenceOf, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  errorOf,
  grantOf,
  joinOutcomes,
  Observation,
  object,
  observeLeg,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";

type Facet = ResourceIntrospectionFacet;

const VERSION = "PDPP-Version";
/** A version no build supports, for both the grant major and the HTTP contract (the same value the sibling routes use). */
const UNSUPPORTED = "9000.1.0";
const NO_LOCAL =
  "A throwaway co-located server whose stored authorization state the operator may change from outside while it is stopped";

/** The facet of a co-located throwaway server; a target without one stops here with the control named. */
function localFacet(family: ResourcesFamily): Facet {
  const facet = needed(family.introspection, reason.control("resources.introspection", NO_LOCAL));
  established(facet.localEquivalent === true, reason.control("resources.introspection.localEquivalent", NO_LOCAL));
  return facet;
}

/** Whether the target has no separated fixture and offers the co-located facet, so a case may take its local route. */
export function takesLocalRoute(family: ResourcesFamily): boolean {
  return (
    !family.openSeparatedResources && family.resourceTopology !== "separated" && family.introspection?.localEquivalent === true
  );
}

const phase = (source: string) => new Observation(source, true);

function detailPath(family: ResourcesFamily): string {
  const { records, streams } = family.fixture.cast;
  return `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`;
}

function listPath(family: ResourcesFamily): string {
  return `/streams/${encodeURIComponent(family.fixture.cast.streams.primary)}/records`;
}

function grantFor(family: ResourcesFamily, instances: readonly string[]): Promise<ResourceGrant> {
  const { streams } = family.fixture.cast;
  const stream = family.fixture.streams.find(({ name }) => name === streams.primary);
  return grantOf(family, [
    {
      name: streams.primary,
      fields: [...new Set([...(stream?.requiredFields ?? []), "id", "title"])],
      instanceIds: [...instances],
    },
  ]);
}

interface Local {
  readonly request: ResourceProtectedRequest | undefined;
  readonly response: PdppResponse;
}

/**
 * One read of the shared record, with the protected request the throwaway server's proxy saw for it: the detail read by
 * default, or (`list`) the stream's list read, which names no instance and so reads whatever the bearer's scope reaches.
 */
async function readLocal(
  family: ResourcesFamily,
  facet: Facet,
  seen: Observation,
  token: string,
  options: {
    readonly instance?: string;
    readonly query?: Record<string, string>;
    readonly unsupportedVersion?: true;
    readonly trace?: true;
    readonly list?: true;
  } = {}
): Promise<Local> {
  const { instance = family.fixture.cast.instances.first, query = {}, unsupportedVersion, trace, list } = options;
  const handled = facet.requests().length;
  const response = await seen.get(family, list ? listPath(family) : detailPath(family), {
    token,
    headers: { [VERSION]: unsupportedVersion ? UNSUPPORTED : "0.1" },
    query: list ? { limit: "100", ...query } : { instance_id: instance, ...query },
    ...(unsupportedVersion && { observeVersion: true as const }),
  });
  const [request, ...more] = facet.requests().slice(handled);
  if (trace) {
    established(
      !isNonDecision(response.status) && request !== undefined && more.length === 0 && request.status === response.status,
      reason.fixture(
        "protected-http-reply-matching-request",
        "A protected HTTP reply with a matching request in the throwaway server's proxy capture"
      )
    );
  }
  return { request, response };
}

const refusal = (response: PdppResponse, status: number, code: string): boolean =>
  response.status === status && errorOf(response).code === code;

const denied = (response: PdppResponse): boolean => response.status === 401 || response.status === 403;

function served(family: ResourcesFamily, response: PdppResponse, instance: string, title: string): boolean {
  return (
    decodedRecordReply(response, family.fixture.cast.records.shared) &&
    object(response.json).instance_id === instance &&
    object(object(response.json).data).title === title
  );
}

function decide(
  seen: Observation,
  local: Local,
  family: ResourcesFamily,
  matches: boolean,
  success: string,
  failure: string
): void {
  decideReply(seen, local, decodedRecordReply(local.response, family.fixture.cast.records.shared), matches, success, failure);
}

/** The same decision for a list read: a decoded Core list, or a refusal, either of which the case may judge. */
function decideList(seen: Observation, local: Local, matches: boolean, success: string, failure: string): void {
  decideReply(seen, local, decodedListReply(local.response), matches, success, failure);
}

function decideReply(
  seen: Observation,
  { response }: Local,
  decoded: boolean,
  matches: boolean,
  success: string,
  failure: string
): void {
  seen.expectDecision(
    resourceDecision(response, () => matches, "A decoded Core record, list or refusal for the co-located resource probe", decoded),
    success,
    failure
  );
}

/** The row of the shared record that a list read returned for one instance handle, if it did. */
function sharedRow(family: ResourcesFamily, response: PdppResponse, instance: string): Record<string, unknown> | undefined {
  return dataOf(response).find((row) => row.instance_id === instance && row.id === family.fixture.cast.records.shared);
}

/**
 * RS-3b (Core 2581: "A co-located deployment may use a local equivalent"). The throwaway server makes no request to any
 * other authorization server; what the RS decides is the token's own state, which the proxy lets the kit read from the
 * server's introspection right after each protected answer. The read is served while that state is active and refused,
 * 401, once the owner side has revoked the bearer through RFC 7009.
 */
export function localEquivalentUse(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = phase("A co-located resource server's reads before and after the bearer is revoked through its own route");
  return observeLeg(seen, async () => {
    const facet = localFacet(family);
    const revoke = needed(
      facet.revoke,
      reason.control("resources.revoke", "The ordinary RFC 7009 revocation of the issued bearer, checked against the server's own introspection")
    );
    const { cast } = family.fixture;
    const grant = await grantFor(family, [cast.instances.first]);
    const live = await readLocal(family, facet, seen, grant.token, { instance: servedHandle(grant, cast.instances.first), trace: true });
    established(
      live.request?.localAuthorization !== undefined,
      reason.fixture(
        "local-authorization-of-request",
        "The server's own resolution of the bearer, read right after it answered the protected request"
      )
    );
    decide(
      seen,
      live,
      family,
      live.request?.localAuthorization?.active === true && served(family, live.response, servedHandle(grant, cast.instances.first), cast.titles.sharedFirst),
      "The read was served while the server's own resolution of the bearer was active.",
      "The read was not served, or was served, against the server's own resolution of the bearer."
    );
    await revoke(grant);
    const after = await readLocal(family, facet, seen, grant.token, { instance: servedHandle(grant, cast.instances.first), trace: true });
    established(
      after.request?.localAuthorization !== undefined,
      reason.fixture("local-authorization-of-request", "The server's own resolution of the revoked bearer, read right after it answered")
    );
    decide(
      seen,
      after,
      family,
      after.request?.localAuthorization?.active === false && after.response.status === 401,
      "The same bearer was refused with 401 once the server's own resolution reported it inactive: the RS decided from live local state.",
      "The revoked bearer was not refused with 401 while the server's own resolution reported it inactive."
    );
  });
}

/**
 * Core 1958 and 2582 (8.L1958a, RS-4): the RS reads `pdpp_token_kind` from the resolved context and treats the two Core
 * kinds each under its own rules; any other kind is unauthorized for Core operations. The rule is about the kind, so the
 * kind is varied on both kinds of bearer and on both Core read operations (a record read and a list read), each against a
 * control read of the same bearer, under the same grant, that the RS served:
 *  - an owner bearer reads the stored body; a client bearer under a grant that does not list it does not;
 *  - a client bearer whose stored kind is neither Core kind (an absolute URI no profile defines), or is "Client", is refused;
 *  - an owner bearer whose stored kind is such a URI is refused. The fixture supplies one owner bearer the suite may spoil
 *    for good (the narrower-scope owner bearer, or the one in use where every start issues a new one), so the owner is checked
 *    for the unknown kind only.
 */
export function localTokenKinds(family: ResourcesFamily): Promise<Record<"8.L1958a" | "RS-4", AssertionOutcome>> {
  const distinction = phase("Owner and client bearers dispatched by their resolved kind on a co-located server");
  const unknown = phase("A client bearer whose stored token kind is not a Core kind, and one that differs only by case");
  const ownerUnknown = phase("An owner bearer whose stored token kind is not a Core kind");
  const body = (response: PdppResponse) => object(object(response.json).data).body;
  const rowBody = (row: Record<string, unknown> | undefined) => object(row?.data).body;
  return (async () => {
    const first = await observeLeg(distinction, async () => {
      const facet = localFacet(family);
      const { cast, streams } = family.fixture;
      const primary = streams.find(({ name }) => name === cast.streams.primary);
      established(
        primary && !primary.requiredFields?.includes("body"),
        reason.fixture("seeded-body-outside-sampled-client", "A seeded body outside the sampled client grant's required fields")
      );
      const owner = needed(
        family.ownerToken,
        reason.control("resources.ownerToken", "An issued owner bearer for the co-located resource fixture")
      );
      const grant = await grantFor(family, [cast.instances.first]);
      const handle = servedHandle(grant, cast.instances.first);
      const ownerRead = await readLocal(family, facet, distinction, owner);
      const ownerList = await readLocal(family, facet, distinction, owner, { list: true });
      const clientRead = await readLocal(family, facet, distinction, grant.token, { instance: handle });
      const clientList = await readLocal(family, facet, distinction, grant.token, { list: true });
      decide(
        distinction,
        ownerRead,
        family,
        decodedRecordReply(ownerRead.response, cast.records.shared) && typeof body(ownerRead.response) === "string",
        "The owner bearer read the stored record with its body.",
        "The owner bearer did not receive the seeded record and its body."
      );
      decideList(
        distinction,
        ownerList,
        decodedListReply(ownerList.response) && typeof rowBody(sharedRow(family, ownerList.response, cast.instances.first)) === "string",
        "The owner bearer listed the stored record with its body.",
        "The owner bearer's list did not show the seeded record and its body."
      );
      decide(
        distinction,
        clientRead,
        family,
        decodedRecordReply(clientRead.response, cast.records.shared) && body(clientRead.response) === undefined,
        "The client bearer read its granted record with the ungranted body withheld.",
        "The client bearer did not receive its granted record with the ungranted body withheld."
      );
      const clientRow = sharedRow(family, clientList.response, handle);
      decideList(
        distinction,
        clientList,
        decodedListReply(clientList.response) && clientRow !== undefined && rowBody(clientRow) === undefined,
        "The client bearer listed its granted record with the ungranted body withheld.",
        "The client bearer's list did not show its granted record with the ungranted body withheld."
      );
    });
    const second = await observeLeg(unknown, async () => {
      const facet = localFacet(family);
      const { cast } = family.fixture;
      for (const change of ["kind-unknown", "kind-case"] as const) {
        // The same bearer is read before its stored kind changes (both operations served) and after (both refused), so the
        // kind is the only difference between the two reads.
        // biome-ignore lint/performance/noAwaitInLoops: each change uses its own grant, in order.
        const grant = await grantFor(family, [cast.instances.first]);
        const handle = servedHandle(grant, cast.instances.first);
        const before = await readLocal(family, facet, unknown, grant.token, { instance: handle });
        const listBefore = await readLocal(family, facet, unknown, grant.token, { list: true });
        established(
          served(family, before.response, handle, cast.titles.sharedFirst) &&
            decodedListReply(listBefore.response) &&
            sharedRow(family, listBefore.response, handle) !== undefined,
          reason.fixture("read-unchanged-grant-rs-serves", "A record read and a list read under an unchanged grant that the RS serves")
        );
        await facet.answer(grant.token, change);
        const after = await readLocal(family, facet, unknown, grant.token, { instance: handle });
        const listAfter = await readLocal(family, facet, unknown, grant.token, { list: true });
        const unrecognized = change === "kind-unknown";
        decide(
          unknown,
          after,
          family,
          denied(after.response),
          unrecognized
            ? "The resource server refused a record read by a bearer whose stored kind is not a Core kind."
            : "The resource server refused a record read by a bearer whose stored kind differs from a Core kind only by case.",
          unrecognized
            ? "The resource server authorized a record read by a bearer of an unrecognized kind."
            : "The resource server authorized a record read by a bearer whose kind is not exactly a Core kind."
        );
        decideList(
          unknown,
          listAfter,
          denied(listAfter.response),
          unrecognized
            ? "The resource server refused a list read by a bearer whose stored kind is not a Core kind."
            : "The resource server refused a list read by a bearer whose stored kind differs from a Core kind only by case.",
          unrecognized
            ? "The resource server authorized a list read by a bearer of an unrecognized kind."
            : "The resource server authorized a list read by a bearer whose kind is not exactly a Core kind."
        );
      }
    });
    const third = await observeLeg(ownerUnknown, async () => {
      const facet = localFacet(family);
      const { cast } = family.fixture;
      const spoiled = needed(
        (family.fixture.ownerQuery?.pageCursor?.narrowerScope ?? family.fixture.ownerQuery?.sessionScope)?.token ?? family.renewedOwnerToken?.(),
        reason.fixture(
          "owner-query-page-cursor-narrower-scope-token",
          "An owner bearer the suite may spoil for good (its stored kind changed), with its own scope"
        )
      );
      const before = await readLocal(family, facet, ownerUnknown, spoiled, { instance: cast.instances.first });
      const listBefore = await readLocal(family, facet, ownerUnknown, spoiled, { list: true, query: family.ownerReadScope ?? {} });
      established(
        served(family, before.response, cast.instances.first, cast.titles.sharedFirst) &&
          decodedListReply(listBefore.response) &&
          sharedRow(family, listBefore.response, cast.instances.first) !== undefined,
        reason.fixture("read-unchanged-owner-rs-serves", "A record read and a list read by an unchanged owner bearer that the RS serves")
      );
      await facet.answer(spoiled, "kind-unknown");
      established(
        family.renewedOwnerToken?.() !== spoiled,
        reason.control("identities.owner.renewedAtStart", "A new owner bearer from the start that followed the change, as the kit says each start issues")
      );
      const after = await readLocal(family, facet, ownerUnknown, spoiled, { instance: cast.instances.first });
      const listAfter = await readLocal(family, facet, ownerUnknown, spoiled, { list: true, query: family.ownerReadScope ?? {} });
      decide(
        ownerUnknown,
        after,
        family,
        denied(after.response),
        "The resource server refused a record read by an owner bearer whose stored kind is not a Core kind.",
        "The resource server authorized a record read by an owner bearer of an unrecognized kind."
      );
      decideList(
        ownerUnknown,
        listAfter,
        denied(listAfter.response),
        "The resource server refused a list read by an owner bearer whose stored kind is not a Core kind.",
        "The resource server authorized a list read by an owner bearer of an unrecognized kind."
      );
    });
    return { "8.L1958a": joinOutcomes([first, second, third]), "RS-4": joinOutcomes([first, second, third]) };
  })();
}

/**
 * Core 1469 (7-1469-1): grant schema major, declaration revision and HTTP contract version are three independent inputs.
 * Each is changed alone on a co-located server: the opaque declaration revision changes nothing the client sees; an
 * unsupported grant major is refused 400 `unsupported_version` under the supported HTTP contract; an unsupported HTTP
 * contract is refused the same way under an ordinary grant.
 */
export function localVersions(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = phase("Three independent version inputs on a co-located read");
  return observeLeg(seen, async () => {
    const facet = localFacet(family);
    const { cast } = family.fixture;
    const handle = (grant: ResourceGrant) => servedHandle(grant, cast.instances.first);
    const base = await grantFor(family, [cast.instances.first]);
    const normal = await readLocal(family, facet, seen, base.token, { instance: handle(base) });
    established(
      served(family, normal.response, handle(base), cast.titles.sharedFirst) && normal.response.headers.get(VERSION) === "0.1",
      reason.fixture(
        "successful-record-read-separate-captured",
        "A successful record read under an unchanged grant, with the Core 0.1 contract named"
      )
    );
    const contract = await readLocal(family, facet, seen, base.token, { instance: handle(base), unsupportedVersion: true });
    const revised = await grantFor(family, [cast.instances.first]);
    await facet.answer(revised.token, "declaration-revision", UNSUPPORTED);
    const declaration = await readLocal(family, facet, seen, revised.token, { instance: handle(revised) });
    const major = await grantFor(family, [cast.instances.first]);
    await facet.answer(major.token, "grant-major", UNSUPPORTED);
    const grant = await readLocal(family, facet, seen, major.token, { instance: handle(major) });
    decide(
      seen,
      declaration,
      family,
      served(family, declaration.response, handle(revised), cast.titles.sharedFirst) && declaration.response.headers.get(VERSION) === "0.1",
      "Changing only the stored declaration revision preserved the grant and the selected HTTP contract.",
      "The resource server treated an opaque declaration revision as a schema or HTTP version."
    );
    decide(
      seen,
      grant,
      family,
      refusal(grant.response, 400, "unsupported_version"),
      "An unsupported grant major was refused 400 unsupported_version while the supported HTTP contract was named.",
      "The resource server did not reject the unsupported grant major."
    );
    decide(
      seen,
      contract,
      family,
      refusal(contract.response, 400, "unsupported_version"),
      "An unsupported HTTP contract was refused 400 unsupported_version under an ordinary issued grant.",
      "The resource server did not reject the unsupported HTTP contract version."
    );
  });
}

/**
 * Core 2603 (RS-24c): an owner instance without a binding is outside the owner scope. The owner removes its second
 * connection through its own route (the product's answer is read, never assumed), and the case reads what the owner can
 * then see in each place a handle takes it to:
 *  - a record read by the ended handle, and by a handle that was never issued: both outside the owner scope (404 `not_found`);
 *  - the owner's list read: it shows the first connection's record, as it did before, and no row of the ended connection,
 *    which the same list showed before the removal;
 *  - the first connection stays readable by record read.
 * The list reads are the ones that tell "outside the scope" from "named by a handle that fails": a list names no handle.
 */
export function localOwnerBindings(family: ResourcesFamily): Promise<AssertionOutcome> {
  const owner = phase("An owner handle whose connection the owner ended");
  return (async () => {
    const { cast } = family.fixture;
    type State = { facet: Facet; ownerBearer: string };
    let state: State | undefined;
    const ready = await observeLeg(owner, async () => {
      state = {
        facet: localFacet(family),
        ownerBearer: needed(family.ownerToken, reason.control("resources.ownerToken", "An owner bearer with two stored connections")),
      };
    });
    if (!state) {
      return ready;
    }
    const { facet, ownerBearer } = state;
    const ended = await observeLeg(owner, async () => {
      const disconnect = needed(
        family.disconnectOwnerInstance?.bind(family),
        reason.control("resources.disconnectOwnerInstance", "An owner route that ends one of the owner's connections")
      );
      const before = await readLocal(family, facet, owner, ownerBearer, { instance: cast.instances.second });
      const listBefore = await readLocal(family, facet, owner, ownerBearer, { list: true });
      const complete = (local: Local) => decodedListReply(local.response) && object(local.response.json).has_more === false;
      established(
        served(family, before.response, cast.instances.second, cast.titles.sharedSecond) &&
          complete(listBefore) &&
          sharedRow(family, listBefore.response, cast.instances.first) !== undefined &&
          sharedRow(family, listBefore.response, cast.instances.second) !== undefined,
        reason.fixture(
          "readable-owner-record-before-removal",
          "The second connection's record readable by the owner, and listed with the first's, before the owner ends it"
        )
      );
      const answer = await disconnect(cast.instances.second);
      established(
        answer.status >= 200 && answer.status < 300,
        reason.fixture("owner-connection-ended-through-owner-route", `An owner connection ended through the owner route (it answered ${answer.status})`)
      );
      owner.cite("The owner ended one of its two connections through the product's own owner route and the product accepted it.");
      const ownerAfter = await readLocal(family, facet, owner, ownerBearer, { instance: cast.instances.second });
      const neverIssued = await readLocal(family, facet, owner, ownerBearer, { instance: `${cast.instances.second}-never-issued` });
      const ownerSibling = await readLocal(family, facet, owner, ownerBearer, { instance: cast.instances.first });
      const listAfter = await readLocal(family, facet, owner, ownerBearer, { list: true });
      decide(
        owner,
        ownerAfter,
        family,
        refusal(ownerAfter.response, 404, "not_found"),
        "The owner's handle for the ended connection was outside the owner scope (404 not_found).",
        "The resource server did not treat the owner handle without a stored instance as outside the owner scope."
      );
      decide(
        owner,
        neverIssued,
        family,
        refusal(neverIssued.response, 404, "not_found"),
        "An owner handle that was never issued was outside the owner scope too (404 not_found).",
        "The resource server did not treat an owner handle with no binding at all as outside the owner scope."
      );
      decide(
        owner,
        ownerSibling,
        family,
        served(family, ownerSibling.response, cast.instances.first, cast.titles.sharedFirst),
        "The owner's other connection stayed readable.",
        "The resource server did not preserve the owner's unrelated handle."
      );
      decideList(
        owner,
        listAfter,
        complete(listAfter) &&
          sharedRow(family, listAfter.response, cast.instances.first) !== undefined &&
          !dataOf(listAfter.response).some((row) => row.instance_id === cast.instances.second),
        "The owner's list still showed the first connection's record and no row of the ended connection.",
        "The owner's list showed a row of the ended connection, or lost the first connection's record."
      );
    });
    return joinOutcomes([ended, owner.outcome()]);
  })();
}

/**
 * Core 2010-2012 (8.3-16): the RS takes `required_fields` only from the grant it resolved. A client grant whose stored
 * frozen floor is empty is a valid document (Core AS item 51); the current declaration, the stored record's contents, its
 * primary key and an ordinary sibling grant all still name a floor. A sparse read that asks only for `title` must then
 * return exactly `title`: any other member came from one of the sources the RS must not use. The control is the same read
 * under an ordinary grant, which must return more than `title`, so the difference is the floor and nothing else.
 */
export async function localFrozenFloor(adapter: Pick<TargetAdapter, "families">): Promise<CaseVerdict> {
  const family = adapter.families?.resources;
  if (!family) {
    return notRun(reason.control("families.resources", "The resources family: client grants and the sparse read under each."));
  }
  const facet = family.introspection;
  if (!facet?.localEquivalent) {
    return notRun(reason.control("resources.introspection.localEquivalent", NO_LOCAL));
  }
  const { cast, streams } = family.fixture;
  const primary = streams.find(({ name }) => name === cast.streams.primary);
  const fields = [...new Set([...(primary?.requiredFields ?? []), "id", "title"])];
  const path = `${family.queryBase}${detailPath(family)}`;
  const read = (token: string, instance: string) =>
    requestCore(family.queryBase, path, {
      token,
      headers: { [VERSION]: "0.1" },
      query: { instance_id: instance, fields: "title" },
    });
  const members = (response: PdppResponse): string[] => Object.keys(object(object(response.json).data)).sort();
  try {
    const control = await grantOf(family, [{ name: cast.streams.primary, fields, instanceIds: [cast.instances.first] }]);
    const ordinary = await read(control.token, servedHandle(control, cast.instances.first));
    if (isNonDecision(ordinary.status)) {
      return inconclusive("A protocol decision for the sparse read under the ordinary grant.", evidenceOf(ordinary));
    }
    if (!decodedRecordReply(ordinary, cast.records.shared)) {
      return notRun(
        reason.fixture("read-unchanged-grant-rs-serves", `A sparse read under the ordinary grant that the RS serves (it answered ${ordinary.status}).`),
        evidenceOf(ordinary)
      );
    }
    if (members(ordinary).every((name) => name === "title")) {
      return notRun(
        reason.fixture(
          "distinguishable-declaration-floors",
          "A declared floor that adds a member beyond the requested one to a sparse read under an ordinary grant"
        ),
        evidenceOf(ordinary)
      );
    }
    const emptied = await grantOf(family, [{ name: cast.streams.primary, fields, instanceIds: [cast.instances.first] }]);
    await facet.answer(emptied.token, "floor-emptied");
    const sparse = await read(emptied.token, servedHandle(emptied, cast.instances.first));
    const evidence = [...evidenceOf(ordinary), ...evidenceOf(sparse)];
    if (isNonDecision(sparse.status)) {
      return inconclusive("A protocol decision for the sparse read under the grant with an empty frozen floor.", evidence);
    }
    if (!decodedRecordReply(sparse, cast.records.shared)) {
      return notRun(
        reason.fixture(
          "emptied-floor-grant-served",
          `A sparse read under the valid grant with an empty frozen floor that the RS serves (it answered ${sparse.status}).`
        ),
        evidence
      );
    }
    const extra = members(sparse).filter((name) => name !== "title");
    return extra.length === 0
      ? pass(evidence)
      : fail(
          `The sparse read under a grant whose frozen floor is empty returned ${extra.length} member(s) beyond the requested one, so the RS took them from a source other than the grant's frozen floor.`,
          evidence
        );
  } catch (error) {
    if (!isStopError(error)) {
      throw error;
    }
    return notRun(reason.fixture("floor-emptied-control", error.message));
  }
}
