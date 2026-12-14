// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const PLATFORM_FIELD_NAMES = /platformFieldNames/u;

const RECORD = "4.8-1";
const SIBLING = "4.6-3/primary-key-string-types";
// Independently recorded platform evidence: the stand-in's declaration and fault do not generate it.
const PLATFORM_FIELDS = Object.freeze(["id", "created_at"]);

function registeredCase() {
  const matches = FAMILY_CASES.sourceArtifacts?.filter((item) => item.requirements.some(({ id }) => id === RECORD));
  assert.equal(matches?.length, 1, "4.8-1 must run exactly once from the source-artifact family registry");
  const [candidate] = matches ?? [];
  assert.ok(candidate);
  assert.equal(candidate.requirements[0]?.level, "should");
  return candidate;
}

test("the reserved timestamp passes, and the declaration-only fault fails only 4.8-1", async () => {
  const candidate = registeredCase();
  const fixture = createSourceArtifactStandIn(PLATFORM_FIELDS);
  const run = () =>
    Promise.all(
      [candidate, ...SOURCE_ARTIFACT_CASES].map((item) =>
        runLegacyFamilyCase(item, { families: { sourceArtifacts: fixture } })
      )
    );
  const clean = await run();
  assert.ok(clean.every(({ outcome }) => outcome === "pass"));
  fixture.fault(RECORD);
  const fault = await run();
  assert.equal(fixture.platformFieldNames, PLATFORM_FIELDS);
  assert.deepEqual(
    fault.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId),
    [candidate.caseId]
  );
  assert.equal(fault.find(({ caseId }) => caseId === SIBLING)?.outcome, "pass");
  assert.ok(fault.every(({ outcome }) => outcome === "pass" || outcome === "fail"));
});

test("missing platform evidence is target Not verified, not inferred from the declaration", async () => {
  const result = await runLegacyFamilyCase(registeredCase(), {
    families: { sourceArtifacts: createSourceArtifactStandIn() },
  });
  assert.ok(result.outcome === "not-verified");
  assert.equal(result.cause, "target");
  assert.match(result.missingInput, PLATFORM_FIELD_NAMES);
});

test("an observed update time must use source_updated_at; no timestamps is Not applicable", async () => {
  const candidate = registeredCase();
  const run = (declaredField: string, platformFieldNames: readonly string[]) =>
    runLegacyFamilyCase(candidate, {
      families: {
        sourceArtifacts: {
          kind: "sourceArtifacts",
          limits: [],
          declaration: { streams: [{ schema: { properties: { [declaredField]: { type: "string" } } } }] },
          platformFieldNames,
        },
      },
    });
  assert.equal((await run("updated_at", ["modifiedAt"])).outcome, "fail");
  assert.equal((await run("source_updated_at", ["modifiedAt"])).outcome, "pass");
  assert.equal((await run("id", ["modifiedAt"])).outcome, "not-verified");
  assert.equal((await run("source_updated_at", [])).outcome, "not-applicable");
});

test("a similarly named field is not an alternative when its stream uses the reserved timestamp", async () => {
  const run = (streams: readonly (readonly string[])[]) =>
    runLegacyFamilyCase(registeredCase(), {
      families: {
        sourceArtifacts: {
          kind: "sourceArtifacts",
          limits: [],
          declaration: {
            streams: streams.map((names) => ({
              schema: { properties: Object.fromEntries(names.map((name) => [name, { type: "string" }])) },
            })),
          },
          platformFieldNames: PLATFORM_FIELDS,
        },
      },
    });
  assert.equal((await run([["source_created_at", "created_at"]])).outcome, "pass");
  assert.equal((await run([["source_created_at"], ["created_at"]])).outcome, "fail");
});
