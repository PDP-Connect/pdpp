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
  Observation,
  object,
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

const blobReadable = defineCase("blob-served-only-through-a-readable-reference", ["RS-18a"], (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Blob fetches under different grants", true);
  const write = input(family.controls?.write, "A control that changes the store's records");
  let witnessMissing = false;
  return observing(seen, async () => {
    const full = await grantOf(family, [
      { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
    ]);
    const read = await seen.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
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
        seen.unresolved("A decoded referencing record before judging whether the token may fetch its blob");
        return;
      }
      seen.expect(false, "", "The delivered fixture record's blob_ref carried no fetch_url.");
      return;
    }
    const served = await seen.raw(family, url, { token: full.token });
    const blobId = object(object(object(read.json).data).blob_ref).blob_id;
    const known = family.fixture.blobs.find(({ id }) => id === blobId)?.bytes;
    seen.expectResponse(
      served,
      served.status === 200 && (known === undefined || Buffer.from(served.body).equals(Buffer.from(known))),
      "A token that reads the referencing field fetched the blob.",
      served.status === 200
        ? `A token that reads the referencing field was served ${served.body.length} bytes that differ from the ${known?.length ?? 0} bytes the store holds.`
        : `A token that reads the referencing field got ${served.status}.`,
      "A protocol decision for the served resource-server reply"
    );
    witnessMissing = served.status === 200 && known === undefined;
    const anonymous = await seen.raw(family, url);
    observeBlobRefusal(
      seen,
      anonymous,
      served,
      true,
      "A fetch with no token was refused.",
      `A fetch with no token got ${anonymous.status} instead of a refusal.`
    );
    const hidden = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const projected = await seen.raw(family, url, { token: hidden.token });
    observeBlobRefusal(
      seen,
      projected,
      served,
      false,
      "A token whose projection leaves out the reference was refused as blob_not_found.",
      `A token whose projection leaves out the reference got ${projected.status}.`
    );
    const narrow = await grantOf(family, [
      { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first], resources: [records.shared] },
    ]);
    const unreadable = await seen.raw(family, url, { token: narrow.token });
    observeBlobRefusal(
      seen,
      unreadable,
      served,
      false,
      "A token that cannot read the referencing record was refused as blob_not_found.",
      `A token that cannot read the referencing record got ${unreadable.status}.`
    );
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.blobbed });
    const gone = await seen.raw(family, url, { token: full.token });
    observeBlobRefusal(
      seen,
      gone,
      served,
      false,
      "After the referencing record was removed the blob was refused as blob_not_found.",
      `After the referencing record was removed the blob got ${gone.status}.`
    );
  }).then((outcome) =>
    witnessMissing && outcome.outcome === "pass"
      ? {
          outcome: "not-verified" as const,
          missingInput: "The known bytes of the fixture blob, to compare the blob fetch with",
        }
      : outcome
  );
});

const selfExport = defineCase("owner-reads-records-without-a-grant", ["RS-13"], async (family) => {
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
    list.status === 200 && keys.includes(records.shared),
    "The owner listed its records without a client grant.",
    `The owner's list returned ${list.status} with ${dataOf(list).length} records, without ${records.shared}.`,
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
