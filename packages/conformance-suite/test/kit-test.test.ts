// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `kit-test DIR [--tsc | FILE...]`: the suite linked into a toy kit as @pdpp/conformance-suite, the test command's exit
// passed through, and the link (and the folders made for it) removed afterwards unless the kit had it already.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { kitTest } from "../src/run/kit-test.ts";
import { main } from "../src/run/main.ts";
import { Root } from "../src/run/safe-remove.ts";

const SUITE = fileURLToPath(new URL("..", import.meta.url));
/** The test runner's count line, in the TAP and the spec reporter alike. */
const PASS_COUNT = /\bpass 1\b/u;
const made: Root[] = [];

after(() => {
  for (const root of made) {
    root.dispose();
  }
});

/** A toy kit folder with these files. */
function toyKit(files: Record<string, string>): string {
  const root = Root.make("kit-test-");
  made.push(root);
  const dir = root.path;
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const PASSING = `import assert from "node:assert/strict";
import { test } from "node:test";
import { exitCodeFor } from "@pdpp/conformance-suite/report";
test("the suite is linked in", () => {
  assert.equal(typeof exitCodeFor, "function");
});
`;

const FAILING = `import assert from "node:assert/strict";
import { test } from "node:test";
import { exitCodeFor } from "@pdpp/conformance-suite/report";
test("a kit test that fails", () => {
  assert.equal(typeof exitCodeFor, "string");
});
`;

const TSCONFIG = JSON.stringify({ compilerOptions: { noEmit: true, strict: true, target: "es2022", types: [] } });

/** `pdpp-conformance kit-test ARGS`, run as the operator runs it, with its output kept out of this test's own. */
function cli(...args: string[]): { status: number | null; output: string } {
  // This file runs under `node --test`; the kit's own `node --test` must report as a run of its own.
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const result = spawnSync(process.execPath, ["--import", "tsx", join(SUITE, "src", "cli.ts"), "kit-test", ...args], {
    cwd: SUITE,
    encoding: "utf8",
    env,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const linkOf = (dir: string) => join(dir, "node_modules", "@pdpp", "conformance-suite");

describe("kit-test", () => {
  it("runs a kit test that imports the suite, and removes the link and the folders it made", () => {
    const kit = toyKit({ "pass.test.mjs": PASSING });
    const run = cli(kit, "pass.test.mjs");
    assert.equal(run.status, 0, run.output);
    assert.match(run.output, PASS_COUNT);
    assert.equal(existsSync(join(kit, "node_modules")), false, "no link or node_modules folder is left behind");
  });

  it("exits non-zero when a kit test fails, and still removes the link", () => {
    const kit = toyKit({ "fail.test.mjs": FAILING });
    const run = cli(kit, "fail.test.mjs");
    assert.notEqual(run.status, 0, run.output);
    assert.equal(existsSync(join(kit, "node_modules")), false, "no link is left behind");
  });

  it("leaves a link the kit already had", () => {
    const kit = toyKit({ "pass.test.mjs": PASSING });
    mkdirSync(join(kit, "node_modules", "@pdpp"), { recursive: true });
    symlinkSync(SUITE, linkOf(kit), "dir");
    const run = cli(kit, "pass.test.mjs");
    assert.equal(run.status, 0, run.output);
    assert.ok(lstatSync(linkOf(kit)).isSymbolicLink(), "the kit's own link is still there");
  });

  it("type-checks the kit's tsconfig with --tsc and passes the checker's exit through", () => {
    const good = toyKit({ "tsconfig.json": TSCONFIG, "kit.ts": "export const n: number = 1;\n" });
    const goodRun = cli(good, "--tsc");
    assert.equal(goodRun.status, 0, goodRun.output);
    const bad = toyKit({ "tsconfig.json": TSCONFIG, "kit.ts": 'export const n: number = "one";\n' });
    const badRun = cli(bad, "--tsc");
    assert.notEqual(badRun.status, 0, badRun.output);
    assert.equal(existsSync(join(bad, "node_modules")), false, "no link is left behind");
  });

  it("gives --tsc the suite's Node types, so a kit tsconfig naming types node checks, and removes that link too", () => {
    const tsconfig = JSON.stringify({ compilerOptions: { noEmit: true, strict: true, target: "es2022", typeRoots: ["./node_modules/@types"], types: ["node"] } });
    const kit = toyKit({ "tsconfig.json": tsconfig, "kit.ts": 'import { join } from "node:path";\nexport const p: string = join("a", "b");\n' });
    const run = cli(kit, "--tsc");
    assert.equal(run.status, 0, run.output);
    assert.equal(existsSync(join(kit, "node_modules")), false, "no link or node_modules folder is left behind");
  });

  it("refuses a usage error with 64", async () => {
    assert.equal(await main(["kit-test"]), 64, "no kit folder");
    const kit = toyKit({ "pass.test.mjs": PASSING });
    assert.equal(await main(["kit-test", kit]), 64, "neither --tsc nor test files");
    assert.equal(await main(["kit-test", kit, "--tsc", "pass.test.mjs"]), 64, "both --tsc and test files");
    assert.equal(await kitTest(join(kit, "missing"), { tsc: true, files: [] }), 64, "a kit folder that is not there");
  });
});
