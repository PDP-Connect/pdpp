// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance check-kit DIR` runs a kit's own typecheck (its tsconfig.json) and its own test files, one at a time,
// with the suite's TypeScript and loader, so a kit needs no test script of its own.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checkKit } from "../src/run/check-kit.ts";
import { main } from "../src/run/main.ts";

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function kit(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-check-kit-"));
  roots.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, types: [] }, files: ["launch.ts"] });
const PASSING = 'import { test } from "node:test";\ntest("adds", () => { const n: number = 1 + 1; if (n !== 2) throw new Error("no"); });\n';
const PASSING_JS = 'import { test } from "node:test";\ntest("adds", () => { if (1 + 1 !== 2) throw new Error("no"); });\n';
const FAILING = 'import { test } from "node:test";\ntest("adds", () => { throw new Error("the kit broke"); });\n';

describe("check-kit", () => {
  it("passes a kit whose typecheck and tests pass, and runs each test file", () => {
    const dir = kit({ "tsconfig.json": TSCONFIG, "launch.ts": "export const port: number = 1;\n", "launch.test.ts": PASSING, "lib/more.test.mjs": PASSING_JS, "node_modules/x/skip.test.mjs": FAILING });
    const result = checkKit(dir);
    assert.equal(result.exit, 0, JSON.stringify(result.steps));
    assert.deepEqual(result.steps.map((step) => `${step.name} ${step.status}`), ["typecheck pass", "test launch.test.ts pass", "test lib/more.test.mjs pass"]);
  });

  it("fails a kit whose test fails, naming the file (broken twin)", () => {
    const result = checkKit(kit({ "tsconfig.json": TSCONFIG, "launch.ts": "export const port: number = 1;\n", "launch.test.ts": FAILING }));
    assert.equal(result.exit, 1);
    assert.deepEqual(result.steps.map((step) => `${step.name} ${step.status}`), ["typecheck pass", "test launch.test.ts fail"]);
  });

  it("fails a kit that does not typecheck", () => {
    const result = checkKit(kit({ "tsconfig.json": TSCONFIG, "launch.ts": 'export const port: number = "one";\n', "launch.test.ts": PASSING }));
    assert.equal(result.exit, 1);
    assert.equal(result.steps[0]?.status, "fail");
    assert.match(String(result.steps[0]?.detail), /launch\.ts/u);
  });

  it("checks nothing, and says so, for a kit with no tsconfig.json and no test file (no input)", () => {
    const result = checkKit(kit({ "launch.sh": "#!/bin/sh\n" }));
    assert.equal(result.exit, 2);
    assert.deepEqual(result.steps, []);
    assert.match(result.note, /no tsconfig\.json and no test file/u);
  });

  it("is a command: `check-kit` with no folder is a usage error", async () => {
    assert.equal(await main(["check-kit"]), 64);
  });
});
