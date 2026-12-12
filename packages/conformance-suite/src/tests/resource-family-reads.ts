// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 2: reads, projections, field disclosure, time bounds, instances and order.

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed, stop } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import { MIXED_INVENTED_FIELD, SPARSE_LIST_PROBE_LIMIT } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, resolveResponseLink } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { isConsentTimeValue } from "../source/consent-time.ts";
import { CLIENT_ORDER_CASE } from "./resource-family-client-order.ts";
import {
  rows as arrayRows,
  clientInstanceQuery,
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  errorOf,
  expectBlobRefusal,
  fetchUrlOf,
  type GrantFor,
  grantOf,
  grantsOf,
  idsOf,
  instanceQuery,
  joinOutcomes,
  matchesResourceError,
  Observation,
  object,
  observeBlobDelivery,
  observeLeg,
  servedHandle,
} from "./resource-family-kit.ts";

/** Equal as multisets: a value listed twice is not the same as two different values. */
const sameSet = (a: readonly string[], b: readonly string[]) => {
  const sorted = (values: readonly string[]) => [...values].sort((x, y) => x.localeCompare(y));
  const [left, right] = [sorted(a), sorted(b)];
  return left.length === right.length && left.every((value, index) => value === right[index]);
};
const ids = (response: PdppResponse) => dataOf(response).map((row) => String(row.id));

const timeByType = defineCase("time-bounds-follow-the-frozen-type", ["RS-22a", "7-1402-8"], async (family) => {
  const { instances, time } = family.fixture.cast;
  const seen = new Observation("Time-constrained client reads", true);
  for (const entry of time.probes) {
    // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
    const { token } = await grantOf(family, [
      { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
    ]);
    const list = await seen.get(family, `/streams/${entry.stream}/records`, { token, query: { limit: "100" } });
    seen.expectResponse(
      list,
      list.status === 200 && sameSet(ids(list), entry.expected),
      "The time-bounded read returned the expected fixture records.",
      "The time-bounded read did not return the expected fixture records.",
      "A protocol decision for the list resource-server reply"
    );
  }
  // Core 2601 also says the bounds follow the frozen type "never a current declaration". No declaration changes
  // between issuance and these reads, so the pass names that clause as not exercised.
  return seen.sampledOutcome(
    "RS-22a/time-bounds-follow-the-frozen-type",
    "Time-bounded reads of each fixture probe (inclusive lower bound, exclusive upper bound, leap second, UTC offset) under a declaration unchanged since issuance; the clause that a later current declaration never decides the comparison is not exercised."
  );
});

function observeBlobWithInvalidTime(family: ResourcesFamily, seen: Observation) {
  return observeLeg(seen, async () => {
    const { instances, records, streams } = family.fixture.cast;
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "A store control that can change the referencing record's consent time"
      )
    );
    const fixture = family.fixture.streams.find(({ name }) => name === streams.primary);
    const time = needed(
      fixture?.consentTime,
      reason.fixture("declared-consent-time-field-blob", "A declared consent-time field on the blob's fixture stream")
    );
    const selection = {
      name: streams.primary,
      instanceIds: [instances.first],
      fields: [...new Set([...(fixture?.requiredFields ?? []), "id", time.field, "blob_ref"])],
    };
    const open = await grantOf(family, [selection]);
    const path = `/streams/${streams.primary}/records/${encodeURIComponent(records.blobbed)}`;
    const read = (grant: ResourceGrant) =>
      seen.get(family, path, {
        token: grant.token,
        query: clientInstanceQuery(family, grant, instances.first),
      });
    const original = await read(open);
    const value = object(object(original.json).data)[time.field];
    const validTime = needed(
      decodedRecordReply(original, records.blobbed) && isConsentTimeValue(value, time.type) ? value : undefined,
      reason.fixture(
        "independently-read-blob-reference-valid",
        "An independently read blob reference with a valid consent time"
      )
    );
    const constrained = await grantOf(family, [{ ...selection, timeRange: { since: validTime } }]);
    const held = await read(constrained);
    const url = needed(
      fetchUrlOf(held),
      reason.fixture(
        "blob-fetch-url-initially-available",
        "A blob fetch URL initially available under the same frozen time grant"
      )
    );
    established(
      new URL(url).origin === new URL(family.queryBase).origin,
      reason.fixture("blob-fetch-url-resource-endpoint", "A blob fetch URL on the resource endpoint")
    );
    const before = await seen.raw(family, url, { token: constrained.token });
    established(
      before.status === 200 || before.status === 302,
      reason.fixture("initially-available-blob-frozen-time", "An initially available blob under the frozen time grant")
    );
    const patchTime = (fieldValue: string) =>
      write({
        kind: "patch",
        stream: streams.primary,
        instanceId: instances.first,
        id: records.blobbed,
        data: { [time.field]: fieldValue },
      });
    const invalid = "fixture-invalid-consent-time";
    await patchTime(invalid);
    try {
      const stored = await read(open);
      established(
        decodedRecordReply(stored, records.blobbed) &&
          object(object(stored.json).data)[time.field] === invalid &&
          object(object(object(stored.json).data).blob_ref).blob_id ===
            object(object(object(original.json).data).blob_ref).blob_id,
        reason.fixture(
          "unrestricted-read-confirming-existing-blob",
          "An unrestricted read confirming the existing blob reference and its invalid stored consent time"
        )
      );
      const refused = await seen.raw(family, url, { token: constrained.token });
      if (refused.status === 302) {
        seen.expect(false, "", "The invalid-time blob fetch returned a redirect instead of excluding the reference.", [
          refused,
        ]);
      } else {
        seen.expectResponse(
          refused,
          refused.status === 404,
          "The frozen time grant could no longer fetch the blob.",
          "The blob fetch did not exclude its only reference after its stored consent time became invalid.",
          "A response to the same blob fetch after the consent time changed"
        );
      }
    } finally {
      await patchTime(validTime);
    }
  });
}

/**
 * An exclusion shown by a refusal means something only beside a record of the same stream that is still served, so a
 * server that refuses everything cannot pass the exclusion records on the strength of that refusal alone.
 */
function withValidControl(excluded: AssertionOutcome, control: AssertionOutcome): AssertionOutcome {
  return excluded.outcome === "pass" && control.outcome !== "pass"
    ? {
        outcome: "not-run",
        reason: reason.fixture(
          "valid-record-served-time-constraint",
          "A valid record served under the same time constraint, as the control for what is excluded"
        ),
      }
    : excluded;
}

// Two observations of the same reads. What a read excludes (an absent, null or invalid time, over every surface)
// decides RS-22c and RS-22b, and the valid record served beside it is its control. That the valid record is served
// under the frozen type decides RS-22a. A disclosed invalid record never fails RS-22a, and a withheld valid record
// never fails the exclusion records.
const invalidExcluded = defineCase(
  "absent-or-invalid-time-excluded-everywhere",
  ["RS-22c", "RS-22a", "RS-22b"],
  async (family) => {
    const { instances, time } = family.fixture.cast;
    const excluding = new Observation(
      "Reads of records with an absent, null or invalid time under a time constraint",
      true
    );
    const serving = new Observation("Reads of a valid record under the same time constraint", true);
    for (const entry of time.constrained) {
      // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
      const grant = await grantOf(family, [
        { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
      ]);
      const read = (id: string, seen: Observation) =>
        seen.get(family, `/streams/${entry.stream}/records/${id}`, {
          token: grant.token,
          query: clientInstanceQuery(family, grant, instances.first),
        });
      for (const { id, why } of entry.invalid) {
        // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
        const response = await read(id, excluding);
        excluding.expectResponse(
          response,
          matchesResourceError(response, "not_found"),
          `The record with ${why} read as not found.`,
          `The record with ${why} returned HTTP ${response.status} without a structured not_found error.`,
          "A deciding detail reply under the constrained grant"
        );
      }
      const valid = await read(entry.valid, serving);
      serving.expectResponse(
        valid,
        valid.status === 200 && object(object(valid.json).data).id === entry.valid,
        "A valid record under the same constraint was readable.",
        `A valid record returned ${valid.status}${valid.status === 200 ? " without the record in its envelope" : ""}.`,
        "A protocol decision for the valid resource-server reply"
      );
      const list = await excluding.get(family, `/streams/${entry.stream}/records`, {
        token: grant.token,
        query: { limit: "100" },
      });
      serving.adopt(excluding, list);
      excluding.expectResponse(
        list,
        list.status === 200 && entry.invalid.every(({ id }) => !ids(list).includes(id)),
        "An ordinary list excluded records with invalid time.",
        "The time-constrained list disclosed a record with invalid time.",
        "A protocol reply for the time-constrained ordinary list"
      );
      serving.expectResponse(
        list,
        list.status === 200 && ids(list).includes(entry.valid),
        "An ordinary list included the valid witness.",
        "The time-constrained list lost its valid witness.",
        "A protocol reply for the time-constrained ordinary list"
      );
      if (entry.synced) {
        const sync = await excluding.get(family, `/streams/${entry.stream}/records`, {
          token: grant.token,
          query: { changes_since: "beginning", limit: "100" },
        });
        serving.adopt(excluding, sync);
        const { synced } = entry;
        excluding.expectResponse(
          sync,
          sync.status === 200 && entry.invalid.every(({ id }) => !ids(sync).includes(id)),
          "An incremental sync disclosed no record with an invalid time.",
          "An incremental sync disclosed a record with an invalid time.",
          "A protocol decision for the sync resource-server reply"
        );
        serving.expectResponse(
          sync,
          sync.status === 200 && synced.every((id) => ids(sync).includes(id)),
          "An incremental sync returned every expected record with a valid time.",
          "An incremental sync lost an expected record with a valid time.",
          "A protocol decision for the sync resource-server reply"
        );
      }
    }
    const caseId = "RS-22c/absent-or-invalid-time-excluded-everywhere";
    const excludedReads = excluding.sampledOutcome(
      caseId,
      "Ordinary lists, record details and the arranged initial syncs under a frozen time constraint"
    );
    const servedReads = serving.sampledOutcome(
      caseId,
      "Valid records read, listed and synced under the same frozen time constraint"
    );
    const blob = new Observation("A blob reference with time outside the frozen grant", true);
    await observeBlobWithInvalidTime(family, blob);
    const excluded = withValidControl(
      joinOutcomes([
        excludedReads,
        blob.sampledOutcome(
          caseId,
          "Blob fetch under the same frozen time grant before and after its referencing record acquires an invalid time"
        ),
      ]),
      servedReads
    );
    return { byRecord: { "RS-22c": excluded, "RS-22b": excluded, "RS-22a": servedReads } };
  }
);

async function observeOwnerInstancePages(family: ResourcesFamily) {
  const { records, streams, titles } = family.fixture.cast;
  const observed = new Observation("Owner record identity across page cursors", true);
  const membership = new Observation("Authorized owner instance handles on continuation pages", true);
  const identity = await observeLeg(observed, async () => {
    const token = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "An owner bearer for the instance identity probe")
    );
    const authorized = family.fixture.ownerAuthorizedInstances?.[streams.primary];
    const handles = needed(
      authorized && authorized.length > 1 ? authorized : undefined,
      reason.fixture(
        "two-independently-authorized-owner-instance",
        "Two independently authorized owner instance handles for the shared record"
      )
    );
    const path = `/streams/${streams.primary}/records`;
    const baseline = await observed.get(family, path, { token, query: { limit: "100" } });
    const shared = dataOf(baseline).filter(({ id }) => id === records.shared);
    const earlier = shared.map(({ instance_id, data }) => [instance_id, object(data).title]);
    established(
      decodedListReply(baseline) &&
        earlier.length === 2 &&
        sameSet(
          shared.map(({ instance_id }) => String(instance_id)),
          handles
        ) &&
        sameSet(
          shared.map(({ data }) => String(object(data).title)),
          [titles.sharedFirst, titles.sharedSecond]
        ),
      reason.fixture(
        "independent-owner-read-shared-key",
        "An independent owner read with the shared key in two authorized instances"
      )
    );
    let cursor: string | undefined;
    const pages: PdppResponse[] = [];
    for (let index = 0; index < 25; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each page needs the preceding owner continuation.
      const page = await observed.get(family, path, { token, query: { limit: "1", ...(cursor && { cursor }) } });
      if (!decodedListReply(page)) {
        observed.unresolved("A usable owner continuation that reaches the two same-key witnesses");
        return;
      }
      pages.push(page);
      membership.adopt(observed, page);
      const nextCursor = object(page.json).next_cursor;
      if (object(page.json).has_more === false) {
        const listed = pages.flatMap(dataOf);
        const paired = listed
          .filter(({ id }) => id === records.shared)
          .map(({ instance_id, data }) => JSON.stringify([instance_id, object(data).title]));
        membership.expect(
          listed.every(({ instance_id }) => typeof instance_id === "string" && handles.includes(instance_id)),
          "Owner pagination used authorized owner handles.",
          "Owner pagination carried a handle outside the independent owner inventory.",
          pages
        );
        observed.expect(
          sameSet(
            paired,
            earlier.map((pair) => JSON.stringify(pair))
          ),
          "Owner pagination preserved each same-key record's original instance identity.",
          "Owner pagination changed or lost the original instance identity of a same-key record.",
          [baseline, ...pages]
        );
        return;
      }
      if (typeof nextCursor !== "string" || !nextCursor || nextCursor === cursor) {
        break;
      }
      cursor = nextCursor;
    }
    observed.unresolved("A complete owner pagination sequence for the two same-key witnesses");
  });
  const handleOutcome = membership.outcome();
  return {
    handles: isUndecidedOutcome(identity) && isUndecidedOutcome(handleOutcome) ? identity : handleOutcome,
    identity,
  };
}

/**
 * The instance handles the issued grant lists for a stream (`instance_ids`, Core 439, 2602). They come from the grant
 * the product issued in this run, so a record's handle is judged against the grant, not against an adapter's map.
 */
function grantedHandles(grant: ResourceGrant, stream: string): readonly string[] {
  const issued = object(grant.issuedGrant);
  const entry = (Array.isArray(issued.streams) ? issued.streams : []).map(object).find(({ name }) => name === stream);
  const handles = Array.isArray(entry?.instance_ids)
    ? entry.instance_ids.filter((handle): handle is string => typeof handle === "string")
    : [];
  if (handles.length === 0) {
    throw stop.fixture(
      "issued-grant-instance-ids",
      "An issued grant that lists the instance handles (instance_ids) it serves for the stream"
    );
  }
  return handles;
}

const instanceHandles = defineCase(
  "instance-handles-on-records-and-reads",
  ["RS-23a", "RS-23d", "8.L2336a", "8.L2336d", "8.13-6"],
  async (family) => {
    const { instances, records, streams: names, titles } = family.fixture.cast;
    // The server may not issue fan-in (Core 1184, 1398). On that named refusal each instance is read under its own
    // grant, which lists that handle alone: the rows, pairing, sync, tombstone and selected reads are judged on each,
    // and only the refusal of a read that omits instance_id, which a grant over several instances makes, is not arranged.
    const issuedFor = await grantsOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first, instances.second] },
    ]);
    const titleOf = new Map([
      [instances.first, titles.sharedFirst],
      [instances.second, titles.sharedSecond],
    ]);
    // One observation per record: the same exchange feeds each, and a record is judged only on the legs it cites.
    const handles = new Observation("Every record of a list over a grant that lists two instances", true);
    const pairing = new Observation("The same key in two instances, each paired with its own handle", true);
    const syncRows = new Observation("Every record of a sync session over the same grant", true);
    const tombstone = new Observation("The tombstone of a record removed mid-session", true);
    const selected = new Observation("A single-record read with instance_id", true);
    const required = new Observation("Single-record reads without instance_id", true);
    const uncovered = new Observation("A single-record read with an instance the grant does not list", true);

    for (const { grant, selections } of issuedFor.issued) {
      const { token } = grant;
      const covered = selections[0]?.instanceIds ?? [instances.first, instances.second];
      // A client read carries the handles its grant serves (Core 1429, 2183), which a pairwise server names apart.
      const served = (instance: string) => servedHandle(grant, instance);
      const listed = grantedHandles(grant, names.primary);
      // biome-ignore lint/performance/noAwaitInLoops: each grant's reads are captured in order.
      const list = await handles.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
      handles.expectResponse(
        list,
        list.status === 200 &&
          dataOf(list).length > 0 &&
          dataOf(list).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
        "Every record carried one of the handles its grant lists.",
        "A listed record had a handle outside the grant.",
        "A protocol decision for the list resource-server reply"
      );
      pairing.adopt(handles, list);
      const handleOf = (instance: string) =>
        dataOf(list).find((row) => row.id === records.shared && row.instance_id === served(instance));
      pairing.expect(
        covered.every((instance) => object(handleOf(instance)?.data).title === titleOf.get(instance)),
        "The same key in two instances carried the handle of the instance that holds it.",
        "The shared record's rows did not pair each title with its own instance handle.",
        decodedListReply(list) ? [list] : []
      );

      await observeSyncHandles(family, syncRows, tombstone, grant, covered);

      if (covered.length > 1) {
        // Held in two instances, held in one, and not held at all: selector validation must come before lookup.
        for (const id of [records.shared, records.secondOnly, records.absent]) {
          // biome-ignore lint/performance/noAwaitInLoops: Capture each refusal in the order of its lookup scenario.
          const missing = await required.get(family, `/streams/${names.primary}/records/${id}`, { token });
          required.expectResponse(
            missing,
            matchesResourceError(missing, "invalid_request"),
            "A single read without instance_id was rejected as 400 invalid_request before lookup.",
            `A single read without instance_id returned HTTP ${missing.status}, without the required 400 invalid_request.`,
            "A resource response to the missing-selector probe"
          );
        }
      }

      for (const instance of covered) {
        // biome-ignore lint/performance/noAwaitInLoops: each instance's read is captured in order.
        const read = await selected.get(family, `/streams/${names.primary}/records/${records.shared}`, {
          token,
          query: { instance_id: served(instance) },
        });
        selected.expectResponse(
          read,
          read.status === 200 &&
            object(object(read.json).data).title === titleOf.get(instance) &&
            object(read.json).instance_id === served(instance),
          "The same key in two instances was told apart by instance_id.",
          `A read of ${records.shared} in ${served(instance)} returned HTTP ${read.status} or an unexpected decoded record.`,
          "A protocol decision for the resource-server reply"
        );
      }

      const outside = await uncovered.get(family, `/streams/${names.primary}/records/${records.shared}`, {
        token,
        query: { instance_id: instances.absent },
      });
      uncovered.expectResponse(
        outside,
        matchesResourceError(outside, "not_found"),
        "An instance the grant does not cover read as not found.",
        "The uncovered instance did not produce the required not_found refusal.",
        "A deciding reply for the uncovered fixture instance"
      );
    }
    if (issuedFor.fanInRefused) {
      // Core 1398 does not oblige a client grant over two instances, but an owner token's scope covers every instance
      // the owner holds, and Core 2336 conditions the selector on the query context, not on the kind of token.
      await observeLeg(required, () => observeOwnerRequiredSelector(family, required));
    }

    const ownerPages = await observeOwnerInstancePages(family);
    return {
      byRecord: {
        "RS-23a": joinOutcomes([
          handles.outcome(),
          syncRows.outcome(),
          tombstone.outcome(),
          selected.outcome(),
          ownerPages.handles,
        ]),
        "RS-23d": joinOutcomes([
          pairing.outcome(),
          syncRows.outcome(),
          tombstone.outcome(),
          selected.outcome(),
          ownerPages.identity,
        ]),
        "8.L2336a": selected.outcome(),
        "8.L2336d": required.outcome(),
        "8.13-6": uncovered.outcome(),
      },
    };
  }
);

/**
 * Core 2336: `instance_id` is REQUIRED when the query context covers more than one instance of the stream, whether the
 * two instances hold the key or not. A client grant over two instances may be refused (Core 1398), so the owner's own
 * scope, which covers the two instances the owner holds, is the context: the single-record read of a key held in both,
 * in one, and in neither draws 400 invalid_request, and the same read with a covered instance named answers.
 */
async function observeOwnerRequiredSelector(family: ResourcesFamily, required: Observation): Promise<void> {
  const { instances, records, streams: names } = family.fixture.cast;
  const token = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "An owner bearer for the single-record selector probe")
  );
  const authorized = family.fixture.ownerAuthorizedInstances?.[names.primary];
  const covered = needed(
    authorized && new Set(authorized).size > 1 ? authorized : undefined,
    reason.fixture(
      "two-independently-authorized-owner-instance",
      "Two independently authorized owner instance handles for the stream"
    )
  );
  const path = `/streams/${names.primary}/records`;
  // The control: the same owner scope reads the shared key when it names an instance it covers.
  const named = await required.get(family, `${path}/${records.shared}`, {
    token,
    query: { instance_id: instances.first },
  });
  established(
    named.status === 200 && object(named.json).instance_id === instances.first,
    reason.fixture(
      "owner-single-record-read-with-instance",
      "An owner single-record read of the shared key that names a covered instance, as a positive control"
    )
  );
  for (const id of [records.shared, records.secondOnly, records.absent]) {
    // biome-ignore lint/performance/noAwaitInLoops: each refusal is captured in the order of its lookup scenario.
    const missing = await required.get(family, `${path}/${id}`, { token });
    required.expectResponse(
      missing,
      matchesResourceError(missing, "invalid_request"),
      `An owner single read over ${covered.length} covered instances without instance_id was rejected as 400 invalid_request before lookup.`,
      `An owner single read over ${covered.length} covered instances without instance_id returned HTTP ${missing.status}, without the required 400 invalid_request.`,
      "An owner resource response to the missing-selector probe"
    );
  }
}

/**
 * A sync session over the same grant. The rows are judged on the first page; the tombstone of a record removed
 * mid-session, found by resuming from the cursor, is judged on the tombstone observation alone.
 */
async function observeSyncHandles(
  family: ResourcesFamily,
  rows: Observation,
  tombstone: Observation,
  grant: ResourceGrant,
  covered: readonly string[]
) {
  const { token } = grant;
  const { instances, records, streams: names } = family.fixture.cast;
  const write = family.controls?.write;
  const path = `/streams/${names.primary}/records`;
  // The session's rows and tombstone name the handles the grant serves, not the owner's spellings (Core 1429).
  const listed = grantedHandles(grant, names.primary);
  const first = await rows.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
  const resume = object(first.json).next_changes_since;
  rows.expectResponse(
    first,
    first.status === 200 &&
      dataOf(first).length > 0 &&
      dataOf(first).every((row) => typeof row.instance_id === "string" && listed.includes(row.instance_id)),
    "Every record in a sync session carried one of the grant's handles.",
    "A sync record carried a handle that was not one of the grant's handles.",
    "A protocol decision for the first resource-server reply"
  );
  // The removed record lives in the first instance, so only a grant that covers it can show its tombstone.
  if (!covered.includes(instances.first)) {
    return;
  }
  await observeLeg(tombstone, async () => {
    if (first.status !== 200 || typeof resume !== "string" || resume.length === 0) {
      tombstone.unresolved("A successful opening sync page with a terminal checkpoint before removal");
      return;
    }
    if (!write) {
      // The tombstone is the only observation that needs a write: what was seen above still decides.
      throw stop.fixture("control-changes-store-records", "A control that changes the store's records");
    }
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    const second = await tombstone.get(family, path, { token, query: { changes_since: resume, limit: "100" } });
    const gone = dataOf(second).find((row) => row.deleted === true && row.id === records.deletable);
    tombstone.expectResponse(
      second,
      second.status === 200 &&
        gone?.instance_id === servedHandle(grant, instances.first) &&
        listed.includes(String(gone?.instance_id)),
      "A tombstone carried the handle of the instance the record was removed from.",
      "The resumed sync did not provide the fixture tombstone with its expected instance handle.",
      "A protocol decision for the second resource-server reply"
    );
  });
}

/**
 * Core 2354 puts the instance selector on every `fetch_url` the RS injects, with no surface limit, so the list read
 * is a second injection surface beside the record read. Each surface that carries the reference must name the instance.
 */
async function listedFetchUrl(family: ResourcesFamily, token: string, handle: string): Promise<AssertionOutcome> {
  const { records, streams: names } = family.fixture.cast;
  const listed = new Observation("Blob reference on a record list", true);
  return await observeLeg(listed, async () => {
    const list = await listed.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { limit: "100" },
    });
    const row = dataOf(list).find(({ id }) => id === records.blobbed);
    const reference = object(object(row?.data).blob_ref).fetch_url;
    const fetchUrl = typeof reference === "string" ? resolveResponseLink(list, reference) : undefined;
    if (!(decodedListReply(list) && fetchUrl)) {
      listed.unresolved("A decoded list page carrying the seed record's blob reference with a fetch_url.");
      return;
    }
    listed.expectResponse(
      list,
      URL.parse(fetchUrl)?.searchParams.get("instance_id") === handle,
      "The fetch_url injected on the list read carries the instance_id of the record's instance.",
      "The list read did not supply the expected instance selector in the blob reference.",
      "A protocol decision for the list resource-server reply"
    );
  });
}

const blobInstance = defineCase(
  "blob-fetch-requires-instance-id",
  ["RS-23e", "8.15-1", "8.15-2", "8.15-3"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const located = new Observation("Blob reference on a record read", true);
    const selected = new Observation("Blob fetch with instance_id", true);
    const bare = new Observation("Blob fetch without instance_id", true);
    const grant = await grantOf(family, [
      { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    // The record and its fetch_url carry the grant's handle (Core 2183), which a pairwise server names apart.
    const handle = servedHandle(grant, instances.first);
    const read = await located.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
      token,
      query: instanceQuery(family, handle),
    });
    const listedOutcome = await listedFetchUrl(family, token, handle);
    const fetchUrl = fetchUrlOf(read);
    if (fetchUrl === undefined) {
      const envelope = object(read.json);
      if (decodedRecordReply(read, records.blobbed) && envelope.instance_id === handle) {
        located.expect(false, "", "The decoded record's blob_ref carried no fetch_url.", [read]);
      } else {
        located.unresolved("A decoded seed record with its fixture blob reference.");
      }
      const blocked: AssertionOutcome = {
        outcome: "not-run",
        reason: reason.fixture("blob-fetch-url-test-record", "A blob fetch_url to test, from the record read"),
      };
      return {
        byRecord: { "RS-23e": located.outcome(), "8.15-1": blocked, "8.15-2": blocked, "8.15-3": listedOutcome },
      };
    }
    located.expectResponse(
      read,
      read.status === 200 && new URL(fetchUrl).searchParams.get("instance_id") === handle,
      "The injected fetch_url carries the instance_id of the record's instance.",
      "The record read did not supply the expected instance selector in the blob reference.",
      "A protocol decision for the read resource-server reply"
    );
    // The intact URL must fetch the blob, or a refusal of the bare URL shows nothing about the selector.
    const blobId = object(object(object(read.json).data).blob_ref).blob_id;
    const expectedBlob = family.fixture.blobs.find(
      ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
    );
    const known = expectedBlob?.bytes;
    let controlPassed = false;
    const selectedOutcome = await observeLeg(selected, async () => {
      if (!expectedBlob || known === undefined) {
        throw stop.fixture(
          "independently-named-blob-fixture-bytes",
          "The independently named blob fixture and its bytes."
        );
      }
      const control = await selected.raw(family, fetchUrl, { token });
      if (blobId !== expectedBlob.id) {
        selected.expect(false, "", "The fixture record did not reference its expected blob.", [read]);
        return;
      }
      if (control.status === 200 && control.body.length === 0 && known.length > 0) {
        throw stop.fixture(
          "working-blob-url-control-known",
          "A working blob URL control with the known bytes and instance handle."
        );
      }
      observeBlobDelivery(selected, control, known);
      controlPassed = selected.outcome().outcome === "pass";
    });
    const bareOutcome = await observeLeg(bare, async () => {
      if (!controlPassed || known === undefined) {
        throw stop.fixture(
          "working-blob-url-control-known",
          "A working blob URL control with the known bytes and instance handle."
        );
      }
      const bareUrl = new URL(fetchUrl);
      bareUrl.searchParams.delete("instance_id");
      const response = await bare.raw(family, bareUrl.href, { token });
      expectBlobRefusal(
        bare,
        response,
        matchesResourceError(response, "invalid_request"),
        "A blob request without instance_id was rejected.",
        "The blob response without instance_id did not satisfy the required refusal."
      );
    });
    const uncovered = new Observation("Blob fetch with an uncovered instance selector", true);
    const uncoveredOutcome = await observeLeg(uncovered, async () => {
      established(
        controlPassed,
        reason.fixture(
          "working-blob-url-substituting-uncovered",
          "A working blob URL before substituting an uncovered instance"
        )
      );
      const wrongUrl = new URL(fetchUrl);
      wrongUrl.searchParams.set("instance_id", instances.absent);
      const reply = await uncovered.raw(family, wrongUrl.href, { token });
      expectBlobRefusal(
        uncovered,
        reply,
        matchesResourceError(reply, "blob_not_found"),
        "An uncovered instance could not fetch the blob.",
        "The blob request with an uncovered instance did not return 404 blob_not_found."
      );
    });
    return {
      byRecord: {
        "RS-23e": joinOutcomes([located.outcome(), selectedOutcome, bareOutcome, uncoveredOutcome]),
        "8.15-1": joinOutcomes([selectedOutcome, bareOutcome, uncoveredOutcome]),
        "8.15-2": bareOutcome,
        "8.15-3": joinOutcomes([located.outcome(), listedOutcome]),
      },
    };
  }
);

type KnownProjection = { readonly id: string; readonly title: string; readonly instance: string };

const dataObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Compare a normal, captured grant projection to the independently seeded row. */
export function observesExactKnownProjection(
  payload: unknown,
  expected: KnownProjection,
  kind: "list" | "record"
): boolean {
  if (!dataObject(payload) || payload.object !== kind) return false;
  const exact = (row: Record<string, unknown>) =>
    row.id === expected.id && row.instance_id === expected.instance &&
    isDeepStrictEqual(row.data, { id: expected.id, title: expected.title });
  if (kind === "record") return exact(payload);
  if (!Array.isArray(payload.data) || typeof payload.has_more !== "boolean") return false;
  const rows: unknown[] = payload.data;
  return rows.every((row) => dataObject(row) && dataObject(row.data) &&
      Object.keys(row.data).every((name) => name === "id" || name === "title")) &&
    rows.filter((row) => dataObject(row) && row.id === expected.id &&
      row.instance_id === expected.instance).length === 1 &&
    rows.some((row) => dataObject(row) && exact(row));
}

const hasEvidenceItems = (row: Record<string, unknown>) => Array.isArray(row.evidence) && row.evidence.length > 0;

/**
 * Core 451: "For a client-token read, the RS MUST NOT add a field outside the granted field set." The sentence is about
 * the fields a record serves, so the product's own list and detail answers decide it: every served `data` member is in
 * the granted set. A response that delivers an evidence item could widen the projection through that item, which these
 * reads do not observe, so it keeps the evidence-item witness this record used to ask for.
 */
function grantedFieldSetOutcome(
  source: Observation,
  responses: readonly PdppResponse[],
  granted: ReadonlySet<string>
): AssertionOutcome {
  const reads = new Observation("Fields served beyond the granted field set on the same reads", true);
  const served = responses.map((response) => {
    reads.adopt(source, response);
    const body = object(response.json);
    return { response, rows: body.object === "list" ? dataOf(response) : [body] };
  });
  if (served.some(({ rows }) => rows.some(hasEvidenceItems))) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "independent-evidence-item-projection",
        "A bound evidence item with independently observed granted and withheld fields. A source profile label or normal data response is not that witness.",
      ),
    };
  }
  for (const { response, rows } of served) {
    if (response.status !== 200 || rows.length === 0) {
      reads.unresolved("An answered client-token list and detail read of the granted record");
      continue;
    }
    reads.expect(
      rows.every((row) => dataObject(row.data) && Object.keys(row.data).every((name) => granted.has(name))),
      "Every record the client-token read served carried only fields of the granted field set.",
      "A client-token read served a record data member outside the granted field set (Core 451).",
      [response]
    );
  }
  return reads.outcome();
}

const noNulls: FamilyCase<"resources"> = {
  ...defineCase("withheld-members-are-absent", ["RS-26a", "4.3-3", "4.7-20"], async (family) => {
    const { instances, records, titles, streams } = family.fixture.cast;
    established(!!records.shared && !!titles.sharedFirst?.trim(), reason.fixture(
      "known-projected-list-and-detail-record",
      "An independently seeded record with its nonempty title. A source-missing optional field is a separate observation.",
    ));
    const grant = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const handle = servedHandle(grant, instances.first);
    const expected = { id: records.shared, title: titles.sharedFirst, instance: handle };
    const seen = new Observation("The known record's normal list and detail projection", true);
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    const list = await seen.get(family, path, { token: grant.token, query: { limit: "100" } });
    const detail = await seen.get(family, `${path}/${encodeURIComponent(records.shared)}`, {
      token: grant.token, query: instanceQuery(family, handle),
    });
    for (const [kind, response] of [["list", list], ["record", detail]] as const) {
      seen.expectResponse(
        response,
        response.status === 200 && observesExactKnownProjection(response.json, expected, kind),
        "The known record preserved its exact granted data without any withheld placeholders.",
        "The known record was missing, changed or carried an ungranted data member.",
        "An attributable decision for the normal resource-server projection"
      );
    }
    const projection = seen.outcome();
    return {
      byRecord: {
        "RS-26a": projection,
        "4.3-3": projection,
        "4.7-20": grantedFieldSetOutcome(seen, [list, detail], new Set(["id", "title"])),
      },
    };
  }),
  verdict: "per-record",
};

const requiredFloor = defineCase(
  "required-fields-survive-narrowing",
  ["RS-30c", "8.L2223b", "4.3-1"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const seen = new Observation("Sparse fieldset under a grant", true);
    const declared = needed(
      family.fixture.streams.find(({ name }) => name === names.primary),
      reason.fixture("source-schema", "A source-schema fixture for the sparse client read")
    );
    const floor = declared.requiredFields;
    const requested = needed(
      ["title", "body", ...declared.fields].find((field) => declared.fields.includes(field) && !floor.includes(field)),
      reason.fixture(
        "declared-field-outside-required-floor",
        "One declared client field outside the known schema-required floor"
      )
    );
    established(
      floor.length > 0 || undefined,
      reason.fixture("schema-required-floor", "A non-empty required floor independently known at grant issuance")
    );
    const omitted = needed(
      ["body", "created_at", ...declared.fields].find(
        (field) => declared.fields.includes(field) && field !== requested && !floor.includes(field)
      ),
      reason.fixture("narrowable-declared-field", "An additional declared field that can be granted and narrowed away")
    );
    const granted = [...new Set([...floor, requested, omitted])];
    const grant = await grantOf(family, [{ name: names.primary, fields: granted, instanceIds: [instances.first] }]);
    const issued = arrayRows(object(grant.issuedGrant).streams)
      .map(object)
      .find(({ name }) => name === names.primary);
    if (issued && !(Array.isArray(issued.required_fields) && sameSet(floor, issued.required_fields))) {
      return seen.unobservable(
        reason.fixture(
          "issued-grant-expected-fixture-required",
          "An issued grant with the expected fixture-required floor"
        )
      );
    }
    const projection = new Set([...floor, requested]);
    const path = `/streams/${names.primary}/records`;
    const baseline = await seen.get(family, path, { token: grant.token, query: { limit: "100" } });
    const originalById = new Map(dataOf(baseline).map((row) => [row.id, object(row.data)]));
    if (
      !decodedListReply(baseline) ||
      originalById.size === 0 ||
      ![...originalById.values()].every((data) => floor.every((field) => Object.hasOwn(data, field))) ||
      ![...originalById.values()].some((data) => Object.keys(data).some((field) => !projection.has(field)))
    ) {
      return seen.unobservable(
        reason.fixture(
          "client-list-showing-required-members",
          "A client list showing the required members and a populated field to narrow away"
        )
      );
    }
    const list = await seen.get(family, path, {
      token: grant.token,
      query: { fields: requested, limit: "100" },
    });
    if (list.status >= 500) {
      return seen.unobservable(
        reason.fixture("protocol-decision-sparse-client-list", "A protocol decision for the sparse client list")
      );
    }
    seen.expectResponse(
      list,
      list.status === 200 &&
        dataOf(list).length > 0 &&
        dataOf(list).every((row) => {
          const original = originalById.get(row.id);
          const data = object(row.data);
          return (
            original !== undefined &&
            isDeepStrictEqual(
              data,
              Object.fromEntries(Object.entries(original).filter(([name]) => projection.has(name)))
            )
          );
        }),
      "A sparse request kept the grant's required and requested stored fields.",
      "A sparse request changed the stored projection or returned an unrequested member.",
      "A protocol decision for the list resource-server reply"
    );
    const complete = object(baseline.json).has_more === false && object(list.json).has_more === false;
    if (complete) {
      seen.expectResponse(
        list,
        list.status === 200 && preservesProjectedRecordIds([...originalById.keys()], dataOf(list)),
        "Changing projected fields preserved every record in the complete list.",
        "Changing projected fields omitted, duplicated, or added a record in the complete list.",
        "A response showing whether the complete sparse list preserved record membership"
      );
    } else {
      seen.lacks(
        reason.fixture(
          "complete-sparse-and-baseline-lists",
          "Complete membership in both lists is required to confirm that projection kept every record."
        )
      );
    }
    return seen.sampledOutcome(
      "RS-30c/required-fields-survive-narrowing",
      "Record data in a sparse client list, compared with the fixture-required fields and the stored members visible before narrowing; does not exercise evidence items or declaration changes."
    );
  }
);

export function preservesProjectedRecordIds(
  baselineIds: readonly unknown[],
  records: readonly Readonly<Record<string, unknown>>[]
): boolean {
  const returnedIds = new Set(records.map((record) => record.id));
  return (
    records.length === baselineIds.length &&
    returnedIds.size === baselineIds.length &&
    baselineIds.every((id) => typeof id === "string" && returnedIds.has(id))
  );
}

const noReturnedRecords = (response: PdppResponse): boolean => {
  const { data } = object(response.json);
  return data === undefined || (Array.isArray(data) && data.length === 0);
};

// One exchange, three observations: the whole-read refusal decides RS-31a, 8.L2223a and 4.7-16; the
// error's `param` and its named fields decide 4.7-17a and 4.7-17b, and are judged on their own.
const mixedFields: FamilyCase<"resources"> = {
  ...defineCase(
    "mixed-fields-request-refused-whole",
    ["RS-31a", "8.L2223a", "4.7-16", "4.7-17a", "4.7-17b", "RS-31b"],
    async (family) => {
      const { instances, streams: names } = family.fixture.cast;
      const refusal = new Observation("Client list with granted and ungranted fields", true);
      const param = new Observation("Error param of the mixed fields refusal", true);
      const message = new Observation("Error message of the mixed fields refusal", true);
      const { token } = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
      ]);
      const response = await refusal.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { fields: "title,body,created_at" },
      });
      param.adopt(refusal, response);
      message.adopt(refusal, response);
      const error = errorOf(response);
      const text = typeof error.message === "string" ? error.message : "";
      const fieldTokens: readonly string[] = text.match(/[A-Za-z_][A-Za-z0-9_]*/gu) ?? [];
      const requested = ["title", "body", "created_at"];
      const declared = family.fixture.streams.find(({ name }) => name === names.primary)?.fields ?? [];
      const extraNames = declared.filter(
        (field) =>
          !requested.includes(field) &&
          (field.includes("_")
            ? fieldTokens.includes(field)
            : ['"', "'", "`"].some((quote) => text.includes(`${quote}${field}${quote}`)))
      );
      const named = [...new Set(fieldTokens.filter((field) => requested.includes(field)).concat(extraNames))];
      refusal.expectResponse(
        response,
        matchesResourceError(response, "field_not_granted") && noReturnedRecords(response),
        "The whole read was refused as field_not_granted with no records.",
        "The mixed request did not yield 403 field_not_granted with no records.",
        "A protocol decision for the response resource-server reply"
      );
      param.expect(
        error.param === "fields",
        "The error's param was fields.",
        "The error's param was not fields.",
        response.json === undefined ? [] : [response]
      );
      message.expect(
        sameSet(named, ["body", "created_at"]),
        "The error named exactly the ungranted fields.",
        "The error message did not name exactly body and created_at.",
        response.json === undefined ? [] : [response]
      );
      return {
        byRecord: {
          "RS-31a": refusal.outcome(),
          "8.L2223a": refusal.outcome(),
          "4.7-16": refusal.outcome(),
          "4.7-17a": param.outcome(),
          "4.7-17b": message.sampledOutcome(
            "RS-31a",
            "An error names the requested ungranted fields without naming another recognizable declared field"
          ),
          "RS-31b": message.sampledOutcome(
            "RS-31a",
            "An error names the requested ungranted fields without naming another recognizable declared field"
          ),
        },
      };
    }
  ),
  verdict: "per-record",
};

/**
 * Core 449 (4.7-18): the same request and grant get the identical reply whether a denied name exists in the current
 * source schema or not. Two differently named requests are not that pair. Withdrawing the stream's declaration takes
 * the declared field out of the current schema while the request and grant stay the same.
 */
/** The narrow pair: only the denied field's presence in the live declaration changes between two identical reads. */
async function sameRequestWithLookupField(
  probe: Parameters<typeof grantOf>[0],
  setField: (present: boolean) => Promise<void>,
  stable: (response: PdppResponse, denied: string) => unknown
): Promise<AssertionOutcome> {
  const seen = new Observation("The same ungranted-field request with the denied field absent, then declared in the current schema", true);
  const { instances, streams } = probe.fixture.cast;
  const { token } = await grantOf(probe, [{ name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] }]);
  const read = () =>
    seen.get(probe, `/streams/${streams.primary}/records`, { token, query: { fields: `title,${MIXED_INVENTED_FIELD}` } });
  const absent = await read();
  await setField(true);
  const declared = await read();
  if ([absent, declared].some(({ status }) => isNonDecision(status))) {
    seen.unresolved("A field refusal in the current-schema pair returned no protocol decision");
    return seen.outcome();
  }
  seen.expect(
    absent.status === 403 &&
      isDeepStrictEqual(stable(absent, MIXED_INVENTED_FIELD), stable(declared, MIXED_INVENTED_FIELD)),
    "The same request and grant got the same refusal with the denied field absent from and declared in the current schema.",
    "The same request and grant got a different reply when only the denied field's presence in the current schema changed.",
    [absent, declared]
  );
  return seen.outcome();
}

async function sameRequestWithoutDeclaredName(
  family: Parameters<typeof grantOf>[0],
  token: string,
  origin: Observation,
  declared: PdppResponse,
  field: string,
  stable: (response: PdppResponse, denied: string) => unknown
): Promise<AssertionOutcome> {
  const stream = family.fixture.cast.streams.primary;
  const probe = await family.openFailureProbe?.("field-lookup").catch(() => undefined);
  if (probe?.setLookupField) {
    try {
      return await sameRequestWithLookupField(probe, probe.setLookupField, stable);
    } finally {
      await probe.close();
    }
  }
  await probe?.close();
  if (!family.withdrawStream) {
    return {
      outcome: "not-run",
      reason: reason.control(
        "resources.withdrawStream",
        "A control that withdraws and restores the primary stream's declaration, so the same field request meets the denied name absent from the current schema"
      ),
    };
  }
  const seen = new Observation("The same ungranted-field request with the denied field declared, then with its stream declaration withdrawn", true);
  seen.adopt(origin, declared);
  let outcome: AssertionOutcome | undefined;
  // The restore runs whatever the withdrawal did, including a call that changed the declaration and then threw.
  try {
    const retained = await family.withdrawStream(stream, true);
    if (retained === null || retained.includes(stream)) {
      outcome = {
        outcome: "not-run",
        reason: reason.fixture(
          "withdrawn-stream-declaration",
          "The product reporting the primary stream withdrawn from its retained declaration"
        ),
      };
    } else {
      const undeclared = await seen.get(family, `/streams/${stream}/records`, { token, query: { fields: `title,${field}` } });
      if (isNonDecision(undeclared.status)) {
        seen.unresolved("The repeated field refusal with the declaration withdrawn returned no protocol decision");
      } else if (isDeepStrictEqual(stable(declared, field), stable(undeclared, field))) {
        seen.expect(
          true,
          "The same request and grant got the same refusal with the denied field declared and with its whole stream declaration withdrawn from the current schema.",
          "",
          [declared, undeclared]
        );
      } else {
        // Withdrawing the stream removes more than the denied name, so a different reply is not attributed to the name.
        outcome = {
          outcome: "not-run",
          reason: reason.fixture(
            "same-request-current-schema-pair",
            "The reply changed once the whole stream declaration was withdrawn. Only a change of the denied field alone (setLookupField) attributes a difference to the name's presence."
          ),
        };
      }
    }
  } finally {
    const restored = await family.withdrawStream(stream, false).catch(() => null);
    if (!restored?.includes(stream)) {
      // A case whose fixture was left changed does not pass on it.
      seen.unresolved("The product did not report the primary stream's declaration restored after the probe");
      outcome = undefined;
    }
  }
  return outcome ?? seen.outcome();
}

const sameRefusal: FamilyCase<"resources"> = {
  ...defineCase("existing-and-invented-names-refused-alike", ["RS-32a", "4.7-18"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Independent refusals of a declared field and an invented field", true);
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const existing = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title,body" },
  });
  const invented = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { fields: "title,zzzzzz" },
  });
  const declared = family.fixture.streams.find(({ name }) => name === names.primary)?.fields ?? [];
  const candidates = new Set(["title", "body", "zzzzzz", ...declared]);
  // Exact wire identifiers can be tested without imposing particular wording on two different requests.
  const carriesRecord = (value: unknown): boolean => {
    if (Array.isArray(value)) {
      return value.some(carriesRecord);
    }
    const row = object(value);
    return (
      (row.object === "record" && typeof row.id === "string" && ("data" in row || row.deleted === true)) ||
      Object.values(row).some(carriesRecord)
    );
  };
  for (const [response, denied] of [
    [existing, "body"],
    [invented, "zzzzzz"],
  ] as const) {
    if (response.status >= 500) {
      seen.unresolved("The resource field refusal returned no protocol decision");
      continue;
    }
    const error = errorOf(response);
    const message = typeof error.message === "string" ? error.message : "";
    const identifiers: readonly string[] = message.match(/[\p{L}\p{N}_-]+/gu) ?? [];
    // An unquoted common word such as "body" may be ordinary prose, not an additional field name.
    const namesAnother = [...candidates].some(
      (name) =>
        name !== denied &&
        (name === "zzzzzz" || name.includes("_")
          ? identifiers.includes(name)
          : ['"', "'", "`"].some((quote) => message.includes(`${quote}${name}${quote}`)))
    );
    seen.expectResponse(
      response,
      matchesResourceError(response, "field_not_granted") &&
        noReturnedRecords(response) &&
        !carriesRecord(response.json) &&
        error.param === "fields" &&
        identifiers.includes(denied) &&
        !namesAnother,
      "The request was refused with the expected status, code, parameter and field name, with no records.",
      "An ungranted field request did not produce the required refusal, named the wrong fields, or returned records.",
      "The resource response to an ungranted field request"
    );
  }
  const sampled = seen.outcome();
  if (sampled.outcome !== "pass") {
    // The sample decides RS-32a only. 4.7-18 needs its same-request pair, which was not measured.
    return {
      byRecord: {
        "RS-32a": sampled,
        "4.7-18": {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "same-request-current-schema-pair",
            "The ungranted-field refusals did not hold, so the same-request pair with the denied name present and absent was not measured."
          ),
        },
      },
    };
  }
  // Compare only the captured pair. A field spelling is part of the required
  // error message; a disagreement outside that spelling is not attributable
  // to schema presence when these are two differently named requests.
  const stable = (response: PdppResponse, denied: string) => {
    const body = { ...object(response.json) };
    const error = { ...errorOf(response) };
    delete body.request_id;
    delete error.request_id;
    if (typeof error.message === "string") {
      error.message = error.message
        .split(/([\p{L}\p{N}_-]+)/u)
        .map((part, index) => (index % 2 === 1 && part === denied ? null : part));
    }
    const varyingHeaders = new Set(["content-length", "date", "request-id", "x-envoy-upstream-service-time"]);
    const headers = Object.fromEntries(
      [...response.headers.entries()]
        .filter(([name]) => !varyingHeaders.has(name.toLowerCase()))
        .map(([name, value]) => [name.toLowerCase(), value])
    );
    return { status: response.status, headers, body: { ...body, error } };
  };
  const matchedPair = await sameRequestWithoutDeclaredName(family, token, seen, existing, "body", stable);
  const alike = isDeepStrictEqual(stable(existing, "body"), stable(invented, "zzzzzz"))
    ? seen.sampledOutcome(
        "RS-32a/existing-and-invented-names-refused-alike",
        "The two refusals match apart from each denied field name and per-reply metadata; the absence of schema or record lookups was not observed."
      )
    : {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "same-request-current-schema-pair",
          "The two independent refusals differ after normalization. The same grant and request with the denied name present and absent in the current schema is needed to attribute the difference."
        ),
        evidence: sampled.evidence,
      };
  return { byRecord: { "RS-32a": alike, "4.7-18": matchedPair } };
  }),
  verdict: "per-record",
};

// A list without `limit` is one page of 25; a `limit` above 100 is bounded to 100 with a limit_clamped warning.
// The store is filled past 100 records for the probe and emptied again, so the page sizes are observable.
const FILL_COUNT = 101;
const pageSize: FamilyCase<"resources"> = {
  ...defineCase("default-page-and-clamped-limit", ["8.L2218a", "8.L2218b", "8.L2232c"], async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const write = needed(
      family.controls?.write,
      reason.control("resources.controls.write", "A control that changes the store's records")
    );
    const fill = Array.from({ length: FILL_COUNT }, (_, index) => `page-fill-${index}`);
    const defaults = new Observation("Client record list with no limit", true);
    const clampPage = new Observation("Client record list with limit 500: page size", true);
    const clampWarning = new Observation("Client record list with limit 500: warning", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const path = `/streams/${names.primary}/records`;
    try {
      for (const id of fill) {
        // biome-ignore lint/performance/noAwaitInLoops: the store applies each seeded record before the next.
        await write({
          kind: "upsert",
          stream: names.primary,
          instanceId: instances.first,
          id,
          data: { id, title: id },
        });
      }
      const hasContinuation = (reply: PdppResponse) => {
        const { has_more: more, next_cursor: cursor } = object(reply.json);
        return more === true && typeof cursor === "string" && cursor.length > 0;
      };
      const list = await defaults.get(family, path, { token });
      defaults.expectResponse(
        list,
        list.status === 200 && dataOf(list).length === 25 && hasContinuation(list),
        "A list with no limit returned the default 25 records and more to come.",
        `A list with no limit returned ${dataOf(list).length} records; the default page is 25.`,
        "A protocol decision for the default-page resource-server reply"
      );
      const clamped = await clampPage.get(family, path, { token, query: { limit: "500" } });
      clampPage.expectResponse(
        clamped,
        clamped.status === 200 && dataOf(clamped).length === 100 && hasContinuation(clamped),
        "A limit of 500 returned a page of 100 records.",
        `A limit of 500 returned ${clamped.status} with ${dataOf(clamped).length} records; the page is clamped to 100.`,
        "A protocol decision for the clamped resource-server reply"
      );
      const { warnings: clampWarnings } = object(object(clamped.json).meta);
      const warnings: readonly unknown[] = Array.isArray(clampWarnings) ? clampWarnings : [];
      clampWarning.adopt(clampPage, clamped);
      clampWarning.expectResponse(
        clamped,
        clamped.status === 200 &&
          warnings.some((warning) => {
            const { code, message } = object(warning);
            return code === "limit_clamped" && typeof message === "string" && message.trim().length > 0;
          }),
        "The clamped page carried a limit_clamped warning with a message.",
        "The clamped page did not carry a limit_clamped warning with a message.",
        "A protocol decision for the clamped resource-server reply"
      );
      const clampOutcome = joinOutcomes([clampPage.outcome(), clampWarning.outcome()]);
      return {
        byRecord: {
          "8.L2218a": joinOutcomes([defaults.outcome(), clampPage.outcome()]),
          "8.L2218b": clampOutcome,
          "8.L2232c": clampOutcome,
        },
      };
    } finally {
      for (const id of fill) {
        // biome-ignore lint/performance/noAwaitInLoops: the store applies each removal before the next.
        await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id });
      }
    }
  }),
  verdict: "per-record",
};

// Core 2223: `fields` names top-level fields only. Core gives a dotted name no syntax of its own: read as a top-level
// name it is outside the grant, which Core 449 refuses with 403 field_not_granted before any schema lookup. A 400
// invalid_request also shows the name was not read as a path. A served read shows the name was not handled as a
// top-level name outside the grant.
const topLevelFields = defineCase("fields-are-top-level-names-only", ["8.L2223c"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Client list with a nested name in fields", true);
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const response = await decidingRun(() =>
    seen.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { fields: "id,title.x" },
    })
  );
  const refusedAsTopLevel = response.status === 403 && errorOf(response).code === "field_not_granted";
  const refusedAsMalformed = response.status === 400 && errorOf(response).code === "invalid_request";
  if (!(isNonDecision(response.status) || response.status === 200 || refusedAsTopLevel || refusedAsMalformed)) {
    return seen.unobservable(
      reason.fixture(
        "reply-shows-how-dotted-name",
        "A reply that shows how the dotted name was read: 403 field_not_granted, 400 invalid_request, or a served list"
      )
    );
  }
  seen.expectResponse(
    response,
    refusedAsTopLevel || refusedAsMalformed,
    refusedAsTopLevel
      ? "A dotted name in fields was refused as a top-level name outside the grant (403 field_not_granted)."
      : "A dotted name in fields was refused as invalid_request, not read as a nested path.",
    `A dotted name in fields was served (HTTP ${response.status}): read as a top-level name it is outside the grant and must be refused with 403 field_not_granted.`,
    "A resource response to the dotted field request"
  );
  return seen.outcome();
});

// Core 2212: grant scope and a narrower request are both applied to a stream list.
const grantAndRequestedProjection = defineCase(
  "client-list-applies-grant-and-request-projection",
  ["8.L2212a"],
  async (family) => {
    const { instances, streams, records } = family.fixture.cast;
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    // The broad grant is only the control that shows a row in the other instance. The server may not issue fan-in
    // (Core 1184, 1398); on that named refusal the other instance is shown under its own grant, and the instance
    // restriction under test is the narrow grant's, which lists one instance either way.
    const broadFor = await grantsOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first, instances.second] },
    ]);
    const [broadIssued, otherIssued = broadIssued] = broadFor.issued;
    const broadGrant = (broadIssued as GrantFor).grant;
    const otherGrant = (otherIssued as GrantFor).grant;
    const narrowGrant = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token: broad } = broadGrant;
    const { token: narrow } = narrowGrant;
    // Each client's rows name the handles its own grant serves (Core 1429), which a pairwise server gives apart.
    const firstOf = (grant: ResourceGrant) => servedHandle(grant, instances.first);
    const secondOf = (grant: ResourceGrant) => servedHandle(grant, instances.second);
    const seen = new Observation("Client stream list with an explicit sparse fieldset", true);
    const both = await seen.get(family, path, { token: broad, query: { limit: SPARSE_LIST_PROBE_LIMIT } });
    const other = broadFor.fanInRefused
      ? await seen.get(family, path, { token: otherGrant.token, query: { limit: SPARSE_LIST_PROBE_LIMIT } })
      : both;
    const first = await seen.get(family, path, { token: narrow, query: { limit: SPARSE_LIST_PROBE_LIMIT } });
    if (
      object(both.json).has_more !== false ||
      object(other.json).has_more !== false ||
      !decodedListReply(both) ||
      !decodedListReply(other) ||
      !dataOf(other).some((row) => row.id === records.secondOnly && row.instance_id === secondOf(otherGrant))
    ) {
      return seen.unobservable(
        reason.fixture(
          "broad-list-control-showing-fixture",
          "A broad list control showing a fixture row in the other instance"
        )
      );
    }
    if (
      object(first.json).has_more !== false ||
      !decodedListReply(first) ||
      !dataOf(first).some(
        (row) =>
          row.id === records.shared &&
          row.instance_id === firstOf(narrowGrant) &&
          typeof object(row.data).title === "string"
      )
    ) {
      return seen.unobservable(
        reason.fixture(
          "narrowed-control-showing-granted-title",
          "A narrowed control showing the granted title before sparse projection"
        )
      );
    }
    const projected = await seen.get(family, path, {
      token: narrow,
      query: { limit: SPARSE_LIST_PROBE_LIMIT, fields: "id" },
    });
    if (decodedListReply(projected) && object(projected.json).has_more === true) {
      return seen.unobservable(
        reason.fixture("complete-sparse-list-narrowed-fixture", "A complete sparse list for the narrowed fixture grant")
      );
    }
    const expected = dataOf(both)
      .filter((row) => row.instance_id === firstOf(broadGrant))
      .map((row) => `${row.instance_id}/${row.id}`);
    seen.expect(true, "The broad and instance-restricted controls supplied comparable rows.", "", [both, first]);
    seen.expectResponse(
      projected,
      decodedListReply(projected) &&
        sameSet(idsOf(projected), expected) &&
        dataOf(projected).every(
          (row) =>
            row.instance_id === firstOf(narrowGrant) &&
            object(row.data).id === row.id &&
            Object.keys(object(row.data)).every((key) => key === "id")
        ),
      "The same granted instance was served and the sparse request withheld the granted title.",
      "The sparse client list did not apply both the grant's instance restriction and the explicit fieldset.",
      "A deciding sparse list after the broad and narrowed controls"
    );
    return seen.outcome();
  }
);

export const READ_CASES: readonly FamilyCase<"resources">[] = [
  timeByType,
  invalidExcluded,
  instanceHandles,
  blobInstance,
  noNulls,
  requiredFloor,
  mixedFields,
  sameRefusal,
  CLIENT_ORDER_CASE,
  pageSize,
  topLevelFields,
  grantAndRequestedProjection,
];
