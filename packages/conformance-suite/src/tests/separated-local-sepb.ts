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

/** One detail read of the shared record, with the protected request the throwaway server's proxy saw for it. */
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
  } = {}
): Promise<Local> {
  const { instance = family.fixture.cast.instances.first, query = {}, unsupportedVersion, trace } = options;
  const handled = facet.requests().length;
  const response = await seen.get(family, detailPath(family), {
    token,
    headers: { [VERSION]: unsupportedVersion ? UNSUPPORTED : "0.1" },
    query: { instance_id: instance, ...query },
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
  { response }: Local,
  family: ResourcesFamily,
  matches: boolean,
  success: string,
  failure: string
): void {
  seen.expectDecision(
    resourceDecision(
      response,
      () => matches,
      "A decoded Core record or refusal for the co-located resource probe",
      decodedRecordReply(response, family.fixture.cast.records.shared)
    ),
    success,
    failure
  );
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
 * kinds each under its own rules. An owner bearer reads the stored body; a client bearer under a grant that does not list
 * it does not; a stored kind that is neither (an absolute URI no profile defines) is refused. A stored kind written
 * "Client" is refused too, because kinds compare exactly.
 */
export function localTokenKinds(family: ResourcesFamily): Promise<Record<"8.L1958a" | "RS-4", AssertionOutcome>> {
  const distinction = phase("Owner and client bearers dispatched by their resolved kind on a co-located server");
  const unknown = phase("A stored token kind that is not a Core kind, and one that differs only by case");
  const body = (response: PdppResponse) => object(object(response.json).data).body;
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
      const ownerRead = await readLocal(family, facet, distinction, owner);
      const clientRead = await readLocal(family, facet, distinction, grant.token, { instance: servedHandle(grant, cast.instances.first) });
      decide(
        distinction,
        ownerRead,
        family,
        decodedRecordReply(ownerRead.response, cast.records.shared) && typeof body(ownerRead.response) === "string",
        "The owner bearer read the stored record with its body.",
        "The owner bearer did not receive the seeded record and its body."
      );
      decide(
        distinction,
        clientRead,
        family,
        decodedRecordReply(clientRead.response, cast.records.shared) && body(clientRead.response) === undefined,
        "The client bearer read its granted record with the ungranted body withheld.",
        "The client bearer did not receive its granted record with the ungranted body withheld."
      );
    });
    const second = await observeLeg(unknown, async () => {
      const facet = localFacet(family);
      const { cast } = family.fixture;
      for (const change of ["kind-unknown", "kind-case"] as const) {
        // A positive control under an unchanged grant, then the same selection under a grant whose stored kind changed.
        // biome-ignore lint/performance/noAwaitInLoops: each change uses its own grants, in order.
        const control = await grantFor(family, [cast.instances.first]);
        const before = await readLocal(family, facet, unknown, control.token, { instance: servedHandle(control, cast.instances.first) });
        established(
          served(family, before.response, servedHandle(control, cast.instances.first), cast.titles.sharedFirst),
          reason.fixture("read-unchanged-grant-rs-serves", "A read under an unchanged grant that the RS serves")
        );
        const changed = await grantFor(family, [cast.instances.first]);
        await facet.answer(changed.token, change);
        const after = await readLocal(family, facet, unknown, changed.token, { instance: servedHandle(changed, cast.instances.first) });
        decide(
          unknown,
          after,
          family,
          denied(after.response),
          change === "kind-unknown"
            ? "The resource server refused a bearer whose stored kind is not a Core kind."
            : "The resource server refused a bearer whose stored kind differs from a Core kind only by case.",
          change === "kind-unknown"
            ? "The resource server authorized a bearer of an unrecognized kind."
            : "The resource server authorized a bearer whose kind is not exactly a Core kind."
        );
      }
    });
    return { "8.L1958a": joinOutcomes([first, second]), "RS-4": joinOutcomes([first, second]) };
  })();
}

/** The records an unsupported stored grant major decides besides 7-1469-1 (Core 2417). */
export type GrantMajorRecords = Readonly<Record<"8.L2417a" | "8.L2417c", AssertionOutcome>>;

const GRANT_MAJOR_UNDECIDED = "A decoded Core record or refusal for the read under an unsupported stored grant major";

/**
 * Core 2417 on the read under a grant whose stored schema major no build supports, made while the supported HTTP contract
 * was named, after the same selection was served under an unchanged grant on the same server.
 *   - 8.L2417a: the refusal is classified 400 `unsupported_version` for the grant-schema reason alone (the HTTP-contract
 *     reason is RS-11a's arm).
 *   - 8.L2417c: the grant is not reinterpreted. A server that read the grant as a supported one would serve the record the
 *     unchanged grant served; a refusal that carries no record data is the only answer without that reading.
 */
export function grantMajorRecords(
  from: Observation,
  response: PdppResponse,
  family: ResourcesFamily,
  /** On a separated server, the RS-to-AS lookups that carried the unsupported major for this read. */
  lookups: readonly string[] = []
): GrantMajorRecords {
  const classified = phase("Core 2417: a read under an unsupported stored grant major, the supported HTTP contract named");
  const kept = phase("Core 2417: an unsupported stored grant major is not reinterpreted as a supported grant");
  const record = decodedRecordReply(response, family.fixture.cast.records.shared);
  for (const seen of [classified, kept]) {
    seen.adopt(from, response);
    for (const lookup of lookups) {
      seen.cite(lookup);
    }
  }
  classified.expectDecision(
    resourceDecision(response, () => refusal(response, 400, "unsupported_version"), GRANT_MAJOR_UNDECIDED, record),
    "The read under an unsupported grant major was refused 400 unsupported_version while the supported HTTP contract was named.",
    `The read under an unsupported grant major answered ${response.status} ${String(errorOf(response).code)}, not 400 unsupported_version, while the supported HTTP contract was named.`
  );
  kept.expectDecision(
    resourceDecision(
      response,
      () => !record && response.status >= 400 && object(response.json).data === undefined,
      GRANT_MAJOR_UNDECIDED,
      record
    ),
    "The read under an unsupported grant major was refused with no record data, where the same selection under an unchanged grant was served.",
    `The read under an unsupported grant major answered ${response.status} with record data: the grant was read as a supported one.`
  );
  return { "8.L2417a": classified.outcome(), "8.L2417c": kept.outcome() };
}

/**
 * Core 1469 (7-1469-1): grant schema major, declaration revision and HTTP contract version are three independent inputs.
 * Each is changed alone on a co-located server: the opaque declaration revision changes nothing the client sees; an
 * unsupported grant major is refused 400 `unsupported_version` under the supported HTTP contract; an unsupported HTTP
 * contract is refused the same way under an ordinary grant. The grant-major read also decides Core 2417's grant-schema
 * arms (`grantMajorRecords`); a stop before that read leaves them where it leaves 7-1469-1.
 */
export async function localVersions(family: ResourcesFamily): Promise<Readonly<Record<string, AssertionOutcome>>> {
  const seen = phase("Three independent version inputs on a co-located read");
  let arms: GrantMajorRecords | undefined;
  const versions = await observeLeg(seen, async () => {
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
    arms = grantMajorRecords(seen, grant.response, family);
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
  return { "7-1469-1": versions, ...(arms ?? { "8.L2417a": versions, "8.L2417c": versions }) };
}

/**
 * Core 2603 (RS-24c): an owner handle that names no stored instance fails closed. The owner removes its second
 * connection through its own route (the product's answer is read, never assumed): the owner's handle for it is outside
 * the owner scope (404 `not_found`), and the first connection stays readable.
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
      established(
        served(family, before.response, cast.instances.second, cast.titles.sharedSecond),
        reason.fixture("readable-owner-record-before-removal", "The second connection's record readable by the owner before the owner ends it")
      );
      const answer = await disconnect(cast.instances.second);
      established(
        answer.status >= 200 && answer.status < 300,
        reason.fixture("owner-connection-ended-through-owner-route", `An owner connection ended through the owner route (it answered ${answer.status})`)
      );
      owner.cite("The owner ended one of its two connections through the product's own owner route and the product accepted it.");
      const ownerAfter = await readLocal(family, facet, owner, ownerBearer, { instance: cast.instances.second });
      const ownerSibling = await readLocal(family, facet, owner, ownerBearer, { instance: cast.instances.first });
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
        ownerSibling,
        family,
        served(family, ownerSibling.response, cast.instances.first, cast.titles.sharedFirst),
        "The owner's other connection stayed readable.",
        "The resource server did not preserve the owner's unrelated handle."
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
