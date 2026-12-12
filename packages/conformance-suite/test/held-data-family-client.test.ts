// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// CL-5c: an ordinary read replaces the stored copy. A copy mismatch observed after one read is a
// finding even when a later read gets no response.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const CASE_ID = "CL-5/ordinary-read-record-replaces-fields-and-preserves-null";

async function run(wrongSecondCopy: boolean, thirdReadAnswers: boolean) {
  const testCase = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options?: Parameters<typeof standIn.openClient>[0]) {
      const base = await standIn.openClient(options);
      let reads = 0;
      return {
        ...base,
        async ordinaryRead(stream: string, cursor?: string) {
          reads += 1;
          return reads === 3 && !thirdReadAnswers
            ? { ok: false, status: 503 }
            : await base.ordinaryRead(stream, cursor);
        },
        async ordinaryCopy(stream: string) {
          const copy = await base.ordinaryCopy(stream);
          return reads === 2 && wrongSecondCopy
            ? copy.map((row) => ("data" in row ? { ...row, data: { ...row.data, note: "stale" } } : row))
            : copy;
        },
      };
    },
  };
  return await runLegacyFamilyCase(testCase, { families: { heldData: family } });
}

test("CL-5c keeps a copy mismatch seen after the second read when the third read gets no response", async () => {
  const result = await run(true, false);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("CL-5c with a correct copy and a missing third read stays not-verified", async () => {
  const result = await run(false, false);
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("CL-5c passes when every read answers and the copy is replaced", async () => {
  assert.equal((await run(false, true)).outcome, "pass");
});

test("CL-5c judges replacement within the sampled projection and permits unrelated stored fields", async () => {
  const testCase = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options?: Parameters<typeof standIn.openClient>[0]) {
      const client = await standIn.openClient(options);
      return {
        ...client,
        async ordinaryCopy(stream: string) {
          return (await client.ordinaryCopy(stream)).map((row) =>
            "data" in row ? { ...row, data: { ...row.data, independent: "Previously acquired field" } } : row
          );
        },
      };
    },
  };
  const verdict = await runLegacyFamilyCase(testCase, { families: { heldData: family } });
  assert.equal(verdict.outcome, "pass");
});
