// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { SOURCE_ARTIFACT_FAULTS } from "../src/harness/families/source-artifacts.ts";
import { createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";

test("every source artifact requirement cites its verbatim Core duty", () => {
  const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
  assert.deepEqual(SOURCE_ARTIFACT_CASES.flatMap(({ requirement }) => requirementRecordProblems(spec, requirement)), []);
});

test("an unrelated declaration shape error does not hide key violations", async () => {
  const fixture = createSourceArtifactStandIn();
  fixture.fault("4.6-3");
  const declaration = { ...(fixture.declaration as object), protocol_version: 123 };
  const result = await runFamilyCase(SOURCE_ARTIFACT_CASES[0]!, { families: { sourceArtifacts: { ...fixture, declaration } } });
  assert.equal(result.outcome, "fail");
});

for (const fault of SOURCE_ARTIFACT_FAULTS) {
  test(`${fault} is calibrated against the clean declaration and its isolated fault`, async () => {
    const fixture = createSourceArtifactStandIn();
    const run = () => Promise.all(SOURCE_ARTIFACT_CASES.map((item) => runFamilyCase(item, { families: { sourceArtifacts: fixture } })));
    assert.ok((await run()).every((result) => result.outcome === "pass"));
    fixture.fault(fault);
    const results = await run();
    assert.deepEqual(results.filter((result) => result.outcome === "fail").map((result) => result.caseId),
      SOURCE_ARTIFACT_CASES.filter((item) => item.requirement.id === fault).map((item) => item.caseId));
    assert.ok(results.every((result) => result.outcome === "pass" || result.outcome === "fail"));
  });
}
