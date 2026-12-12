// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SourceArtifactFault } from "../src/harness/families/source-artifacts.ts";
import { SOURCE_ARTIFACT_ALSO_FAILS, SOURCE_ARTIFACT_FAULTS } from "../src/harness/families/source-artifacts.ts";
import { cleanSourceDeclaration, createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { SOURCE_SIGNED_STATEMENT_DUTIES } from "../src/source/family-statements.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

// biome-ignore lint/suspicious/noExplicitAny: faults edit arbitrary nested members of a declaration under test.
type Json = Record<string, any>;
const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const casesFor = (id: string) => SOURCE_ARTIFACT_CASES.filter((item) => item.requirements[0].id === id);
const runAll = (declaration: unknown) =>
  Promise.all(
    SOURCE_ARTIFACT_CASES.map((item) =>
      runLegacyFamilyCase(item, { families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration } } })
    )
  );
const runOne = async (id: string, declaration: unknown) => {
  const found = (await runAll(declaration)).find((result) => result.caseId.startsWith(`${id}/`));
  if (found === undefined) {
    throw new Error(`No case result for ${id}.`);
  }
  return found;
};
const caseAt = (index: number) => {
  const item = SOURCE_ARTIFACT_CASES[index];
  if (item === undefined) {
    throw new Error(`No source artifact case at ${index}.`);
  }
  return item;
};
const byDefaultOrder = (a: string, b: string) => Number(a > b) - Number(a < b);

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
    [...SOURCE_ARTIFACT_FAULTS].sort(byDefaultOrder)
  );
});

const OPTIONAL_SHAPE_FAULTS: ReadonlySet<SourceArtifactFault> = new Set(["5.4-1", "5.R875-2", "5.8-1"]);
const shapeFaultOutcome = (fault: SourceArtifactFault) => (OPTIONAL_SHAPE_FAULTS.has(fault) ? "not-verified" : "fail");

for (const fault of SOURCE_ARTIFACT_FAULTS) {
  test(`${fault} is calibrated against the clean declaration and its isolated fault`, async () => {
    const fixture = createSourceArtifactStandIn();
    const run = () =>
      Promise.all(
        SOURCE_ARTIFACT_CASES.map((item) => runLegacyFamilyCase(item, { families: { sourceArtifacts: fixture } }))
      );
    assert.ok((await run()).every((result) => result.outcome === "pass"));
    fixture.fault(fault);
    const results = await run();
    const expected = [
      ...(OPTIONAL_SHAPE_FAULTS.has(fault) ? [] : [fault]),
      ...(SOURCE_ARTIFACT_ALSO_FAILS[fault] ?? []),
    ];
    assert.deepEqual(
      results
        .filter((result) => result.outcome === "fail")
        .map((result) => result.caseId)
        .sort(),
      expected.flatMap((id) => casesFor(id).map((item) => item.caseId)).sort()
    );
    assert.deepEqual(
      results.filter((result) => result.outcome === "not-verified").map((result) => result.caseId),
      OPTIONAL_SHAPE_FAULTS.has(fault) ? casesFor(fault).map((item) => item.caseId) : []
    );
  });
}

// Other ways to break the same clause, proving the oracle reads the clause and not one fixture edit.
const alternates: Readonly<Partial<Record<SourceArtifactFault, readonly ((d: Json) => void)[]>>> = {
  "4.6-3": [
    (d) => {
      d.streams[0].schema.properties.id.type = ["string", "null"];
    },
    (d) => {
      Reflect.deleteProperty(d.streams[0].schema.properties.id, "type");
    },
  ],
  "4.6-4": [
    (d) => {
      Reflect.deleteProperty(d.streams[0].schema, "required");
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
      Reflect.deleteProperty(d.display, "default_language");
      d.display.name = "plain";
      Reflect.deleteProperty(d, "selection_presets");
      Reflect.deleteProperty(d.streams[0], "description");
    },
  ],
  "5.3-5": [
    (d) => {
      Reflect.deleteProperty(d.streams[0].schema.properties.updated_at, "format");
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
      d.streams[0].display.label["en-US-US-US"] = "repeated region subtag";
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
      Reflect.deleteProperty(d.display.name, "en");
    },
  ],
  "5.L856-1": [
    (d) => {
      d.display.name = { en: "A", "fr-CA": "B" };
    },
  ],
  "5.R875-1": [
    (d) => {
      Reflect.deleteProperty(d.streams[0].schema.properties.updated_at, "format");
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
  test(`${fault} gives the same disposition on alternate malformed shapes`, async () => {
    for (const edit of edits) {
      const declaration = cleanSourceDeclaration();
      edit(declaration);
      // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
      assert.equal((await runOne(fault, declaration)).outcome, shapeFaultOutcome(fault));
    }
  });
}

test("an unrelated declaration shape error does not hide a violation", async () => {
  for (const fault of SOURCE_ARTIFACT_FAULTS) {
    const fixture = createSourceArtifactStandIn();
    fixture.fault(fault);
    const declaration = { ...(fixture.declaration as Json), protocol_version: 123, publisher: "nope", display: 7 };
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
    assert.equal((await runOne(fault, declaration)).outcome, shapeFaultOutcome(fault), fault);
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
  Reflect.deleteProperty(declaration.streams[0].schema, "$schema");
  Reflect.deleteProperty(declaration.streams[0].schema.properties, "tags");
  Reflect.deleteProperty(declaration.streams[0].schema, "$defs");
  const results = await runAll(declaration);
  const bare = cleanSourceDeclaration();
  Reflect.deleteProperty(bare, "display");
  Reflect.deleteProperty(bare, "selection_presets");
  bare.streams = [{ ...bare.streams[1], display: undefined }];
  Reflect.deleteProperty(bare.streams[0], "display");
  const bareResults = await runAll(bare);
  for (const [index, result] of bareResults.entries()) {
    const [requirement] = caseAt(index).requirements;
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
    const [requirement] = caseAt(index).requirements;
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
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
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

const failing = async (declaration: unknown) =>
  (await runAll(declaration))
    .filter((result) => result.outcome === "fail")
    .map((result) => result.caseId.split("/")[0]);

test("a remote reference is found whether it names a scheme, is network-relative or sits under a remote base", async () => {
  const remote: readonly ((d: Json) => void)[] = [
    (d) => {
      d.streams[0].schema.properties.tags.items.$ref = "//example.com/tag.json";
    },
    (d) => {
      d.streams[0].schema.$id = "https://example.com/base.json";
      d.streams[0].schema.properties.tags.items.$ref = "tag.json";
    },
    (d) => {
      d.streams[0].schema.properties.tags.items.$id = "//example.com/inner.json";
      d.streams[0].schema.properties.tags.items.$ref = "tag.json";
    },
  ];
  for (const edit of remote) {
    const declaration = cleanSourceDeclaration();
    edit(declaration);
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
    assert.equal((await runOne("5.R798-4", declaration)).outcome, "fail");
  }
  // A local fragment under a remote $id names a part of the same document: nothing is fetched.
  const local = cleanSourceDeclaration();
  local.streams[0].schema.$id = "https://example.com/base.json";
  assert.equal((await runOne("5.R798-4", local)).outcome, "pass");
  assert.equal((await runOne("5.R798-3", local)).outcome, "pass");
});

test("only schema keywords at schema positions count as references", async () => {
  const declaration = cleanSourceDeclaration();
  const { schema } = declaration.streams[0];
  schema.default = { $ref: "https://example.com/not-a-schema" };
  schema.examples = [{ $dynamicRef: "other.json" }];
  schema.properties.id.const = { $ref: "https://example.com/also-data" };
  schema.properties.id.enum = [{ $ref: "//example.com/data" }];
  schema["x-note"] = { $ref: "https://example.com/annotation" };
  schema.properties.$ref = { type: "string" };
  assert.deepEqual(await failing(declaration), []);
  // The same text at a schema position is a reference and is judged.
  schema.properties.tags.items = { $ref: "https://example.com/tag.json" };
  assert.deepEqual((await failing(declaration)).sort(), ["5.R798-3", "5.R798-4"]);
});

test("a bare format with no declared string type does not satisfy the consent time field rule", async () => {
  for (const type of [undefined, ["null"], ["string", "integer"]] as const) {
    const declaration = cleanSourceDeclaration();
    const field = declaration.streams[0].schema.properties.updated_at;
    if (type === undefined) {
      Reflect.deleteProperty(field, "type");
    } else {
      field.type = type;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
    assert.equal((await runOne("5.R875-1", declaration)).outcome, "fail", JSON.stringify(type));
  }
  const dateOnly = cleanSourceDeclaration();
  dateOnly.streams[0].schema.properties.updated_at = { type: "string", format: "date" };
  assert.equal((await runOne("5.R875-1", dateOnly)).outcome, "pass");
});

test("a consent time field whose only allowed values lack an RFC 3339 offset fails the field type rule", async () => {
  const offsetless = [
    { const: "2026-01-01T12:00:00" },
    { enum: ["2026-01-01T12:00:00Z", "2026-01-01T12:00:00"] },
    { examples: ["2026-01-01T12:00:00"] },
  ];
  for (const extra of offsetless) {
    const declaration = cleanSourceDeclaration();
    declaration.streams[0].schema.properties.updated_at = { type: "string", format: "date-time", ...extra };
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration, and assertions must report in fault order.
    assert.equal((await runOne("5.R875-1", declaration)).outcome, "fail", JSON.stringify(extra));
  }
  const valid = cleanSourceDeclaration();
  valid.streams[0].schema.properties.updated_at = {
    type: ["string", "null"],
    format: "date-time",
    enum: ["2026-01-01T12:00:00Z", "2026-01-01T12:00:00+02:00", null],
    examples: ["2026-01-01T12:00:00.5-07:00"],
  };
  assert.equal((await runOne("5.R875-1", valid)).outcome, "pass");
  const dateConst = cleanSourceDeclaration();
  dateConst.streams[0].schema.properties.updated_at = { type: "string", format: "date", const: "2026-01-01" };
  assert.equal((await runOne("5.R875-1", dateConst)).outcome, "pass");
});

test("a default language that is present passes the presence duty without being shown valid", async () => {
  const declaration = cleanSourceDeclaration();
  declaration.display.default_language = "not a tag!";
  assert.equal((await runOne("5.3-2", declaration)).outcome, "pass");
  assert.equal((await runOne("5.5-6", declaration)).outcome, "fail");
});

// Judged from display members alone, so a missing stream list does not make them unreadable.
const LANGUAGE_ONLY = new Set(["5.3-2", "5.5-1", "5.5-2", "5.5-3", "5.L856-1", "5.5-6"]);

test("an empty stream list or an unreadable declaration is Not verified, never a pass or Not applicable", async () => {
  for (const streams of [[], undefined, "items"]) {
    const declaration = cleanSourceDeclaration();
    declaration.streams = streams;
    const stream = new Set(
      SOURCE_ARTIFACT_CASES.filter((item) => !LANGUAGE_ONLY.has(item.requirements[0].id)).map((item) => item.caseId)
    );
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
    for (const result of (await runAll(declaration)).filter((item) => stream.has(item.caseId))) {
      assert.equal(result.outcome, "not-verified", result.caseId);
    }
  }
  // An unconditional record is never Not applicable, even if its oracle reports nothing to judge.
  for (const item of SOURCE_ARTIFACT_CASES) {
    const [requirement] = item.requirements;
    if (requirement.trigger.kind === "unconditional") {
      // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
      const result = await runLegacyFamilyCase(item, {
        families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration: { streams: [] } } },
      });
      assert.equal(result.outcome, "not-verified", requirement.id);
    }
  }
});

// Related observations over the same Core text. The permission for a nullable schema is not a
// failing duty: its malformed example only fails the mandatory non-null type check.
const COUPLINGS: readonly {
  fault: SourceArtifactFault;
  alsoFails: SourceArtifactFault;
  coreLine: number;
  why: string;
}[] = [
  {
    fault: "5.R798-4",
    alsoFails: "5.R798-3",
    coreLine: 798,
    why: "A remote reference is by definition not a local fragment reference.",
  },
  {
    fault: "5.3-2",
    alsoFails: "5.5-6",
    coreLine: 858,
    why: "The 5.5-6 sentence itself requires `display.default_language` to be present.",
  },
  {
    fault: "5.R875-2",
    alsoFails: "5.R875-1",
    coreLine: 875,
    why: "A null form that adds a non-string type makes the field's non-null values not strings.",
  },
  {
    fault: "5.3-5",
    alsoFails: "5.R875-1",
    coreLine: 875,
    why: "A consent time field that names no declared field has no schema declaring a date format.",
  },
];

test("every coupled fault is named here with its Core line, and the recorded couplings are exactly these", async () => {
  const recorded = Object.entries(SOURCE_ARTIFACT_ALSO_FAILS).flatMap(([fault, others]) =>
    (others ?? []).map((alsoFails) => `${fault}>${alsoFails}`)
  );
  assert.deepEqual(recorded.sort(), COUPLINGS.map(({ fault, alsoFails }) => `${fault}>${alsoFails}`).sort());
  for (const { fault, alsoFails, coreLine, why } of COUPLINGS) {
    assert.ok(why.length > 20);
    assert.ok(spec.split("\n")[coreLine - 1]?.length, `Core line ${coreLine} exists`);
    assert.ok(
      [fault, alsoFails].some((id) => requirementRecord(id).coreLine === coreLine),
      `${fault} cites ${coreLine}`
    );
    const fixture = createSourceArtifactStandIn();
    fixture.fault(fault);
    assert.deepEqual(
      // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
      (await failing(fixture.declaration)).sort(),
      (OPTIONAL_SHAPE_FAULTS.has(fault) ? [alsoFails] : [fault, alsoFails]).sort(byDefaultOrder),
      `${fault} is the coupled fault`
    );
  }
});

test("a fault of the dependent duty alone leaves its partner passing", async () => {
  const cases: readonly [string, (d: Json) => void][] = [
    [
      "5.R798-3",
      (d) => {
        d.streams[0].schema.properties.tags.items.$ref = "other.json#/$defs/tag";
      },
    ],
    [
      "5.5-6",
      (d) => {
        d.display.name = { es: "Ejemplo" };
      },
    ],
    [
      "5.R875-1",
      (d) => {
        d.streams[0].schema.properties.updated_at.type = "integer";
      },
    ],
  ];
  for (const [id, edit] of cases) {
    const declaration = cleanSourceDeclaration();
    edit(declaration);
    // biome-ignore lint/performance/noAwaitInLoops: each iteration builds and judges one declaration or stand-in, and assertions must report in fault order.
    assert.deepEqual(await failing(declaration), [id], id);
  }
});

// Core 856: keys are unique without regard to case. A parsed declaration keeps the last of two identical
// keys, so the family path can only judge 5.5-2 clean when it is given the text the publisher served.
const repeatedKeyText = () => {
  const marker = "__NAME__";
  return JSON.stringify({ ...cleanSourceDeclaration(), display: { name: marker, default_language: "en" } }).replace(
    JSON.stringify(marker),
    '{"en":"Library","en":"Bibliotheque","es":"Biblioteca"}'
  );
};
const runWithText = (id: string, declaration: unknown, text?: string) => {
  const item = SOURCE_ARTIFACT_CASES.find((found) => found.requirements[0].id === id);
  assert.ok(item);
  return runLegacyFamilyCase(item, {
    families: {
      sourceArtifacts: {
        kind: "sourceArtifacts",
        limits: [],
        declaration,
        ...(text === undefined ? {} : { declarationText: text }),
      },
    },
  });
};

test("5.5-2 is Not verified, not passed, when the family has only the parsed declaration", async () => {
  const result = await runWithText("5.5-2", cleanSourceDeclaration());
  assert.equal(result.outcome, "not-verified");
});

test("5.5-2 fails an exact repeated language key in the served text", async () => {
  const text = repeatedKeyText();
  const result = await runWithText("5.5-2", JSON.parse(text), text);
  assert.equal(result.outcome, "fail");
});

test("5.5-2 passes a clean declaration when it is given the served text", async () => {
  const declaration = cleanSourceDeclaration();
  const result = await runWithText("5.5-2", declaration, JSON.stringify(declaration));
  assert.equal(result.outcome, "pass");
});

test("5.5-2 still fails a case-insensitive repeat that the parsed declaration shows, with or without text", async () => {
  const declaration = cleanSourceDeclaration() as Json;
  declaration.display.name = { "es-mx": "A", "es-MX": "B", en: "C" };
  assert.equal((await runWithText("5.5-2", declaration)).outcome, "fail");
  assert.equal((await runWithText("5.5-2", declaration, JSON.stringify(declaration))).outcome, "fail");
});

test("4.6-3 judges the literal type at a local key reference rather than rejecting the pointer", async () => {
  const declaration = cleanSourceDeclaration() as Json;
  const { schema } = declaration.streams[0];
  schema.properties.id = { $ref: "#/$defs/key" };
  schema.$defs.key = { $ref: "#/$defs/keyType" };
  schema.$defs.keyType = { type: "string" };
  assert.equal((await runOne("4.6-3", declaration)).outcome, "pass");
  schema.$defs.keyType = { type: ["string", "null"] };
  assert.equal((await runOne("4.6-3", declaration)).outcome, "fail");
});

test("5.5-1 checks BCP 47 syntax, not semantic registry validity", async () => {
  const declaration = cleanSourceDeclaration() as Json;
  declaration.display.name = { en: "Name", "en-valencia-valencia": "Name", "en-a-abc-a-def": "Name" };
  assert.equal((await runOne("5.5-1", declaration)).outcome, "pass");
  declaration.display.name["en-"] = "Malformed";
  assert.equal((await runOne("5.5-1", declaration)).outcome, "fail");
});

test("a consent time field typed through a local $ref, anyOf or allOf with null still passes 5.3-5 and 5.R875-1", async () => {
  const shapes: readonly ((d: Json) => void)[] = [
    (d) => {
      d.streams[0].schema.$defs.stamp = { type: "string", format: "date-time" };
      d.streams[0].schema.properties.updated_at = { $ref: "#/$defs/stamp" };
    },
    (d) => {
      d.streams[0].schema.properties.updated_at = {
        anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
      };
    },
    (d) => {
      d.streams[0].schema.$defs.stamp = { type: "string", format: "date" };
      d.streams[0].schema.properties.updated_at = { allOf: [{ $ref: "#/$defs/stamp" }] };
    },
  ];
  for (const edit of shapes) {
    const declaration = cleanSourceDeclaration();
    edit(declaration);
    // biome-ignore lint/performance/noAwaitInLoops: each shape is judged on its own declaration.
    assert.equal((await runOne("5.R875-1", declaration)).outcome, "pass");
    assert.equal((await runOne("5.3-5", declaration)).outcome, "pass");
  }
});

test("an indirect consent time field that reaches a non-time format or a non-string type still fails", async () => {
  const shapes: readonly ((d: Json) => void)[] = [
    (d) => {
      d.streams[0].schema.$defs.stamp = { type: "string", format: "time" };
      d.streams[0].schema.properties.updated_at = { $ref: "#/$defs/stamp" };
    },
    (d) => {
      d.streams[0].schema.properties.updated_at = { anyOf: [{ type: "integer" }, { type: "string", format: "date" }] };
    },
  ];
  for (const edit of shapes) {
    const declaration = cleanSourceDeclaration();
    edit(declaration);
    // biome-ignore lint/performance/noAwaitInLoops: each shape is judged on its own declaration.
    assert.equal((await runOne("5.R875-1", declaration)).outcome, "fail");
  }
});
