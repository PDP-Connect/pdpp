// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetDeclarations } from "../src/requirements/declared-outcomes.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const CASE_ID = "AS-48a/authorization-family-retrieval-policy-audit";
const IDS = ["AS-48a", "AS-48b", "AS-48c", "AS-48d", "5.R942-1", "5.R942-2", "5.R942-3a", "5.R942-3b", "5.R944-1", "5.R944-2"];
const CONDITIONS: Record<string, { coreLine: number; condition: string }> = {
  "5.R942-3a": { coreLine: 942, condition: "a declaration that requires automatic retrieval of a remote schema" },
  "5.R942-3b": { coreLine: 942, condition: "when any check fails" },
  "5.R944-1": { coreLine: 944, condition: "immediately before each connection attempt, including each redirect hop" },
  "5.R944-2": { coreLine: 944, condition: "immediately before each connection attempt, including each redirect hop" },
};
const retrieving = { coreLine: 942, condition: "When retrieving a declaration" };
const evidence = [{ source: "Core 942", observation: "Retrieval is not offered." }] as const;
const declared = (ids: readonly string[]): TargetDeclarations => ({
  inapplicable: ids.map((recordId) => ({ recordId, condition: CONDITIONS[recordId] ?? retrieving, evidence })),
});

const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);

// A pointer named by URL at an address the run listens on: the product refused each request and never connected.
const probe = (fetches: number) => ({
  declarations: {
    pointerProbe: () =>
      Promise.resolve({
        controlHits: 1,
        fetches,
        requests: [
          { carrier: "declaration submission body", method: "POST", path: "/par", status: 400, answer: "invalid_request" },
        ],
        url: "https://127.0.0.1:9/declaration.json",
      }),
  },
});

test("a target that declares no declaration retrieval is Not applicable on every retrieval record beside a measured refusal", async () => {
  assert.ok(testCase);
  // Since d5d90bb1ef the sourced declaration alone selects nothing: with no measurement the case stops.
  await assert.rejects(testCase.run({} as never, { declarations: declared(IDS) } as never));
  const result = await testCase.run(probe(0) as never, { declarations: declared(IDS) } as never);
  assert.ok("byRecord" in result);
  assert.deepEqual(Object.keys(result.byRecord).sort(), [...IDS].sort());
  for (const outcome of Object.values(result.byRecord)) {
    assert.equal(outcome.outcome, "not-applicable");
    assert.equal(outcome.evidence?.[0]?.source, "Run measurement: declaration named by URL");
  }
  // A product that connects to the pointer is not excused by its declaration.
  const fetched = await testCase.run(probe(1) as never, { declarations: declared(IDS) } as never);
  assert.ok("byRecord" in fetched);
  for (const outcome of Object.values(fetched.byRecord)) {
    assert.equal(outcome.outcome, "not-run");
  }
});

test("one record without a standing declaration, or a retrieval control the target exposes, is still audited", async () => {
  assert.ok(testCase);
  const fetched: string[] = [];
  const exposed = {
    declarations: {
      fetch: async (mode: string) => {
        fetched.push(mode);
        return undefined;
      },
    },
  };
  // The audit needs the declarations control, so a target without one stops the case; it is not excused.
  await assert.rejects(testCase.run({} as never, { declarations: declared(IDS.slice(1)) } as never));
  await assert.rejects(testCase.run({} as never, {} as never));
  // A target that exposes a retrieval control is observed whatever it declares.
  await assert.rejects(testCase.run(exposed as never, { declarations: declared(IDS) } as never));
  assert.deepEqual(fetched, ["accepted-pointer"]);
});
