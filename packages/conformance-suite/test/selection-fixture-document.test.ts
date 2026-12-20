// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { DECLARATION_SELECTION_FIXTURE, KIT_SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { source as standInSource } from "../src/harness/standins/authorization.ts";
import { checkDeclaration } from "../src/source/declaration.ts";

test("the selection declaration is valid and covers the stand-in and kit selection streams", () => {
  const { document, streams } = selectionDescriptors();
  // The empty-floor stream requires no field on purpose (Core: a floor may be empty), so its primary key is not in `required`,
  // which the declaration check's key rule would refuse. The rest of the document is checked as declared; that one stream is
  // checked with its key required and must itself declare an empty `required`.
  const emptyName = KIT_SELECTION_FIXTURE.emptyFloor.stream;
  const emptyStream = (document as { streams: { name: string; schema: { required: string[] } }[] }).streams.find(({ name }) => name === emptyName);
  assert.deepEqual(emptyStream?.schema.required, [], "the empty-floor stream declares an empty required list");
  const checkable = structuredClone(document) as typeof document & { streams: { name: string; schema: { required: string[] } }[] };
  for (const row of checkable.streams) if (row.name === emptyName) row.schema.required = ["id"];
  const result = checkDeclaration(checkable);
  assert.equal(result.status, "pass", JSON.stringify(result));
  if (result.status !== "pass") return;
  const expected = new Set([
    ...standInSource.streams.map(({ name }) => name),
    ...Object.values(DECLARATION_SELECTION_FIXTURE).map(({ stream }) => stream),
    ...Object.values(KIT_SELECTION_FIXTURE).map(({ stream }) => stream),
  ]);
  const names = result.streams.map(({ stream }) => stream.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(new Set(names), expected);
  assert.deepEqual(streams.map(({ name }) => name), names);
  const declared = new Map(result.streams.map((checked) => [checked.stream.name, checked]));
  assert.equal(declared.get(KIT_SELECTION_FIXTURE.fieldsOnly.stream)?.stream.selection?.resources, false);
  const nullable = declared.get(KIT_SELECTION_FIXTURE.nullableTime.stream);
  assert.equal(nullable?.consentTime?.field, KIT_SELECTION_FIXTURE.nullableTime.field);
  assert.equal(nullable?.validate({ id: "synthetic", [KIT_SELECTION_FIXTURE.nullableTime.field]: null }), true);
  assert.equal(declared.get(DECLARATION_SELECTION_FIXTURE.cursorOnly.stream)?.consentTime, undefined);
});

test("the kit must not seed an empty required floor under the locked primary-key rule", () => {
  const { document } = selectionDescriptors();
  const result = checkDeclaration({
    ...document,
    streams: [
      ...(document.streams as readonly object[]),
      {
        name: "fixture_empty_floor",
        semantics: "mutable_state",
        schema: { type: "object", properties: { id: { type: "string" } }, required: [] },
        primary_key: ["id"],
        selection: { fields: true, resources: true },
      },
    ],
  });
  assert.equal(result.status, "fail");
  if (result.status === "fail") {
    assert.ok(result.issues.some(({ code, clauses }) => code === "primary-key-must-be-required-string" && clauses?.includes("4.6-4")));
  }
});

test("the kit print command emits exactly the document used by the authorization seed", () => {
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "print-selection-fixture"],
    { encoding: "utf8", timeout: 20_000 }
  );
  assert.equal(output, `${JSON.stringify(selectionDescriptors().document, null, 2)}\n`);
});

test("every selection fixture stream declares its display label", async () => {
  const { selectionDescriptors } = await import("../src/harness/seed/selection-seed.ts");
  const { document } = selectionDescriptors();
  const streams = document.streams as { name: string; display?: { label?: string } }[];
  assert.ok(streams.length > 0);
  for (const stream of streams) assert.equal(stream.display?.label, stream.name);
});
