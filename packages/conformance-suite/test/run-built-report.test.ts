// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The launcher's `prepare` reports the commits it built (contract section 6.4). The run keeps that report beside the
// kit's pins, and when the two differ, or nothing was reported, it says so: no signed item is accepted for that run.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { fixtureProduct3, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const PIN = "0".repeat(40);
const passes: Executor = { name: "passes", run: async () => ({ exit: 0, notes: [], rows: [passRow()] }) };
const builtOf = (manifest: Record<string, unknown>) => manifest.built as { reported?: { product: string }; problem?: string } | undefined;
const notes = (manifest: Record<string, unknown>) => (manifest.notes as string[]).join("\n");

test("a `prepare` that reports the pinned product leaves no problem on the run", async () => {
  const captured = await runCaptured(fixtureProduct3({ flags: ["--built", PIN] }), passes);
  assert.equal(captured.manifest.status, "complete", captured.stderr.slice(0, 800));
  assert.deepEqual(builtOf(captured.manifest), { reported: { product: PIN } });
  assert.doesNotMatch(notes(captured.manifest), /signed item/u);
});

test("broken twin: a `prepare` that built another commit is recorded, and no signed item is accepted", async () => {
  const other = "1".repeat(40);
  const captured = await runCaptured(fixtureProduct3({ flags: ["--built", other] }), passes);
  assert.match(String(builtOf(captured.manifest)?.problem), new RegExp(`built product ${other} is not the pinned product ${PIN}`, "u"));
  assert.match(notes(captured.manifest), /no signed item is accepted for this run/u);
});

test("no input: a `prepare` that reports nothing is recorded as unreported", async () => {
  const captured = await runCaptured(fixtureProduct3(), passes);
  assert.match(String(builtOf(captured.manifest)?.problem), /did not report the commits it built/u);
});
