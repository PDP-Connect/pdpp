// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `run --pin product=SHA` (and `--pin components.NAME=DIGEST`) sets a pin of the parameters the run reads, so a kit need
// not edit its file to pin a build. The suite pin is never set this way: it must name the suite that runs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { parametersForRun } from "../src/run/flip-zero-assemble.ts";
import { Root } from "../src/run/safe-remove.ts";

const root = Root.make("pin-test-");
after(() => root.dispose());
const file = join(root.path, "parameters.json");
writeFileSync(file, `${JSON.stringify({ contract: "x", subject: { id: "p", pins: { suite: "s1", product: "old", components: { web: "sha256:a" } } } }, null, 2)}\n`);

test("--pin product and a component pin set those pins and nothing else", () => {
  const made = parametersForRun({ parametersFile: file, pins: ["product=abc123", "components.web=sha256:b"] });
  assert.ok(made);
  try {
    const read = JSON.parse(readFileSync(made.file, "utf8"));
    assert.deepEqual(read.subject.pins, { suite: "s1", product: "abc123", components: { web: "sha256:b" } });
    assert.equal(read.contract, "x");
  } finally {
    made.dispose();
  }
});

test("broken twin: the suite pin, an unknown pin or a pin with no value is refused", () => {
  assert.throws(() => parametersForRun({ parametersFile: file, pins: ["suite=abc"] }), /--pin suite/u);
  assert.throws(() => parametersForRun({ parametersFile: file, pins: ["owner=abc"] }), /--pin owner/u);
  assert.throws(() => parametersForRun({ parametersFile: file, pins: ["product="] }), /--pin product=/u);
});

test("no input: with no --pin and no parts the run reads the kit's own file", () => {
  assert.equal(parametersForRun({ parametersFile: file, pins: [] }), undefined);
});

test("the run command refuses a --pin it cannot set, as a usage error", () => {
  const cli = new URL("../src/cli.ts", import.meta.url).pathname;
  const done = spawnSync(process.execPath, ["--import", "tsx", cli, "run", "--declaration", file, "--parameters", file, "--out", join(root.path, "out"), "--pin", "suite=abc"], { encoding: "utf8", timeout: 60_000 });
  assert.equal(done.status, 64, done.stderr);
  assert.match(done.stderr, /--pin suite/u);
});
