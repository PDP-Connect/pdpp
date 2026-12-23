// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance check-kit DIR`: a kit's own checks, run by the suite so a kit needs no test script. The typecheck is
// the kit's `tsconfig.json` under the suite's TypeScript; the tests are the kit's `*.test.{ts,mts,js,mjs}` files, each
// run by itself under `node --test` with the suite's TypeScript loader. Nothing here decides a conformance verdict:
// it only tells a kit author that the kit's own code holds together before a run.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

export interface KitCheckStep {
  readonly detail: string;
  readonly name: string;
  readonly status: "fail" | "pass";
}

export interface KitCheck {
  /** 0 every check passed, 1 one failed, 2 the kit has nothing to check. */
  readonly exit: number;
  readonly note: string;
  readonly steps: readonly KitCheckStep[];
}

const TEST_FILE = /\.test\.(ts|mts|js|mjs)$/u;
const PER_FILE_MS = 300_000;
const require = createRequire(import.meta.url);

/** The kit's test files, in a stable order. Dependencies and hidden folders are not the kit's own. */
function testFiles(dir: string, root = dir): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...testFiles(path, root));
    else if (entry.isFile() && TEST_FILE.test(entry.name)) found.push(relative(root, path));
  }
  return found;
}

/** The environment a kit check runs in: this process's, without the test runner's own channel to its children. */
export function childEnv(): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  return env;
}

function step(name: string, argv: readonly string[], cwd: string): KitCheckStep {
  const result = spawnSync(process.execPath, argv, { cwd, env: childEnv(), encoding: "utf8", timeout: PER_FILE_MS, maxBuffer: 10 * 1024 * 1024 });
  const said = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  const detail = result.error ? result.error.message : result.status === 0 ? "" : said.slice(-4000);
  return { name, status: result.status === 0 && !result.error ? "pass" : "fail", detail };
}

/** The suite's own `tsc`, from its TypeScript package's `bin` (the package exports no `bin/` path). */
export function tscPath(): string {
  const manifest = require.resolve("typescript/package.json");
  const bin = (JSON.parse(readFileSync(manifest, "utf8")) as { bin?: { tsc?: string } }).bin?.tsc ?? "./bin/tsc";
  return join(dirname(manifest), bin);
}

export function checkKit(dir: string): KitCheck {
  const steps: KitCheckStep[] = [];
  if (existsSync(join(dir, "tsconfig.json"))) {
    steps.push(step("typecheck", [tscPath(), "--noEmit", "-p", join(dir, "tsconfig.json")], dir));
  }
  const loader = import.meta.resolve("tsx");
  for (const file of testFiles(dir)) {
    steps.push(step(`test ${file}`, ["--import", loader, "--test", file], dir));
  }
  if (steps.length === 0) {
    return { exit: 2, note: "the kit has no tsconfig.json and no test file: nothing was checked", steps };
  }
  const failed = steps.filter((one) => one.status === "fail").length;
  return { exit: failed > 0 ? 1 : 0, note: `${steps.length - failed} of ${steps.length} check(s) passed`, steps };
}
