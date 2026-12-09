// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { needed } from "../harness/case-stop.ts";
import { reason } from "../report/verdict.ts";
import {
  decodedRecordReply,
  defineCase,
  expectBlobRefusal,
  input,
  matchesResourceError,
  Observation,
  object,
  settleResourceRequests,
} from "./resource-family-kit.ts";

const dimensions = ["subject", "source", "connection", "operation"] as const;

export const OWNER_BLOB_SCOPE_CASE = defineCase(
  "owner-blob-follows-referencing-record-scope",
  ["8.L2362a"],
  async (family) => {
    const { cast } = family.fixture;
    const owner = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "The target supplies no authorized owner credential for the blob fixture.")
    );
    const scope = input(
      family.fixture.ownerQuery?.blobScope,
      "The target supplies no independently bound owner blob scope and one-dimension controls."
    );
    const write = input(
      family.controls?.write,
      "The target supplies no operator control to remove the known referencing record."
    );
    const { primary } = cast.streams;
    const blob = input(
      family.fixture.blobs.find(({ recordId }) => recordId === cast.records.blobbed),
      "A blob and independently known referencing record."
    );
    const known = input(blob.bytes, "Independently known bytes for the owner blob.");
    const seen = new Observation("Owner blob fetch under independently scoped credentials", true);
    const detail = (token: string, stream: string, id: string) =>
      seen.get(family, `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
        token,
        query: { instance_id: blob.instanceId },
      });
    const fetchBlob = (token: string) =>
      seen.raw(family, `${family.queryBase}/blobs/${encodeURIComponent(blob.id)}`, {
        token,
        query: { instance_id: blob.instanceId },
      });
    const positiveRecord = await detail(owner, primary, blob.recordId);
    const positiveBlob = await fetchBlob(owner);
    input(
      decodedRecordReply(positiveRecord, blob.recordId) &&
        object(positiveRecord.json).instance_id === blob.instanceId &&
        object(object(object(positiveRecord.json).data).blob_ref).blob_id === blob.id &&
        positiveBlob.status === 200 &&
        Buffer.from(positiveBlob.body).equals(known),
      "An owner-readable seed record referencing the selected blob and an owner fetch returning its known bytes."
    );
    input(
      scope.authorized.operations.includes("record") && scope.authorized.operations.includes("blob"),
      "A known owner scope authorizing record reads and blob fetches."
    );
    const probes = await settleResourceRequests(
      dimensions.map(async (dimension) => {
        const restricted = input(
          scope.restrictions.find((arm) => arm.dimension === dimension),
          `An independently arranged ${dimension} restriction.`
        );
        input(
          restricted.operations.includes("blob") &&
            dimensions.every((axis) => {
              const changed =
                axis === "operation"
                  ? !(
                      isDeepStrictEqual(scope.authorized.operations, restricted.operations) ||
                      restricted.operations.includes("record")
                    )
                  : scope.authorized.identity[axis] !== restricted.identity[axis];
              return changed === (axis === dimension);
            }),
          `An owner blob credential changing only ${dimension}.`
        );
        const original = await detail(restricted.token, primary, blob.recordId);
        if (dimension === "operation") {
          input(
            matchesResourceError(original, "insufficient_scope"),
            "An owner blob credential independently restricted from reading its referencing record."
          );
        } else {
          const control = input(restricted.control, `A record readable in the alternate ${dimension} scope.`);
          const reply = await detail(restricted.token, control.stream, control.id);
          input(
            decodedRecordReply(reply, control.id) && matchesResourceError(original, "not_found"),
            `A working alternate ${dimension} scope whose record read cannot see the referencing record.`
          );
        }
        return { dimension, reply: await fetchBlob(restricted.token) };
      })
    );
    await write({ kind: "remove", stream: primary, instanceId: blob.instanceId, id: blob.recordId });
    const removed = await detail(owner, primary, blob.recordId);
    input(
      matchesResourceError(removed, "not_found"),
      "A direct owner read confirming the referencing record was removed."
    );
    const unreferenced = await fetchBlob(owner);
    for (const { dimension, reply } of [...probes, { dimension: "removed reference", reply: unreferenced }]) {
      expectBlobRefusal(
        seen,
        reply,
        matchesResourceError(reply, "blob_not_found"),
        `The ${dimension} trial returned 404 blob_not_found.`,
        `The ${dimension} trial did not return 404 blob_not_found.`
      );
    }
    seen.expect(true, "The authorized owner read the referencing record and fetched the known blob bytes.", "", [
      positiveRecord,
      positiveBlob,
      removed,
    ]);
    return seen.outcome();
  }
);
