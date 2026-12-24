// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed } from "../harness/case-stop.ts";
import type {
  OwnerScopeWitness,
  ResourceIntrospectionFacet,
  ResourceStreamSelection,
  ResourcesFamily,
} from "../harness/families/resources.ts";
import { describeResourceExchange } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  decodedStreamListReply,
  defineCase,
  grantOf,
  matchesResourceError,
  Observation,
  object,
  observeBlobDelivery,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";
import {
  colocatedOwners,
  type IsolationRead,
  observeColocatedIsolation,
  observeSharedServerIsolation,
  sharedServerOwners,
} from "./resource-family-colocated-owner.ts";
import { active, awaitCacheLapse, open, openOrLocal, read } from "./resource-family-separated.ts";

type Reader = ReturnType<typeof reader>;
type Captured = Awaited<ReturnType<Reader>>;
type Context = ReturnType<typeof active>;

/**
 * `real-wait` lets the resource server's cache lifetime lapse in real time before a repeat read with the same bearer.
 * `fixture-clock` still moves the fixture clock: only the cases blocked on a crafted AS answer or a white-box trace use it.
 */
type Aging = "real-wait" | "fixture-clock";

function reader(
  family: ResourcesFamily,
  facet: ResourceIntrospectionFacet | undefined,
  seen: Observation,
  aging: Aging
) {
  return async (token: string, path: string, query: Record<string, string> = {}) => {
    if (aging === "fixture-clock") {
      await facet?.advance(61);
    } else if (facet) {
      await awaitCacheLapse(token);
    }
    const exchange = await read(family, facet, seen, token, { path, query });
    seen.cite(describeResourceExchange(exchange.response));
    return exchange;
  };
}

function ownerCase(
  id: string,
  slug: string,
  sample: string,
  inspect: (probe: {
    family: ResourcesFamily;
    facet: ResourceIntrospectionFacet;
    seen: Observation;
    get: Reader;
    owner: string;
  }) => Promise<void>,
  aging: Aging = "real-wait",
  /** For a co-located target with no separated fixture: the case judges the product's own answers to ordinary requests. */
  local?: (probe: { family: ResourcesFamily; seen: Observation; get: Reader; owner: string }) => Promise<void>,
  /** When given, a target without a separated fixture takes `local` only if this holds; otherwise it stops as for no fixture. */
  eligible?: typeof colocatedOwners
) {
  return defineCase(slug, [id], async (family, context) => {
    const facet = local ? await openOrLocal(family) : await open(family);
    if (facet === undefined && eligible && !eligible(family, context)) {
      await open(family);
    }
    const owner = needed(
      family.ownerToken,
      reason.control(
        "resources.ownerToken",
        "An independently issued owner credential for the separated resource store"
      )
    );
    const seen = new Observation("Authenticated owner authorization and protected HTTP reads", true);
    if (facet === undefined && local) {
      await decidingRun(() => local({ family, seen, get: reader(family, facet, seen, aging), owner }));
    } else if (facet) {
      await inspect({ family, facet, seen, get: reader(family, facet, seen, aging), owner });
    }
    return seen.sampledOutcome(`${id}/${slug}`, sample);
  });
}

const recordPath = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;
const detailPath = (stream: string, key: string) => `${recordPath(stream)}/${encodeURIComponent(key)}`;

function coversOwnerStore(context: Context, identity: OwnerScopeWitness): boolean {
  return (
    context.subject === identity.subject &&
    context.bindings.some(
      ({ source_id, rs_instance }) => source_id === identity.source && rs_instance === identity.connection
    )
  );
}

function storeContext(exchange: Captured, identity: OwnerScopeWitness) {
  const context = active(exchange, "owner", "the independently identified owner store");
  established(
    coversOwnerStore(context, identity),
    reason.fixture(
      "authenticated-owner-context-matching-independently",
      "An authenticated owner context matching the independently arranged subject, source and storage connection"
    )
  );
  return context;
}

function ownerWitnesses(family: ResourcesFamily) {
  const scope = needed(
    family.fixture.ownerQuery?.scope,
    reason.fixture("owner-query-scope", "A disposable store with attributable owner-scope records")
  );
  const inside = needed(
    scope.insideIdentity,
    reason.fixture("independent-identity-scope-owner-record", "The independent identity of the in-scope owner record")
  );
  const foreign = needed(
    scope.outside.find(({ boundary }) => boundary === "subject"),
    reason.fixture(
      "second-owner-store-independently-issued",
      "A second owner store with an independently issued credential and an attributable record"
    )
  );
  const other = needed(
    foreign.identity,
    reason.fixture(
      "independent-identity-foreign-subject-record",
      "The independent identity of the foreign-subject record"
    )
  );
  established(
    other.subject !== inside.subject &&
      other.source === inside.source &&
      other.connection === inside.connection &&
      foreign.id !== scope.inside,
    reason.fixture(
      "two-separately-labelled-subjects-sharing",
      "Two separately labelled subjects sharing the sampled source and connection identifier"
    )
  );
  return { scope, inside, foreign, other };
}

const ignoresForeignSubject = ownerCase(
  "8.4-4b",
  "owner-refuses-a-known-foreign-subject-record",
  "A detail request for a record independently read with the other owner's authenticated credential.",
  async ({ family, owner, get, seen }) => {
    const { scope, inside, foreign, other } = ownerWitnesses(family);
    const local = detailPath(scope.stream, scope.inside);
    const remote = detailPath(scope.stream, foreign.id);
    const query = { instance_id: inside.connection };
    const localControl = await get(owner, local, query);
    const remoteControl = await get(foreign.token, remote, query);
    const outside = await get(owner, remote, query);
    storeContext(localControl, inside);
    storeContext(remoteControl, other);
    storeContext(outside, inside);
    established(
      decodedRecordReply(localControl.response, scope.inside) && decodedRecordReply(remoteControl.response, foreign.id),
      reason.fixture(
        "independent-successful-detail-reads-authenticated",
        "Independent successful detail reads from each authenticated subject store"
      )
    );
    seen.expect(
      (matchesResourceError(outside.response, "not_found") ||
        matchesResourceError(outside.response, "insufficient_scope")) &&
        !Object.hasOwn(object(outside.response.json), "data"),
      "The owner detail request for the other subject's known record was refused without data.",
      "The read did not produce a Core refusal for the other subject's known record."
    );
  },
  "real-wait",
  colocatedVariant("detail"),
  colocatedOwners
);

/**
 * No introspection answer can be switched inside a co-located server. The variant reads with two owners instead, on one
 * server where the product serves several and on two servers where it serves one each
 * (resource-family-colocated-owner.ts), and says what that cannot show.
 */
function colocatedVariant(read: IsolationRead) {
  return ({ family, seen, owner }: { family: ResourcesFamily; seen: Observation; owner: string }) =>
    sharedServerOwners(family)
      ? observeSharedServerIsolation(family, seen, read)
      : observeColocatedIsolation(family, seen, owner, read);
}

function subjectShift(record: "8.4-4a" | "RS-12a", sync: boolean) {
  return ownerCase(
    record,
    sync ? "authenticated-subject-isolates-owner-sync" : "owner-read-follows-the-introspected-subject",
    sync
      ? "An owner sync beginning after only the authenticated subject changes."
      : "An owner record list after only the authenticated subject changes.",
    async ({ family, facet, owner, get, seen }) => {
      const { scope, inside, foreign, other } = ownerWitnesses(family);
      const query = { limit: "100", ...(sync && { changes_since: "beginning" }) };
      const path = recordPath(scope.stream);
      const before = await get(owner, path, query);
      const reference = await get(foreign.token, path, query);
      const original = storeContext(before, inside);
      storeContext(reference, other);
      established(
        decodedListReply(before.response) &&
          decodedListReply(reference.response) &&
          dataOf(before.response).some(({ id }) => id === scope.inside) &&
          dataOf(reference.response).some(({ id }) => id === foreign.id),
        reason.fixture(
          "successful-reads-locating-attributable-records",
          "Successful reads locating attributable records in both subject stores"
        )
      );
      const restore = needed(
        facet.restore,
        reason.control(
          "resources.restore",
          "A way to restore the original authenticated subject on the reusable owner credential"
        )
      );
      const outOfScope = new Set([
        scope.inside,
        ...scope.outside.filter(({ boundary }) => boundary !== "subject").map(({ id }) => id),
      ]);
      try {
        await facet.answer(owner, "owner-subject", other.subject);
        const shifted = await get(owner, path, query);
        const context = storeContext(shifted, other);
        established(
          isDeepStrictEqual(original.bindings, context.bindings) &&
            isDeepStrictEqual(original.ownerOperations, context.ownerOperations),
          reason.fixture(
            "owner-s-credential-only-authenticated",
            "The same owner's credential with only the authenticated subject changed"
          )
        );
        const items = dataOf(shifted.response);
        seen.expect(
          decodedListReply(shifted.response) &&
            items.some(({ id }) => id === foreign.id) &&
            items.every(({ id }) => !outOfScope.has(String(id))),
          "The unchanged bearer read only records attributable to the new authenticated subject.",
          "The protected read did not follow the authenticated subject or crossed subject stores."
        );
      } finally {
        await restore(owner);
        await facet.advance(61);
      }
    },
    // Blocked: the subject change needs a crafted AS answer (facet.answer), which no ordinary control supplies.
    "fixture-clock",
    colocatedVariant(sync ? "sync" : "list"),
    colocatedOwners
  );
}

function refusalCategory(status: number): "permission_error" | "not_found_error" | null {
  if (status === 403) {
    return "permission_error";
  }
  return status === 404 ? "not_found_error" : null;
}

/** Core 1964 requires a structured refusal, not the expansion-specific code. */
export function ownerOperationRefused(response: Pick<PdppResponse, "status" | "json">): boolean {
  const body = object(response.json);
  const { type, code, message, request_id: requestId } = object(body.error);
  const category = refusalCategory(response.status);
  return (
    category !== null &&
    type === category &&
    typeof code === "string" &&
    code.trim() !== "" &&
    typeof message === "string" &&
    message.trim() !== "" &&
    typeof requestId === "string" &&
    requestId.trim() !== "" &&
    !Object.hasOwn(body, "data")
  );
}

const ownerScope = ownerCase(
  "8.L1960a",
  "authenticated-owner-subject-source-connection-operation-scope",
  "Record lists with separate subject, source and connection controls, and list and detail with an operation-scoped owner.",
  async ({ family, facet, owner, get, seen }) => {
    const { scope, inside } = ownerWitnesses(family);
    const detailOnly = needed(
      facet.ownerDetailOnlyToken,
      reason.control(
        "resources.ownerDetailOnlyToken",
        "An owner bearer scoped to detail instead of list on the same store, using the deployment’s operation vocabulary"
      )
    );
    const path = recordPath(scope.stream);
    const query = { limit: "100" };
    const baseline = await get(owner, path, query);
    const baselineContext = storeContext(baseline, inside);
    const axes = ["subject", "source", "connection"] as const;
    const clients = axes.map((axis) => {
      const alternate = needed(
        scope.outside.find(({ boundary }) => boundary === axis),
        reason.fixture("independently-scoped-owner", `An independently scoped owner for the ${axis}`)
      );
      const identity = needed(
        alternate.identity,
        reason.fixture("independent-storage-identity-witness", `Independent storage identity for the ${axis} witness`)
      );
      established(
        axes.every((key) => (key === axis ? identity[key] !== inside[key] : identity[key] === inside[key])),
        reason.fixture("two-stores-differing-axis-alone", `Two stores differing on the ${axis} axis alone`)
      );
      return { alternate, identity };
    });
    const choices = [{ response: baseline.response, expected: scope.inside, context: baselineContext }];
    for (const { alternate, identity } of clients) {
      // biome-ignore lint/performance/noAwaitInLoops: one shared clock and capture associate exactly one request at a time.
      const exchange = await get(alternate.token, path, query);
      const context = storeContext(exchange, identity);
      choices.push({ response: exchange.response, expected: alternate.id, context });
    }
    const permitted = await get(detailOnly, detailPath(scope.stream, scope.inside), { instance_id: inside.connection });
    const forbidden = await get(detailOnly, path, query);
    const allowedScope = storeContext(permitted, inside);
    const refusedScope = storeContext(forbidden, inside);
    established(
      allowedScope.ownerOperations?.length &&
        refusedScope.ownerOperations?.length &&
        isDeepStrictEqual(allowedScope.ownerOperations, refusedScope.ownerOperations) &&
        !isDeepStrictEqual(baselineContext.ownerOperations, refusedScope.ownerOperations) &&
        isDeepStrictEqual(baselineContext.bindings, refusedScope.bindings),
      reason.fixture(
        "captured-deployment-defined-operation-restriction",
        "A captured deployment-defined operation restriction with independently equal owner subject and store bindings"
      )
    );
    const witnesses = [
      { id: scope.inside, identity: inside },
      ...clients.map(({ alternate, identity }) => ({ id: alternate.id, identity })),
    ];
    established(
      choices.every(({ context, expected }) =>
        witnesses.every(({ id, identity }) => coversOwnerStore(context, identity) === (id === expected))
      ),
      reason.fixture(
        "independent-authenticated-owner-scopes-granting",
        "Independent authenticated owner scopes granting exactly the intended fixture record on each subject, source and connection axis"
      )
    );
    const ownerKeys = new Set(witnesses.map(({ id }) => id));
    const correct = choices.every(({ response, expected }) => {
      const attributable = dataOf(response).filter(({ id }) => ownerKeys.has(String(id)));
      return (
        decodedListReply(response) &&
        object(response.json).has_more === false &&
        attributable.length === 1 &&
        attributable[0]?.id === expected
      );
    });
    seen.expect(
      correct && decodedRecordReply(permitted.response, scope.inside) && ownerOperationRefused(forbidden.response),
      "The protected reads respected each independently authenticated owner scope.",
      "The owner read crossed a subject, source, connection or operation boundary."
    );
  },
  "real-wait",
  // A co-located target has no separated fixture, so the case judges what the owner's own credentials do on ordinary
  // requests. Only the owner scopes the deployment can issue are judged (the way 8.L2362a judges them): a credential for
  // one connection alone and one for another source alone. Each reads its own record, and on the same store cannot read
  // the record the full owner reads. A deployment whose owner route names one subject and offers no operation restriction
  // has no second subject to cross and no narrower operation to exceed; the case says so and judges the rest.
  async ({ family, seen, get, owner }) => {
    const { cast } = family.fixture;
    const scope = needed(
      family.fixture.ownerQuery?.blobScope,
      reason.fixture(
        "owner-query-scope-credentials",
        "Owner credentials that differ from the store's owner in one scope dimension, each with a record it reads"
      )
    );
    const target = needed(
      family.fixture.blobs.find(({ recordId }) => recordId === cast.records.blobbed),
      reason.fixture("owner-readable-record-of-the-store", "A record of the store that its full owner reads")
    );
    const { primary } = cast.streams;
    const list = recordPath(primary);
    const detail = (token: string, stream: string, id: string, instanceId = target.instanceId) =>
      get(token, detailPath(stream, id), { instance_id: instanceId });
    const baseline = await detail(owner, primary, target.recordId);
    established(
      decodedRecordReply(baseline.response, target.recordId),
      reason.fixture("owner-readable-record-of-the-store", "A record of the store that its full owner reads")
    );
    const baselineList = await get(owner, list, { limit: "100" });
    established(
      decodedListReply(baselineList.response) && dataOf(baselineList.response).some(({ id }) => id === target.recordId),
      reason.fixture(
        "owner-list-of-the-store",
        "A list of the store's stream that its full owner reads and finds the record in"
      )
    );
    const arms = scope.restrictions.filter(({ dimension }) => dimension === "connection" || dimension === "source");
    established(
      arms.length > 0,
      reason.fixture(
        "owner-credential-restricted-in-one-dimension",
        "An owner credential restricted to one connection or one source"
      )
    );
    const ownerExchange = family.fixture.ownerQuery?.ownerSubjectExchange;
    const missing = ["subject", "operation"].filter(
      (axis) => !scope.restrictions.some(({ dimension }) => dimension === axis)
    );
    if (ownerExchange && missing.length > 0) {
      await ownerExchange();
      seen.expect(
        true,
        `The ${missing.join(" and ")} scope was not exercised (single-owner-subject): the recorded owner-credential exchange takes only a source and a connection and returns one bearer, so the owner has one subject and no operation restriction to narrow or exceed.`,
        ""
      );
    }
    let readable = true;
    for (const arm of arms) {
      const control = needed(
        arm.control,
        reason.fixture("record-readable-alternate-scope", `A record readable in the alternate ${arm.dimension} scope.`)
      );
      // biome-ignore lint/performance/noAwaitInLoops: one shared capture associates exactly one request at a time.
      const own = await detail(arm.token, control.stream, control.id, control.instanceId);
      const crossed = await detail(arm.token, primary, target.recordId);
      const listed = await get(arm.token, recordPath(control.stream), { limit: "100" });
      const ids = dataOf(listed.response).map(({ id }) => id);
      // The list is the second operation under this credential: it works, holds the record of its own scope and, when it
      // lists the store's own stream, leaves out the record that only the full owner's scope holds.
      readable =
        readable &&
        decodedRecordReply(own.response, control.id) &&
        matchesResourceError(crossed.response, "not_found") &&
        decodedListReply(listed.response) &&
        ids.includes(control.id) &&
        (control.stream !== primary || !ids.includes(target.recordId));
    }
    seen.expect(
      readable,
      `Each owner credential restricted to one ${arms.map(({ dimension }) => dimension).join(" or ")} read its own record and the list of its own scope, and none read the record of the full owner's scope.`,
      "An owner credential restricted to one source or connection could not read its own scope, or read the record of another scope."
    );
  }
);

const noSyntheticGrant = ownerCase(
  "8.L1960b",
  "owner-read-without-requiring-or-synthesizing-a-grant",
  "An owner stream list and its correlated authorization path under a grantless authenticated context.",
  async ({ family, owner, get, seen }) => {
    const { inside } = ownerWitnesses(family);
    const exchange = await get(owner, "/streams");
    const context = storeContext(exchange, inside);
    established(
      context.grantMembersAbsent === true && !context.hasGrant,
      reason.fixture(
        "authenticated-owner-context-no-client",
        "The authenticated owner context with no client grant members"
      )
    );
    const trace = needed(
      typeof exchange.request?.ownerAuthorization?.clientGrantConstructed === "boolean"
        ? exchange.request.ownerAuthorization
        : undefined,
      reason.fixture(
        "resource-authorization-path-trace-showing",
        "A resource authorization-path trace showing whether this owner read constructed a client grant"
      )
    );
    seen.cite(
      `The correlated owner authorization path ${trace.clientGrantConstructed ? "constructed" : "did not construct"} a client grant.`
    );
    seen.expect(
      decodedStreamListReply(exchange.response) &&
        dataOf(exchange.response).some(({ name }) => name === family.fixture.cast.streams.primary) &&
        !trace.clientGrantConstructed,
      "The grantless owner listed their streams without requiring or constructing a client grant.",
      "The grantless owner read failed or the authorization path constructed a client grant."
    );
  },
  // Blocked: the verdict rests on the resource server's internal authorization-path trace, which is not on the wire.
  "fixture-clock",
  // A co-located target is judged on what the owner sees: the read is served with no client grant, and the owner's own
  // list of client grants is the same before and after it (Core 1960: the read neither requires nor synthesizes one).
  async ({ family, seen, get, owner }) => {
    const list = needed(
      family.ownerGrantList,
      reason.control("resources.ownerGrantList", "The owner's own list of the client grants held for this store")
    );
    const idsAt = async () => {
      const response = await seen.raw(family, list.url, { token: owner });
      return { response, ids: response.status === 200 ? list.idsOf(response.json) : undefined };
    };
    const before = await idsAt();
    const exchange = await get(owner, "/streams");
    const after = await idsAt();
    established(
      before.ids !== undefined && after.ids !== undefined,
      reason.fixture(
        "owner-grant-list-decoded",
        "A decoded owner list of the client grants held for the store, read before and after the owner read"
      )
    );
    const known = new Set(before.ids);
    const created = (after.ids ?? []).filter((id) => !known.has(id));
    seen.expect(
      decodedStreamListReply(exchange.response) &&
        dataOf(exchange.response).some(({ name }) => name === family.fixture.cast.streams.primary) &&
        created.length === 0,
      "The owner listed their streams with no client grant, and the owner's list of client grants gained none through the read.",
      `The owner read failed, or the owner's list of client grants gained ${created.length} grant(s) through it.`,
      [before.response, exchange.response, after.response]
    );
  }
);

interface Witness {
  readonly allowed: string;
  readonly bound: string;
  readonly first: string;
  readonly hidden: string;
  readonly second: string;
  readonly stream: string;
  readonly time: string;
  readonly type: "date" | "date-time";
}

function sameNames(value: unknown, expected: readonly string[]): boolean {
  const names = rows(value).filter((name): name is string => typeof name === "string");
  return (
    Array.isArray(value) &&
    names.length === value.length &&
    isDeepStrictEqual(names.sort(compareCodePoints), [...expected].sort(compareCodePoints))
  );
}

function readScope(family: ResourcesFamily, get: Reader, witness: Witness, traced: boolean) {
  const { allowed, hidden, first, second, stream, time, bound } = witness;
  // Every axis names one instance: a server may refuse a grant that lists several for one stream (Core 1184, 1398 do
  // not oblige fan-in), and the instance bound is judged against the stored second instance the grant leaves out.
  const fields = ["id", "title", time, "blob_ref"];
  const axes = {
    instances: { name: stream, fields, instanceIds: [first] },
    time: { name: stream, fields, instanceIds: [first], timeRange: { until: bound } },
    fields: { name: stream, fields: ["id", "title", time], instanceIds: [first] },
    resources: { name: stream, fields, instanceIds: [first], resources: [allowed] },
  };
  const path = recordPath(stream);
  async function check(selection: ResourceStreamSelection) {
    const issued = await grantOf(family, [selection]);
    const { token } = issued;
    const list = await get(token, path, { limit: "100" });
    const sync = await get(token, path, { limit: "100", changes_since: "beginning" });
    const detail = await get(token, detailPath(stream, allowed), {
      instance_id: servedHandle(issued, first),
    });
    // Use a fresh lease with the same frozen selection for the remaining captures.
    const other = await grantOf(family, [selection]);
    const hiddenDetail = await get(other.token, detailPath(stream, hidden), {
      instance_id: servedHandle(other, first),
    });
    const siblingDetail = await get(other.token, detailPath(stream, allowed), {
      instance_id: servedHandle(other, second),
    });
    const blob = needed(
      family.fixture.blobs.find(({ instanceId, recordId }) => instanceId === first && recordId === hidden),
      reason.fixture(
        "fixture-blob-independently-bound-excluded",
        "A fixture blob independently bound to the excluded record"
      )
    );
    const blobReply = await get(other.token, `/blobs/${encodeURIComponent(blob.id)}`, {
      instance_id: servedHandle(other, first),
    });
    for (const exchange of traced ? [list, sync, detail, hiddenDetail, siblingDetail, blobReply] : []) {
      const call = active(exchange, "client", "the four frozen stream constraints and their instance bindings");
      const resolved = needed(
        call.streamGrants?.map(object).find(({ name }) => name === stream),
        reason.fixture("decoded-stream-grant-read", "The decoded stream grant for this read")
      );
      established(
        sameNames(resolved.fields, selection.fields) &&
          sameNames(resolved.instance_ids, selection.instanceIds) &&
          selection.instanceIds.every((id) =>
            call.bindings.some(
              ({ instance_id, stream: name, source_id, rs_instance }) =>
                instance_id === id && name === stream && source_id === family.fixture.sourceId && rs_instance.length > 0
            )
          ) &&
          isDeepStrictEqual(resolved.resources, selection.resources) &&
          (selection.timeRange
            ? isDeepStrictEqual(resolved.time_constraint, { field: time, type: witness.type, ...selection.timeRange })
            : resolved.time_constraint === undefined),
        reason.fixture(
          "independently-constrained-authenticated-grant-including",
          "Independently constrained authenticated grant, including the expected instance, time, fields and resource members"
        )
      );
    }
    return {
      served: servedHandle(issued, first),
      list: list.response,
      sync: sync.response,
      detail: detail.response,
      hidden: hiddenDetail.response,
      sibling: siblingDetail.response,
      blob: blobReply.response,
    };
  }
  return { axes, check };
}

const clientScope = defineCase("separated-client-frozen-read-scope", ["8.L1959c"], async (family) => {
  const facet = await openOrLocal(family);
  const seen = new Observation("Authenticated client grant constraints on list, sync, detail and blob reads", true);
  const get = reader(family, facet, seen, "fixture-clock");
  const { streams, instances, records } = family.fixture.cast;
  const time = needed(
    family.fixture.streams.find(({ name }) => name === streams.primary)?.consentTime,
    reason.fixture(
      "consent-time-field-qualifying-excluded",
      "A consent-time field with qualifying and excluded fixture records"
    )
  );
  const witnessFields = ["id", "title", time.field, "blob_ref"];
  const positive = await grantOf(family, [
    { name: streams.primary, instanceIds: [instances.first], fields: witnessFields },
  ]);
  const positiveSecond = await grantOf(family, [
    { name: streams.primary, instanceIds: [instances.second], fields: witnessFields },
  ]);
  const path = recordPath(streams.primary);
  const baseline = await get(positive.token, path, { limit: "100" });
  const baselineSecond = await get(positiveSecond.token, path, { limit: "100" });
  if (facet) {
    active(baseline, "client", "the independently issued broad witness grant");
  }
  const allowed = dataOf(baseline.response).find(
    ({ id, instance_id }) => id === records.shared && instance_id === servedHandle(positive, instances.first)
  );
  const hidden = dataOf(baseline.response).find(
    ({ id, instance_id }) => id === records.blobbed && instance_id === servedHandle(positive, instances.first)
  );
  const second = dataOf(baselineSecond.response).find(({ id }) => id === records.shared);
  const bound = object(hidden?.data)[time.field];
  established(
    decodedListReply(baseline.response) &&
      decodedListReply(baselineSecond.response) &&
      allowed &&
      second &&
      hidden &&
      isConsentTimeValue(bound, time.type) &&
      isConsentTimeValue(object(allowed.data)[time.field], time.type) &&
      typeof object(object(hidden.data).blob_ref).blob_id === "string",
    reason.fixture(
      "broad-grant-read-two-records",
      "One-instance broad grants read the two records, both stored instances and the referencing blob"
    )
  );
  const { axes, check } = readScope(
    family,
    get,
    {
      allowed: records.shared,
      hidden: records.blobbed,
      first: instances.first,
      second: instances.second,
      stream: streams.primary,
      time: time.field,
      type: time.type,
      bound: String(bound),
    },
    facet !== undefined
  );
  const restrictedInstance = await check(axes.instances);
  const restrictedTime = await check(axes.time);
  const restrictedFields = await check(axes.fields);
  const restrictedResources = await check(axes.resources);
  const permit = (reply: PdppResponse) => decodedRecordReply(reply, records.shared);
  const refuse = (reply: PdppResponse) => matchesResourceError(reply, "not_found");
  const blobDenied = (reply: PdppResponse) => matchesResourceError(reply, "blob_not_found");
  const bytes = family.fixture.blobs.find(
    ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
  )?.bytes;
  const goodControls = (sample: typeof restrictedInstance) =>
    permit(sample.detail) &&
    [sample.list, sample.sync].every(
      (reply) =>
        decodedListReply(reply) &&
        object(reply.json).has_more === false &&
        dataOf(reply).some(({ id, instance_id }) => id === records.shared && instance_id === sample.served)
    );
  const listAndSync = (sample: typeof restrictedInstance, predicate: (row: Record<string, unknown>) => boolean) =>
    [sample.list, sample.sync].every((reply) => dataOf(reply).every(predicate));
  observeBlobDelivery(seen, restrictedInstance.blob, bytes);
  seen.expect(
    [restrictedInstance, restrictedTime, restrictedFields, restrictedResources].every(goodControls) &&
      decodedRecordReply(restrictedInstance.hidden, records.blobbed) &&
      listAndSync(restrictedInstance, ({ instance_id }) => instance_id === restrictedInstance.served) &&
      refuse(restrictedTime.hidden) &&
      blobDenied(restrictedTime.blob) &&
      listAndSync(restrictedTime, ({ data }) => {
        const value = object(data)[time.field];
        return isConsentTimeValue(value, time.type) && (compareConsentTimes(value, bound, time.type) ?? 0) < 0;
      }) &&
      decodedRecordReply(restrictedFields.hidden, records.blobbed) &&
      blobDenied(restrictedFields.blob) &&
      listAndSync(restrictedFields, ({ data }) =>
        Object.keys(object(data)).every((key) => axes.fields.fields.includes(key))
      ) &&
      [restrictedInstance, restrictedTime, restrictedFields, restrictedResources].every((sample) =>
        refuse(sample.sibling)
      ) &&
      [restrictedFields.detail, restrictedFields.hidden].every((reply) =>
        Object.keys(object(object(reply.json).data)).every((key) => axes.fields.fields.includes(key))
      ) &&
      refuse(restrictedResources.hidden) &&
      blobDenied(restrictedResources.blob) &&
      listAndSync(restrictedResources, ({ id }) => id === records.shared),
    "Ordinary list, detail, sync and blob reads enforced the independently varied authenticated constraints.",
    "A protected read ignored a frozen instance, time, field or resource constraint."
  );
  return seen.sampledOutcome(
    "8.L1959c/separated-client-frozen-read-scope",
    "Separate instance, time, field and resource grants on list, detail, changes_since and a known blob reference."
  );
});

export const AUTHENTICATED_SCOPE_CASES = [
  clientScope,
  ownerScope,
  noSyntheticGrant,
  subjectShift("8.4-4a", false),
  ignoresForeignSubject,
  subjectShift("RS-12a", true),
];
