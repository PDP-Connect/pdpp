// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  SELECTION_FIXTURE as FIXTURE,
  DECLARATION_SELECTION_FIXTURE as SEEDS,
} from "../src/harness/selection-fixture.ts";
import { CaseStop } from "../src/harness/stop.ts";
import { retainedPresetName, retainedViewName } from "../src/tests/retained-selection-names.ts";

const declaration = {
  source: { id: FIXTURE.source, kind: "connector" },
  declaration_version: FIXTURE.revision,
  streams: [
    {
      name: FIXTURE.stream,
      views: [
        { id: "all-notes", fields: [FIXTURE.minimum, FIXTURE.removable] },
        { id: "owner-reading", fields: [FIXTURE.minimum] },
      ],
    },
    {
      name: SEEDS.dates.stream,
      views: [{ id: "dated-edits", fields: [FIXTURE.floor, SEEDS.dates.cursor] }],
    },
  ],
  selection_presets: [
    { id: "wide-selection", streams: [{ name: FIXTURE.stream, view: "all-notes" }] },
    { id: "library-minimum", streams: [{ name: FIXTURE.stream, view: "owner-reading" }] },
  ],
};

const familyFor = (document: unknown) => ({
  declarations: {
    admit: async () => "accepted" as const,
    read: async (sourceId: string, revision: string) => {
      assert.deepEqual([sourceId, revision], [FIXTURE.source, FIXTURE.revision]);
      return document;
    },
    fetch: async () => null,
  },
});

test("ordinary selection drafts use exact view and preset IDs from the retained version", async () => {
  const family = familyFor(declaration);
  assert.deepEqual(
    { streams: [{ name: FIXTURE.stream, view: await retainedViewName(family, FIXTURE.stream, [FIXTURE.minimum]) }] },
    { streams: [{ name: FIXTURE.stream, view: "owner-reading" }] }
  );
  assert.equal(await retainedViewName(family, SEEDS.dates.stream, [SEEDS.dates.cursor]), "dated-edits");
  assert.deepEqual({ selection_preset: await retainedPresetName(family) }, { selection_preset: "library-minimum" });
});

test("a missing, stale or mismatched declaration is a typed Not run", async () => {
  for (const value of [
    undefined,
    { ...declaration, declaration_version: "other" },
    {
      ...declaration,
      source: { ...declaration.source, id: "urn:fixture:other-source" },
    },
  ]) {
    await assert.rejects(
      retainedPresetName(familyFor(value)),
      (error: unknown) =>
        error instanceof CaseStop &&
        error.outcome.outcome === "not-run" &&
        error.outcome.reason.code === "fixture:retained-selection-declaration"
    );
  }
});

test("a declaration without the requested stream projection cannot substitute a wider view or preset", async () => {
  await assert.rejects(
    retainedViewName(familyFor(declaration), FIXTURE.stream, [FIXTURE.removable]),
    (error: unknown) =>
      error instanceof CaseStop &&
      error.outcome.outcome === "not-run" &&
      error.outcome.reason.code === "fixture:retained-selection-view"
  );
  const onlyWide = { ...declaration, selection_presets: declaration.selection_presets.slice(0, 1) };
  await assert.rejects(
    retainedPresetName(familyFor(onlyWide)),
    (error: unknown) =>
      error instanceof CaseStop &&
      error.outcome.outcome === "not-run" &&
      error.outcome.reason.code === "fixture:retained-selection-preset"
  );
});
