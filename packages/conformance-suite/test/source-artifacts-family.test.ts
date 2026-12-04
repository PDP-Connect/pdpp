// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SOURCE_ARTIFACT_ALSO_FAILS, SOURCE_ARTIFACT_FAULTS, type SourceArtifactFault } from "../src/harness/families/source-artifacts.ts";
import { cleanSourceDeclaration, createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";

type Json = Record<string, any>;
const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const casesFor = (id: string) => SOURCE_ARTIFACT_CASES.filter((item) => item.requirement.id === id);
const runAll = (declaration: unknown) =>
  Promise.all(SOURCE_ARTIFACT_CASES.map((item) => runFamilyCase(item, { families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration } } })));
const runOne = async (id: string, declaration: unknown) => (await runAll(declaration)).find((result) => result.caseId.startsWith(`${id}/`))!;

test("every source artifact requirement cites its verbatim Core duty", () => {
  assert.deepEqual(SOURCE_ARTIFACT_CASES.flatMap(({ requirement }) => requirementRecordProblems(spec, requirement)), []);
});

test("each fault id has exactly one case and each case has a fault", () => {
  assert.deepEqual(SOURCE_ARTIFACT_CASES.map(({ requirement }) => requirement.id), [...SOURCE_ARTIFACT_FAULTS]);
});

for (const fault of SOURCE_ARTIFACT_FAULTS) {
  test(`${fault} is calibrated against the clean declaration and its isolated fault`, async () => {
    const fixture = createSourceArtifactStandIn();
    const run = () => Promise.all(SOURCE_ARTIFACT_CASES.map((item) => runFamilyCase(item, { families: { sourceArtifacts: fixture } })));
    assert.ok((await run()).every((result) => result.outcome === "pass"));
    fixture.fault(fault);
    const results = await run();
    const expected = [fault, ...(SOURCE_ARTIFACT_ALSO_FAILS[fault] ?? [])];
    assert.deepEqual(
      results.filter((result) => result.outcome === "fail").map((result) => result.caseId).sort(),
      expected.flatMap((id) => casesFor(id).map((item) => item.caseId)).sort());
    assert.ok(results.every((result) => result.outcome !== "not-verified"));
  });
}

// Other ways to break the same clause, proving the oracle reads the clause and not one fixture edit.
const alternates: Readonly<Partial<Record<SourceArtifactFault, readonly ((d: Json) => void)[]>>> = {
  "4.6-3": [(d) => { d.streams[0].schema.properties.id.type = ["string", "null"]; }, (d) => { delete d.streams[0].schema.properties.id.type; }],
  "4.6-4": [(d) => { delete d.streams[0].schema.required; }],
  "5.3-3": [(d) => { d.streams[0].primary_key = ["absent"]; }],
  "5.3-8": [(d) => { d.streams[0].schema.$schema = "https://json-schema.org/draft/2019-09/schema"; }],
  "5.L798-1": [(d) => { d.streams[0].schema.$defs.tag = { $dynamicRef: "meta" }; }, (d) => { d.streams[0].schema.properties.tags.items.$ref = "tag"; }],
  "5.L798-2": [(d) => { d.streams[0].schema.$defs.tag = { $dynamicRef: "http://example.com/dyn" }; }],
};

for (const [fault, edits] of Object.entries(alternates) as [SourceArtifactFault, readonly ((d: Json) => void)[]][]) {
  test(`${fault} fails on other violations of the same clause`, async () => {
    for (const edit of edits) {
      const declaration = cleanSourceDeclaration();
      edit(declaration);
      assert.equal((await runOne(fault, declaration)).outcome, "fail");
    }
  });
}

test("an unrelated declaration shape error does not hide a violation", async () => {
  for (const fault of SOURCE_ARTIFACT_FAULTS) {
    const fixture = createSourceArtifactStandIn();
    fixture.fault(fault);
    const declaration = { ...(fixture.declaration as Json), protocol_version: 123, publisher: "nope", display: 7 };
    assert.equal((await runOne(fault, declaration)).outcome, "fail", fault);
  }
});

test("a violation in one stream is not hidden by a malformed other stream", async () => {
  const declaration = cleanSourceDeclaration();
  declaration.streams[0].cursor_field = "missing";
  declaration.streams.unshift("not a stream");
  assert.equal((await runOne("5.3-3", declaration)).outcome, "fail");
  declaration.streams[1].cursor_field = "updated_at";
  assert.equal((await runOne("5.3-3", declaration)).outcome, "not-verified");
});

test("a clause whose members are absent is not applicable with its Core condition, and an unconditional clause never is", async () => {
  const declaration = cleanSourceDeclaration();
  delete declaration.streams[0].schema.$schema;
  delete declaration.streams[0].schema.properties.tags;
  delete declaration.streams[0].schema.$defs;
  const results = await runAll(declaration);
  for (const [index, result] of results.entries()) {
    const { requirement } = SOURCE_ARTIFACT_CASES[index]!;
    if (requirement.trigger.kind === "unconditional") {
      assert.notEqual(result.outcome, "not-applicable", requirement.id);
    } else if (["5.3-8", "5.L798-1"].includes(requirement.id)) {
      assert.equal(result.outcome, "not-applicable", requirement.id);
      assert.ok(result.outcome === "not-applicable" && result.condition.coreLine === requirement.trigger.coreLine && result.evidence.length > 0);
    }
  }
});

test("a non-object declaration is not verified for every check", async () => {
  for (const declaration of [null, "text", [], undefined]) {
    assert.ok((await runAll(declaration)).every((result) => result.outcome === "not-verified"));
  }
});
