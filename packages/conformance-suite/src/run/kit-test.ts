// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance kit-test DIR [--tsc | FILE...]`: a kit's typecheck or tests with the suite linked in, so a kit
// needs no test script of its own. The suite is linked into the kit as `node_modules/@pdpp/conformance-suite` (unless
// the kit already has that name), then either the kit's `tsconfig.json` is checked with the suite's TypeScript or the
// named test files run under `node --test` with the suite's TypeScript loader. For `--tsc` the suite's Node types are
// linked as `node_modules/@types/node` the same way, so a kit's `types: ["node"]` resolves without an install of its
// own. A link this command made is removed afterwards. The exit is the test command's own.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, lstatSync, mkdirSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { childEnv, tscPath } from "./check-kit.ts";
import { printErr } from "./output.ts";
import { removeEmptyFolder, unlinkEntry } from "./safe-remove.ts";

/** The suite package's own folder, which the link points to. */
const SUITE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LINK = ["node_modules", "@pdpp", "conformance-suite"] as const;
const NODE_TYPES_LINK = ["node_modules", "@types", "node"] as const;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const EXIT_USAGE = 64;

export interface KitTestOptions {
  /** Check the kit's `tsconfig.json` instead of running tests. */
  readonly tsc: boolean;
  /** Test files, relative to the kit folder. */
  readonly files: readonly string[];
}

/** The exit of the test command: its code, 128+n when signal n ended it. */
function exitOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  return signal ? 128 + (constants.signals[signal] ?? 0) : 1;
}

/** The suite's own `@types/node` folder, which a `--tsc` check links into the kit. */
function suiteNodeTypes(): string {
  return dirname(createRequire(join(SUITE_ROOT, "package.json")).resolve("@types/node/package.json"));
}

/** Link the suite into the kit unless the kit has that name already; the returned function takes the link away. */
export function linkSuite(dir: string): () => void {
  return linkInto(dir, LINK, SUITE_ROOT);
}

/** Link `target` into the kit at `path` unless the kit has that name already; the returned function takes the link away. */
function linkInto(dir: string, path: readonly string[], target: string): () => void {
  const link = join(dir, ...path);
  if (lstatSync(link, { throwIfNoEntry: false })) {
    return () => undefined;
  }
  // The folders this call makes, outermost first, so they can go again when they are empty.
  const made: string[] = [];
  for (let depth = 1; depth < path.length; depth += 1) {
    const folder = join(dir, ...path.slice(0, depth));
    if (!existsSync(folder)) {
      mkdirSync(folder);
      made.push(folder);
    }
  }
  symlinkSync(target, link, "dir");
  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    // Deletes go through safe-remove.ts, as everywhere in the run command: the link as one entry inside the kit,
    // and each folder this call made only while it is still empty.
    unlinkEntry(dir, link);
    for (const folder of made.reverse()) {
      if (readdirSync(folder).length === 0) {
        removeEmptyFolder(dir, folder);
      }
    }
  };
}

/** The command line `kit-test` runs: the suite's `tsc` on the kit's tsconfig, or `node --test` on the files. */
export function kitTestArgv(dir: string, options: KitTestOptions): string[] {
  if (options.tsc) {
    return [tscPath(), "--noEmit", "-p", join(dir, "tsconfig.json")];
  }
  return ["--import", import.meta.resolve("tsx"), "--test", ...options.files];
}

/** Run the kit's typecheck or tests with the suite linked in; resolves to the test command's exit code. */
export async function kitTest(kitDir: string, options: KitTestOptions): Promise<number> {
  const dir = resolve(kitDir);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    printErr(`kit-test: ${kitDir} is not a folder\n`);
    return EXIT_USAGE;
  }
  const removeSuite = linkSuite(dir);
  const removeTypes = options.tsc ? linkInto(dir, NODE_TYPES_LINK, suiteNodeTypes()) : () => undefined;
  // The types link first: both may share node_modules, which goes only once it is empty.
  const removeLink = () => {
    removeTypes();
    removeSuite();
  };
  // The link also comes off when the process ends before the finally below runs.
  process.once("exit", removeLink);
  const stops: Array<[NodeJS.Signals, () => void]> = [];
  try {
    return await new Promise<number>((done) => {
      const child = spawn(process.execPath, kitTestArgv(dir, options), { cwd: dir, env: childEnv(), stdio: "inherit" });
      // A stop signal goes to the test command too; the link comes off once it has ended.
      for (const signal of STOP_SIGNALS) {
        const forward = () => child.kill(signal);
        process.on(signal, forward);
        stops.push([signal, forward]);
      }
      child.on("error", () => done(1));
      child.on("close", (code, signal) => done(exitOf(code, signal)));
    });
  } finally {
    for (const [signal, forward] of stops) {
      process.off(signal, forward);
    }
    process.off("exit", removeLink);
    removeLink();
  }
}
