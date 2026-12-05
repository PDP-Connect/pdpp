// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A client that answers its own caller in its own envelope still behaves correctly on the wire.
// CL-2, CL-7 and CL-32 judge what it sends to the peer. The envelope hides decoded row identities,
// so CL-32 cannot claim the app consumed the seeded record even when the request header is correct.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientActionResult } from "../src/harness/client-adapter.ts";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";

const SURFACED = /surfaced handling of/u;
const WRAPPED = new Set(["CL-2", "CL-7a", "CL-7b", "CL-7d", "CL-32a", "CL-32b"]);
const cases = HELD_DATA_FAMILY_CASES.filter(({ requirements }) => requirements.some(({ id }) => WRAPPED.has(id)));

/** The client's own envelope: a PDPP status never reaches its caller, and a thrown failure becomes a 500. */
const envelope = async (action: () => Promise<ClientActionResult>): Promise<ClientActionResult> => {
  try {
    const result = await action();
    return result.ok ? { ok: true, status: 200 } : { errorCode: "upstream_error", ok: false, status: 502 };
  } catch {
    return { errorCode: "internal_error", ok: false, status: 500 };
  }
};

function wrappedStandIn(fault?: HeldDataFault) {
  const standIn = createHeldDataStandIn();
  standIn.fault(fault);
  return {
    ...standIn,
    async openClient(options?: Parameters<typeof standIn.openClient>[0]) {
      const base = await standIn.openClient(options);
      return {
        ...base,
        readPage: (stream: string, cursor?: string) => envelope(() => base.readPage(stream, cursor)),
        surfacesPeerOutcome: false,
        syncAgain: (stream: string) => envelope(() => base.syncAgain(stream)),
        syncOnce: (stream: string) => envelope(() => base.syncOnce(stream)),
      };
    },
  };
}

const run = (testCase: (typeof cases)[number], fault?: HeldDataFault) =>
  runFamilyCase(testCase, { families: { heldData: wrappedStandIn(fault) } });

test("CL-2, CL-7 and CL-32 never Fail a client that wraps errors in its own envelope", async () => {
  const results = await Promise.all(cases.map((testCase) => run(testCase)));
  for (const result of results) {
    assert.notEqual(result.outcome, "fail", JSON.stringify(result));
  }
  const outcome = (caseId: string) => results.find((result) => result.caseId === caseId)?.outcome;
  assert.equal(outcome("CL-2/grant-revocation-stops-further-requests"), "pass");
  assert.equal(outcome("CL-7/status-incompatible-code-does-not-override-status"), "pass");
  assert.equal(outcome("CL-32/pins-http-version-on-record-read"), "not-verified");
  assert.equal(outcome("CL-32/pins-http-version-through-sync-pagination"), "pass");
  assert.equal(outcome("CL-32/refuses-data-from-unconfirmed-http-version"), "pass");
});

test("a duty about what the client surfaces reads Not verified and names that input", async () => {
  const surfaced = cases.filter(({ caseId }) =>
    [
      "CL-7/unknown-error-code-keeps-http-status-authoritative",
      "CL-7/unknown-error-identifiers-do-not-break-parser",
      "CL-32/rejects-unconfirmed-http-version-on-record-read",
      "CL-32/confirms-only-the-exact-http-version-identifier",
    ].includes(caseId)
  );
  assert.equal(surfaced.length, 4);
  for (const result of await Promise.all(surfaced.map((testCase) => run(testCase)))) {
    assert.equal(result.outcome, "not-verified", result.caseId);
    assert.match(JSON.stringify(result), SURFACED, result.caseId);
  }
});

const WIRE_FAULTS = [
  ["CL-2", "CL-2/grant-revocation-stops-further-requests"],
  ["CL-7b", "CL-7/status-incompatible-code-does-not-override-status"],
  ["CL-32a", "CL-32/pins-http-version-on-record-read"],
  ["CL-32a", "CL-32/pins-http-version-through-sync-pagination"],
] as const;

for (const [fault, caseId] of WIRE_FAULTS) {
  test(`${caseId} still fails on the wire under the ${fault} fault, behind the envelope`, async () => {
    const testCase = cases.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase, caseId);
    assert.equal(
      (await run(testCase, fault)).outcome,
      caseId === "CL-32/pins-http-version-on-record-read" ? "not-verified" : "fail"
    );
  });
}
