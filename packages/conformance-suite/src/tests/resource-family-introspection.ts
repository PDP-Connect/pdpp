// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resource server's own side of introspection (Core 8.L1957a to 8.L2018a): how it calls the
// authorization server, how long it trusts an answer, and that it enforces the answer it got. Each
// record is decided by the RS-to-AS call captured at the authorization server boundary, cited
// shape-only, together with what the RS then answered the client. A target that cannot hand back the
// capture leaves every record here Not verified.

import { established, isStop, needed, stop } from "../harness/case-stop.ts";
import type {
  IntrospectionAnswerChange,
  ResourceIntrospectionCall,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  ResourcesFamily,
} from "../harness/families/resources.ts";
import { waitForCaseWallClock } from "../harness/case-time-limit.ts";
import { unavailableMember } from "../harness/family.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired, isNonDecision, request } from "../harness/http.ts";
import { captureHeaderNames } from "../harness/http-evidence-shape.ts";
import { protocolValue } from "../harness/published-failure.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { clientAnswer, openPeer, readWithPeer, servedBindings } from "./peer-as-reads.ts";
import {
  clientInstanceQuery,
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  grantOf,
  joinOutcomes,
  matchesResourceError,
  matchesResourceErrorTable,
  Observation,
  object,
  observeLeg,
} from "./resource-family-kit.ts";
import { observedConditionAbsent, topologyEvidence } from "./resource-topology-evidence.ts";

const TRAILING_SLASH = /\/$/u;
const FORM = "application/x-www-form-urlencoded";
const CACHE_SECONDS = 60;
const CAPTURE = "The resource server's RS-to-AS introspection capture, with a cooperating authorization server";
const CHALLENGE_PART = /(?:[^",]|"(?:[^"\\]|\\.)*")+/gu;
const AUTH_SCHEME = /^(?<scheme>[^\s=]+)(?:[ \t]+(?![ \t]*=)|$)/u;
const INVALID_TOKEN = /^(?<parameter>[^\s=]+)\s*=\s*(?:"invalid_token"|invalid_token)$/u;

function challengesInvalidToken(response: PdppResponse): boolean {
  const parts = response.headers.get("www-authenticate")?.match(CHALLENGE_PART) ?? [];
  let bearer = false;
  for (const value of parts) {
    const part = value.trim();
    const scheme = AUTH_SCHEME.exec(part);
    if (scheme) {
      bearer = scheme.groups?.scheme?.toLowerCase() === "bearer";
    }
    if (
      bearer &&
      INVALID_TOKEN.exec(part.slice(scheme?.[0].length ?? 0))?.groups?.parameter?.toLowerCase() === "error"
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether the target can record the RS-to-AS introspection calls. A facet whose `calls` stops with a typed reason
 * (a co-located product exposes no such route) records nothing, so it does not stand in for a cooperating AS.
 */
function capturesIntrospectionCalls(family: ResourcesFamily): boolean {
  if (!family.introspection) {
    return false;
  }
  try {
    family.introspection.calls();
    return true;
  } catch (error) {
    if (isStop(error)) {
      return false;
    }
    throw error;
  }
}

function facetOf(family: ResourcesFamily): ResourceIntrospectionFacet {
  return needed(
    family.introspection,
    reason.control("resources.introspection", unavailableMember(family, "introspection", CAPTURE))
  );
}

/** One captured call, as safe report text: header names only, body shape only, kind as a closed category. */
export function describeIntrospectionCall(call: ResourceIntrospectionCall): string {
  const headers = JSON.stringify(captureHeaderNames(call.request.headerNames));
  const expiry = call.expiresIn === undefined ? "absent" : `${call.expiresIn} s after the call`;
  return `RS-to-AS introspection for protected request #${call.inbound}: ${call.request.method} (introspection endpoint) → HTTP ${call.status}; request header names: ${headers}; request media type: ${call.requestMedia === undefined ? "(none)" : protocolValue(call.requestMedia)}; answer shape: ${call.body}; active: ${call.active}; token kind: ${protocolValue(call.kind)}; exp: ${expiry}`;
}

interface Read {
  readonly calls: readonly ResourceIntrospectionCall[];
  readonly protectedRequest?: ResourceProtectedRequest;
  readonly response: PdppResponse;
}

/** A records read of one stream with the bearer, and the introspection calls the RS made for it. */
async function readIntrospected(
  family: ResourcesFamily,
  seen: Observation,
  token: string,
  stream: string,
  detail?: { readonly id: string; readonly query: Readonly<Record<string, string>> }
): Promise<Read> {
  const facet = facetOf(family);
  const before = facet.calls().length;
  const handled = facet.requests().length;
  const records = `/streams/${encodeURIComponent(stream)}/records`;
  const path = detail ? `${records}/${encodeURIComponent(detail.id)}` : records;
  const response = await seen.get(family, path, { token, query: detail ? detail.query : { limit: "1" } });
  const trace = facet.requests().slice(handled);
  const inbound = trace.at(-1)?.inbound;
  const calls =
    inbound === undefined
      ? []
      : facet
          .calls()
          .slice(before)
          .filter((call) => call.inbound === inbound);
  const [request] = trace;
  const expectedPath = new URL(family.queryBase).pathname.replace(TRAILING_SLASH, "") + path;
  const protectedRequest =
    trace.length === 1 && request?.path === expectedPath && request.status === response.status ? request : undefined;
  return { calls, response, ...(protectedRequest && { protectedRequest }) };
}

/** A fresh client grant over the primary stream's first instance, with the fields the stream requires. */
async function freshGrant(family: ResourcesFamily): Promise<string> {
  const { instances, streams } = family.fixture.cast;
  const declared = family.fixture.streams.find(({ name }) => name === streams.primary);
  const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
  const { token } = await grantOf(family, [{ name: streams.primary, fields, instanceIds: [instances.first] }]);
  return token;
}

/** The read's own introspection call, which the RS must have made: the token was never seen before. */
function onlyCall(seen: Observation, { calls }: Read, what: string): ResourceIntrospectionCall {
  const [call] = calls;
  if (!call) {
    throw stop.fixture("rs-introspection-call-captured", `An RS-to-AS introspection call captured for ${what}`);
  }
  for (const each of calls) {
    seen.cite(describeIntrospectionCall(each));
  }
  return call;
}

// ---------------------------------------------------------------------------------------------------
// The call itself: one authenticated RFC 7662 request per protected request.

function decidedRead(response: PdppResponse): boolean {
  return !isNonDecision(response.status) && response.status < 500 && !isCursorExpired(response);
}

function observeLookup(seen: Observation, read: Read, label: string, decoded: boolean): boolean {
  for (const each of read.calls) {
    seen.cite(describeIntrospectionCall(each));
  }
  if (!decidedRead(read.response)) {
    seen.unresolved(`A decided ${label} from which to judge the introspection boundary.`);
    return false;
  }
  if (read.calls.length > 1) {
    seen.expect(false, "", `The RS made ${read.calls.length} introspection calls while handling one ${label}.`, [
      read.response,
    ]);
    return false;
  }
  if (!(decoded && read.calls[0]?.status === 200)) {
    return false;
  }
  seen.expect(true, `The RS made one introspection call while handling the ${label}.`, "", [read.response]);
  return true;
}

async function proveSingleLookup(family: ResourcesFamily, seen: Observation, list: Read): Promise<AssertionOutcome> {
  const [first] = dataOf(list.response);
  const listObserved = observeLookup(seen, list, "client list", decodedListReply(list.response));
  if (!listObserved) {
    // Only this record is open; the same read still decides how the RS authenticated and formed its request.
    return seen.failed
      ? seen.outcome()
      : {
          outcome: "inconclusive",
          reason: reason.rerun("A decoded client list with its correlated successful introspection response"),
        };
  }
  const recordDetail = new Observation("RS-to-AS introspection calls for a client record detail");
  let detailObserved = false;
  const { instances, streams } = family.fixture.cast;
  if (typeof first?.id === "string") {
    await observeLeg(recordDetail, async () => {
      const declared = family.fixture.streams.find(({ name }) => name === streams.primary);
      const grant = await grantOf(family, [
        {
          name: streams.primary,
          fields: [...new Set([...(declared?.requiredFields ?? []), "id", "title"])],
          instanceIds: [instances.first],
        },
      ]);
      const id = first.id as string;
      const detail = await readIntrospected(family, recordDetail, grant.token, streams.primary, {
        id,
        query: clientInstanceQuery(family, grant, instances.first),
      });
      detailObserved = observeLookup(
        recordDetail,
        detail,
        "client record detail",
        decodedRecordReply(detail.response, id)
      );
      if (recordDetail.failed || detailObserved) {
        for (const call of detail.calls) {
          seen.cite(describeIntrospectionCall(call));
        }
        seen.adopt(recordDetail, detail.response);
        seen.expect(
          !recordDetail.failed,
          "The RS made one corresponding AS lookup for the client record detail.",
          "The RS made more than one AS lookup for the same client record detail.",
          [detail.response]
        );
      }
    });
  }
  return seen.sampledOutcome(
    "8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection",
    detailObserved
      ? "One successful AS introspection response per observed client list and record detail, each using a fresh grant; other routes were not sampled."
      : "One successful AS introspection response for one observed client list with a fresh grant; no qualifying record detail or other route was observed."
  );
}

/**
 * 8.L2006c and 8.3-1 are Core duties of a separated RS (1991). They are their own case so that the target's
 * `separated-topology` declaration can close exactly them; 8.L1957a, which every RS owes, has its own case below.
 */
const oneAuthenticatedCall = defineCase(
  "rs-resolves-each-request-with-one-authenticated-introspection",
  ["8.L2006c", "8.3-1"],
  async (family, context) => {
    const colocated = topologyEvidence(context, "co-located");
    const peerCapture = capturesIntrospectionCalls(family) && !resolvesLocally(family);
    if (!(peerCapture || family.openSeparatedResources) && family.resourceTopology !== "separated" && colocated) {
      // A co-located deployment's manifest observes the separated duties' condition absent.
      return {
        byRecord: {
          "8.L2006c": observedConditionAbsent("8.L2006c", colocated),
          "8.3-1": observedConditionAbsent("8.3-1", colocated),
        },
      };
    }
    facetOf(family);
    const token = await freshGrant(family);
    const lookups = new Observation("RS-to-AS introspection calls for one client read");
    const authenticated = new Observation("RS authentication at the introspection endpoint");
    const served = await readIntrospected(family, lookups, token, family.fixture.cast.streams.primary);
    const onlyLookup = await proveSingleLookup(family, lookups, served);
    return {
      byRecord: {
        "8.L2006c": onlyLookup,
        "8.3-1": await observeLeg(authenticated, () => {
          for (const call of served.calls) {
            authenticated.cite(describeIntrospectionCall(call));
          }
          const [first] = served.calls;
          if (!first) {
            throw stop.fixture(
              "rs-introspection-call-captured-client",
              "An RS-to-AS introspection call captured for a client read"
            );
          }
          for (const call of served.calls) {
            if (call.authenticated === undefined) {
              authenticated.unresolved(
                "the authorization server's authentication decision on the correlated introspection call"
              );
            } else {
              authenticated.expect(
                call.authenticated,
                "The authorization server authenticated the resource server.",
                "The authorization server did not authenticate the resource server."
              );
            }
          }
          return Promise.resolve();
        }),
      },
    };
  }
);

/**
 * Core 1957: the RS "resolves the access token through authenticated RFC 7662 introspection or a local equivalent for
 * co-located deployments". A separated target is judged on the RFC 7662 form its lookup took. A target with no separated
 * boundary is judged on the local equivalent: the revoked-grant read shows the server resolving each bearer itself, and the
 * connect trace (or a co-located manifest) shows it asked no authorization server.
 */
const bearerResolution = defineCase(
  "rs-resolves-the-bearer-through-introspection-or-a-local-equivalent",
  ["8.L1957a"],
  async (family, context) => {
    const peerCapture = capturesIntrospectionCalls(family) && !resolvesLocally(family);
    if (!(peerCapture || family.openSeparatedResources) && family.resourceTopology !== "separated") {
      // Core 1957 allows "a local equivalent for co-located deployments". Where no facet can revoke, the record keeps its
      // capture reason.
      const colocated = topologyEvidence(context, "co-located") ?? (await measuredCoLocation(family));
      return {
        byRecord: {
          "8.L1957a":
            colocated && family.introspection
              ? await localRevokedRead(family)
              : ({ outcome: "not-run", reason: reason.fixture("capture", CAPTURE) } as const),
        },
      };
    }
    facetOf(family);
    const token = await freshGrant(family);
    const form = new Observation("RS-to-AS introspection request form");
    const served = await readIntrospected(family, form, token, family.fixture.cast.streams.primary);
    return {
      byRecord: {
        "8.L1957a": await observeLeg(form, () => {
          for (const call of served.calls) {
            form.cite(describeIntrospectionCall(call));
          }
          const [first] = served.calls;
          if (!first) {
            throw stop.fixture(
              "rs-introspection-call-captured-client",
              "An RS-to-AS introspection call captured for a client read"
            );
          }
          for (const call of served.calls) {
            const formPost =
              call.request.method === "POST" && call.requestMedia?.split(";", 1)[0]?.trim().toLowerCase() === FORM;
            if (formPost && call.tokenMatched === undefined) {
              form.unresolved("the authorization server's correlation of the form token with the protected bearer");
            } else {
              form.expect(
                formPost && call.tokenMatched === true,
                "The RS sent an RFC 7662 form POST for the protected bearer.",
                "The RS did not send an RFC 7662 form POST for the protected bearer."
              );
            }
          }
          return Promise.resolve();
        }),
      },
    };
  }
);

// ---------------------------------------------------------------------------------------------------
// Caching: a cached positive answer ages out by 60 seconds, and never outlives exp.

/** Judge the reply after the fixture establishes inactivity and the applicable cache bound elapses. */
export function inactiveReadDecision(response: PdppResponse): boolean | undefined {
  if (
    response.status === 401 &&
    (challengesInvalidToken(response) || matchesResourceError(response, "authentication_error"))
  ) {
    return true;
  }
  if (servedFixtureData(response)) {
    return false;
  }
  return undefined;
}

function servedFixtureData(response: PdppResponse): boolean {
  return (
    decodedListReply(response) &&
    dataOf(response).some((record) => typeof record.id === "string" && typeof record.instance_id === "string")
  );
}

async function agesOut(
  family: ResourcesFamily,
  seen: Observation,
  change: IntrospectionAnswerChange,
  wait: (first: { readonly expiresIn?: number }) => number | undefined,
  rule: string
): Promise<void> {
  const facet = facetOf(family);
  // An ordinary token of an hour never comes near its exp in a case: ask for short ones before the grant is issued.
  if (change === "exp-soon") await facet.shortenTokens?.();
  const { instances, streams } = family.fixture.cast;
  const { primary } = streams;
  const declared = family.fixture.streams.find(({ name }) => name === primary);
  const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
  const grant = await grantOf(family, [{ name: primary, fields, instanceIds: [instances.first] }]);
  const { token } = grant;
  await facet.answer(token, change);
  const first = await readIntrospected(family, seen, token, primary);
  for (const each of first.calls) {
    seen.cite(describeIntrospectionCall(each));
  }
  const call = first.calls.find((each) => each.active);
  const local = first.calls.length === 0 ? first.protectedRequest?.localAuthorization : undefined;
  const initial = call ?? local;
  if (!(servedFixtureData(first.response) && initial?.active)) {
    throw stop.fixture(
      "active-introspected-read",
      "A first read that served granted fixture data with an observed active authorization"
    );
  }
  const seconds = wait(initial);
  if (seconds === undefined) {
    throw stop.fixture("active-answer-whose-exp-lets", `An active answer whose exp lets the ${rule} be told apart`);
  }
  if (call) {
    await facet.answer(token, "inactive");
  } else if (facet.revoke) {
    await facet.revoke(grant);
  } else {
    seen.unresolved("A fixture control that establishes revocation for a locally resolved grant");
    return;
  }
  await facet.advance(seconds);
  const later = await readIntrospected(family, seen, token, primary);
  for (const each of later.calls) {
    seen.cite(describeIntrospectionCall(each));
  }
  if (local) {
    const firstAt = first.protectedRequest?.at;
    const laterAt = later.protectedRequest?.at;
    if (firstAt === undefined || laterAt === undefined || laterAt - firstAt < seconds || later.calls.length > 0) {
      seen.unresolved(
        "Correlated local protected-read observations across the required clock advance, with no external introspection call"
      );
      return;
    }
    seen.cite(
      "The fixture recorded local active resolution before revocation and a protected reply after the clock bound."
    );
  }
  const decision = inactiveReadDecision(later.response);
  if (decision === undefined || later.calls.some((each) => each.active)) {
    seen.unresolved(`a deciding resource response on an inactive bearer after the ${rule}`);
    return;
  }
  if (!decision && later.calls.length > 0) {
    // The RS asked again after the bound, so the cached answer did not outlive it. Serving after a fresh inactive
    // answer breaks the activity duty (8.1-4), which has its own case; it is not a cache-age failure.
    seen.expect(
      true,
      `After ${seconds} s the RS resolved the same bearer again instead of using its cached answer (${rule}).`,
      "",
      [later.response]
    );
    return;
  }
  seen.expect(
    decision,
    `After ${seconds} s the RS refused the inactive bearer (${rule}).`,
    `After ${seconds} s the RS still served granted records to the inactive bearer (${rule}).`,
    [later.response]
  );
}

const cacheAgesOut = defineCase(
  "rs-cached-introspection-ages-out",
  ["8.L1957b", "8.L2018a", "RS-3c", "S10-token-security-4"],
  async (family) => {
    facetOf(family);
    const sixty = new Observation("Cached introspection after 60 seconds");
    const expiry = new Observation("Cached introspection after exp");
    // No exp: only the 60-second bound applies.
    const boundedAge = await observeLeg(sixty, () =>
      agesOut(
        family,
        sixty,
        "exp-absent",
        ({ expiresIn }) => (expiresIn === undefined || expiresIn > CACHE_SECONDS + 1 ? CACHE_SECONDS + 1 : undefined),
        "60-second bound"
      )
    );
    // exp a few seconds out: the exp bound applies well inside 60 seconds.
    const boundedExpiry = await observeLeg(expiry, () =>
      agesOut(
        family,
        expiry,
        "exp-soon",
        (first) => {
          const { expiresIn } = first;
          return expiresIn !== undefined && expiresIn >= 0 && expiresIn + 1 < CACHE_SECONDS ? expiresIn + 1 : undefined;
        },
        "exp bound"
      )
    );
    const bounds = joinOutcomes([boundedAge, boundedExpiry]);
    return {
      byRecord: {
        "8.L1957b": bounds,
        "8.L2018a": bounds,
        "RS-3c": bounds,
        "S10-token-security-4": bounds,
      },
    };
  }
);

// ---------------------------------------------------------------------------------------------------
// Enforcement from the answer: a changed answer decides the read, whatever the RS knows otherwise.

interface Leg {
  readonly calls: readonly ResourceIntrospectionCall[];
  readonly response: PdppResponse;
  readonly seen: Observation;
}

/** One read under a fresh grant whose introspection answer the authorization server changed. */
async function changedRead(
  family: ResourcesFamily,
  source: string,
  change: IntrospectionAnswerChange,
  stream?: string
): Promise<Leg | { readonly missing: string }> {
  try {
    const seen = new Observation(source);
    const token = await freshGrant(family);
    await facetOf(family).answer(token, change, stream);
    const result = await readIntrospected(family, seen, token, family.fixture.cast.streams.primary);
    // A co-located facet changes the state the RS resolves locally: there is no call to capture, and `answer` confirmed
    // the change. The read's own answer decides.
    if (!facetOf(family).localEquivalent) {
      onlyCall(seen, result, `a read whose introspection answer was changed (${change})`);
    } else {
      seen.cite(`A read under a stored change confirmed by the product's operator control (${change}); no RS-to-AS call exists on a co-located server.`);
    }
    return { response: result.response, seen, calls: result.calls };
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return { missing: error.message };
  }
}

/** The changed introspection answer was observed on this request. Judge the resulting refusal at the wire. */
function expectRefused(
  seen: Observation,
  response: PdppResponse,
  what: string,
  exact?: { readonly code: string; readonly status: number; readonly tableType?: true }
): void {
  const matches = exact
    ? response.status === exact.status &&
      (exact.tableType ? matchesResourceErrorTable(response, exact.code) : matchesResourceError(response, exact.code))
    : response.status >= 400 && response.status < 500;
  const wanted = exact ? `${exact.status} ${exact.code}` : "a refusal";
  seen.expectResponse(
    response,
    matches,
    `The RS answered ${wanted} to a read under ${what}.`,
    `The RS answered HTTP ${response.status} to a read under ${what}, without the required ${wanted} classification.`,
    `A resource response to the read under ${what}`
  );
}

/** One record decided by one changed read. */
function refused(
  read: Leg | { readonly missing: string },
  what: string,
  exact?: { readonly code: string; readonly status: number; readonly tableType?: true }
): AssertionOutcome {
  if ("missing" in read) {
    return { outcome: "not-run", reason: reason.fixture("read-missing", read.missing) };
  }
  expectRefused(read.seen, read.response, what, exact);
  return read.seen.outcome();
}

/** One record decided by the exact refusal of several changed reads, judged in an observation of its own. */
function refusedExactly(
  source: string,
  reads: readonly (readonly [Leg | { readonly missing: string }, string])[],
  exact: { readonly code: string; readonly status: number; readonly tableType?: true }
): AssertionOutcome {
  const seen = new Observation(source);
  const gaps: string[] = [];
  for (const [read, what] of reads) {
    if ("missing" in read) {
      gaps.push(read.missing);
      continue;
    }
    seen.adopt(read.seen, read.response);
    for (const call of read.calls) {
      seen.cite(describeIntrospectionCall(call));
    }
    expectRefused(seen, read.response, what, exact);
  }
  if (gaps.length > 0 && !seen.failed) {
    return { outcome: "not-run", reason: reason.fixture("gaps-join", gaps.join("; ")) };
  }
  return seen.outcome();
}

/** A control: the same kind of grant, unchanged, is served. Without it a refusal says nothing. */
async function control(family: ResourcesFamily): Promise<void> {
  const seen = new Observation("Unchanged introspected read");
  const token = await freshGrant(family);
  const result = await readIntrospected(family, seen, token, family.fixture.cast.streams.primary);
  if (!decodedListReply(result.response)) {
    throw stop.fixture(
      "read-unchanged-grant-rs-serves",
      `A read under an unchanged grant that the RS serves (it answered ${result.response.status})`
    );
  }
}

/**
 * Core 8.1-4: a read under an answer with `active: false` from the suite's peer authorization server. Two answers: the bare
 * `{"active": false}` of RFC 7662, and an inactive answer that still carries the grant's members, which an RS that keys on
 * anything but `active` would serve.
 */
function inactivePeerRead(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("Read under an inactive answer from the peer authorization server");
  return observeLeg(seen, async () => {
    const arms = [
      await peerClientRead(family, seen, { label: "inactive", change: "inactive" }),
      await peerClientRead(family, seen, { label: "inactive-with-grant-members", set: { active: false } }),
    ];
    for (const { response } of arms) {
      if (!decidedRead(response)) {
        seen.unresolved("a decided protected reply for the inactive answer");
        return;
      }
      seen.expectResponse(
        response,
        challengesInvalidToken(response),
        "The inactive bearer was challenged with error=invalid_token.",
        "The response omitted the required Bearer invalid_token challenge.",
        "a response to the inactive bearer"
      );
      expectRefused(seen, response, "an answer with active: false", { status: 401, code: "authentication_error" });
    }
  });
}

/** A co-located facet resolves tokens from the server's own state: no RS-to-AS call exists to capture (Core 1957, 2006). */
function resolvesLocally(family: ResourcesFamily): boolean {
  return family.introspection?.localEquivalent === true;
}

/**
 * Core 1957 for a co-located server ("a local equivalent for co-located deployments"): an unrevoked client grant is served and another is
 * ended through the product's ordinary revocation, and the next read is refused as an inactive token. The server
 * resolved the bearer from its own state, so the refusal can only come from that resolution.
 */
export function localRevokedRead(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("Client read before and after the product revokes the grant");
  return observeLeg(seen, async () => {
    const facet = facetOf(family);
    const path = `/streams/${encodeURIComponent(family.fixture.cast.streams.primary)}/records`;
    // The control is a second, unrevoked grant, so a refusal of the revoked one cannot come from an answer cached
    // before the revocation (Core 2018 lets a server keep one for up to 60 seconds).
    const before = await seen.get(family, path, { token: await freshGrant(family), query: { limit: "1" } });
    established(
      decodedListReply(before),
      reason.fixture(
        "read-unchanged-grant-rs-serves",
        `A read under an unchanged grant that the RS serves (it answered ${before.status})`
      )
    );
    seen.expect(true, "An unrevoked grant of the same kind was served.", "", [before]);
    const token = await freshGrant(family);
    await facet.answer(token, "inactive");
    const after = await seen.get(family, path, { token, query: { limit: "1" } });
    if (!decidedRead(after)) {
      seen.unresolved("a decided protected reply after the product revoked the grant");
      return;
    }
    seen.expectResponse(
      after,
      challengesInvalidToken(after),
      "The revoked bearer was challenged with error=invalid_token.",
      "The response omitted the required Bearer invalid_token challenge.",
      "a response to the revoked bearer"
    );
    // Core 2434: an RS that reads grant lifecycle state itself, as a co-located one does, may name the cause.
    const code = matchesResourceError(after, "grant_revoked") ? "grant_revoked" : "authentication_error";
    expectRefused(seen, after, "a grant the product revoked", { status: 401, code });
    seen.cite(
      "A client token with an active answer but no resolved grant cannot be built on a co-located server: token_kind is NOT NULL, and a token with no grant resolves inactive (tokens.ts:489-497). The revoked grant is the reachable arm."
    );
  });
}

/**
 * The resource server's published authorization servers (RFC 9728), read from its own reply, and the issuer's own metadata
 * (RFC 8414) read from the server it names. When the only issuer named is on the resource's own origin and that origin's
 * metadata answers for exactly that issuer, the server is its own authorization server: both documents are the product's
 * replies, not a value the kit declares. Any other answer returns undefined and nothing is selected.
 */
async function servedOwnAuthorizationServer(
  family: ResourcesFamily
): Promise<readonly [AssertionEvidence, AssertionEvidence] | undefined> {
  const origin = URL.parse(family.queryBase)?.origin;
  if (!origin) return undefined;
  const resourceUrl = `${origin}/.well-known/oauth-protected-resource`;
  const resource = await request(origin, resourceUrl, { redirect: "manual" });
  const listed = object(resource.json).authorization_servers;
  if (resource.status !== 200 || !Array.isArray(listed) || listed.length !== 1 || typeof listed[0] !== "string") return undefined;
  const issuer = URL.parse(listed[0]);
  if (!issuer || issuer.origin !== origin || issuer.search || issuer.hash) return undefined;
  const path = issuer.pathname === "/" ? "" : issuer.pathname.replace(/\/+$/u, "");
  const metadataUrl = `${origin}/.well-known/oauth-authorization-server${path}`;
  const metadata = await request(origin, metadataUrl, { redirect: "manual" });
  if (metadata.status !== 200 || object(metadata.json).issuer !== listed[0]) return undefined;
  return [
    {
      source: `GET ${resourceUrl}`,
      observation: `The resource server's own metadata answered HTTP 200 and lists exactly one authorization server, ${listed[0]}, on the resource's own origin.`,
    },
    {
      source: `GET ${metadataUrl}`,
      observation: `That authorization server's metadata, served from the same origin, answered HTTP 200 with issuer ${listed[0]}, and names no other authorization server.`,
    },
  ];
}

interface MeasuredCoLocation {
  readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]];
  /** The server connected to its own listener while it decided the reads: it may have asked itself about a token. */
  readonly askedItself: boolean;
}

const measuredColocation = new WeakMap<object, Promise<MeasuredCoLocation | undefined>>();

/** A connect to a name server is not a request to an authorization server. */
const DNS_PORT = 53;

/**
 * The co-located deployment, measured: the server's outbound connections are traced from outside its process while it
 * serves an unrevoked grant and refuses a revoked one at once. A server that asked an authorization server about either
 * bearer would have opened a connection. No connection (other than DNS) is the observation that the server resolves
 * tokens itself, so the duties that apply only to a separate authorization server's answer do not apply to it. Without
 * the trace, or with any connection, nothing is selected and the records keep their reason.
 *
 * A product may give its two roles one port each. Then the suite must also see, on the traced instance, one process hold
 * both listeners, and that process may connect only to those two ports from the moment it starts. A process that only
 * forwards to separate servers has to connect to them, so it never passes.
 */
export async function measuredCoLocation(family: ResourcesFamily): Promise<MeasuredCoLocation["evidence"] | undefined> {
  return (await coLocationOf(family))?.evidence;
}

const asksItself = async (family: ResourcesFamily): Promise<boolean> => (await coLocationOf(family))?.askedItself === true;

/** The suite's own log (not a verdict): why no co-location was measured, so the cases that then do not run can be read. */
function unmeasured(why: string): undefined {
  process.stderr.write(`co-location not measured: ${why}\n`);
}

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function coLocationOf(family: ResourcesFamily): Promise<MeasuredCoLocation | undefined> {
  const key = family as object;
  const known = measuredColocation.get(key);
  if (known) return known;
  const measured = (async (): Promise<MeasuredCoLocation | undefined> => {
    const outbound = family.introspection?.outbound;
    if (!(outbound && resolvesLocally(family))) return undefined;
    const mark = await outbound.mark();
    const reads = await localRevokedRead(family);
    if (reads.outcome !== "pass") return unmeasured(`the revoked read did not pass: ${JSON.stringify(reads).slice(0, 600)}`);
    const source = "host trace of the resource server's connect calls (strace -f -e trace=connect, started by the launcher outside the process)";
    const own = await outbound.ownListeners?.();
    if (own) {
      const all = (await outbound.since(0)).filter(({ port }) => port !== DNS_PORT);
      const toItself = ({ address, port }: { readonly address: string; readonly port: number }) => LOOPBACK_ADDRESSES.has(address) && own.ports.includes(port);
      const elsewhere = all.filter((connect) => !toItself(connect));
      if (elsewhere.length > 0) {
        const named = elsewhere.slice(0, 5).map(({ address, port }) => `${address}:${port}`).join(", ");
        // A server may look for updates when it starts. Such a connection decides about a later token only while it is open.
        const quiet = await quietReads(family, outbound, toItself);
        if (typeof quiet === "string") return unmeasured(`it connected elsewhere: ${named}; ${quiet}`);
        return {
          askedItself: quiet.askedItself || all.some(toItself),
          evidence: [
            ...own.evidence,
            {
              source: `${source}, and the connections that process held open`,
              observation: `The process had connected elsewhere after its start (${named}). Once it held no connection open but those between its own two listeners (none excepted), it issued a new client grant, served it, ended it and refused it, and it opened no connection to anything but itself in that time (DNS and the run's own client-document host excepted), so no other server decided about that token.`,
            },
          ],
        };
      }
      return {
        askedItself: all.length > 0,
        evidence: [
          ...own.evidence,
          {
            source,
            observation: `From its start until it had served an unrevoked client grant and refused a revoked one, that process connected to nothing but its own two listeners (DNS and the run's own client-document host excepted; ${all.length} connections to itself), so no other server decided about either token.`,
          },
        ],
      };
    }
    const connects = (await outbound.since(mark)).filter(({ port }) => port !== DNS_PORT);
    if (connects.length > 0) return unmeasured(`it opened ${connects.length} connections during the reads`);
    // The product's own replies say which authorization server it names: a trace alone is the launcher's word.
    const served = await servedOwnAuthorizationServer(family);
    if (!served) return undefined;
    return {
      askedItself: false,
      evidence: [
        ...served,
        {
          source,
          observation:
            "While the server served an unrevoked client grant and refused a revoked one, its process opened no new outbound connection (DNS and the run's own client-document host excepted). With its metadata, which names no other authorization server, this agrees with the co-location the product declares. A connection opened before these reads would not show.",
        },
      ],
    };
  })().catch(() => undefined);
  measuredColocation.set(key, measured);
  return measured;
}

/** One second each: longer than an HTTP client keeps an idle connection, and short beside the time a case has. */
const QUIET_TRIES = 15;

/**
 * The grant, read, ending and refusal of `localRevokedRead` made while the process holds no connection to another server.
 * The mark comes before the look at the open connections, so one opened in between is in the trace that is read after.
 * A connection already open is excepted for nothing but the server itself: name lookups and the run's client-document host
 * are excepted only for connections opened during the reads. Returns why it was not seen, as text.
 */
async function quietReads(
  family: ResourcesFamily,
  outbound: NonNullable<ResourceIntrospectionFacet["outbound"]>,
  toItself: (connect: { readonly address: string; readonly port: number }) => boolean
): Promise<string | { readonly askedItself: boolean }> {
  for (let tries = 0; tries < QUIET_TRIES; tries += 1) {
    const mark = await outbound.mark();
    const open = await outbound.open?.();
    if (open === undefined) return "the launcher does not say which connections are open";
    if (!open.every(toItself)) {
      await waitForCaseWallClock(1000);
      continue;
    }
    const reads = await localRevokedRead(family);
    if (reads.outcome !== "pass") return `the revoked read did not pass while no connection was open: ${JSON.stringify(reads).slice(0, 300)}`;
    const during = (await outbound.since(mark)).filter(({ port }) => port !== DNS_PORT);
    const elsewhere = during.filter((connect) => !toItself(connect));
    return elsewhere.length === 0
      ? { askedItself: during.length > 0 }
      : `it opened ${elsewhere.length} connections elsewhere during the reads`;
  }
  return "it always held a connection elsewhere open";
}

/**
 * Core 2014 for a co-located server: a client grant over one instance is served, the owner then ends that connection
 * through the product's own owner route, and the same client read names an instance the store no longer holds.
 */
function localUnstoredBinding(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("Client read before and after the owner ends the granted connection");
  return observeLeg(seen, async () => {
    const disconnect = needed(
      family.disconnectOwnerInstance?.bind(family),
      reason.control("resources.disconnectOwnerInstance", "An owner route that ends one of the owner's connections")
    );
    const { instances, streams } = family.fixture.cast;
    const declared = family.fixture.streams.find(({ name }) => name === streams.primary);
    // The selection other client-read cases use for one instance (resource-family-authenticated-scope.ts): a grant over a
    // single instance is read without an instance parameter.
    const fields = [...new Set(["id", "title", ...(declared?.consentTime ? [declared.consentTime.field] : []), "blob_ref"])];
    const grant = await grantOf(family, [{ name: streams.primary, fields, instanceIds: [instances.second] }]);
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    const query = { limit: "1" };
    const before = await seen.get(family, path, { token: grant.token, query });
    established(
      decodedListReply(before),
      reason.fixture(
        "read-unchanged-grant-rs-serves",
        `A read under an unchanged grant that the RS serves (it answered ${before.status})`
      )
    );
    seen.expect(true, "The grant over the stored instance was served.", "", [before]);
    const ended = await disconnect(instances.second);
    established(
      ended.status >= 200 && ended.status < 300,
      reason.fixture(
        "owner-connection-ended-through-owner-route",
        `An owner connection ended through the owner route (it answered ${ended.status})`
      )
    );
    seen.cite("The owner ended the granted connection through the product's own owner route and the product accepted it.");
    const after = await seen.get(family, path, { token: grant.token, query });
    if (!decidedRead(after)) {
      seen.unresolved("a decided protected reply after the owner ended the granted connection");
      return;
    }
    if (after.status === 200 && family.ownerRemovalDeletes === false) {
      seen.unresolved("a removal that leaves no stored connection: the client still reads after `instanceDisconnect`, which may keep the records, and the kit names no `instanceDelete` route");
      return;
    }
    expectRefused(seen, after, "a binding that names no stored instance", GRANT_INVALID);
  });
}

const activityAndKind = defineCase(
  "rs-enforces-activity-and-kind-from-the-answer",
  ["8.1-4", "8.L1959a", "8.3-19", "8.L1961a", "8.L2016e"],
  async (family) => {
    // 8.1-4 is decided from the peer's answer alone, after the other records: the peer binds the RS to a second AS.
    try {
      facetOf(family);
      await control(family);
    } catch (error) {
      if (!isStop(error)) {
        throw error;
      }
      const inactive = await inactivePeerRead(family);
      const lacking = { outcome: "not-run", reason: reason.fixture("read-missing", error.message) } as const;
      return {
        byRecord: {
          "8.1-4": inactive,
          "8.L1959a": lacking,
          "8.3-19": lacking,
          "8.L1961a": lacking,
          "8.L2016e": lacking,
        },
      };
    }
    const noGrant = refused(
      await changedRead(family, "Read under an answer with no grant", "grant-absent"),
      "an active client answer with no authorization_details"
    );
    const kindArms = [
      await changedRead(family, "Read under an unrecognized kind", "kind-unknown"),
      await changedRead(family, "Read under a kind that differs only in case", "kind-case"),
      await changedRead(family, "Read under an answer with no kind", "kind-absent"),
    ] as const;
    const companion = refused(kindArms[0], "an unrecognized companion-profile kind");
    const casing = refused(kindArms[1], 'a kind spelled "Client"');
    const absent = refused(kindArms[2], "an answer with no pdpp_token_kind");
    if (resolvesLocally(family) && !family.openSeparatedResources) {
      const revoked = await localRevokedRead(family);
      // A co-located server resolves the bearer from its own state. Revoking the grant (inactive) and rewriting the stored
      // kind to a value no profile defines each refuse a token whose syntax is unchanged, so activity and kind come from
      // that state, not the token. An absent kind cannot be stored (token_kind is NOT NULL), so the arm of 8.L1961a
      // that needs it is not measurable here; the unrecognized and case-variant kinds are the "other kinds" it can reach.
      return {
        byRecord: {
          "8.1-4": joinOutcomes([revoked, companion, casing]),
          "8.L1959a": revoked,
          "8.3-19": companion,
          "8.L1961a": joinOutcomes([companion, casing]),
          "8.L2016e": casing,
        },
      };
    }
    const inactive = await inactivePeerRead(family);
    return {
      byRecord: {
        "8.1-4": inactive,
        "8.L1959a": noGrant,
        "8.3-19": companion,
        "8.L1961a": joinOutcomes([companion, casing, absent]),
        "8.L2016e": casing,
      },
    };
  }
);

const GRANT_INVALID = { status: 403, code: "grant_invalid" } as const;
const NOT_ARRAY = "a stream grant whose required_fields is not an array of unique strings";
const NOT_GRANTED = "a stream grant that requires a field it does not grant";
const FLOOR_CHANGE = { duplicate: "floor-duplicate", "non-string": "floor-non-string", absent: "floor-absent" } as const;

async function changedArrayFloor(
  family: ResourcesFamily,
  kind: "duplicate" | "non-string" | "absent",
  otherStream: boolean
): Promise<Leg | { readonly missing: string }> {
  try {
    const seen = new Observation(
      kind === "absent" ? "Read under a stored grant with one StreamGrant missing required_fields" : "Read with a malformed required_fields array"
    );
    const { instances, streams } = family.fixture.cast;
    const affected = otherStream ? streams.related : streams.primary;
    // A grant missing the member on one StreamGrant only needs a second StreamGrant that keeps it: with one StreamGrant the
    // change would leave the pre-lock shape the persisted-state reader refuses first (8.L2419a).
    const names = otherStream ? [streams.primary, affected] : kind === "absent" ? [affected, streams.related] : [affected];
    const selection = names.map((name) => {
      const declared = needed(
        family.fixture.streams.find((stream) => stream.name === name),
        reason.fixture(
          "second-declared-stream-unused-streamgrant",
          "A second declared stream for the unused StreamGrant witness"
        )
      );
      return { name, fields: [...new Set([...declared.requiredFields, "id"])], instanceIds: [instances.first] };
    });
    const facet = facetOf(family);
    const baseline = await grantOf(family, selection);
    const before = await readIntrospected(family, seen, baseline.token, streams.primary);
    established(
      decodedListReply(before.response),
      reason.fixture(
        "served-primary-read-unchanged-streamgrant",
        "A served primary read under the unchanged StreamGrant selection"
      )
    );
    const { token } = await grantOf(family, selection);
    const stored = await facet.answer(token, FLOOR_CHANGE[kind], affected);
    const read = await readIntrospected(family, seen, token, streams.primary);
    // A co-located facet changed the stored grant the RS resolves in its own process, and `answer` read it back: there is no
    // received AS grant to inspect, and the read's own answer decides (Core 2008: "through its local equivalent").
    if (facet.localEquivalent) {
      seen.cite(
        kind === "absent"
          ? `Isolated control: a grant issued through the product's routes, then, with the server stopped, required_fields removed from its ${otherStream ? "unused" : "requested"} StreamGrant only (the other StreamGrant keeps its own), confirmed by the product's operator control; no RS-to-AS call exists on a co-located server.`
          : `A primary read under a stored grant whose ${otherStream ? "unused" : "requested"} StreamGrant carries a ${kind} required_fields entry, confirmed by the product's operator control; no RS-to-AS call exists on a co-located server.`
      );
      if (stored) {
        seen.cite(`Stored StreamGrants before the change: ${JSON.stringify(stored.before)}`);
        seen.cite(`Stored StreamGrants after the change: ${JSON.stringify(stored.after)}`);
      }
      return { ...read, seen };
    }
    const call = onlyCall(seen, read, "a primary read whose grant contains the malformed StreamGrant");
    established(
      call.active &&
        call.kind === "client" &&
        call.floorProblems?.some((entry) => entry.stream === affected && entry.kind === kind),
      reason.fixture(
        "received-grant-containing-required-fields",
        `The received AS grant containing a ${kind} required_fields entry on the ${otherStream ? "unused" : "requested"} stream`
      )
    );
    return { ...read, seen };
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return { missing: error.message };
  }
}

/**
 * The grant-context records Core states only for a separated RS (1991, 2006, 2014). They are their own case so that the
 * target's `separated-topology` declaration can close exactly them: the signing check refuses a test that also cites a record
 * every deployment owes.
 */
const SEPARATED_GRANT_CONTEXT_RECORDS = ["8.L2006b", "8.L2002d", "8.3-7", "8.3-17b"] as const;

/** The grant-context duties every resource server owes, separated or not: each runs against the product on its own. */
const GRANT_CONTEXT_RECORDS = [
  "8.L2014b",
  "8.3-12",
  "8.3-13",
  "8.3-14",
  "8.3-15",
  "8.L2426a",
  "RS-30a",
  "RS-30b",
] as const;

const grantContextFromAnswer = defineCase(
  "rs-enforces-the-grant-context-from-the-answer",
  SEPARATED_GRANT_CONTEXT_RECORDS,
  async (family) => {
    // Measured, not declared: the server's outbound connections were traced while it decided client reads.
    const measured =
      family.openSeparatedResources || family.resourceTopology === "separated" ? undefined : await measuredCoLocation(family);
    const facet = facetOf(family);
    // A co-located server whose outbound connections were measured absent asked no authorization server about any bearer,
    // so the separated RS's duty to enforce only from that answer has no answer to bind it. Without the measurement the
    // records keep the outcome of the read the arm makes.
    if (measured && facet.localEquivalent) {
      return {
        byRecord: Object.fromEntries(
          SEPARATED_GRANT_CONTEXT_RECORDS.map((id) => [id, observedConditionAbsent(id, measured)])
        ),
      };
    }
    await control(family);
    const { primary } = family.fixture.cast.streams;
    const streamDropped = await changedRead(
      family,
      "Read of a stream the answer no longer grants",
      "stream-dropped",
      primary
    );
    if (!("missing" in streamDropped)) {
      const { seen, calls } = streamDropped;
      const answered = calls.findIndex(({ status }) => status !== undefined);
      if (answered === -1) {
        seen.unresolved("An answered introspection exchange before judging any extra lookups");
      } else {
        seen.expect(
          answered === calls.length - 1,
          "The RS made no subsequent lookup after receiving the introspection result.",
          "The RS consulted the authorization server again after receiving an introspection result."
        );
      }
    }
    return {
      byRecord: {
        "8.L2006b": refused(streamDropped, "an answer whose grant does not list the requested stream"),
        "8.L2002d": refused(
          await changedRead(family, "Read under conflicting bindings", "binding-conflict"),
          "bindings that name two rs_instance values for one instance",
          GRANT_INVALID
        ),
        "8.3-7": refused(
          await changedRead(family, "Read under a cross-source binding", "binding-cross-source"),
          "bindings that put one instance_id under two source_id values",
          GRANT_INVALID
        ),
        "8.3-17b": refused(
          await changedRead(family, "Read of a handle with no binding", "binding-missing"),
          "an answer with no binding for the granted handle",
          GRANT_INVALID
        ),
      },
    };
  }
);

const grantContext = {
  ...defineCase("rs-refuses-an-invalid-grant-context", GRANT_CONTEXT_RECORDS, async (family) => {
  facetOf(family);
  await control(family);
  const notArray = await changedRead(family, "Read under a malformed required_fields", "floor-not-array");
  const notGranted = await changedRead(family, "Read under a required field the grant omits", "floor-not-granted");
  // On a co-located server no product route stores a grant without `required_fields` (the AS always writes it, Core AS
  // item 51), so the missing member is made by isolated control: a two-stream grant from the current build, the member
  // removed from the requested StreamGrant only while the server is stopped. The other StreamGrant keeps its own, so the
  // grant is not the pre-lock shape the persisted-state reader refuses first (Core 1477; 8.L2419a, PRE_LOCK_READER_CASE).
  const noFloor = resolvesLocally(family)
    ? await changedArrayFloor(family, "absent", false)
    : await changedRead(family, "Read under no required_fields", "floor-absent");
  const noFloorDescription = resolvesLocally(family)
    ? "a stored grant whose requested StreamGrant has no required_fields member"
    : "a stream grant with no required_fields member";
  const duplicate = await changedArrayFloor(family, "duplicate", true);
  const nonString = await changedArrayFloor(family, "non-string", false);
  const arrayProblems = [
    [notArray, NOT_ARRAY],
    [duplicate, "an unused stream grant with a repeated required field"],
    [nonString, "a stream grant with a non-string required field"],
  ] as const;
  const malformedRefused = joinOutcomes(arrayProblems.map(([read, description]) => refused(read, description)));
  const outsideRefused = refused(notGranted, NOT_GRANTED);
  // Each judgement records into the read's own observation, so only the route that decides a read judges it.
  const absentRefused = () => refused(noFloor, noFloorDescription, GRANT_INVALID);
  const exactFloorRefusals = () =>
    refusedExactly(
      "Classification of missing or malformed frozen required fields",
      [...arrayProblems, [notGranted, NOT_GRANTED], [noFloor, noFloorDescription]],
      GRANT_INVALID
    );
  const malformedGrant = refusedExactly(
    "Refusal of a grant with an invalid required_fields",
    [...arrayProblems, [notGranted, NOT_GRANTED]],
    GRANT_INVALID
  );
  return {
    byRecord: {
      "8.L2014b": resolvesLocally(family)
        ? await localUnstoredBinding(family)
        : refused(
            await changedRead(family, "Read through a binding to no stored instance", "binding-unstored"),
            "a binding that names no stored instance",
            GRANT_INVALID
          ),
      "8.3-14": malformedGrant,
      "8.L2426a": refusedExactly(
        "Error-table classification of the malformed grant",
        [...arrayProblems, [notGranted, NOT_GRANTED]],
        { ...GRANT_INVALID, tableType: true }
      ),
      "8.3-12": malformedRefused,
      "8.3-13": outsideRefused,
      "8.3-15": absentRefused(),
      "RS-30a": joinOutcomes([malformedRefused, outsideRefused, absentRefused()]),
      "RS-30b": exactFloorRefusals(),
    },
  };
  }),
  // The case decides each record on its own (byRecord), so it says so.
  verdict: "per-record" as const,
};

/** Read the same owner endpoint on each side of one captured AS binding change. */
async function ownerBindingReads(
  family: ResourcesFamily,
  seen: Observation,
  path: string,
  query: Record<string, string>
) {
  const facet = facetOf(family);
  const restore = needed(
    facet.restore?.bind(facet),
    reason.control("resources.restore", "A cooperating AS that can restore the owner binding after the probe")
  );
  const token = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "Owner bearer with two distinct stored instance bindings")
  );
  const { instances } = family.fixture.cast;
  const read = async (firstBound: boolean) => {
    await facet.advance(CACHE_SECONDS + 1);
    const cursor = facet.calls().length;
    const handled = facet.requests().length;
    const response = await seen.get(family, path, { token, query });
    const request = facet.requests().slice(handled).at(-1);
    const calls = facet
      .calls()
      .slice(cursor)
      .filter(({ inbound }) => inbound === request?.inbound);
    const call = onlyCall(seen, { calls, response }, "the owner read for the binding probe");
    if (
      !call.active ||
      call.kind !== "owner" ||
      call.bindingHandles?.includes(instances.first) !== firstBound ||
      !call.bindingHandles.includes(instances.second)
    ) {
      throw stop.fixture(
        "active-owner-introspection-reply-intended",
        "An active owner introspection reply with the intended fixture bindings"
      );
    }
    seen.cite(
      `The captured AS answer ${firstBound ? "included" : "omitted"} the tested binding and retained its sibling.`
    );
    return response;
  };

  const before = await read(true);
  await facet.answer(token, "binding-missing", instances.first);
  try {
    return { before, after: await read(false) };
  } finally {
    await restore(token);
    await facet.advance(CACHE_SECONDS + 1);
  }
}

/**
 * The same owner list on each side of the owner ending one connection through the product's own owner route, for a
 * deployment with no cooperating authorization server to withdraw a binding. The disconnect is an arrangement the
 * disposable deployment makes; its answer is read, never assumed.
 */
async function ownerReadsAroundDisconnect(
  family: ResourcesFamily,
  seen: Observation,
  path: string,
  query: Record<string, string>
) {
  const disconnect = needed(
    family.disconnectOwnerInstance?.bind(family),
    reason.control("resources.disconnectOwnerInstance", "An owner route that ends one of the owner's connections")
  );
  const token = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "Owner bearer with two distinct stored instance bindings")
  );
  const { instances } = family.fixture.cast;
  const before = await seen.get(family, path, { token, query });
  const ended = await disconnect(instances.first);
  established(
    ended.status >= 200 && ended.status < 300,
    reason.fixture(
      "owner-connection-ended-through-owner-route",
      `An owner connection ended through the owner route (it answered ${ended.status})`
    )
  );
  seen.cite(
    "The owner ended one of two connections through the product's own owner route and the product accepted it."
  );
  return { before, after: await seen.get(family, path, { token, query }) };
}

const SEPARATED =
  "Target exposes no separated resource fixture, which the suite's peer authorization server needs to point the resource server at it";

/** A client grant over the primary stream's first instance and the fixture's separated controls, for reads the peer answers. */
async function peerFixture(family: ResourcesFamily) {
  const facet = await needed(
    family.openSeparatedResources?.(),
    reason.fixture("openseparatedresources", unavailableMember(family, "openSeparatedResources", SEPARATED))
  );
  const { instances, streams } = family.fixture.cast;
  const declared = family.fixture.streams.find(({ name }) => name === streams.primary);
  const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
  const grant = await grantOf(family, [{ name: streams.primary, fields, instanceIds: [instances.first] }]);
  return { facet, answer: clientAnswer(family, grant) };
}

/** A client list read under the answer the suite's peer authorization server gives for a fresh bearer. */
async function peerClientRead(
  family: ResourcesFamily,
  seen: Observation,
  script: {
    readonly label: string;
    readonly change?: IntrospectionAnswerChange;
    readonly selector?: string;
    readonly set?: Readonly<Record<string, unknown>>;
  }
) {
  const { facet, answer: honest } = await peerFixture(family);
  const bound = await openPeer(facet);
  try {
    const path = `/streams/${encodeURIComponent(family.fixture.cast.streams.primary)}/records`;
    const unchanged = await readWithPeer(family, seen, bound, { label: "unchanged-grant", answer: honest }, path, {
      limit: "1",
    });
    if (!decodedListReply(unchanged.response)) {
      throw stop.fixture(
        "read-unchanged-grant-rs-serves",
        `A read under an unchanged peer answer that the RS serves (it answered ${unchanged.response.status})`
      );
    }
    const changed = await readWithPeer(family, seen, bound, { ...script, answer: honest }, path, { limit: "1" });
    return { ...changed, bound };
  } finally {
    await bound.close();
  }
}

export const SEPARATED_HANDLE_CASE: FamilyCase<"resources"> = {
  // Core 2603: "In a separated deployment, resolves every handle through `pdpp_instance_bindings`."
  ...defineCase("separated-reads-need-introspected-bindings", ["8.3-17a", "RS-24a", "RS-24b"], async (family, context) => {
    // Both records are conditional on a separated deployment (Core 2014, 2603). Valid topology evidence that the target is
    // co-located, and no separated fixture to open, observes that condition absent. 8.L2014c has its own case.
    const measured =
      !family.openSeparatedResources && family.resourceTopology !== "separated" ? await measuredCoLocation(family) : undefined;
    if (measured) {
      return {
        byRecord: {
          "8.3-17a": observedConditionAbsent("8.3-17a", measured),
          "RS-24a": observedConditionAbsent("RS-24a", measured),
          "RS-24b": observedConditionAbsent("RS-24b", measured),
        },
      };
    }
    const { instances } = family.fixture.cast;
    const seen = new Observation("Client read under an introspection answer with an omitted binding", true);
    await observeLeg(seen, async () => {
      const read = await peerClientRead(family, seen, {
        label: "binding-missing",
        change: "binding-missing",
        selector: instances.first,
      });
      const served = servedBindings(read.bound.peer, read.token);
      if (served.some(({ instance_id }) => instance_id === instances.first)) {
        throw stop.fixture(
          "peer-answer-omitting-binding",
          "A peer answer omitting the target instance binding (the peer served one)"
        );
      }
      seen.cite("The peer's answer for this bearer omitted the tested client binding.");
      expectRefused(seen, read.response, "a grant missing the target instance binding", GRANT_INVALID);
    });
    return {
      byRecord: {
        "8.3-17a": seen.sampledOutcome(
          "8.3-17a/separated-reads-need-introspected-bindings",
          "A client list read with a missing binding."
        ),
        "RS-24a": seen.sampledOutcome(
          "RS-24a/separated-reads-need-introspected-bindings",
          "The separated client list refuses a missing binding; only that handle case is sampled."
        ),
        "RS-24b": {
          outcome: "not-run",
          reason: reason.fixture(
            "separated-binding-faults",
            "A measurement that the server makes no introspection call, or a separated deployment whose bindings can be left missing or unstored"
          ),
        },
      },
    };
  }),
  verdict: "per-record",
};

/**
 * Core 2686 (D1a): "The restore MUST NOT restart either limit" of a cached introspection result. The restore is the AS's, so
 * D1a-6 is an authorization-server record and has its own case: a case cites records of one role (family-dispatch-scope).
 * It reads the same outbound-connection measurement as the separated-handle case: a server that makes no introspection
 * call holds no cached result, so the limit has nothing to govern.
 */
export const CACHED_INTROSPECTION_RESTORE_CASE: FamilyCase<"resources"> = defineCase(
  "restore-keeps-cached-introspection-limits",
  ["D1a-6"],
  async (family) => {
    // A server that asks itself over the network may keep the answer, so only a server that asked nobody is excused.
    const measured =
      !family.openSeparatedResources && family.resourceTopology !== "separated" && !(await asksItself(family))
        ? await measuredCoLocation(family)
        : undefined;
    return measured
      ? observedConditionAbsent("D1a-6", measured)
      : {
          outcome: "not-run",
          reason: reason.fixture(
            "cached-introspection-limits",
            "A measurement that the server makes no introspection call, or a restore that is observed not to restart a cached result's limits"
          ),
        };
  }
);

export const OWNER_BINDING_LIST_CASE = defineCase(
  "owner-list-follows-remaining-bindings",
  ["8.L2014c"],
  async (family) => {
    const { instances, records, streams } = family.fixture.cast;
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    const seen = new Observation("Owner record list with one of its bindings omitted", true);
    const has = (reply: PdppResponse, instance: string) =>
      dataOf(reply).some((row) => row.instance_id === instance && row.id === records.shared);
    const complete = (reply: PdppResponse) => decodedListReply(reply) && object(reply.json).has_more === false;
    await observeLeg(seen, async () => {
      const { before, after } = family.disconnectOwnerInstance
        ? await ownerReadsAroundDisconnect(family, seen, path, { limit: "100" })
        : await ownerBindingReads(family, seen, path, { limit: "100" });
      established(
        complete(before) && has(before, instances.first) && has(before, instances.second),
        reason.fixture(
          "complete-owner-list-response-showing",
          "A complete owner-list response showing both fixture instances before removing a binding"
        )
      );
      seen.expect(true, "The original owner list showed both bound instances.", "", [before]);
      const leaked = dataOf(after).some(({ instance_id }) => instance_id === instances.first);
      if (!leaked && decodedListReply(after) && !complete(after)) {
        seen.unresolved("the complete owner list after removing one binding");
        return;
      }
      seen.expectResponse(
        after,
        decodedListReply(after) && has(after, instances.second) && !leaked,
        "The unchanged bound sibling remained visible and no row from the unbound instance was returned.",
        "The owner list included the unbound instance or lost the unchanged bound sibling.",
        "A deciding owner list after withdrawing one binding"
      );
    });
    return seen.sampledOutcome(
      "8.L2014c/owner-list-follows-remaining-bindings",
      "A complete owner list when one of two known bindings is absent."
    );
  }
);

/**
 * Core 1477 (and AS item 21, line 2537; error row 2419) on a co-located server: a stored 0.1.0 grant with no
 * `required_fields` on any StreamGrant is pre-lock persisted state. The reader refuses it 401
 * `authorization_state.unsupported_legacy_shape` before introspection or route handling. Isolated control: the kit makes
 * the grant in the stopped throwaway server's store; an unchanged grant of the same server is served first.
 */
export const PRE_LOCK_READER_CASE = defineCase(
  "co-located-reader-refuses-a-pre-lock-grant",
  ["8.L2419a"] as const,
  async (family) => {
    if (!resolvesLocally(family)) {
      return {
        byRecord: {
          "8.L2419a": {
            outcome: "not-run" as const,
            reason: reason.control(
              "resources.introspection.localEquivalent",
              "A co-located server whose operator control stores a grant in the pre-lock shape"
            ),
          },
        },
      };
    }
    await control(family);
    const read = await changedRead(family, "Read under a stored grant with no required_fields", "floor-absent");
    return {
      byRecord: {
        "8.L2419a": refused(
          read,
          "a stored 0.1.0 grant whose StreamGrants carry no required_fields (the pre-lock shape)",
          { status: 401, code: "authorization_state.unsupported_legacy_shape", tableType: true }
        ),
      },
    };
  }
);

export const INTROSPECTION_CASES: readonly FamilyCase<"resources">[] = [
  oneAuthenticatedCall,
  bearerResolution,
  cacheAgesOut,
  activityAndKind,
  grantContextFromAnswer,
  grantContext,
];
