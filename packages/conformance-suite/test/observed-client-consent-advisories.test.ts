// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { DATA_ACCESS } from "../src/harness/client-selection.ts";
import { FIXTURE_AS_PATHS } from "../src/harness/evidence-routes.ts";
import { OBSERVED_CLIENT_CONSENT_CASES } from "../src/tests/observed-client-consent.ts";

const appendixPurpose = "https://pdpp.dev/purpose/research";
const training = "https://pdpp.dev/processing/ai_training";

async function judge(id: string, detail: Record<string, unknown>, responseStatus = 200) {
  const testCase = OBSERVED_CLIENT_CONSENT_CASES.find(({ caseId }) => caseId.startsWith(`${id}/`));
  assert.ok(testCase);
  const input = {
    observedSelectionExchanges: [
      {
        origin: "synthetic-fixture",
        request: {
          method: "POST",
          path: FIXTURE_AS_PATHS.par,
          responseStatus,
          rawBody: new URLSearchParams({
            authorization_details: JSON.stringify([{ type: DATA_ACCESS, ...detail }]),
          }).toString(),
        },
      },
    ],
  } as unknown as Parameters<typeof testCase.run>[0];
  const result = await testCase.run(input);
  if (!("outcome" in result)) {
    throw new Error(`${id} returned per-record outcomes`);
  }
  return result;
}

test("Appendix A description is a recommendation except where AI training makes it mandatory", async () => {
  const id = "6.L1091-1";
  const selection = { purpose_code: appendixPurpose };
  for (const detail of [selection, { ...selection, purpose_description: "   " }]) {
    const result = await judge(id, detail);
    assert.equal(result.outcome, "pass");
    assert.match(JSON.stringify(result), /permissibly omitted the recommended/u);
    assert.doesNotMatch(JSON.stringify(result), /included a nonblank/u);
  }
  const described = await judge(id, { ...selection, purpose_description: "Evaluate the study results." });
  assert.equal(described.outcome, "pass");
  assert.match(JSON.stringify(described), /included a nonblank/u);
  const trainingSelection = { ...selection, processing_permissions: [training] };
  assert.equal((await judge(id, trainingSelection)).outcome, "fail");
  assert.equal((await judge("6.6-4", trainingSelection)).outcome, "fail");
  assert.equal((await judge(id, selection, 429)).outcome, "not-run");
});

test("an exact duplicate of a machine-readable constraint is advisory, not failure or pass", async () => {
  const id = "6.R1057-2";
  const selection = { retention: { max_duration: "P30D", on_expiry: "delete" } };
  assert.equal((await judge(id, selection)).outcome, "pass");
  const result = await judge(id, {
    ...selection,
    client_claims: { commitments: ["Deleted within 30 days."] },
  });
  assert.equal(result.outcome, "not-run");
  assert.match(JSON.stringify(result), /Core 1057 recommends/u);
});
