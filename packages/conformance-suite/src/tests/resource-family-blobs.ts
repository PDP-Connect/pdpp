// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 4: blobs, owner self-export and subject privacy.

import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import type { AssertionOutcome } from "../report/result.ts";
import {
  dataOf,
  defineCase,
  errorOf,
  fetchUrlOf,
  grantOf,
  input,
  instanceQuery,
  joinOutcomes,
  Observation,
  object,
  observeLeg,
} from "./resource-family-kit.ts";

/**
 * Runs a case body and lets a failure it already observed win over an input the body then found missing: a
 * grant that cannot be issued or a surface that is not served limits what is judged next, never what was seen.
 */
async function observing(seen: Observation, body: () => Promise<void>): Promise<AssertionOutcome> {
  try {
    await body();
  } catch (error) {
    if (!(error instanceof MissingFamilyInput && seen.failed)) {
      throw error;
    }
  }
  return seen.outcome();
}

/** A no-token refusal may be 401; the scoped fetches must say blob_not_found. */
function observeBlobRefusal(
  seen: Observation,
  reply: PdppResponse,
  control: PdppResponse,
  allowUnauthorized: boolean,
  expected: string,
  wrong: string
): void {
  const decision = decodeWireDecision(
    { status: reply.status, body: reply.json },
    {
      accepted: () =>
        control.status === 200 && control.body.length && Buffer.from(reply.body).equals(Buffer.from(control.body))
          ? true
          : undefined,
      refused: ({ status }) => {
        const { code, type } = errorOf(reply);
        return status >= 400 &&
          status < 500 &&
          typeof code === "string" &&
          code.trim() &&
          typeof type === "string" &&
          type.trim()
          ? code
          : undefined;
      },
    },
    "decoded blob refusal or bytes matching the authorized control"
  );
  if ("missingInput" in decision) {
    seen.unresolved(decision.missingInput);
    return;
  }
  seen.expectDecision(
    {
      decision: "decoded",
      reply,
      matches:
        decision.decision === "refused" &&
        ((allowUnauthorized && reply.status === 401) ||
          (reply.status === 404 && decision.code === "blob_not_found" && errorOf(reply).type === "not_found_error")),
    },
    expected,
    wrong
  );
}

/** An IANA media type: a type and a subtype, with optional parameters (RFC 6838, RFC 9110 8.3.1). */
const MEDIA_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;.*)?$/iu;
const cacheDirectives = (value: string | null | undefined) =>
  (value ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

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
    const write = input(family.controls?.write, "A control that changes the store's records");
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
    const read = await served.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
      token: full.token,
      query: instanceQuery(family, instances.first),
    });
    const url = fetchUrlOf(read);
    if (!url) {
      const delivered = object(read.json);
      if (
        read.status !== 200 ||
        delivered.id !== records.blobbed ||
        delivered.instance_id !== instances.first ||
        typeof delivered.data !== "object" ||
        delivered.data === null
      ) {
        served.unresolved("A decoded referencing record before judging whether the token may fetch its blob");
      } else {
        served.expect(false, "", "The delivered fixture record's blob_ref carried no fetch_url.");
      }
      const blocked: AssertionOutcome = {
        outcome: "not-verified",
        missingInput: "A decoded referencing record with a fetch_url, to test the refusals against",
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
    const known = family.fixture.blobs.find(({ id }) => id === blobId)?.bytes;
    served.expectResponse(
      fetched,
      fetched.status === 200 && (known === undefined || Buffer.from(fetched.body).equals(Buffer.from(known))),
      "A token that reads the referencing field fetched the blob.",
      fetched.status === 200
        ? `A token that reads the referencing field was served ${fetched.body.length} bytes that differ from the ${known?.length ?? 0} bytes the store holds.`
        : `A token that reads the referencing field got ${fetched.status}.`,
      "A protocol decision for the served resource-server reply"
    );
    const witnessMissing = fetched.status === 200 && known === undefined;
    // The authorized fetch's headers (Core 8.L2367a, 8.L2369a) are read from that reply; HEAD (8.L2380a) and the
    // HEAD of an unknown blob (8.L2384b) are exchanges of their own.
    const typed = new Observation("Content-Type of the blob fetch", true);
    typed.adopt(served, fetched);
    typed.expectResponse(
      fetched,
      fetched.status === 200 && MEDIA_TYPE.test(fetched.headers.get("content-type") ?? ""),
      "The blob fetch carried an IANA media type in Content-Type.",
      `The blob fetch carried Content-Type ${JSON.stringify(fetched.headers.get("content-type") ?? null)}, not a media type.`,
      "A protocol decision for the blob fetch reply"
    );
    const cached = new Observation("Cache-Control of the blob fetch", true);
    cached.adopt(served, fetched);
    const directives = cacheDirectives(fetched.headers.get("cache-control"));
    cached.expectResponse(
      fetched,
      fetched.status === 200 && directives.includes("private") && directives.includes("no-store"),
      "The blob fetch carried Cache-Control: private, no-store.",
      `The blob fetch carried Cache-Control ${JSON.stringify(fetched.headers.get("cache-control") ?? null)}, not private, no-store.`,
      "A protocol decision for the blob fetch reply"
    );
    const headSeen = new Observation("HEAD of the blob with the token", true);
    const head = await headSeen.raw(family, url, { token: full.token, method: "HEAD" });
    headSeen.expectResponse(
      head,
      head.status === 200 && head.body.length === 0 && MEDIA_TYPE.test(head.headers.get("content-type") ?? ""),
      "HEAD answered 200 with the blob's media type and no body.",
      `HEAD answered ${head.status} with ${head.body.length} body bytes and Content-Type ${JSON.stringify(head.headers.get("content-type") ?? null)}.`,
      "A protocol decision for the HEAD reply"
    );
    const unheldUrl = (): string => {
      if (typeof blobId !== "string" || !url.includes(encodeURIComponent(blobId))) {
        throw new MissingFamilyInput("The blob_id in the fetch_url path, to make an unknown one from");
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
        reply.status === 404 && reply.body.length === 0 && reply.headers.has("content-type"),
        "HEAD of an unknown blob failed with its status and headers and no body.",
        `HEAD of an unknown blob answered ${reply.status} with ${reply.body.length} body bytes.`,
        "A protocol decision for the HEAD refusal"
      );
    });
    const anonymousOutcome = await observeLeg(anonymous, async () => {
      const reply = await anonymous.raw(family, url);
      observeBlobRefusal(
        anonymous,
        reply,
        fetched,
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
      observeBlobRefusal(
        projected,
        reply,
        fetched,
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
      observeBlobRefusal(
        narrow,
        reply,
        fetched,
        false,
        "A token that cannot read the referencing record was refused as blob_not_found.",
        `A token that cannot read the referencing record got ${reply.status}.`
      );
    });
    const removedOutcome = await observeLeg(removed, async () => {
      await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.blobbed });
      const reply = await removed.raw(family, url, { token: full.token });
      observeBlobRefusal(
        removed,
        reply,
        fetched,
        false,
        "After the referencing record was removed the blob was refused as blob_not_found.",
        `After the referencing record was removed the blob got ${reply.status}.`
      );
    });
    // The grant lists only the other instance, so no readable record of the selected instance references the blob.
    const scopedOutcome = await observeLeg(scoped, async () => {
      const other = await grantOf(family, [
        { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.second] },
      ]);
      const reply = await scoped.raw(family, url, { token: other.token });
      observeBlobRefusal(
        scoped,
        reply,
        fetched,
        false,
        "A token whose grant does not list the blob's instance was refused as blob_not_found.",
        `A token whose grant does not list the blob's instance got ${reply.status}.`
      );
    });
    const unknownOutcome = await observeLeg(unknown, async () => {
      const reply = await unknown.raw(family, unheldUrl(), { token: full.token });
      observeBlobRefusal(
        unknown,
        reply,
        fetched,
        false,
        "A blob_id that no record holds was refused as blob_not_found.",
        `A blob_id that no record holds got ${reply.status}.`
      );
    });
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
        "RS-18a":
          witnessMissing && whole.outcome === "pass"
            ? {
                outcome: "not-verified",
                missingInput: "The known bytes of the fixture blob, to compare the blob fetch with",
              }
            : whole,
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
        "8.L2364b": joinOutcomes([projectedOutcome, narrowOutcome, removedOutcome, scopedOutcome]),
        "8.L2428a": joinOutcomes([unknownOutcome, removedOutcome, narrowOutcome, projectedOutcome]),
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

const selfExport = defineCase("owner-reads-records-without-a-grant", ["RS-13", "8.L2030b"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Owner self-export", true);
  const owner = input(family.ownerToken, "Owner token for the store");
  const stored = family.fixture.storedInstances ?? [instances.first, instances.second];
  const list = await seen.get(family, `/streams/${names.primary}/records`, { token: owner, query: { limit: "100" } });
  // An owner token carries the owner's own instance handles, which are not the handles a client grant names
  // (Core 1184: a handle is scoped to issuer, subject and client). The records are found by their keys.
  const keys = dataOf(list).map((row) => String(row.id));
  seen.expectResponse(
    list,
    hasOwnerRecordList(list.status, list.json) && keys.includes(records.shared),
    "The owner listed its records without a client grant.",
    "The owner reply was not a successful list envelope containing the expected record.",
    "A protocol decision for the list resource-server reply"
  );
  // Core 2592 asks for the owner's own data. The owner's data in a second instance can be observed only
  // when the store holds one; a store with a single instance has nothing more to list.
  if (stored.includes(instances.second)) {
    seen.expect(
      keys.includes(records.secondOnly),
      "The owner's list also reached the records of the second instance.",
      "The owner's list omitted the records of the second instance.",
      [list]
    );
  }
  return seen.outcome();
});

/**
/** Subject identity is private across every client response, including refused and undecodable surfaces. */
const SUBJECT_MEMBERS = new Set([
  "subjectid",
  "subject",
  "subjectidentifier",
  "sub",
  "ownerid",
  "owner",
  "ownersubject",
]);
const NON_ALPHANUMERIC = /[^a-z0-9]/gu;
const memberKey = (name: string) => name.toLowerCase().replace(NON_ALPHANUMERIC, "");

function disclosesSubject(value: unknown, inPayload = false): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => disclosesSubject(entry, inPayload));
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Object.entries(value).some(([name, member]) => {
    const rowData = name === "data" && typeof record.id === "string" && typeof record.instance_id === "string";
    const schemaProperties =
      name === "schema" && typeof member === "object" && member !== null && Object.hasOwn(member, "properties");
    const payload = inPayload || rowData || schemaProperties;
    return (!payload && SUBJECT_MEMBERS.has(memberKey(name))) || disclosesSubject(member, payload);
  });
}

const subjectPrivate = defineCase("subject-id-never-reaches-a-client", ["RS-12b"], (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Client reads", true);
  return observing(seen, async () => {
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const clean = (label: string, response: PdppResponse) =>
      seen.expect(
        !disclosesSubject(response.json),
        `The ${label} named no subject.`,
        `The ${label} (${response.status}) disclosed a subject identifier.`,
        response.json === undefined ? [] : [response]
      );
    const streams = await seen.get(family, "/streams", { token });
    clean("stream listing", streams);
    const list = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "100" } });
    clean("record list", list);
    const metadata = await seen.get(family, `/streams/${names.primary}`, { token });
    clean("stream metadata", metadata);
    const detail = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
      token,
      query: instanceQuery(family, instances.first),
    });
    clean("record detail", detail);
    const absent = await seen.get(family, `/streams/${names.primary}/records/${records.absent}`, {
      token,
      query: instanceQuery(family, instances.first),
    });
    clean("not-found error", absent);
    if (streams.status !== 200 || !dataOf(streams).some((row) => row.name === names.primary)) {
      throw new MissingFamilyInput(
        `A decoded stream listing that names ${names.primary} (the listing returned ${streams.status})`
      );
    }
    if (list.status !== 200 || !dataOf(list).some((row) => row.id === records.shared)) {
      throw new MissingFamilyInput(
        `A successful record list of ${names.primary} that holds ${records.shared} (the list returned ${list.status})`
      );
    }
    if (metadata.status !== 200 || object(metadata.json).name !== names.primary) {
      throw new MissingFamilyInput(
        `A decoded stream metadata envelope for ${names.primary} (it returned ${metadata.status})`
      );
    }
    if (detail.status !== 200 || object(object(detail.json).data).id !== records.shared) {
      throw new MissingFamilyInput(
        `A decoded record envelope for ${records.shared} (the record detail returned ${detail.status})`
      );
    }
    if (absent.status !== 404 || Object.keys(object(object(absent.json).error)).length === 0) {
      throw new MissingFamilyInput(
        `A decoded not-found refusal for ${records.absent} (the read returned ${absent.status})`
      );
    }
  });
});

export const BLOB_CASES: readonly FamilyCase<"resources">[] = [blobReadable, selfExport, subjectPrivate];
