// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The package's one command, `pdpp-conformance`, also runs a product from its kit: `pdpp-conformance run` is the run
// command (src/run/main.ts), so a kit's instructions never point into the suite's source tree.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;

const cli = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", CLI, ...args], { encoding: "utf8", timeout: 60_000 });

test("pdpp-conformance run --help prints the run command's usage and exits 0", () => {
  const done = cli("run", "--help");
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /pdpp-conformance run — start a product from its contract files/u);
});

test("pdpp-conformance run with no kit names what is missing and exits non-zero", () => {
  const done = cli("run");
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Give --product DIR/u);
});
