// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanSourceDeclaration, createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const CASE = SOURCE_ARTIFACT_CASES.find(({ requirements }) => requirements[0].id === "5.5-2");

const judge = (declaration: unknown, declarationText?: string) => {
  assert.ok(CASE);
  return runLegacyFamilyCase(CASE, {
    families: {
      sourceArtifacts: {
        kind: "sourceArtifacts",
        limits: [],
        declaration,
        ...(declarationText === undefined ? {} : { declarationText }),
      },
    },
  });
};

const clean = JSON.stringify(cleanSourceDeclaration());
const repeated = clean.replace('"label":{"en":"Your items"', '"label":{"en":"Your items","en":"Another"');

test("a language key repeated exactly in the published text fails 5.5-2, though JSON.parse keeps one of the two", async () => {
  assert.notEqual(repeated, clean, "the fixture text repeats a key");
  const result = await judge(JSON.parse(repeated), repeated);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("5.5-2 does not pass on a parsed declaration alone, which cannot show an exactly repeated key", async () => {
  const result = await judge(JSON.parse(repeated));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.ok("missingInput" in result && result.missingInput.includes("declaration text"), JSON.stringify(result));
});

test("5.5-2 passes a clean declaration whose published text is supplied", async () => {
  assert.equal((await judge(JSON.parse(clean), clean)).outcome, "pass");
});

test("text that is not the declaration under assessment cannot vouch for it", async () => {
  assert.equal((await judge(JSON.parse(clean), repeated)).outcome, "not-verified");
  assert.equal((await judge(JSON.parse(clean), "{not json")).outcome, "not-verified");
});

test("a case-different duplicate still fails without the text, and the stand-in supplies its text", async () => {
  const declaration = cleanSourceDeclaration();
  declaration.streams[0].display.label.ES = "Duplicado";
  assert.equal((await judge(declaration)).outcome, "fail");
  assert.ok(typeof createSourceArtifactStandIn().declarationText === "string");
});

test("an exactly repeated key still fails when another member of the declaration cannot be read", async () => {
  const unreadable = { ...JSON.parse(repeated), streams: "not a list" };
  const text = JSON.stringify(unreadable).replace('"name":{"en":"Example"', '"name":{"en":"Example","en":"Again"');
  assert.notEqual(text, JSON.stringify(unreadable));
  const result = await judge(JSON.parse(text), text);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("only the record that consumed text receives text evidence, without exposing artifact data", async () => {
  const fixture = createSourceArtifactStandIn();
  const raw = clean.replace("Example items", "artifact-value-must-not-be-reported");
  const record = await judge(JSON.parse(raw), raw);
  assert.equal(record.outcome, "pass");
  assert.ok("evidence" in record);
  assert.deepEqual(record.evidence, [
    {
      source: "Captured declaration object and matching supplied JSON text",
      observation: "5.5-2: no violation observed; exact repeated language key present: false.",
    },
  ]);

  const nonText = SOURCE_ARTIFACT_CASES.find(({ requirements }) => requirements[0].id === "4.6-3");
  assert.ok(nonText);
  const original = fixture.captureArtifact;
  assert.ok(original);
  const result = await runLegacyFamilyCase(nonText, {
    families: {
      sourceArtifacts: {
        ...fixture,
        captureArtifact(includeText) {
          assert.equal(includeText, false);
          return original(includeText);
        },
      },
    },
  });
  assert.equal(result.outcome, "pass");
  assert.ok("evidence" in result);
  assert.deepEqual(result.evidence, [
    { source: "Captured declaration object", observation: "4.6-3: no violation observed." },
  ]);
});

test("a textual failure reports key presence and no artifact values", async () => {
  const raw = repeated.replace("Another", "artifact-value-must-not-be-reported");
  const result = await judge(JSON.parse(raw), raw);
  assert.equal(result.outcome, "fail");
  assert.ok("evidence" in result);
  assert.deepEqual(result.evidence, [
    {
      source: "Captured declaration object and matching supplied JSON text",
      observation: "5.5-2: violation present; exact repeated language key present: true.",
    },
  ]);
});

test("missing, invalid and mismatched captures name their distinct gaps and cannot carry evidence", async () => {
  const values = [
    [undefined, "a parsed declaration cannot show"],
    ["{not json", "does not decode as JSON"],
    [repeated, "decodes to a different declaration"],
  ] as const;
  const results = await Promise.all(values.map(([text]) => judge(JSON.parse(clean), text)));
  for (const [index, result] of results.entries()) {
    assert.equal(result.outcome, "not-verified");
    assert.ok(result.missingInput.includes(values[index]?.[1] ?? "unexpected fixture index"));
    assert.ok(!("evidence" in result));
  }
});
