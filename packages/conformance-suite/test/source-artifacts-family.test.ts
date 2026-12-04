// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SourceArtifactFault } from "../src/harness/families/source-artifacts.ts";
import { SOURCE_ARTIFACT_ALSO_FAILS, SOURCE_ARTIFACT_FAULTS } from "../src/harness/families/source-artifacts.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { cleanSourceDeclaration, createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { SOURCE_SIGNED_STATEMENT_DUTIES } from "../src/source/family-statements.ts";

type Json = Record<string, any>;
const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const casesFor = (id: string) => SOURCE_ARTIFACT_CASES.filter((item) => item.requirements[0].id === id);
const runAll = (declaration: unknown) =>
  Promise.all(
    SOURCE_ARTIFACT_CASES.map((item) =>
      runFamilyCase(item, { families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration } } })
    )
  );
const runOne = async (id: string, declaration: unknown) =>
  (await runAll(declaration)).find((result) => result.caseId.startsWith(`${id}/`))!;

test("every source artifact requirement cites its verbatim Core duty", () => {
  assert.deepEqual(
    SOURCE_ARTIFACT_CASES.flatMap(({ requirements }) =>
      requirements.flatMap((record) => requirementRecordProblems(spec, record))
    ),
    []
  );
});

test("each fault id has exactly one case and each case has a fault", () => {
  assert.deepEqual(
    SOURCE_ARTIFACT_CASES.map(({ requirements }) => requirements[0].id).sort(),
    [...SOURCE_ARTIFACT_FAULTS].sort()
  );
});

for (const fault of SOURCE_ARTIFACT_FAULTS) {
  test(`${fault} is calibrated against the clean declaration and its isolated fault`, async () => {
    const fixture = createSourceArtifactStandIn();
    const run = () =>
      Promise.all(SOURCE_ARTIFACT_CASES.map((item) => runFamilyCase(item, { families: { sourceArtifacts: fixture } })));
    assert.ok((await run()).every((result) => result.outcome === "pass"));
    fixture.fault(fault);
    const results = await run();
    const expected = [fault, ...(SOURCE_ARTIFACT_ALSO_FAILS[fault] ?? [])];
    assert.deepEqual(
      results
        .filter((result) => result.outcome === "fail")
        .map((result) => result.caseId)
        .sort(),
      expected.flatMap((id) => casesFor(id).map((item) => item.caseId)).sort()
    );
    assert.ok(results.every((result) => result.outcome !== "not-verified"));
  });
}

// Other ways to break the same clause, proving the oracle reads the clause and not one fixture edit.
const alternates: Readonly<Partial<Record<SourceArtifactFault, readonly ((d: Json) => void)[]>>> = {
  "4.6-3": [
    (d) => {
      d.streams[0].schema.properties.id.type = ["string", "null"];
    },
    (d) => {
      delete d.streams[0].schema.properties.id.type;
    },
  ],
  "4.6-4": [
    (d) => {
      delete d.streams[0].schema.required;
    },
  ],
  "5.3-3": [
    (d) => {
      d.streams[0].primary_key = ["absent"];
    },
  ],
  "5.R798-1": [
    (d) => {
      d.streams[0].schema.$schema = "https://json-schema.org/draft/2019-09/schema";
    },
  ],
  "5.R798-3": [
    (d) => {
      d.streams[0].schema.$defs.tag = { $dynamicRef: "meta" };
    },
    (d) => {
      d.streams[0].schema.properties.tags.items.$ref = "tag";
    },
  ],
  "5.R798-4": [
    (d) => {
      d.streams[0].schema.$defs.tag = { $dynamicRef: "http://example.com/dyn" };
    },
  ],
  "5.3-2": [
    (d) => {
      d.display.default_language = undefined;
    },
    (d) => {
      d.streams[0].display = { label: { en: "A" } };
      delete d.display.default_language;
      d.display.name = "plain";
      delete d.selection_presets;
      delete d.streams[0].description;
    },
  ],
  "5.3-5": [
    (d) => {
      delete d.streams[0].schema.properties.updated_at.format;
    },
    (d) => {
      d.streams[0].consent_time_field = ["updated_at"];
    },
  ],
  "5.4-1": [
    (d) => {
      d.streams[1].display = ["Notes"];
    },
  ],
  "5.4-4-sd": [
    (d) => {
      d.streams[0].display.fields = { "nested.field": { label: "x" } };
    },
  ],
  "5.5-1": [
    (d) => {
      d.display.name = { en: "A", "en-": "B" };
    },
    (d) => {
      d.streams[0].display.label.x = "bad";
      d.streams[0].display.label["en-US-US-US"] = "dup variant";
    },
  ],
  "5.5-2": [
    (d) => {
      d.display.name = { "es-mx": "A", "es-MX": "B", en: "C" };
    },
  ],
  "5.5-3": [
    (d) => {
      d.display.name = {};
    },
    (d) => {
      d.display.name.es = 3;
    },
  ],
  "5.5-6": [
    (d) => {
      d.display.default_language = "fr";
    },
    (d) => {
      delete d.display.name.en;
    },
  ],
  "5.L856-1": [
    (d) => {
      d.display.name = { en: "A", "fr-CA": "B" };
    },
  ],
  "5.R875-1": [
    (d) => {
      delete d.streams[0].schema.properties.updated_at.format;
    },
    (d) => {
      d.streams[0].schema.properties.updated_at.format = "time";
    },
    (d) => {
      d.streams[0].schema.properties.updated_at.type = ["integer", "null"];
    },
  ],
  "5.R875-2": [
    (d) => {
      d.streams[0].schema.properties.updated_at.type = ["integer", "null"];
    },
  ],
  "5.8-1": [
    (d) => {
      d.streams[0].views = [{ label: "no id", fields: ["id"] }];
    },
    (d) => {
      d.streams[0].views[0].fields = "id";
    },
  ],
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
  const bare = cleanSourceDeclaration();
  delete bare.display;
  delete bare.selection_presets;
  bare.streams = [{ ...bare.streams[1], display: undefined }];
  delete bare.streams[0].display;
  const bareResults = await runAll(bare);
  for (const [index, result] of bareResults.entries()) {
    const [requirement] = SOURCE_ARTIFACT_CASES[index]!.requirements;
    if (requirement.trigger.kind !== "unconditional") {
      assert.equal(result.outcome, "not-applicable", requirement.id);
      assert.ok(
        result.outcome === "not-applicable" &&
          result.condition.condition === requirement.trigger.condition &&
          result.evidence.length > 0
      );
    }
  }
  for (const [index, result] of results.entries()) {
    const [requirement] = SOURCE_ARTIFACT_CASES[index]!.requirements;
    if (requirement.trigger.kind === "unconditional") {
      assert.notEqual(result.outcome, "not-applicable", requirement.id);
    } else if (["5.R798-1", "5.R798-3"].includes(requirement.id)) {
      assert.equal(result.outcome, "not-applicable", requirement.id);
      assert.ok(
        result.outcome === "not-applicable" &&
          result.condition.coreLine === requirement.trigger.coreLine &&
          result.evidence.length > 0
      );
    }
  }
});

test("a non-object declaration is not verified for every check", async () => {
  for (const declaration of [null, "text", [], undefined]) {
    assert.ok((await runAll(declaration)).every((result) => result.outcome === "not-verified"));
  }
});

test("signed-statement duties cite verbatim Core, are never checks and say why", () => {
  assert.ok(SOURCE_SIGNED_STATEMENT_DUTIES.length > 0);
  const ids = SOURCE_SIGNED_STATEMENT_DUTIES.map(({ requirement }) => requirement.id);
  assert.equal(new Set(ids).size, ids.length);
  const checked = new Set(SOURCE_ARTIFACT_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  for (const { requirement, why } of SOURCE_SIGNED_STATEMENT_DUTIES) {
    assert.equal(requirement.evidenceMethod, "signed-statement");
    assert.equal(checked.has(requirement.id), false, requirement.id);
    assert.ok(why.length > 20, requirement.id);
    assert.deepEqual(requirementRecordProblems(spec, requirement), []);
  }
});

test("signed-statement duties are exactly the inventory's signed-statement records of the external actors", () => {
  const external = CORE_RECORDS.filter(
    ({ role, evidenceMethod }) =>
      evidenceMethod === "signed-statement" && !["authorization-server", "resource-server", "client"].includes(role)
  );
  assert.deepEqual(
    SOURCE_SIGNED_STATEMENT_DUTIES.map(({ requirement }) => requirement.id).sort(),
    external.map(({ id }) => id).sort()
  );
  for (const { requirement } of SOURCE_SIGNED_STATEMENT_DUTIES) {
    assert.equal(requirement, requirementRecord(requirement.id));
  }
});
