// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 4: blobs, owner self-export and subject privacy.

import type { FamilyCase } from "../harness/runner.ts";
import { dataOf, defineCase, errorOf, grantOf, idsOf, input, Observation, object } from "./resource-family-kit.ts";

const blobUrl = (record: unknown): string | undefined => {
  const url = object(object(object(record).data).blob_ref).fetch_url;
  return typeof url === "string" ? url : undefined;
};

const blobReadable = defineCase("blob-served-only-through-a-readable-reference", ["RS-18a"], async (family) => {
  const seen = new Observation("Blob fetches under different grants");
  const write = input(family.controls?.write, "A control that changes the store's records");
  const full = await grantOf(family, [{ name: "notes", fields: ["id", "blob_ref"], instanceIds: ["inst-a"] }]);
  const read = await seen.get(family, "/streams/notes/records/n2", {
    token: full.token,
    query: { instance_id: "inst-a" },
  });
  const url = blobUrl(read.json);
  if (!url) {
    seen.expect(false, "", "The record's blob_ref carried no fetch_url.");
    return seen.outcome();
  }
  const served = await seen.raw(family, url, { token: full.token });
  seen.expect(
    served.status === 200,
    "A token that reads the referencing field fetched the blob.",
    `A token that reads the referencing field got ${served.status}.`
  );
  const hidden = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }]);
  const projected = await seen.raw(family, url, { token: hidden.token });
  seen.expect(
    projected.status === 404 && errorOf(projected).code === "blob_not_found",
    "A token whose projection leaves out the reference was refused as blob_not_found.",
    `A token whose projection leaves out the reference got ${projected.status}.`
  );
  const narrow = await grantOf(family, [
    { name: "notes", fields: ["id", "blob_ref"], instanceIds: ["inst-a"], resources: ["n1"] },
  ]);
  const unreadable = await seen.raw(family, url, { token: narrow.token });
  seen.expect(
    unreadable.status === 404 && errorOf(unreadable).code === "blob_not_found",
    "A token that cannot read the referencing record was refused as blob_not_found.",
    `A token that cannot read the referencing record got ${unreadable.status}.`
  );
  await write({ kind: "remove", stream: "notes", instanceId: "inst-a", id: "n2" });
  const gone = await seen.raw(family, url, { token: full.token });
  seen.expect(
    gone.status === 404 && errorOf(gone).code === "blob_not_found",
    "After the referencing record was removed the blob was refused as blob_not_found.",
    `After the referencing record was removed the blob got ${gone.status}.`
  );
  return seen.outcome();
});

const selfExport = defineCase("owner-reads-records-without-a-grant", ["RS-13"], async (family) => {
  const seen = new Observation("Owner self-export");
  const owner = input(family.ownerToken, "Owner token for the store");
  const list = await seen.get(family, "/streams/notes/records", { token: owner, query: { limit: "100" } });
  const ids = idsOf(list);
  seen.expect(
    list.status === 200 && ids.includes("inst-a/n1") && ids.includes("inst-b/n6"),
    "The owner listed records of every instance without a client grant.",
    `The owner's list returned ${list.status} with ${dataOf(list).length} records.`
  );
  return seen.outcome();
});

const subjectPrivate = defineCase("subject-id-never-reaches-a-client", ["RS-12b"], async (family) => {
  const seen = new Observation("Client reads");
  const { token } = await grantOf(family, [{ name: "notes", fields: ["id", "title"], instanceIds: ["inst-a"] }]);
  for (const path of ["/streams"]) {
    const response = await seen.get(family, path, { token });
    seen.expect(
      response.status === 200 && !JSON.stringify(response.json).includes("subject_id"),
      `The response to ${path} named no subject_id.`,
      `The response to ${path} returned ${response.status} or disclosed a subject_id.`
    );
  }
  const list = await seen.get(family, "/streams/notes/records", { token, query: { limit: "100" } });
  seen.expect(
    !JSON.stringify(list.json).includes("subject_id"),
    "The record list named no subject_id.",
    "The record list disclosed a subject_id."
  );
  return seen.outcome();
});

export const BLOB_CASES: readonly FamilyCase<"resources">[] = [blobReadable, selfExport, subjectPrivate];
