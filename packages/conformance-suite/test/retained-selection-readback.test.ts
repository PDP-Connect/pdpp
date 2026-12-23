// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { retainedPresetName } from "../src/tests/retained-selection-names.ts";

test("a publisher input is never accepted as a retained preset readback", async () => {
  const { document, presets } = selectionDescriptors();
  assert.deepEqual(presets, document.selection_presets);
  assert.ok(presets.every((preset) => typeof (preset as { label?: unknown }).label === "string"));
  const input = async () => document;
  const admit = async () => "accepted" as const;
  const withoutPreset = { ...document, selection_presets: [] };
  await assert.rejects(retainedPresetName({ declarations: { admit, input } }), /retained source declaration/u);
  await assert.rejects(retainedPresetName({ declarations: { admit, input, read: async () => withoutPreset } }), /declared preset/u);
  assert.equal(await retainedPresetName({ declarations: { admit, input, read: async () => document } }), "basic");
});
