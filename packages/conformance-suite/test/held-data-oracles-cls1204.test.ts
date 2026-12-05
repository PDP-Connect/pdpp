// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Held-data oracles whose observed failure or whose applicability rested on weak evidence:
// CL-5c, the absence declaration, and the clock-uncertainty and resume cases.

import assert from "node:assert/strict";
import { it } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";

// ------------------------------------------------------------------ CL-5c

const ORDINARY_READ = "CL-5/ordinary-read-record-replaces-fields-and-preserves-null";

it("CL-5c keeps an observed wrong copy when a later read is unavailable", async () => {
  const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === ORDINARY_READ);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options = {}) {
      const client = await standIn.openClient(options);
      let reads = 0;
      let copies = 0;
      return {
        ...client,
        ordinaryRead: (stream: string, cursor?: string) => {
          reads += 1;
          return reads === 3 ? Promise.resolve({ ok: false, status: 0 }) : client.ordinaryRead(stream, cursor);
        },
        async ordinaryCopy(stream: string) {
          const rows = await client.ordinaryCopy(stream);
          // The second observed copy still holds the field the second read omitted.
          copies += 1;
          return copies === 2
            ? rows.map((row) => ("data" in row ? { ...row, data: { ...row.data, note: "Old" } } : row))
            : rows;
        },
      };
    },
  };
  const result = await runFamilyCase(testCase, { families: { heldData: family } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

it("CL-5c stays Not verified when a later read is unavailable and no copy was wrong", async () => {
  const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === ORDINARY_READ);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options = {}) {
      const client = await standIn.openClient(options);
      let reads = 0;
      return {
        ...client,
        ordinaryRead: (stream: string, cursor?: string) => {
          reads += 1;
          return reads === 3 ? Promise.resolve({ ok: false, status: 0 }) : client.ordinaryRead(stream, cursor);
        },
      };
    },
  };
  const result = await runFamilyCase(testCase, { families: { heldData: family } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});
