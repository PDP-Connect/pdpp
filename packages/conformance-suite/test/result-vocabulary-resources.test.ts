// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import { VIEW_CASES } from "../src/tests/views.ts";

const SEEDED_VIEW = /fixture\/summary/u;

function noDiagnosticWire(): never {
  throw new Error("This diagnostic case must stop before a request is prepared.");
}

function diagnosticContext(adapter: Partial<TargetAdapter>, streams: readonly SeededStream[] = []): CaseContext {
  return {
    adapter: { baseUrl: "http://127.0.0.1:1", issueGrant: noDiagnosticWire, ...adapter } as TargetAdapter,
    path: noDiagnosticWire,
    streams,
    streamWith: () => undefined,
    wellKnownPath: noDiagnosticWire,
  };
}

test("result-vocabulary-review-fixes: an unseeded declared view names the missing fixture", async () => {
  const item = VIEW_CASES.find(({ caseId }) => caseId === "AS-12/view-within-declared-schema");
  assert.ok(item);
  const verdict = await item.run(
    diagnosticContext({
      declaredViews: async () => [{ fields: ["title"], stream: "fixture", view: "summary" }],
    })
  );
  assert.ok(verdict.outcome === "not-run");
  assert.equal(verdict.reason.code, "fixture:seeded-view-streams");
  assert.match(verdict.reason.text, SEEDED_VIEW);
});

test("an inert evidence setup that supplies no grant names the adapter control", async () => {
  const item = RECORD_WIRE_CASES.find(({ caseId }) => caseId === "RS-28/served-evidence-stays-inside-record-envelope");
  assert.ok(item);
  const verdict = await item.run(
    diagnosticContext({ issueGrant: async () => null }, [
      {
        fields: ["id"],
        name: "fixture",
        primaryKey: ["id"],
        recordCount: 1,
        semantics: "mutable_state",
      },
    ])
  );
  assert.ok(verdict.outcome === "not-run");
  assert.equal(verdict.reason.code, "control:issueGrant");
});
