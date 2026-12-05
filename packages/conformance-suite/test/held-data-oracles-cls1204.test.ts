// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Held-data oracles whose observed failure or whose applicability rested on weak evidence:
// CL-5c, the absence declaration, and the clock-uncertainty and resume cases.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { HeldDataDeployment } from "../src/harness/held-data-deployment.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import {
  absentCapability,
  DISCLOSURE_SURFACE,
  DOWNSTREAM_HOLDERS,
  OWN_DISCONNECT,
} from "../src/tests/held-data-absence.ts";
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

// ------------------------------------------------------------------ absence

const deployment = (capabilities: NonNullable<HeldDataDeployment["capabilities"]>): HeldDataDeployment => ({
  adapterId: "absence",
  capabilities,
  failureDomains: ["none"],
  open: () => Promise.resolve(null),
  operationSurfaces: ["lifecycle"],
  storageSurfaces: ["database"],
});

const REVIEW = { supported: false, source: "client architecture review" } as const;

it("a declaration of absence with a documented source is Not applicable", () => {
  const verdict = absentCapability(
    deployment({ processor: REVIEW, backup: REVIEW }),
    "processor",
    ["backup"],
    DOWNSTREAM_HOLDERS
  );
  assert.equal(verdict?.outcome, "not-applicable");
});

for (const source of ["x", "n/a", "none", "  ", "todo"]) {
  it(`a declaration of absence whose source is ${JSON.stringify(source)} is not Not applicable`, () => {
    const bare = { supported: false, source } as const;
    for (const capabilities of [
      { processor: bare, backup: REVIEW },
      { processor: REVIEW, backup: bare },
    ]) {
      const verdict = absentCapability(deployment(capabilities), "processor", ["backup"], DOWNSTREAM_HOLDERS);
      assert.notEqual(verdict?.outcome, "not-applicable", JSON.stringify(verdict));
    }
  });
}

it("a declaration of absence cannot make a row not applicable under another capability's Core condition", () => {
  for (const condition of [OWN_DISCONNECT, DISCLOSURE_SURFACE]) {
    const verdict = absentCapability(
      deployment({ processor: REVIEW, backup: REVIEW }),
      "processor",
      ["backup"],
      condition
    );
    assert.notEqual(verdict?.outcome, "not-applicable", JSON.stringify(verdict));
  }
  const own = absentCapability(
    deployment({ "client-disconnect": REVIEW }),
    "client-disconnect",
    [],
    DOWNSTREAM_HOLDERS
  );
  assert.notEqual(own?.outcome, "not-applicable", JSON.stringify(own));
  assert.equal(
    absentCapability(deployment({ "client-disconnect": REVIEW }), "client-disconnect", [], OWN_DISCONNECT)?.outcome,
    "not-applicable"
  );
});
