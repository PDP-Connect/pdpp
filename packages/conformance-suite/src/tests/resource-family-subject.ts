// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier stays inside the RS (Core line 1997). The list and stream
// surfaces are observed by the RS-12b case; these cases read the surfaces it does not.

import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { defineCase, grantOf, object, Observation } from "./resource-family-kit.ts";

const SUBJECT_MEMBER = "subject_id";

const subjectNeverNamedOnRecordReads = defineCase(
  "internal-subject-id-absent-from-record-reads-and-refusals",
  ["8.3-2b", "8.L1997b"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const seen = new Observation("Client record reads");
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const present = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
      token,
      query: { instance_id: instances.first },
    });
    // Non-disclosure is judged only on a read that returned the known fixture record in its envelope.
    if (present.status !== 200 || object(object(present.json).data).id !== records.shared) {
      throw new MissingFamilyInput(
        `A successful read of record ${records.shared} in the record envelope (the read returned ${present.status})`
      );
    }
    seen.expect(
      present.status === 200 && !JSON.stringify(present.json).includes(SUBJECT_MEMBER),
      "A record read named no subject_id.",
      `A record read returned ${present.status} or disclosed a subject_id.`
    );
    const missing = await seen.get(family, `/streams/${names.primary}/records/${records.absent}`, {
      token,
      query: { instance_id: instances.first },
    });
    seen.expect(
      missing.status === 404 && !JSON.stringify(missing.json).includes(SUBJECT_MEMBER),
      "The refusal of an absent record named no subject_id.",
      `The refusal of an absent record returned ${missing.status} or disclosed a subject_id.`
    );
    return seen.outcome();
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
