// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 4: blobs, owner self-export and subject privacy.

import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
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

const blobReadable = defineCase("blob-served-only-through-a-readable-reference", ["RS-18a"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Blob fetches under different grants");
  const write = input(family.controls?.write, "A control that changes the store's records");
  const full = await grantOf(family, [
    { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first] },
  ]);
  const read = await seen.get(family, `/streams/${names.primary}/records/${records.blobbed}`, {
    token: full.token,
    query: instanceQuery(family, instances.first),
  });
  const url = fetchUrlOf(read);
  if (!url) {
    seen.expect(false, "", "The record's blob_ref carried no fetch_url.");
    return seen.outcome();
  }
  const served = await seen.raw(family, url, { token: full.token });
  // A 200 is a served blob only when it carries the bytes the store holds: an empty or other body is not one.
  const blobId = object(object(object(read.json).data).blob_ref).blob_id;
  const known = family.fixture.blobs.find(({ id }) => id === blobId)?.bytes;
  seen.expect(
    served.status === 200 && (known === undefined || Buffer.from(served.body).equals(Buffer.from(known))),
    "A token that reads the referencing field fetched the blob.",
    served.status === 200
      ? `A token that reads the referencing field got ${served.body.length} bytes that differ from the stored blob.`
      : `A token that reads the referencing field got ${served.status}.`
  );
  const anonymous = await seen.raw(family, url);
  seen.expect(
    anonymous.status >= 400 && anonymous.status < 500,
    "A fetch that presented no token was refused.",
    `A fetch that presented no token got ${anonymous.status}.`
  );
  const hidden = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const projected = await seen.raw(family, url, { token: hidden.token });
  seen.expect(
    projected.status === 404 && errorOf(projected).code === "blob_not_found",
    "A token whose projection leaves out the reference was refused as blob_not_found.",
    `A token whose projection leaves out the reference got ${projected.status}.`
  );
  const narrow = await grantOf(family, [
    { name: names.primary, fields: ["id", "blob_ref"], instanceIds: [instances.first], resources: [records.shared] },
  ]);
  const unreadable = await seen.raw(family, url, { token: narrow.token });
  seen.expect(
    unreadable.status === 404 && errorOf(unreadable).code === "blob_not_found",
    "A token that cannot read the referencing record was refused as blob_not_found.",
    `A token that cannot read the referencing record got ${unreadable.status}.`
  );
  await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.blobbed });
  const gone = await seen.raw(family, url, { token: full.token });
  seen.expect(
    gone.status === 404 && errorOf(gone).code === "blob_not_found",
    "After the referencing record was removed the blob was refused as blob_not_found.",
    `After the referencing record was removed the blob got ${gone.status}.`
  );
  // A missing witness only limits the byte comparison; a failure already observed outranks it.
  if (!(known || seen.failed)) {
    throw new MissingFamilyInput("The known bytes of the fixture blob, to compare the blob fetch with");
  }
  return seen.outcome();
});

const selfExport = defineCase("owner-reads-records-without-a-grant", ["RS-13"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Owner self-export");
  const owner = input(family.ownerToken, "Owner token for the store");
  const stored = family.fixture.storedInstances ?? [instances.first, instances.second];
  const list = await seen.get(family, `/streams/${names.primary}/records`, { token: owner, query: { limit: "100" } });
  // An owner token carries the owner's own instance handles, which are not the handles a client grant names
  // (Core 1184: a handle is scoped to issuer, subject and client). The records are found by their keys.
  const keys = dataOf(list).map((row) => String(row.id));
  seen.expect(
    list.status === 200 && keys.includes(records.shared),
    "The owner listed its records without a client grant.",
    `The owner's list returned ${list.status} with ${dataOf(list).length} records, without ${records.shared}.`
  );
  // Core 2592 asks for the owner's own data. The owner's data in a second instance can be observed only
  // when the store holds one; a store with a single instance has nothing more to list.
  if (stored.includes(instances.second)) {
    seen.expect(
      keys.includes(records.secondOnly),
      "The owner's list also reached the records of the second instance.",
      "The owner's list omitted the records of the second instance."
    );
  }
  return seen.outcome();
});

/**
 * Member names under which a server could carry the introspection `subject_id` to a client. The fixture does not
 * know that identifier's value, so the surfaces are scanned for the members that would hold it. Record field values
 * and the stream schema are the target's own data and are not scanned by member name: a stream may have a field
 * called `sub` or `subject` (an email's subject line).
 */
const SUBJECT_MEMBERS = new Set(["subject_id", "subjectid", "owner_id", "ownerid", "sub"]);

function carriesSubjectMember(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesSubjectMember);
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(([name, member]) => {
    if (SUBJECT_MEMBERS.has(name.toLowerCase().replaceAll("-", "_"))) {
      return true;
    }
    const payload = (name === "data" || name === "schema") && object(member) === member && !Array.isArray(member);
    return payload ? false : carriesSubjectMember(member);
  });
}

const discloses = (response: { readonly json: unknown }) =>
  JSON.stringify(response.json).includes("subject_id") || carriesSubjectMember(response.json);

const subjectPrivate = defineCase("subject-id-never-reaches-a-client", ["RS-12b"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Client reads");
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  // The single-record read and its refusals belong to 8.3-2b (resource-family-subject.ts).
  // Privacy is judged only on surfaces the store served: a refusal or an empty body shows nothing to disclose.
  // A surface that was not served limits the case; a disclosure already observed outranks that limit.
  const unserved: string[] = [];
  const surfaces: readonly {
    readonly label: string;
    readonly path: string;
    readonly query?: Record<string, string>;
  }[] = [
    { label: "/streams", path: "/streams" },
    { label: `the metadata of ${names.primary}`, path: `/streams/${names.primary}` },
    {
      label: `the record list of ${names.primary}`,
      path: `/streams/${names.primary}/records`,
      query: { limit: "100" },
    },
  ];
  for (const { label, path, query } of surfaces) {
    // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
    const response = await seen.get(family, path, query ? { token, query } : { token });
    const served =
      response.status === 200 &&
      (path.endsWith("/records")
        ? dataOf(response).some((row) => row.id === records.shared)
        : Object.keys(object(response.json)).length > 0);
    if (!served) {
      unserved.push(`${label} (${response.status})`);
    }
    seen.expect(
      !(served && discloses(response)),
      `The response to ${label} named no subject.`,
      `The response to ${label} disclosed a subject identifier.`
    );
  }
  if (unserved.length > 0 && !seen.failed) {
    throw new MissingFamilyInput(`Successful reads of ${unserved.join(", ")}`);
  }
  return seen.outcome();
});

export const BLOB_CASES: readonly FamilyCase<"resources">[] = [blobReadable, selfExport, subjectPrivate];
