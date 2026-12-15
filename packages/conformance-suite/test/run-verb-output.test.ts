// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A verb whose output is the result (a collection runtime prints its RECORD messages on stdout) gives the whole output
// to a file the caller names; a verb without one keeps the trimmed tail, so a chatty launcher cannot grow the suite.

import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { runVerb } from "../src/run/launcher.ts";
import { Root } from "../src/run/safe-remove.ts";

const sandbox = Root.make("pdpp-test-");
after(() => sandbox.dispose());
const launcher = join(sandbox.path, "launch");
// 200 000 lines of 10 characters: about 2 MB, far past the kept tail.
writeFileSync(launcher, '#!/bin/sh\n[ "$1" = collect ] || exit 3\nseq 1000000000 1000199999\n');
chmodSync(launcher, 0o755);

test("a verb given an output file writes all it printed there", async () => {
  const file = join(sandbox.path, "collect.out");
  const result = await runVerb({ command: [launcher], cwd: sandbox.path, env: { PATH: process.env.PATH ?? "" }, timeoutMs: 30_000, verb: "collect", stdoutFile: file });
  assert.equal(result.status, "done");
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 200_000);
  assert.equal(lines[0], "1000000000");
});

test("no input: a verb with no output file keeps only the tail, as before", async () => {
  const result = await runVerb({ command: [launcher], cwd: sandbox.path, env: { PATH: process.env.PATH ?? "" }, timeoutMs: 30_000, verb: "collect" });
  assert.equal(result.status, "done");
  assert.ok(result.stdout.length < 200 * 1024, `kept ${result.stdout.length} characters`);
});
