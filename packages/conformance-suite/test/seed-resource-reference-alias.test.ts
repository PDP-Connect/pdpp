// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";

import { legacySeedExtra, LEGACY_STREAMS } from "../src/harness/seed/legacy-extras.ts";
import { DEFAULT_NAMES, resourceData, SOURCE_ID } from "../src/harness/standins/resources-data.ts";

test("seeded resource references use the kit alias without renaming the fixture source", () => {
  const alias = "https://example.invalid/kit-source";
  const standIn = resourceData(DEFAULT_NAMES, SOURCE_ID, alias);
  assert.equal(standIn.sources[0]?.id, SOURCE_ID);
  const folders = standIn.initialRecords().flatMap(({ data }) => typeof data.folder === "object" && data.folder !== null ? [data.folder] : []);
  assert.ok(folders.length > 0);
  assert.ok(folders.every((folder) => "source_id" in folder && folder.source_id === alias));
  const refs = legacySeedExtra(alias).rows.filter(({ stream, data }) => stream === LEGACY_STREAMS.referrers && "ref" in data);
  assert.ok(refs.length > 0);
  for (const row of refs) assert.equal((row.data.ref as { source_id: string }).source_id, alias);
});
