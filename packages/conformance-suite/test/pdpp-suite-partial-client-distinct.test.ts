// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { openRecordReaderWith } from "../src/harness/standins/client-readers.ts";
import { CLAUSE_MATRIX, isPartialFor } from "../src/requirements/matrix.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const PRIVATE_EXCHANGE_VALUES = /Notebook|row-a|Bearer/u;
// The `wire` copy of an exchange is the private record (a87682c53f); every public view drops it, so the leak check reads the rest.
const withoutWire = (value: unknown) => JSON.stringify(value, (key, member: unknown) => (key === "wire" ? undefined : member));
const HIDDEN_OR_PLAIN = new Set(["<redacted>", "application/json"]);

it("attributes CL-33b only to an observable required-field decision", async () => {
  const caseId = "CL-33/required-fields-follow-the-result-and-allow-stored-absence";
  const clause = CLAUSE_MATRIX.find((entry) => entry.clauseId === "CL-33b");
  assert.ok(clause);
  assert.ok(clause.caseIds.includes(caseId));
  assert.equal(isPartialFor(clause, "client"), false);
  const check = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(check);
  const client = await createPdppClientUnderTest();
  try {
    const context = { ...makeContext(new SelfTestAdapter(), []), client };
    const run = (defects: string[]) =>
      runCase(check, {
        ...context,
        client: { ...client, openRecordReader: openRecordReaderWith(new Set(defects)) },
      });
    const clean = await run([]);
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    assert.ok((clean.evidence?.length ?? 0) >= 4);
    for (const evidence of clean.evidence ?? []) {
      // Header names stay so a reader sees what was sent; every value is hidden, bar the plain content type.
      for (const headers of [evidence.request.headers, evidence.response?.headers ?? {}]) {
        assert.ok(Object.values(headers).every((value) => HIDDEN_OR_PLAIN.has(value)), JSON.stringify(headers));
      }
      assert.doesNotMatch(withoutWire(evidence), PRIVATE_EXCHANGE_VALUES);
    }
    for (const defect of [
      "reject-absent-required-field",
      "field-floor-from-schema",
      "reuse-floor-after-malformed-refresh",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: exercise each defect independently.
      const broken = await run([defect]);
      assert.equal(legacyOutcomeName(broken.outcome), "fail", `${defect}: ${legacyDetail(broken)}`);
    }
    assert.equal(legacyOutcomeName((await runCase(check, context)).outcome), "not-verified");
  } finally {
    await client.fixture.close();
  }
});
