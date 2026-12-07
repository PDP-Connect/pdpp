// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier stays inside the RS (Core line 1997). The list and stream
// surfaces are observed by the RS-12b case; these cases read the surfaces it does not.

import type { FamilyCase } from "../harness/runner.ts";
import { defineCase, grantOf, Observation, object } from "./resource-family-kit.ts";

const SUBJECT_MEMBER = "subject_id";

/**
 * True when the protected property is a member anywhere in the response body: the envelope, its record, its
 * refusal, or any object nested below them (`meta`, `links`, an expansion, `error.details`). Ordinary field
 * text that merely mentions the name is not disclosure; only a member of that name is.
 */
function namesSubject(body: unknown): boolean {
  if (Array.isArray(body)) {
    return body.some(namesSubject);
  }
  if (typeof body !== "object" || body === null) {
    return false;
  }
  return SUBJECT_MEMBER in body || Object.values(body).some(namesSubject);
}

const subjectNeverNamedOnRecordReads = defineCase(
  "internal-subject-id-absent-from-record-reads-and-refusals",
  ["8.3-2b", "8.L1997b"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const seen = new Observation("Client record reads", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    // The selector is optional to send (Core 2334-2336): omit it, and supply it only when the target
    // cannot name the instance without it, so a target that refuses a selector is still judged.
    // Every response is judged for the subject as it arrives: the refusal of a bare read as much as the
    // retried read, and a response the case cannot otherwise use as much as one it can.
    const read = async (id: string) => {
      const path = `/streams/${names.primary}/records/${id}`;
      const bare = await seen.get(family, path, { token });
      if (bare.status !== 400) {
        return bare;
      }
      seen.expect(
        !namesSubject(bare.json),
        "The refusal of a read without instance_id named no subject_id.",
        "The refusal of a read without instance_id disclosed a subject_id.",
        bare.json === undefined ? [] : [bare]
      );
      return seen.get(family, path, { token, query: { instance_id: instances.first } });
    };
    const present = await read(records.shared);
    seen.expect(
      !namesSubject(present.json),
      "A record read named no subject_id.",
      `A record read returned ${present.status} or disclosed a subject_id.`,
      present.json === undefined ? [] : [present]
    );
    // Non-disclosure of the record is judged only on a read that returned the known fixture record in its envelope.
    const returned = present.status === 200 && object(object(present.json).data).id === records.shared;
    const missing = await read(records.absent);
    seen.expectResponse(
      missing,
      missing.status === 404 && !namesSubject(missing.json),
      "The refusal of an absent record named no subject_id.",
      `The refusal of an absent record returned ${missing.status} or disclosed a subject_id.`,
      "A protocol decision for the missing resource-server reply"
    );
    if (!returned) {
      return seen.unobservable(
        `A successful read of record ${records.shared} in the record envelope (the read returned ${present.status})`
      );
    }
    return seen.outcome();
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
