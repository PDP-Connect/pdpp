// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-29 on a co-located target: when the kit declares the local-equivalent introspection route, the case takes its
// four captures through it instead of stopping at the separated gate; a co-located target with no such route still
// stops with the same reason as before.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { pass } from "../src/harness/runner.ts";
import { SEPARATED_INTROSPECTION_CASES, separatedCase } from "../src/tests/separated-introspection.ts";

const colocated = {
  capabilities: { separatedDeployment: false },
  applicability: {
    topology: {
      state: "co-located",
      evidence: [
        {
          kind: "verified-metadata",
          source: "fixture metadata",
          observedState: "co-located",
          sha256: "0".repeat(64),
        },
      ],
    },
  },
} as unknown as TargetAdapter;

const context = (adapter: TargetAdapter) =>
  ({ adapter }) as Parameters<(typeof SEPARATED_INTROSPECTION_CASES)[number]["run"]>[0];

test("declared co-location with a local route runs the local judgment", async () => {
  let ran = false;
  const gateCase = separatedCase(
    { requirementId: "AS-29" },
    "gate-fixture",
    "fixture",
    () => {
      throw new Error("the separated fixture must not be judged on a declared co-located target");
    },
    undefined,
    async () => {
      ran = true;
      return pass();
    }
  );
  const verdict = await gateCase.run(context(colocated));
  assert.equal(ran, true);
  assert.equal(verdict.outcome, "pass");
});

test("declared co-location without a local route still stops with the same reason", async () => {
  const gateCase = separatedCase({ requirementId: "AS-29" }, "gate-fixture", "fixture", () => pass());
  const verdict = await gateCase.run(context(colocated));
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /local-equivalent-capture/u);
});

test("AS-29 itself takes the local route and judges the four captures", async () => {
  const as29 = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) => caseId.startsWith("AS-29/"));
  assert.ok(as29);
  const adapter = {
    ...colocated,
    families: {
      resources: {
        introspection: { localEquivalent: true, pairwiseCaptures: async () => ({}) },
      },
    },
  } as unknown as TargetAdapter;
  const verdict = await as29.run(context(adapter));
  // No captures were supplied, so the shared judge stops naming them: the local route ran, the gate did not stop it.
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /separated-client-source-grants/u);
  // The stop names every missing capture, so a live round shows which input the kit could not arrange.
  assert.match(JSON.stringify(verdict), /missing capture\(s\): client, repeatedClient, otherClient, otherSource/u);
});
