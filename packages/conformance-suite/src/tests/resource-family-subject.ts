// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier stays inside the RS (Core line 1997). The list and stream
// surfaces are observed by the RS-12b case; these cases read the surfaces it does not.

import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { defineCase, grantOf, object, Observation } from "./resource-family-kit.ts";

const SUBJECT_MEMBER = "subject_id";

/**
 * True when the protected property is a member of the response envelope: the body, its record
 * (`data`) or its refusal (`error`). Ordinary field text that merely mentions the name is not disclosure.
 */
function namesSubject(body: unknown): boolean {
  const envelope = object(body);
  return [envelope, object(envelope.data), object(envelope.error)].some((level) => SUBJECT_MEMBER in level);
}

const subjectNeverNamedOnRecordReads = defineCase(
  "internal-subject-id-absent-from-record-reads-and-refusals",
  ["8.3-2b", "8.L1997b"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const seen = new Observation("Client record reads");
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    // The selector is optional to send (Core 2334-2336): omit it, and supply it only when the target
    // cannot name the instance without it, so a target that refuses a selector is still judged.
    const read = async (id: string) => {
      const path = `/streams/${names.primary}/records/${id}`;
      const bare = await seen.get(family, path, { token });
      return bare.status === 400 ? seen.get(family, path, { token, query: { instance_id: instances.first } }) : bare;
    };
    const present = await read(records.shared);
    // Non-disclosure is judged only on a read that returned the known fixture record in its envelope.
    if (present.status !== 200 || object(object(present.json).data).id !== records.shared) {
      throw new MissingFamilyInput(
        `A successful read of record ${records.shared} in the record envelope (the read returned ${present.status})`
      );
    }
    seen.expect(
      present.status === 200 && !namesSubject(present.json),
      "A record read named no subject_id.",
      `A record read returned ${present.status} or disclosed a subject_id.`
    );
    const missing = await read(records.absent);
    seen.expect(
      missing.status === 404 && !namesSubject(missing.json),
      "The refusal of an absent record named no subject_id.",
      `The refusal of an absent record returned ${missing.status} or disclosed a subject_id.`
    );
    return seen.outcome();
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
