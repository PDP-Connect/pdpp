// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 4: blobs, owner self-export and subject privacy.

import { isDeepStrictEqual, MIMEType } from "node:util";
import { established, isStop, needed, stop } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  defineCase,
  expectBlobRefusal,
  fetchUrlOf,
  grantOf,
  instanceQuery,
  joinOutcomes,
  matchesResourceError,
  Observation,
  object,
  observeBlobDelivery,
  observeLeg,
  servedHandle,
} from "./resource-family-kit.ts";
import { introspectionMark, observeSubjectPrivacy, requireSubjectWitness } from "./resource-family-subject.ts";

/**
 * Runs a case body and lets a failure it already observed win over an input the body then found missing: a
 * grant that cannot be issued or a surface that is not served limits what is judged next, never what was seen.
 */
async function observing(seen: Observation, body: () => Promise<void>): Promise<AssertionOutcome> {
  try {
    await body();
  } catch (error) {
    if (!(isStop(error) && seen.failed)) {
      throw error;
    }
  }
  return seen.outcome();
}

/** A no-token refusal may be 401; the scoped fetches must say blob_not_found. */
function observeBlobRefusal(
  seen: Observation,
  reply: PdppResponse,
  allowUnauthorized: boolean,
  expected: string,
  wrong: string
): void {
  expectBlobRefusal(
    seen,
    reply,
    matchesResourceError(reply, "blob_not_found") ||
      (allowUnauthorized && matchesResourceError(reply, "authentication_error")),
    expected,
    wrong
  );
}

// Known registered types served by the simple binary and text fixtures.
const REGISTERED_FIXTURE_MEDIA = new Set(["text/plain", "application/octet-stream"]);
function mediaType(value: string | null): string | undefined {
  try {
    return new MIMEType(value ?? "").essence;
  } catch {
    return undefined;
  }
}

const REFUSAL_EXCHANGE_HEADERS = new Set(["date", "request-id", "content-length"]);
function comparableBlobRefusal(response: PdppResponse) {
  const { error, ...body } = object(response.json);
  const { request_id: _id, ...classification } = object(error);
  const headers = Object.fromEntries([...response.headers].filter(([name]) => !REFUSAL_EXCHANGE_HEADERS.has(name)));
  return { status: response.status, headers, body: { ...body, error: classification } };
}

const cacheDirectives = (value: string | null | undefined) =>
  (value ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

function compareBlobRefusals(
  unknown: Observation,
  reference: PdppResponse | undefined,
  refusals: readonly (readonly [Observation, PdppResponse])[]
): AssertionOutcome {
  const same = new Observation("Withheld and unknown blob refusals", true);
  if (reference === undefined || (reference.status !== 302 && isNonDecision(reference.status))) {
    same.unresolved("a response to the independently absent blob used as the comparison");
  } else {
    same.adopt(unknown, reference);
    const expected = comparableBlobRefusal(reference);
    for (const [seen, reply] of refusals) {
      if (matchesResourceError(reply, "blob_not_found")) {
        same.adopt(seen, reply);
        same.expect(
          isDeepStrictEqual(comparableBlobRefusal(reply), expected),
          "The withheld blob refusal matched the unknown blob refusal.",
          "The withheld blob refusal was distinguishable from the unknown blob refusal.",
          [reference, reply]
        );
      }
    }
  }
  return same.outcome();
}

/** Core 2380 supports HEAD "for size checks": a pass needs the size, and a size must describe the GET representation. */
function observeHead(headSeen: Observation, head: PdppResponse, known: Uint8Array | undefined): void {
  if (head.status === 302) {
    observeBlobDelivery(headSeen, head, known);
    return;
  }
  const length = head.headers.get("content-length");
  const sizeMatches = length === null || known === undefined || length === String(known.length);
  const answered = head.status === 200 && head.body.length === 0 && mediaType(head.headers.get("content-type"));
  if (answered && sizeMatches && (length === null || known === undefined)) {
    headSeen.unresolved(
      length === null
        ? "a HEAD reply that reports the blob's size in Content-Length, the size check Core 2380 names"
        : "the fixture blob's bytes, to compare with the Content-Length HEAD reported"
    );
    return;
  }
  headSeen.expectResponse(
    head,
    Boolean(answered) && sizeMatches,
    "HEAD returned no body and a Content-Length equal to the fixture blob's size.",
    `HEAD returned HTTP ${head.status} with an unexpected body, blob size or media type.`,
    "A protocol decision for the HEAD reply"
  );
}

const blobReadable = defineCase(
  "blob-served-only-through-a-readable-reference",
  [
    "RS-18a",
    "8.15-4",
    "RS-18b",
    "8.L2364a",
    "8.L2358a",
    "8.L2360a",
    "8.L2364b",
    "8.L2428a",
    "8.L2367a",
    "8.L2369a",
    "8.L2380a",
    "8.L2384b",
  ],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const write = needed(
      family.controls?.write,
      reason.control("resources.controls.write", "A control that changes the store's records")
    );
    const served = new Observation("Blob fetches under different grants", true);
    const anonymous = new Observation("Blob fetch with no token", true);
    const projected = new Observation("Blob fetch under a projection without the reference", true);
    const narrow = new Observation("Blob fetch under a grant that cannot read the referencing record", true);
    const removed = new Observation("Blob fetch after the referencing record was removed", true);
    const scoped = new Observation("Blob fetch under a grant that lists only the other instance", true);
    const unknown = new Observation("Blob fetch for a blob_id no record holds", true);
    const full = await grantOf(family, [
      { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
    ]);
    const fullHandle = servedHandle(full, instances.first);
    const read = await served.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
      token: full.token,
      query: instanceQuery(family, fullHandle),
    });
    const url = fetchUrlOf(read);
    if (!url) {
      const delivered = object(read.json);
      if (
        read.status !== 200 ||
        delivered.id !== records.blobbed ||
        delivered.instance_id !== fullHandle ||
        typeof delivered.data !== "object" ||
        delivered.data === null
      ) {
        served.unresolved("A decoded referencing record before judging whether the token may fetch its blob");
      } else {
        served.expect(false, "", "The delivered fixture record's blob_ref carried no fetch_url.");
      }
      const blocked: AssertionOutcome = {
        outcome: "not-run",
        reason: reason.fixture(
          "decoded-referencing-record-fetch-url",
          "A decoded referencing record with a fetch_url, to test the refusals against"
        ),
      };
      return {
        byRecord: {
          "RS-18a": served.outcome(),
          "8.15-4": blocked,
          "RS-18b": blocked,
          "8.L2364a": blocked,
          "8.L2358a": blocked,
          "8.L2360a": blocked,
          "8.L2364b": blocked,
          "8.L2428a": blocked,
          "8.L2367a": blocked,
          "8.L2369a": blocked,
          "8.L2380a": blocked,
          "8.L2384b": blocked,
        },
      };
    }
    const fetched = await served.raw(family, url, { token: full.token });
    const blobId = object(object(object(read.json).data).blob_ref).blob_id;
    const known = family.fixture.blobs.find(
      ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
    )?.bytes;
    observeBlobDelivery(served, fetched, known);
    // The authorized fetch's headers (Core 8.L2367a, 8.L2369a) are read from that reply; HEAD (8.L2380a) and the
    // HEAD of an unknown blob (8.L2384b) are exchanges of their own.
    const typed = new Observation("Content-Type of the blob fetch", true);
    typed.adopt(served, fetched);
    const essence = mediaType(fetched.headers.get("content-type"));
    if (fetched.status === 302) {
      typed.unresolved("a direct blob representation carrying Content-Type (the fetch used a redirect)");
    } else if (fetched.status === 200 && essence !== undefined && !REGISTERED_FIXTURE_MEDIA.has(essence)) {
      typed.unresolved("independent IANA registration evidence for the returned blob media type");
    } else {
      typed.expectResponse(
        fetched,
        fetched.status === 200 && essence !== undefined,
        "The direct blob reply used a known registered IANA media type.",
        "The direct blob reply had no valid media type.",
        "a direct response to the blob fetch"
      );
    }
    const cached = new Observation("Cache-Control of the blob fetch", true);
    cached.adopt(served, fetched);
    const directives = cacheDirectives(fetched.headers.get("cache-control"));
    if (fetched.status === 302) {
      cached.unresolved("a direct blob representation carrying Cache-Control (the fetch used a redirect)");
    } else {
      cached.expectResponse(
        fetched,
        fetched.status === 200 && directives.includes("private") && directives.includes("no-store"),
        "The blob fetch carried Cache-Control: private, no-store.",
        `The blob fetch carried Cache-Control ${JSON.stringify(fetched.headers.get("cache-control") ?? null)}, not private, no-store.`,
        "A direct blob representation carrying Cache-Control"
      );
    }
    const headSeen = new Observation("HEAD of the blob with the token", true);
    const head = await headSeen.raw(family, url, { token: full.token, method: "HEAD" });
    observeHead(headSeen, head, known);
    const unheldUrl = (): string => {
      if (typeof blobId !== "string" || !url.includes(encodeURIComponent(blobId))) {
        throw stop.fixture("blob-id-fetch-url-path", "The blob_id in the fetch_url path, to make an unknown one from");
      }
      const missingBlob = new URL(url);
      missingBlob.pathname = missingBlob.pathname.replace(
        encodeURIComponent(blobId),
        encodeURIComponent(`${blobId}-unheld`)
      );
      return missingBlob.href;
    };
    const headUnheld = new Observation("HEAD of a blob_id no record holds", true);
    const headUnheldOutcome = await observeLeg(headUnheld, async () => {
      const reply = await headUnheld.raw(family, unheldUrl(), { token: full.token, method: "HEAD" });
      headUnheld.expectResponse(
        reply,
        reply.status === 404 && reply.body.length === 0,
        "HEAD of an unknown blob failed with its status and headers and no body.",
        `HEAD of an unknown blob answered ${reply.status} with ${reply.body.length} body bytes.`,
        "A protocol decision for the HEAD refusal"
      );
    });
    const knownBlobRefusals: [Observation, PdppResponse][] = [];
    let unknownBlobRefusal: PdppResponse | undefined;
    const anonymousOutcome = await observeLeg(anonymous, async () => {
      const reply = await anonymous.raw(family, url);
      observeBlobRefusal(
        anonymous,
        reply,
        true,
        "A fetch with no token was refused.",
        `A fetch with no token got ${reply.status} instead of a refusal.`
      );
    });
    const projectedOutcome = await observeLeg(projected, async () => {
      const hidden = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
      ]);
      const reply = await projected.raw(family, url, { token: hidden.token });
      knownBlobRefusals.push([projected, reply]);
      observeBlobRefusal(
        projected,
        reply,
        false,
        "A token whose projection leaves out the reference was refused as blob_not_found.",
        `A token whose projection leaves out the reference got ${reply.status}.`
      );
    });
    const narrowOutcome = await observeLeg(narrow, async () => {
      const limited = await grantOf(family, [
        {
          name: names.primary,
          fields: ["id", "blob_ref"],
          instanceIds: [instances.first],
          resources: [records.shared],
        },
      ]);
      const reply = await narrow.raw(family, url, { token: limited.token });
      knownBlobRefusals.push([narrow, reply]);
      observeBlobRefusal(
        narrow,
        reply,
        false,
        "A token that cannot read the referencing record was refused as blob_not_found.",
        `A token that cannot read the referencing record got ${reply.status}.`
      );
    });
    // The grant lists only the other instance, so no readable record of the selected instance references the blob.
    const scopedOutcome = await observeLeg(scoped, async () => {
      const other = await grantOf(family, [
        { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.second] },
      ]);
      const reply = await scoped.raw(family, url, { token: other.token });
      knownBlobRefusals.push([scoped, reply]);
      observeBlobRefusal(
        scoped,
        reply,
        false,
        "A token whose grant does not list the blob's instance was refused as blob_not_found.",
        `A token whose grant does not list the blob's instance got ${reply.status}.`
      );
    });
    const unknownOutcome = await observeLeg(unknown, async () => {
      const reply = await unknown.raw(family, unheldUrl(), { token: full.token });
      unknownBlobRefusal = reply;
      observeBlobRefusal(
        unknown,
        reply,
        false,
        "A blob_id that no record holds was refused as blob_not_found.",
        `A blob_id that no record holds got ${reply.status}.`
      );
    });
    const removedOutcome = await observeLeg(removed, async () => {
      await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.blobbed });
      const reply = await removed.raw(family, url, { token: full.token });
      knownBlobRefusals.push([removed, reply]);
      observeBlobRefusal(
        removed,
        reply,
        false,
        "After the referencing record was removed the blob was refused as blob_not_found.",
        `After the referencing record was removed the blob got ${reply.status}.`
      );
    });
    const same = compareBlobRefusals(unknown, unknownBlobRefusal, knownBlobRefusals);
    const whole = joinOutcomes([
      served.outcome(),
      anonymousOutcome,
      projectedOutcome,
      narrowOutcome,
      removedOutcome,
      scopedOutcome,
      unknownOutcome,
    ]);
    const servedOutcome = served.outcome();
    return {
      byRecord: {
        "RS-18a": whole,
        // No token authorizes a record here, so every refusal shows that nothing is served without one.
        "8.15-4": joinOutcomes([
          anonymousOutcome,
          projectedOutcome,
          narrowOutcome,
          removedOutcome,
          scopedOutcome,
          unknownOutcome,
        ]),
        // Only the token-bearing refusals are "otherwise": a missing token is refused as unauthenticated first.
        "RS-18b": joinOutcomes([projectedOutcome, narrowOutcome, removedOutcome, scopedOutcome, unknownOutcome]),
        "8.L2364a": joinOutcomes([anonymousOutcome, projectedOutcome, narrowOutcome]),
        // A grant that lists the instance serves the blob; a grant that does not, or no record, refuses it.
        "8.L2358a": joinOutcomes([servedOutcome, scopedOutcome]),
        // The projection decides whether the blob_ref field is served; the same token without it is refused.
        "8.L2360a": joinOutcomes([servedOutcome, projectedOutcome]),
        "8.L2364b": joinOutcomes([projectedOutcome, narrowOutcome, removedOutcome, scopedOutcome, same]),
        "8.L2428a": joinOutcomes([unknownOutcome, removedOutcome, narrowOutcome, projectedOutcome, scopedOutcome]),
        "8.L2367a": typed.outcome(),
        "8.L2369a": cached.outcome(),
        "8.L2380a": headSeen.outcome(),
        "8.L2384b": headUnheldOutcome,
      },
    };
  }
);

export function hasOwnerRecordList(status: number, body: unknown): boolean {
  const list = object(body);
  return status === 200 && list.object === "list" && Array.isArray(list.data);
}

async function ownerExportList(
  seen: Observation,
  family: ResourcesFamily,
  path: string,
  token: string,
  keys: readonly string[]
): Promise<ReadonlyMap<string, Record<string, unknown>> | null> {
  const witnessReplies: PdppResponse[] = [];
  const found = new Map<string, Record<string, unknown>>();
  let cursor: string | undefined;
  for (let index = 0; index < 25; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: the next owner page needs the preceding cursor.
    const page = await seen.get(family, path, { token, query: { limit: "100", ...(cursor && { cursor }) } });
    if (page.status >= 500) {
      seen.unresolved("A protocol decision for the independently arranged owner list");
      return null;
    }
    if (!hasOwnerRecordList(page.status, page.json)) {
      seen.expectResponse(
        page,
        false,
        "",
        "The owner could not list the authorized records.",
        "a response to the owner list"
      );
      return null;
    }
    witnessReplies.push(page);
    for (const row of dataOf(page)) {
      if (typeof row.id === "string" && typeof row.instance_id === "string" && keys.includes(row.id)) {
        found.set(row.id, row);
      }
    }
    if (found.size === keys.length || object(page.json).has_more !== true) {
      seen.expect(
        found.size === keys.length,
        "The owner listed each authorized fixture record without a client grant.",
        "The owner reply did not list each fixture record authorized for this bearer.",
        witnessReplies
      );
      return found;
    }
    const next = object(page.json).next_cursor;
    if (typeof next !== "string" || next.length === 0 || next === cursor) {
      break;
    }
    cursor = next;
  }
  seen.unresolved("A usable owner list continuation that reaches the authorized export witnesses");
  return null;
}

const selfExport = defineCase("owner-reads-records-without-a-grant", ["RS-13", "8.L2030b"], async (family) => {
  const { streams: names } = family.fixture.cast;
  const seen = new Observation("Owner self-export", true);
  const owner = needed(family.ownerToken, reason.control("resources.ownerToken", "Owner token for the store"));
  established(
    family.introspection?.ownerSelfExport !== false || undefined,
    reason.fixture("owner-self-export-surface-deployment", "An owner self-export surface the deployment supports")
  );
  const known = family.fixture.ownerExportRecords?.[names.primary];
  const witnesses = needed(
    known?.length ? known : undefined,
    reason.fixture(
      "independently-arranged-records-authorized-tested",
      "Independently arranged records authorized for the tested owner bearer"
    )
  );
  const path = `/streams/${names.primary}/records`;
  const listed = await ownerExportList(seen, family, path, owner, witnesses);
  const [first] = witnesses;
  const detail = first === undefined ? undefined : listed?.get(first);
  if (!seen.failed && typeof detail?.id === "string" && typeof detail.instance_id === "string") {
    const reply = await seen.get(family, `${path}/${encodeURIComponent(detail.id)}`, {
      token: owner,
      query: { instance_id: detail.instance_id },
    });
    if (reply.status >= 500) {
      seen.unresolved("A protocol decision for the independently arranged owner detail read");
      return seen.outcome();
    }
    const row = object(reply.json);
    seen.expectResponse(
      reply,
      reply.status === 200 && row.object === "record" && row.id === detail.id && row.instance_id === detail.instance_id,
      "The owner read the same record by key and owner instance handle.",
      "The owner detail reply did not return the selected fixture record.",
      "a response to the owner detail read"
    );
  }
  return seen.sampledOutcome("RS-13", "Owner list and single-record read of independently arranged authorized records");
});

const subjectPrivate = defineCase("subject-id-never-reaches-a-client", ["RS-12b"], (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Client reads", true);
  const mark = introspectionMark(family);
  return observing(seen, async () => {
    const grant = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    const handle = servedHandle(grant, instances.first);
    const internalId = needed(
      family.fixture.internalSubjectId || undefined,
      reason.fixture(
        "independently-configured-private-subject-identifier",
        "The independently configured private subject identifier"
      )
    );
    const clean = (label: string, response: PdppResponse) => observeSubjectPrivacy(seen, label, response, internalId);
    const streams = await seen.get(family, "/streams", { token });
    clean("stream listing", streams);
    const list = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
    clean("record list", list);
    const metadata = await seen.get(family, `/streams/${names.primary}`, { token });
    clean("stream metadata", metadata);
    const detail = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
      token,
      query: instanceQuery(family, handle),
    });
    clean("record detail", detail);
    const absent = await seen.get(family, `/streams/${names.primary}/records/${records.absent}`, {
      token,
      query: instanceQuery(family, handle),
    });
    clean("not-found error", absent);
    if (seen.undecided) {
      // An unanswered read stays inconclusive; the shape guards below would turn it into a missing fixture.
      return;
    }
    if (streams.status !== 200 || !dataOf(streams).some((row) => row.name === names.primary)) {
      throw stop.fixture(
        "decoded-stream-listing-names-listing",
        `A decoded stream listing that names ${names.primary} (the listing returned ${streams.status})`
      );
    }
    if (list.status !== 200 || !dataOf(list).some((row) => row.id === records.shared)) {
      throw stop.fixture(
        "successful-record-list-holds-list",
        `A successful record list of ${names.primary} that holds ${records.shared} (the list returned ${list.status})`
      );
    }
    if (metadata.status !== 200 || object(metadata.json).name !== names.primary) {
      throw stop.fixture(
        "decoded-stream-metadata-envelope-returned",
        `A decoded stream metadata envelope for ${names.primary} (it returned ${metadata.status})`
      );
    }
    if (detail.status !== 200 || object(object(detail.json).data).id !== records.shared) {
      throw stop.fixture(
        "decoded-record-envelope-record-detail",
        `A decoded record envelope for ${records.shared} (the record detail returned ${detail.status})`
      );
    }
    if (absent.status !== 404 || Object.keys(object(object(absent.json).error)).length === 0) {
      throw stop.fixture(
        "decoded-not-found-refusal-read",
        `A decoded not-found refusal for ${records.absent} (the read returned ${absent.status})`
      );
    }
    requireSubjectWitness(family, seen, grant, internalId, mark);
  });
});

export const BLOB_CASES: readonly FamilyCase<"resources">[] = [blobReadable, selfExport, subjectPrivate];
