// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed } from "../harness/case-stop.ts";
import { reason } from "../report/verdict.ts";
import {
  decodedRecordReply,
  defineCase,
  expectBlobRefusal,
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
    const scope = needed(
      family.fixture.ownerQuery?.blobScope,
      reason.fixture(
        "owner-query-blob-scope",
        "The target supplies no independently bound owner blob scope and one-dimension controls."
      )
    );
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "The target supplies no operator control to remove the known referencing record."
      )
    );
    const { primary } = cast.streams;
    const blob = needed(
      family.fixture.blobs.find(({ recordId }) => recordId === cast.records.blobbed),
      reason.fixture(
        "blob-independently-known-referencing-record",
        "A blob and independently known referencing record."
      )
    );
    const known = needed(
      blob.bytes,
      reason.fixture("independently-known-bytes-owner-blob", "Independently known bytes for the owner blob.")
    );
    const seen = new Observation("Owner blob fetch under independently scoped credentials", true);
    const detail = (token: string, stream: string, id: string, instanceId = blob.instanceId) =>
      seen.get(family, `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
        token,
        query: { instance_id: instanceId },
      });
    const fetchBlob = (token: string) =>
      seen.raw(family, `${family.queryBase}/blobs/${encodeURIComponent(blob.id)}`, {
        token,
        query: { instance_id: blob.instanceId },
      });
    const positiveRecord = await detail(owner, primary, blob.recordId);
    const positiveBlob = await fetchBlob(owner);
    established(
      decodedRecordReply(positiveRecord, blob.recordId) &&
        object(positiveRecord.json).instance_id === blob.instanceId &&
        object(object(object(positiveRecord.json).data).blob_ref).blob_id === blob.id &&
        positiveBlob.status === 200 &&
        Buffer.from(positiveBlob.body).equals(known),
      reason.fixture(
        "owner-readable-seed-record-referencing",
        "An owner-readable seed record referencing the selected blob and an owner fetch returning its known bytes."
      )
    );
    established(
      scope.authorized.operations.includes("record") && scope.authorized.operations.includes("blob"),
      reason.fixture(
        "known-owner-scope-authorizing-record",
        "A known owner scope authorizing record reads and blob fetches."
      )
    );
    // Only the dimensions the target arranged are judged. A server with one owner subject has no subject credential,
    // and one whose owner token route offers no operation restriction has no operation credential; each missing arm is
    // named in the observation, never counted as a pass.
    const arranged = dimensions.filter((dimension) => scope.restrictions.some((arm) => arm.dimension === dimension));
    established(
      arranged.length > 0,
      reason.fixture("independently-arranged-restriction", "An independently arranged owner restriction.")
    );
    const unarranged = dimensions.filter((axis) => !arranged.includes(axis));
    for (const dimension of unarranged) {
      seen.cite(`No owner credential restricted by ${dimension} alone was arranged, so that scope was not exercised.`);
    }
    // The subject and operation arms do not apply to a product whose owner route mints one subject with no operation
    // restriction: the recorded owner-credential exchange takes only a source, so there is no second subject to name and no
    // narrower operation scope to exceed (Core 2362 applies "its subject, source, connection, and operation scope").
    const ownerExchange = family.fixture.ownerQuery?.ownerSubjectExchange;
    const notApplicable = unarranged.filter((axis) => axis === "subject" || axis === "operation");
    if (ownerExchange && notApplicable.length > 0) {
      await decidingRun(ownerExchange);
      seen.expect(
        true,
        `The ${notApplicable.join(" and ")} leg does not apply (single-owner-subject): the recorded owner-credential exchange takes only a source and returns one bearer, so the owner has one subject and no operation restriction to narrow or exceed.`,
        ""
      );
    }
    const probes = await settleResourceRequests(
      arranged.map(async (dimension) => {
        const restricted = needed(
          scope.restrictions.find((arm) => arm.dimension === dimension),
          reason.fixture("independently-arranged-restriction", `An independently arranged ${dimension} restriction.`)
        );
        established(
          restricted.operations.includes("blob") &&
            dimensions.every((axis) => {
              const changed =
                axis === "operation"
                  ? !(
                      isDeepStrictEqual(scope.authorized.operations, restricted.operations) ||
                      restricted.operations.includes("record")
                    )
                  : scope.authorized.identity[axis] !== restricted.identity[axis];
              // A connection belongs to one source, so a credential for another source may name another connection too.
              return (dimension === "source" && axis === "connection") || changed === (axis === dimension);
            }),
          reason.fixture("owner-blob-credential-changing-only", `An owner blob credential changing only ${dimension}.`)
        );
        const original = await detail(restricted.token, primary, blob.recordId);
        if (dimension === "operation") {
          established(
            matchesResourceError(original, "insufficient_scope"),
            reason.fixture(
              "owner-blob-credential-independently-restricted",
              "An owner blob credential independently restricted from reading its referencing record."
            )
          );
        } else {
          const control = needed(
            restricted.control,
            reason.fixture("record-readable-alternate-scope", `A record readable in the alternate ${dimension} scope.`)
          );
          const reply = await detail(restricted.token, control.stream, control.id, control.instanceId);
          established(
            decodedRecordReply(reply, control.id) && matchesResourceError(original, "not_found"),
            reason.fixture(
              "working-alternate-scope-whose-record",
              `A working alternate ${dimension} scope whose record read cannot see the referencing record.`
            )
          );
        }
        return { dimension, reply: await fetchBlob(restricted.token) };
      })
    );
    await write({ kind: "remove", stream: primary, instanceId: blob.instanceId, id: blob.recordId });
    const removed = await detail(owner, primary, blob.recordId);
    established(
      matchesResourceError(removed, "not_found"),
      reason.fixture(
        "direct-owner-read-confirming-referencing",
        "A direct owner read confirming the referencing record was removed."
      )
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
